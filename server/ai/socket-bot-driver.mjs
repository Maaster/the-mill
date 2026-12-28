// Shared Socket.IO bot driver used by both `ai-seat-manager.mjs` (live table AI seats)
// and `headless-runner.mjs` (headless AI-vs-AI self-play).
// Centralizes ack framing, loopback socket state tracking, state fingerprinting,
// mana-tap execution, action selection, and reactive retry dispatch.

import { io as createSocketClient } from 'socket.io-client'
import {
  MANDATORY_DECISION_KINDS,
  applyTargetGroupToPayload,
  chooseAction,
  getCandidateActions,
  normalizeAiPolicy,
  pickAttackSacrificeAnswer,
  pickTargetGroupAnswer,
  selectHardActionInWorker,
  solveManaForCost,
} from './bot-core.mjs'
import { resolveEffectiveActingSeatId } from './heuristics-policy.mjs'

const OPTIONAL_CAST_KINDS = new Set(['cast-offer', 'cast-discover', 'cast-cascade'])
export const MANDATORY_ACTION_KINDS = new Set([
  ...[...MANDATORY_DECISION_KINDS].filter((kind) => !OPTIONAL_CAST_KINDS.has(kind)),
  'pass-priority',
])

export function emitAck(socket, event, payload, timeoutMs = 5000) {
  return new Promise((resolveAck) => {
    const timer = setTimeout(() => {
      resolveAck({
        ok: false,
        error: `Socket timeout waiting for ${event} (${timeoutMs}ms)`,
        timedOut: true,
      })
    }, timeoutMs)

    const onAck = (response) => {
      clearTimeout(timer)
      resolveAck(response ?? { ok: false, error: `Empty ack from ${event}` })
    }

    if (payload === undefined) {
      socket.emit(event, onAck)
    } else {
      socket.emit(event, payload, onAck)
    }
  })
}

export function connectBotSocket(
  serverUrl,
  { timeoutMs = 5000, onStateChange = null, onDisconnect = null, tableId = null, auth = null } = {},
) {
  return new Promise((resolveConn, rejectConn) => {
    const waiters = new Set()
    const notify = () => {
      for (const fn of waiters) fn()
      if (onStateChange) onStateChange(state)
    }

    const state = {
      seats: null,
      turnState: null,
      stateSeq: 0,
      seatsVersion: 0,
      turnVersion: 0,
      errors: [],
      waitForUpdate(prevSeatsVersion, prevTurnVersion, maxWaitMs = 1500, targetSeq = 0) {
        const ready = () =>
          targetSeq > 0
            ? state.stateSeq >= targetSeq
            : state.seatsVersion > prevSeatsVersion && state.turnVersion > prevTurnVersion
        if (ready()) {
          return Promise.resolve()
        }
        return new Promise((res) => {
          const done = () => {
            waiters.delete(onEvent)
            clearTimeout(timer)
            res()
          }
          const onEvent = () => {
            if (ready()) {
              done()
            }
          }
          const timer = setTimeout(done, maxWaitMs)
          waiters.add(onEvent)
        })
      },
    }

    const socket = createSocketClient(serverUrl, {
      transports: ['websocket'],
      reconnection: false,
      timeout: timeoutMs,
      ...(typeof tableId === 'string' && tableId.length > 0 ? { query: { tableId } } : {}),
      ...(auth && typeof auth === 'object' ? { auth } : {}),
    })

    const timer = setTimeout(() => {
      socket.disconnect()
      rejectConn(new Error(`Timed out connecting socket to ${serverUrl}`))
    }, timeoutMs)

    let lastSyncAppliedAt = 0
    socket.on('table-sync', (payload) => {
      if (!payload || typeof payload !== 'object') return
      if (Array.isArray(payload.seats)) {
        state.seats = payload.seats
        state.seatsVersion += 1
      }
      if (payload.turnState && typeof payload.turnState === 'object') {
        state.turnState = payload.turnState
        state.turnVersion += 1
      }
      if (typeof payload.stateSeq === 'number' && payload.stateSeq > state.stateSeq) {
        state.stateSeq = payload.stateSeq
      }
      lastSyncAppliedAt = Date.now()
      notify()
    })
    socket.on('table-state', (seats) => {
      // Skip duplicate legacy broadcast immediately following atomic `table-sync`
      if (Date.now() - lastSyncAppliedAt < 15 && state.seats !== null) return
      state.seats = seats
      state.seatsVersion += 1
      notify()
    })
    socket.on('turn-state', (turnState) => {
      if (Date.now() - lastSyncAppliedAt < 15 && state.turnState !== null) return
      state.turnState = turnState
      state.turnVersion += 1
      notify()
    })
    socket.on('connect_error', (err) => {
      clearTimeout(timer)
      state.errors.push(err?.message ?? String(err))
      rejectConn(err)
    })
    socket.on('error', (err) => {
      state.errors.push(err?.message ?? String(err))
    })
    socket.on('disconnect', () => {
      if (onDisconnect) onDisconnect()
    })
    socket.on('connect', () => {
      clearTimeout(timer)
      resolveConn({ socket, state })
    })
  })
}

function summarizePermanentForFingerprint(card) {
  if (!card) return ''
  const counterBits = card.counters && typeof card.counters === 'object'
    ? Object.entries(card.counters)
      .filter(([, value]) => Number(value) !== 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`)
      .join(',')
    : ''
  const plusOne = card.plusOneCounters ? `+1=${card.plusOneCounters}` : ''
  return `${card.id}@${card.rotation ?? 0}@${card.attachedToCardId ?? ''}@${counterBits}${plusOne ? `;${plusOne}` : ''}`
}

function summarizeSeatForFingerprint(s) {
  if (!s) return ''
  return [
    s.id,
    s.lifeTotal,
    s.handCount ?? 0,
    s.deckCount,
    (s.battlefieldCards ?? []).map(summarizePermanentForFingerprint).join(';'),
    s.graveyardCards?.length ?? 0,
    s.exileCards?.length ?? 0,
    Object.values(s.manaCounters ?? {}).join(','),
    s.openingHandLockedIn ? 1 : 0,
    s.pendingRulesChoice?.decision?.type ?? s.pendingRulesChoice?.kind ?? '',
    s.pendingRulesChoice?.procedureId ?? '',
    s.pendingDiscover ? 'D' : '',
    s.pendingCascade ? 'C' : '',
    s.pendingMadness ? 'M' : '',
    s.pendingLandcycling ? 'L' : '',
    s.pendingInspection ? 'I' : '',
  ].join(':')
}

export function buildStateFingerprint(seats, turnState, seatId = null) {
  if (!turnState || !Array.isArray(seats)) return ''
  let seatBits = ''
  if (seatId == null) {
    seatBits = seats.filter((s) => s.occupied).map(summarizeSeatForFingerprint).join('|')
  } else {
    const control = turnState.controlledPlayerTurn
    const trackedIds = [seatId]
    if (control?.controllerSeatId === seatId
      && Number.isSafeInteger(control.targetSeatId)
      && control.targetSeatId !== seatId
      && turnState.activeSeatId === control.targetSeatId) {
      trackedIds.push(control.targetSeatId)
    }
    seatBits = trackedIds
      .map((id) => summarizeSeatForFingerprint(seats.find((s) => s.id === id)))
      .join('|')
  }

  return [
    turnState.turnNumber,
    turnState.activeSeatId,
    turnState.prioritySeatId,
    turnState.step,
    turnState.mulliganWindowOpen ? 1 : 0,
    turnState.stack?.length ?? 0,
    turnState.attackers?.length ?? 0,
    turnState.attackersFinalized ? 1 : 0,
    turnState.blockers?.length ?? 0,
    turnState.blockersFinalized ? 1 : 0,
    turnState.damageResolved ? 1 : 0,
    turnState.blockerCorrectionRequired ? 1 : 0,
    turnState.landPlaysThisTurn ?? 0,
    turnState.pendingWardPayment?.payerSeatId ?? (turnState.pendingWardPayment ? 'W' : ''),
    seatBits,
  ].join('#')
}

export async function executeManaPlan(socket, manaPlan, timeoutMs = 5000) {
  if (!Array.isArray(manaPlan) || manaPlan.length === 0) return { ok: true }
  for (const sel of manaPlan) {
    const isAbility = sel.kind === 'ability'
    const chosenColor = sel.manaColor ?? sel.chosenManaColor
    const event = isAbility ? 'activate-land-ability' : 'tap-land-for-mana'
    const payload = isAbility
      ? {
          cardId: sel.cardId,
          abilityIndex: sel.abilityIndex ?? sel.manaOptionIndex,
          ...(chosenColor ? { manaColor: chosenColor } : {}),
        }
      : {
          cardId: sel.cardId,
          manaOptionIndex: sel.manaOptionIndex,
          ...(chosenColor ? { manaColor: chosenColor } : {}),
          ...(sel.triggeredManaColors ? { triggeredManaColors: sel.triggeredManaColors } : {}),
        }
    const res = await emitAck(socket, event, payload, timeoutMs)
    if (!res?.ok) return res
    if (res.pendingReplacementOrder || res.pendingKeywordChoice) {
      return { ok: true, pendingReplacementOrder: true, response: res }
    }
  }
  return { ok: true }
}

export function selectBotAction({
  seats,
  turnState,
  seatId,
  rng,
  policy = 'v1',
  failedActionKeys,
  activationCounts,
  payCostAttempts,
  failedPayCostIds,
  mulligansTaken = 0,
  forcePass = false,
  expandCandidates = undefined,
  allowMultiBlock = undefined,
  maxVariantsPerSpell = undefined,
}) {
  const policyId = typeof policy === 'function' ? null : normalizeAiPolicy(policy, 'v0')
  const useTacticalExpansion = policyId === 'medium' || policyId === 'hard'
  const candidates = getCandidateActions(seats, turnState, seatId, {
    rng,
    failedActionKeys,
    activationCounts,
    payCostAttempts,
    failedPayCostIds,
    mulligansTaken,
    expandCandidates: expandCandidates ?? useTacticalExpansion,
    allowMultiBlock: allowMultiBlock ?? useTacticalExpansion,
    ...(maxVariantsPerSpell !== undefined ? { maxVariantsPerSpell } : {}),
  })
  if (candidates.length === 0) return null

  let filtered = candidates
  if (forcePass) {
    const mandatory = candidates.filter((a) => MANDATORY_ACTION_KINDS.has(a.kind) || a.kind.startsWith('resolve-'))
    if (mandatory.length > 0) filtered = mandatory
  }
  return chooseAction(seats, turnState, seatId, {
    rng,
    policy,
    candidates: filtered,
    failedActionKeys,
  })
}

export async function selectBotActionAsync(params = {}) {
  const {
    seats,
    turnState,
    seatId,
    rng,
    policy = 'v1',
    failedActionKeys,
    activationCounts,
    payCostAttempts,
    failedPayCostIds,
    mulligansTaken = 0,
    forcePass = false,
    expandCandidates = undefined,
    allowMultiBlock = undefined,
    maxVariantsPerSpell = undefined,
    timeBudgetMs = undefined,
    workerTimeoutMs = undefined,
    useWorker = true,
  } = params

  const policyId = typeof policy === 'function' ? null : normalizeAiPolicy(policy, 'v0')
  if (policyId !== 'hard' || useWorker === false || forcePass) {
    return selectBotAction(params)
  }

  const candidates = getCandidateActions(seats, turnState, seatId, {
    rng,
    failedActionKeys,
    activationCounts,
    payCostAttempts,
    failedPayCostIds,
    mulligansTaken,
    expandCandidates: expandCandidates ?? true,
    allowMultiBlock: allowMultiBlock ?? true,
    ...(maxVariantsPerSpell !== undefined ? { maxVariantsPerSpell } : {}),
  })
  if (candidates.length === 0) return null
  if (candidates.length === 1 && !MANDATORY_DECISION_KINDS.has(candidates[0].kind)) {
    return candidates[0]
  }

  return selectHardActionInWorker(seats, turnState, seatId, {
    rng,
    failedActionKeys,
    activationCounts,
    payCostAttempts,
    failedPayCostIds,
    mulligansTaken,
    expandCandidates: expandCandidates ?? true,
    allowMultiBlock: allowMultiBlock ?? true,
    ...(maxVariantsPerSpell !== undefined ? { maxVariantsPerSpell } : {}),
    ...(timeBudgetMs !== undefined ? { timeBudgetMs } : {}),
    ...(workerTimeoutMs !== undefined ? { workerTimeoutMs } : {}),
  })
}

export async function executeActionWithRetries({
  socket,
  clientState,
  seatId,
  action,
  rng,
  timeoutMs = 5000,
  isStopped = null,
}) {
  const tapRes = await executeManaPlan(socket, action.manaPlan, timeoutMs)
  if (!tapRes.ok) {
    return { ok: false, error: `Mana tap failed: ${tapRes.error}`, phase: 'mana-tap', response: tapRes }
  }
  if (tapRes.pendingReplacementOrder) {
    return { ok: true, pendingReplacementOrder: true, response: tapRes.response ?? tapRes }
  }

  let currentPayload = action.payload
  let autoTapRetried = false
  let attackTaxRetried = false
  let targetGroupRounds = 0
  const MAX_TARGET_GROUP_ROUNDS = 6

  while (!isStopped?.()) {
    const res = await emitAck(socket, action.event, currentPayload, timeoutMs)
    if (res?.ok) return { ok: true, response: res }

    // Iterative target group choice
    if (res?.targetGroupChoice && targetGroupRounds < MAX_TARGET_GROUP_ROUNDS) {
      targetGroupRounds += 1
      const effectiveSeatId = resolveEffectiveActingSeatId(clientState.seats ?? [], clientState.turnState, seatId) ?? seatId
      const groupVal = pickTargetGroupAnswer(res.targetGroupChoice, clientState.seats ?? [], effectiveSeatId, rng)
      currentPayload = applyTargetGroupToPayload(currentPayload ?? {}, res.targetGroupChoice, groupVal)
      continue
    }

    // Reactive auto-tap retry when server reports neededManaCost (e.g. cost increase statics)
    if (res?.neededManaCost && !autoTapRetried && action.event === 'cast-rule-spell') {
      autoTapRetried = true
      const effectiveSeatId = resolveEffectiveActingSeatId(clientState.seats ?? [], clientState.turnState, seatId) ?? seatId
      const currentSeat = (clientState.seats ?? []).find((s) => s.id === effectiveSeatId)
      const solved = solveManaForCost(clientState.seats ?? [], currentSeat, res.neededManaCost, {
        flags: { allowAnyColor: res.allowAnyColor === true, allowAnyType: res.allowAnyType === true },
        turnState: clientState.turnState,
      })
      if (solved.canPay && solved.selections.length > 0) {
        const extraTap = await executeManaPlan(socket, solved.selections, timeoutMs)
        if (extraTap.pendingReplacementOrder) {
          return { ok: true, pendingReplacementOrder: true, response: extraTap.response ?? extraTap }
        }
        if (extraTap.ok) continue
      }
    }

    // Attack sacrifice tax retry
    if (res?.attackSacrificeChoice && !attackTaxRetried && action.event === 'declare-attacker') {
      attackTaxRetried = true
      const sacId = pickAttackSacrificeAnswer(res.attackSacrificeChoice, rng)
      if (sacId) {
        currentPayload = {
          ...(currentPayload ?? {}),
          attackTaxPayments: {
            ...(currentPayload?.attackTaxPayments ?? {}),
            sacrifice: { sacrificeCardIds: [sacId] },
          },
        }
        continue
      }
    }

    return { ok: false, error: res?.error ?? 'Action rejected', response: res }
  }

  return { ok: false, stopped: true, error: 'Bot stopped' }
}
