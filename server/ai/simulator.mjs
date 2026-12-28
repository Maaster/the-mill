// Socket-free synchronous rules simulator for AI lookahead search (Issue #30 / Phase 5a).
// Executes candidate AI actions and bounded stack/phase rollouts directly against
// determinized `(seats, turnState)` snapshots in memory without mutating live table state.

import { performance } from 'node:perf_hooks'
import { getCandidateActions } from './candidate-actions.mjs'
import { chooseActionV1, resolveEffectiveActingSeatId } from './heuristics-policy.mjs'
import { createRng } from './rng.mjs'
import {
  dispatchSimulatedEvent,
  executeSimulatedManaPlan,
  projectSimulationViewForSeat,
  syncSeatCountsAndBattlefieldPostStep,
} from './simulator-actions.mjs'
import { getPendingInteraction } from '../rules-state/pending-interaction.mjs'
import { cloneWithSymbols } from '../util/clone-with-symbols.mjs'

export { projectSimulationViewForSeat }

function fastCloneAcyclicValue(val, depth) {
  if (val === null || typeof val !== 'object') return val
  if (depth > 32) return cloneWithSymbols(val)

  if (Array.isArray(val)) {
    const len = val.length
    if (len === 0) return []
    const out = new Array(len)
    for (let i = 0; i < len; i += 1) {
      const item = val[i]
      out[i] = item !== null && typeof item === 'object'
        ? fastCloneAcyclicValue(item, depth + 1)
        : item
    }
    return out
  }

  if (val.isSimulatedUnknown === true) {
    return {
      id: val.id,
      ownerSeatId: val.ownerSeatId,
      name: val.name,
      type_line: val.type_line,
      oracle_text: val.oracle_text,
      mana_cost: val.mana_cost,
      cmc: val.cmc,
      colors: [],
      color_identity: [],
      keywords: [],
      isSimulatedUnknown: true,
    }
  }

  const proto = Object.getPrototypeOf(val)
  if (proto === Object.prototype || proto === null) {
    const out = proto === null ? Object.assign(Object.create(null), val) : { ...val }
    const keys = Object.keys(out)
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]
      const child = out[key]
      if (child !== null && typeof child === 'object') {
        out[key] = fastCloneAcyclicValue(child, depth + 1)
      }
    }
    const syms = Object.getOwnPropertySymbols(val)
    for (let i = 0; i < syms.length; i += 1) {
      const sym = syms[i]
      out[sym] = fastCloneAcyclicValue(val[sym], depth + 1)
    }
    return out
  }

  if (val instanceof Map) {
    const out = new Map()
    for (const [k, v] of val.entries()) {
      out.set(fastCloneAcyclicValue(k, depth + 1), fastCloneAcyclicValue(v, depth + 1))
    }
    return out
  }

  if (val instanceof Set) {
    const out = new Set()
    for (const item of val.values()) {
      out.add(fastCloneAcyclicValue(item, depth + 1))
    }
    return out
  }

  return cloneWithSymbols(val)
}

export function cloneSimulationState(seats, turnState) {
  try {
    return {
      seats: fastCloneAcyclicValue(seats, 0),
      turnState: fastCloneAcyclicValue(turnState, 0),
    }
  } catch {
    const seen = new WeakMap()
    return {
      seats: cloneWithSymbols(seats, seen),
      turnState: cloneWithSymbols(turnState, seen),
    }
  }
}

function resolveActingSeatInSim(simSeats, simTurnState, seatId) {
  if (!Array.isArray(simSeats)) return null
  const effectiveId = resolveEffectiveActingSeatId(simSeats, simTurnState, seatId) ?? seatId
  return simSeats.find((seat) => seat?.id === effectiveId && seat.resumeToken && !seat.isEliminated) ?? null
}

function resolveEventNameFromAction(action) {
  if (!action || typeof action !== 'object') return null
  if (typeof action.event === 'string' && action.event.length > 0) {
    return action.event
  }
  if (typeof action.kind === 'string' && action.kind.length > 0) {
    return action.kind
  }
  return null
}

export function applySimulatedAction(simSeats, simTurnState, seatId, action, options = {}) {
  const events = []
  try {
    if (!Array.isArray(simSeats) || !simTurnState || typeof simTurnState !== 'object') {
      return { ok: false, error: 'Invalid simulation state.', seats: simSeats, turnState: simTurnState, events }
    }
    if (!action || typeof action !== 'object') {
      return { ok: false, error: 'Invalid simulated action.', seats: simSeats, turnState: simTurnState, events }
    }

    const actingSeat = resolveActingSeatInSim(simSeats, simTurnState, seatId)
    if (!actingSeat) {
      return {
        ok: false,
        error: `Seat ${String(seatId)} cannot act in the current simulation state.`,
        seats: simSeats,
        turnState: simTurnState,
        events,
      }
    }

    const eventName = resolveEventNameFromAction(action)
    if (!eventName) {
      return { ok: false, error: 'Action is missing an event or kind.', seats: simSeats, turnState: simTurnState, events }
    }

    if (Array.isArray(action.manaPlan) && action.manaPlan.length > 0) {
      const manaRes = executeSimulatedManaPlan(simSeats, simTurnState, actingSeat.id, action.manaPlan, events)
      if (!manaRes.ok) {
        return {
          ok: false,
          error: manaRes.error ?? 'Mana plan failed.',
          phase: 'mana-tap',
          seats: simSeats,
          turnState: simTurnState,
          events,
          response: manaRes.response,
        }
      }
      if (manaRes.pendingReplacementOrder || manaRes.waitingForChoice) {
        syncSeatCountsAndBattlefieldPostStep(simSeats, simTurnState)
        return {
          ok: true,
          waitingForChoice: true,
          pendingReplacementOrder: true,
          seats: simSeats,
          turnState: simTurnState,
          events,
          response: manaRes.response,
        }
      }
    }

    const response = dispatchSimulatedEvent(
      simSeats,
      simTurnState,
      actingSeat,
      eventName,
      action.payload,
      options,
      events,
    )
    const skipRefresh = eventName === 'pass-priority'
      || eventName === 'declare-attacker'
      || eventName === 'declare-blocker'
      || eventName === 'unassign-blocker'
      || eventName === 'order-combat-blockers'
      || (
        (eventName === 'cast-rule-spell' || eventName === 'cast-spell')
        && !response?.additionalCostMoves?.some((m) => m?.source === 'battlefield')
      )
    syncSeatCountsAndBattlefieldPostStep(simSeats, simTurnState, {
      refreshEffects: Boolean(response?.ok) && !skipRefresh,
    })

    if (!response?.ok) {
      return {
        ok: false,
        error: response?.error ?? 'Simulated action rejected.',
        seats: simSeats,
        turnState: simTurnState,
        events,
        response,
      }
    }

    // Keep seat-level pendingRulesChoice cleared on engine state so stale choice mirrors never linger;
    // `projectSimulationViewForSeat` re-derives `pendingRulesChoice` from `turnState.pendingKeywordChoice`.
    for (const s of simSeats) {
      if (s && s.pendingRulesChoice !== null) {
        s.pendingRulesChoice = null
      }
    }

    return {
      ok: true,
      ...(response.warning ? { warning: response.warning } : {}),
      ...(response.waitingForChoice || simTurnState.pendingKeywordChoice ? { waitingForChoice: true } : {}),
      seats: simSeats,
      turnState: simTurnState,
      events,
      response,
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      seats: simSeats,
      turnState: simTurnState,
      events,
    }
  }
}

export function simulateActionBranch(seats, turnState, seatId, action, options = {}) {
  try {
    const cloned = cloneSimulationState(seats, turnState)
    const actionResult = applySimulatedAction(cloned.seats, cloned.turnState, seatId, action, options)
    if (!actionResult.ok) {
      return {
        ok: false,
        error: actionResult.error,
        seats: cloned.seats,
        turnState: cloned.turnState,
        events: actionResult.events,
        actionResult,
      }
    }

    if (options.rollout === true || options.drainStack === true || options.stopAtPhaseChange === true) {
      const rolloutOptions = typeof options.rolloutOptions === 'object' && options.rolloutOptions !== null
        ? options.rolloutOptions
        : {
            ...(options.drainStack !== undefined ? { drainStack: options.drainStack } : {}),
            ...(options.stopAtPhaseChange !== undefined ? { stopAtPhaseChange: options.stopAtPhaseChange } : {}),
            ...(options.maxSteps !== undefined ? { maxSteps: options.maxSteps } : {}),
            ...(options.decideSubAction ? { decideSubAction: options.decideSubAction } : {}),
            ...(typeof options.deadlineMs === 'number' ? { deadlineMs: options.deadlineMs } : {}),
            ...(options.rng ? { rng: options.rng } : {}),
            ...(options.seed !== undefined ? { seed: options.seed } : {}),
          }
      const rolloutResult = rolloutUntilStable(cloned.seats, cloned.turnState, seatId, rolloutOptions)
      if (!rolloutResult.ok) {
        return {
          ok: false,
          error: rolloutResult.error,
          seats: cloned.seats,
          turnState: cloned.turnState,
          events: [...actionResult.events, ...rolloutResult.events],
          actionResult,
          rolloutResult,
        }
      }
      return {
        ok: true,
        seats: cloned.seats,
        turnState: cloned.turnState,
        events: [...actionResult.events, ...rolloutResult.events],
        actionResult,
        rolloutResult,
      }
    }

    return {
      ok: true,
      seats: cloned.seats,
      turnState: cloned.turnState,
      events: actionResult.events,
      actionResult,
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      seats,
      turnState,
      events: [],
    }
  }
}

function findCurrentActingSeatId(simSeats, simTurnState) {
  if (!simTurnState || simTurnState.gameOver) return null

  if (simTurnState.mulliganWindowOpen === true) {
    const unlocked = simSeats.find((s) => s?.resumeToken && !s.isEliminated && s.openingHandLockedIn !== true)
    return unlocked?.id ?? null
  }

  const pending = getPendingInteraction(simTurnState, simSeats, {
    includeProcedure: false,
    includePregame: true,
  })
  if (pending && Number.isSafeInteger(pending.seatId)) {
    return pending.seatId
  }

  if (simTurnState.step === 'untap') {
    return Number.isSafeInteger(simTurnState.activeSeatId) ? simTurnState.activeSeatId : null
  }

  if (
    (simTurnState.step === 'firstStrikeDamage' || simTurnState.step === 'combatDamage')
    && !simTurnState.damageResolved
  ) {
    return Number.isSafeInteger(simTurnState.activeSeatId) ? simTurnState.activeSeatId : null
  }

  if (Number.isSafeInteger(simTurnState.prioritySeatId)) {
    return simTurnState.prioritySeatId
  }

  return Number.isSafeInteger(simTurnState.activeSeatId) ? simTurnState.activeSeatId : null
}

function hasOpenPendingDecision(simSeats, simTurnState) {
  if (simTurnState.mulliganWindowOpen === true) return true
  return getPendingInteraction(simTurnState, simSeats, { includePregame: true }) !== null
}

function isMainPhasePriorityForSeat(simSeats, simTurnState, perspectiveSeatId) {
  const effectiveId = resolveEffectiveActingSeatId(simSeats, simTurnState, perspectiveSeatId) ?? perspectiveSeatId
  const isMain = simTurnState.step === 'precombatMain' || simTurnState.step === 'postcombatMain'
  return Boolean(
    isMain
    && (simTurnState.stack?.length ?? 0) === 0
    && !hasOpenPendingDecision(simSeats, simTurnState)
    && simTurnState.prioritySeatId === effectiveId,
  )
}

export function rolloutUntilStable(simSeats, simTurnState, perspectiveSeatId, options = {}) {
  const maxSteps = Number.isSafeInteger(options.maxSteps) && options.maxSteps > 0
    ? options.maxSteps
    : 40
  const drainStack = options.drainStack === true
  const stopAtPhaseChange = options.stopAtPhaseChange === true
  const rng = options.rng ?? createRng(options.seed ?? 1)
  const decideSubAction = typeof options.decideSubAction === 'function'
    ? options.decideSubAction
    : null
  const deadlineMs = typeof options.deadlineMs === 'number' && Number.isFinite(options.deadlineMs)
    ? options.deadlineMs
    : null
  const events = []

  try {
    if (!Array.isArray(simSeats) || !simTurnState || typeof simTurnState !== 'object') {
      return {
        ok: false,
        error: 'Invalid simulation state for rollout.',
        stable: false,
        reason: 'invalid-state',
        steps: 0,
        seats: simSeats,
        turnState: simTurnState,
        events,
      }
    }

    const initialStep = simTurnState.step
    const initialTurnNumber = simTurnState.turnNumber
    const failedKeysByStepState = new Map()
    let steps = 0

    while (steps < maxSteps) {
      if (deadlineMs !== null && performance.now() >= deadlineMs) {
        return {
          ok: true,
          stable: (simTurnState.stack?.length ?? 0) === 0 && !hasOpenPendingDecision(simSeats, simTurnState),
          reason: 'deadline',
          steps,
          seats: simSeats,
          turnState: simTurnState,
          events,
        }
      }
      if (simTurnState.gameOver) {
        return {
          ok: true,
          stable: true,
          reason: 'game-over',
          steps,
          seats: simSeats,
          turnState: simTurnState,
          events,
        }
      }

      const stackCount = Array.isArray(simTurnState.stack) ? simTurnState.stack.length : 0
      const pendingOpen = hasOpenPendingDecision(simSeats, simTurnState)

      if (drainStack) {
        if (stackCount === 0 && !pendingOpen) {
          return {
            ok: true,
            stable: true,
            reason: isMainPhasePriorityForSeat(simSeats, simTurnState, perspectiveSeatId)
              ? 'main-phase-priority'
              : 'stack-empty',
            steps,
            seats: simSeats,
            turnState: simTurnState,
            events,
          }
        }
      } else {
        if (
          stopAtPhaseChange
          && steps > 0
          && stackCount === 0
          && !pendingOpen
          && (simTurnState.step !== initialStep || simTurnState.turnNumber !== initialTurnNumber)
        ) {
          return {
            ok: true,
            stable: true,
            reason: 'phase-changed',
            steps,
            seats: simSeats,
            turnState: simTurnState,
            events,
          }
        }

        if (isMainPhasePriorityForSeat(simSeats, simTurnState, perspectiveSeatId) && (steps > 0 || !options.advancePastCurrentWindow)) {
          return {
            ok: true,
            stable: true,
            reason: 'main-phase-priority',
            steps,
            seats: simSeats,
            turnState: simTurnState,
            events,
          }
        }
      }

      const rawActingSeatId = findCurrentActingSeatId(simSeats, simTurnState)
      if (!Number.isSafeInteger(rawActingSeatId)) {
        return {
          ok: true,
          stable: true,
          reason: 'no-acting-seat',
          steps,
          seats: simSeats,
          turnState: simTurnState,
          events,
        }
      }

      // If another seat controls rawActingSeatId's turn, route decisions through the controller.
      const control = simTurnState.controlledPlayerTurn
      const chooserSeatId = (
        control
        && Number.isSafeInteger(control.controllerSeatId)
        && control.targetSeatId === rawActingSeatId
        && simTurnState.activeSeatId === rawActingSeatId
      )
        ? control.controllerSeatId
        : rawActingSeatId

      // Fast path during drainStack: when no choice/correction is open and stack is non-empty,
      // simply pass priority for whoever holds priority without projecting full candidate menus.
      if (
        drainStack
        && !pendingOpen
        && stackCount > 0
        && simTurnState.prioritySeatId === rawActingSeatId
        && !simTurnState.blockerCorrectionRequired
        && !simTurnState.attackerCorrectionRequired
      ) {
        const passRes = applySimulatedAction(
          simSeats,
          simTurnState,
          chooserSeatId,
          { kind: 'pass-priority', event: 'pass-priority' },
          { ...options, rng },
        )
        events.push(...passRes.events)
        if (!passRes.ok) {
          return {
            ok: false,
            error: passRes.error ?? 'Failed to pass priority while draining stack.',
            stable: false,
            reason: 'action-failed',
            steps,
            seats: simSeats,
            turnState: simTurnState,
            events,
          }
        }
        steps += 1
        continue
      }

      const stateRetryKey = `${steps}:${rawActingSeatId}:${simTurnState.step}:${stackCount}:${pendingOpen ? 1 : 0}`
      let failedActionKeys = failedKeysByStepState.get(stateRetryKey)
      if (!failedActionKeys) {
        failedActionKeys = new Set()
        failedKeysByStepState.set(stateRetryKey, failedActionKeys)
      }

      let executed = false
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const projected = projectSimulationViewForSeat(simSeats, simTurnState, chooserSeatId)
        const candidates = getCandidateActions(projected.seats, projected.turnState, chooserSeatId, {
          rng,
          failedActionKeys,
        })
        const chosen = decideSubAction
          ? decideSubAction(projected.seats, projected.turnState, chooserSeatId, candidates)
          : chooseActionV1(projected.seats, projected.turnState, chooserSeatId, candidates, {
              rng,
              failedActionKeys,
            })

        if (!chosen) break

        const stepRes = applySimulatedAction(simSeats, simTurnState, chooserSeatId, chosen, {
          ...options,
          rng,
        })
        events.push(...stepRes.events)
        if (stepRes.ok) {
          executed = true
          steps += 1
          break
        }
        if (chosen.actionKey) {
          failedActionKeys.add(chosen.actionKey)
        } else {
          break
        }
      }

      if (!executed) {
        return {
          ok: false,
          error: `No legal sub-action succeeded for seat ${chooserSeatId} at step ${simTurnState.step ?? 'null'}.`,
          stable: false,
          reason: 'stalled',
          steps,
          seats: simSeats,
          turnState: simTurnState,
          events,
        }
      }
    }

    return {
      ok: true,
      stable: (simTurnState.stack?.length ?? 0) === 0 && !hasOpenPendingDecision(simSeats, simTurnState),
      reason: 'max-steps',
      steps,
      seats: simSeats,
      turnState: simTurnState,
      events,
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      stable: false,
      reason: 'exception',
      steps: 0,
      seats: simSeats,
      turnState: simTurnState,
      events,
    }
  }
}
