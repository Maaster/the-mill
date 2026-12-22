import { getBattlefieldTriggeredAbilities } from '../card-rules.mjs'
import {
  advanceCombatStep,
  advanceTurnWithCombat,
  getCombatStepLabel,
  passPriority,
  resolveCombatDamage,
} from '../combat-rules.mjs'
import { getRedactedFaceDownStackLabel, isFaceDownStackItem } from '../faces/face-down-identity.mjs'
import { evaluateSeatAutoPass } from '../table/priority-automation.mjs'

export function stepThroughUntap(ctx, actingSeat, keepTappedCardIds = []) {
  const { seats, log } = ctx
  const turnState = ctx.getTurnState()
  const response = advanceCombatStep(
    seats,
    turnState,
    getBattlefieldTriggeredAbilities,
    keepTappedCardIds,
  )
  if (!response.ok) return response

  ctx.clearUndoStack()
  ctx.setTurnState(response.turnState)
  const nextTurnState = ctx.getTurnState()
  for (let index = 0; index < (response.drawnCount ?? (response.drewCard ? 1 : 0)); index += 1) {
    log.recordCardMove(actingSeat, undefined, 'library', 'hand', true)
  }
  if (response.warning) log.appendGameLogEntry(response.warning, 'card')
  log.logRulesResolutionEvents(response, {
    actingSeat,
    logTurnTransition: true,
    logGameOver: true,
    includeEvents: false,
  })
  if (!nextTurnState.gameOver && nextTurnState.step) {
    log.appendGameLogEntry(
      `${log.getGameLogPlayerName(seats.find((item) => item.id === nextTurnState.activeSeatId))} advanced to ${getCombatStepLabel(nextTurnState.step)}.`,
      'card',
    )
  }
  ctx.broadcastTable()
  return { ok: true, warning: response.warning }
}

export function stepThroughCombatDamage(ctx, actingSeat = null) {
  const { seats, log } = ctx
  const turnState = ctx.getTurnState()
  const response = resolveCombatDamage(seats, turnState, getBattlefieldTriggeredAbilities)
  if (!response.ok) return response

  ctx.clearUndoStack()
  if (response.pendingKeywordChoice) {
    ctx.setTurnState({
      ...turnState,
      prioritySeatId: null,
      passedPrioritySeatIds: [],
    })
    ctx.broadcastTable()
    return { ok: true, waitingForChoice: true }
  }

  ctx.setTurnState(response.turnEnded
    ? advanceTurnWithCombat(seats, { ...turnState, damageResolved: true })
    : {
      ...turnState,
      step: response.gameOver ? null : turnState.step,
      activeSeatId: response.gameOver ? null : turnState.activeSeatId,
      damageResolved: true,
      prioritySeatId: response.gameOver ? null : turnState.activeSeatId,
      passedPrioritySeatIds: [],
      gameOver: response.gameOver,
      winnerSeatId: response.winnerSeatId,
    })
  log.logRulesResolutionEvents(response, {
    actingSeat,
    logTurnTransition: true,
    logGameOver: true,
    includeEvents: false,
  })
  ctx.broadcastTable()
  return { ok: true, combatResult: response }
}

export function createPriorityRunner({
  getCtx,
  autoPassDelayMs,
  isShuttingDown,
  getTableMeta,
}) {
  let priorityAutomationTimer = null

  function stopPriorityAutomation() {
    if (priorityAutomationTimer) {
      clearTimeout(priorityAutomationTimer)
      priorityAutomationTimer = null
    }
  }

  function applyPassPriorityForSeat(seat) {
    const ctx = getCtx()
    const { seats, log } = ctx
    if (seats.some((item) => item.pendingMadness)) {
      return { ok: false, error: 'Resolve the pending Madness choice before passing priority.' }
    }
    const prevTurnState = ctx.getTurnState()
    const prevStep = prevTurnState.step
    const prevTurnNumber = prevTurnState.turnNumber
    const prevActiveSeatId = prevTurnState.activeSeatId
    const prevPrioritySeatId = prevTurnState.prioritySeatId
    const prevStackLength = Array.isArray(prevTurnState.stack) ? prevTurnState.stack.length : 0

    const response = passPriority(seats, prevTurnState, seat.id, getBattlefieldTriggeredAbilities)
    if (!response.ok) {
      if (
        Number.isSafeInteger(response.attackerCorrectionSeatId)
        && seat.id !== response.attackerCorrectionSeatId
      ) {
        ctx.clearUndoStack()
        ctx.setTurnState({
          ...prevTurnState,
          prioritySeatId: response.attackerCorrectionSeatId,
          passedPrioritySeatIds: [],
          attackerCorrectionRequired: true,
        })
        if (response.error) log.appendGameLogEntry(response.error, 'card')
        ctx.broadcastTable()
        return {
          ok: true,
          warning: response.error,
          attackerCorrectionRequired: true,
        }
      }
      return response
    }

    const nextTurnState = response.turnState
    ctx.setTurnState(nextTurnState)
    const drawnCount = response.drawnCount ?? (response.drewCard ? 1 : 0)
    for (let index = 0; index < drawnCount; index += 1) {
      log.recordCardMove(seat, undefined, 'library', 'hand', true)
    }
    if (response.warning) log.appendGameLogEntry(response.warning, 'card')
    const { eliminatedSeatIds } = log.logRulesResolutionEvents(response, {
      actingSeat: seat,
      logStackResolution: Boolean(response.stackObject),
      logTurnTransition: Boolean(response.stackObject),
      logGameOver: true,
      includeEvents: Boolean(response.stackObject),
    })
    if (!nextTurnState.gameOver && !response.stackObject && !response.pendingKeywordChoice
      && nextTurnState.step && !response.blockerCorrectionRequired) {
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seats.find((item) => item.id === nextTurnState.activeSeatId))} advanced to ${getCombatStepLabel(nextTurnState.step)}.`,
        'card',
      )
    }

    const drewAnyCard = drawnCount > 0
      || (Array.isArray(response.events) && response.events.some((ev) => ev?.type === 'card-drawn'))
    const nextStackLength = Array.isArray(nextTurnState.stack) ? nextTurnState.stack.length : 0
    const stackChanged = Boolean(response.stackObject)
      || (response.queuedTriggerCount ?? 0) > 0
      || nextStackLength !== prevStackLength
    const stepOrTurnChanged = nextTurnState.step !== prevStep
      || nextTurnState.turnNumber !== prevTurnNumber
      || nextTurnState.activeSeatId !== prevActiveSeatId
      || Boolean(response.turnEnded)
    const priorityPassedAway = nextTurnState.prioritySeatId !== prevPrioritySeatId
      || nextTurnState.prioritySeatId !== seat.id

    if (
      priorityPassedAway
      || stepOrTurnChanged
      || drewAnyCard
      || stackChanged
      || nextTurnState.gameOver === true
    ) {
      ctx.clearUndoStack()
    }

    ctx.broadcastTable()
    return {
      ok: true,
      warning: response.warning,
      eliminatedSeatIds,
      queuedTriggerCount: response.queuedTriggerCount ?? 0,
      ...(response.waitingForChoice || response.pendingKeywordChoice ? { waitingForChoice: true } : {}),
      ...(response.stackObject ? {
        stackResolution: {
          label: isFaceDownStackItem(response.stackObject) && response.stackObject.controllerSeatId !== seat.id
            ? getRedactedFaceDownStackLabel(response.stackObject)
            : response.stackObject.label,
          queuedTriggerCount: response.queuedTriggerCount ?? 0,
          events: (response.events ?? []).map((event) => ({ type: event.type })),
        },
      } : {}),
    }
  }

  function findAutomationActingSeat(seats, turnState) {
    if (!turnState?.rulesEnabled || turnState.gameOver) return null
    const isUnresolvedCombatDamage = (turnState.step === 'firstStrikeDamage' || turnState.step === 'combatDamage')
      && !turnState.damageResolved
    const actingSeatId = turnState.step === 'untap' || isUnresolvedCombatDamage
      ? turnState.activeSeatId
      : turnState.prioritySeatId
    if (!Number.isSafeInteger(actingSeatId)) return null
    const actingSeat = seats.find((seat) => seat.id === actingSeatId)
    if (!actingSeat || !actingSeat.resumeToken || actingSeat.isEliminated || actingSeat.isAi === true) return null
    if (!actingSeat.ownerSocketId) return null
    if (!actingSeat.priorityPassTarget && actingSeat.autoPassEnabled !== true) return null
    return actingSeat
  }

  function runPriorityAutomationStep() {
    const ctx = getCtx()
    const turnState = ctx.getTurnState()
    const actingSeat = findAutomationActingSeat(ctx.seats, turnState)
    if (!actingSeat) return

    const serialized = ctx.serializeSeats(actingSeat.ownerSocketId)
    const verdict = evaluateSeatAutoPass(serialized, turnState, actingSeat)
    if (verdict.clearPassTarget && actingSeat.priorityPassTarget) {
      actingSeat.priorityPassTarget = null
      if (!verdict.shouldPass) {
        ctx.broadcastTable()
        return
      }
    }
    if (!verdict.shouldPass) return

    if (verdict.viaUntap) {
      const stepped = stepThroughUntap(ctx, actingSeat, [])
      if (!stepped.ok) {
        actingSeat.priorityPassTarget = null
        ctx.broadcastTable()
      }
      return
    }

    if (verdict.viaCombatDamage) {
      const resolved = stepThroughCombatDamage(ctx, actingSeat)
      if (!resolved.ok) {
        actingSeat.priorityPassTarget = null
        ctx.broadcastTable()
      }
      return
    }

    const passed = applyPassPriorityForSeat(actingSeat)
    if (!passed.ok) {
      actingSeat.priorityPassTarget = null
      ctx.broadcastTable()
    }
  }

  function schedulePriorityAutomation() {
    stopPriorityAutomation()
    if (isShuttingDown()) return
    const status = getTableMeta()?.status
    if (status && status !== 'active') return
    const ctx = getCtx()
    const turnState = ctx.getTurnState()
    if (!turnState?.rulesEnabled || turnState.gameOver
      || turnState.mulliganWindowOpen === true
      || turnState.pregameWindow) {
      return
    }
    const actingSeat = findAutomationActingSeat(ctx.seats, turnState)
    if (!actingSeat) return

    priorityAutomationTimer = setTimeout(() => {
      priorityAutomationTimer = null
      try {
        runPriorityAutomationStep()
      } catch (error) {
        console.error('Priority automation error:', error)
      }
    }, autoPassDelayMs)
  }

  return {
    applyPassPriorityForSeat,
    schedulePriorityAutomation,
    stopPriorityAutomation,
  }
}
