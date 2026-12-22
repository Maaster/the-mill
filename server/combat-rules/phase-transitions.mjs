import { consumePlayerEffects } from '../rules-state/player-effects.mjs'
import { queueTriggeredAbilities } from '../rules-engine.mjs'
import {
  clearExtraSteps,
  dropSkippedExtraSteps,
  peekExtraStepRoute,
  takeExtraStepRoute,
} from '../engine/turn-step-scheduling.mjs'
import { TURN_STEPS } from './shared.mjs'
import {
  clearManaPools,
  clearMarkedDamage,
  skipsExtraStep,
} from './untap-and-cleanup.mjs'
import { advanceTurnWithCombat } from './turn-lifecycle.mjs'
import {
  finalizeUntapStep,
  validateDeclareAttackersStep,
} from './finalize-combat-declarations.mjs'
import { getBlockingPendingInteractionError } from '../rules-state/pending-interaction.mjs'
import { resolveNextCombatStepRoute } from './step-routing.mjs'
import { applyBeginningOfStepEffects, runDrawStepTurnBasedDraw } from './step-begin-handlers.mjs'
import {
  applyLeavingStepCleanups,
  collectEndStepAndEndOfCombatEvents,
  runCleanupStepActions,
} from './step-end-and-cleanup-handlers.mjs'

// CR 500.4 & CR 702.185a: Firebending mana lasts only until end of combat (retained solely across combat step transitions).
const COMBAT_MANA_RETENTION_STEPS = new Set([
  'declareAttackers',
  'declareBlockers',
  'firstStrikeDamage',
  'firstStrikeCombatDamage',
  'combatDamage',
  'endOfCombat',
])

export function advanceCombatStep(seats, turnState, triggerDefinitions = [], keepTappedCardIds = []) {
  const pendingBlockError = getBlockingPendingInteractionError(turnState, seats, 'advancing the turn', {
    onlyKinds: ['discover', 'wardPayment', 'rhysticCavePayment'],
  })
  if (pendingBlockError) return { ok: false, error: pendingBlockError }
  if (!turnState.rulesEnabled || !TURN_STEPS.includes(turnState.step)) {
    return { ok: false, error: 'Combat rules are not active for this turn.' }
  }
  if (turnState.endTurnCleanupPending === true) {
    turnState.step = 'endStep'
    delete turnState.endTurnCleanupPending
    clearExtraSteps(turnState)
  }
  if (turnState.gameOver) return { ok: false, error: 'The game is over.' }
  if (['combatDamage', 'firstStrikeDamage'].includes(turnState.step) && !turnState.damageResolved) {
    return { ok: false, error: 'Resolve combat damage before advancing to the next step.' }
  }
  const activeSeat = seats.find((seat) => seat.id === turnState.activeSeatId && seat.resumeToken)
  if (!activeSeat) {
    return { ok: false, error: 'The active player is no longer seated.' }
  }
  if (activeSeat.isEliminated) {
    return { ok: true, turnEnded: true, turnState: advanceTurnWithCombat(seats, turnState) }
  }

  dropSkippedExtraSteps(turnState, (step) => skipsExtraStep(seats, turnState, step))
  const extraStepRoute = peekExtraStepRoute(turnState)
  if (extraStepRoute?.resumeFrom) {
    takeExtraStepRoute(turnState)
    return advanceCombatStep(seats, { ...turnState, step: extraStepRoute.resumeFrom }, triggerDefinitions)
  }
  if (turnState.step === 'untap') {
    const untapError = finalizeUntapStep(seats, turnState, keepTappedCardIds)
    if (untapError) return untapError
  }
  if (turnState.step === 'declareAttackers' && !turnState.attackersFinalized) {
    const attackError = validateDeclareAttackersStep(seats, turnState)
    if (attackError) return attackError
  }

  const route = resolveNextCombatStepRoute(seats, turnState, extraStepRoute)
  if (route.blockerError) return route.blockerError
  if (route.skippedCombatNextState) {
    return advanceCombatStep(seats, route.skippedCombatNextState, triggerDefinitions)
  }
  const {
    nextStep,
    consumesAdditionalCombat,
    additionalMainPhasesPending,
    additionalCombatReturnToMain,
    additionalCombatAfterPostcombat,
    fastingLifeGainSeatId,
    skippedByEffect,
  } = route

  if (!nextStep) {
    clearMarkedDamage(seats, turnState)
    const nextState = advanceTurnWithCombat(seats, turnState)
    return { ok: true, turnState: nextState }
  }

  let warning
  let drewCard = false
  let drawnCount = 0
  let queuedTriggerCount = 0
  const eliminatedSeatIds = []
  let drawChoicePending = false

  if (nextStep === 'draw') {
    const drawOutcome = runDrawStepTurnBasedDraw(seats, turnState, triggerDefinitions)
    if (!drawOutcome.ok) return drawOutcome
    if (drawOutcome.earlyReturn) return drawOutcome.earlyReturn
    drawChoicePending = drawOutcome.drawChoicePending
    drewCard = drawOutcome.drewCard
    drawnCount = drawOutcome.drawnCount
    queuedTriggerCount += drawOutcome.queuedTriggerCount
  }

  clearManaPools(seats, COMBAT_MANA_RETENTION_STEPS.has(nextStep), true, turnState)

  let stateBasedActions
  if (nextStep === 'cleanup') {
    const cleanupOutcome = runCleanupStepActions(seats, turnState, triggerDefinitions, queuedTriggerCount)
    if (cleanupOutcome.earlyReturn) return cleanupOutcome.earlyReturn
    stateBasedActions = cleanupOutcome.stateBasedActions
    queuedTriggerCount = cleanupOutcome.queuedTriggerCount
  }

  const nextState = {
    ...turnState,
    step: nextStep,
    ...(consumesAdditionalCombat
      ? { additionalCombatPhasesPending: turnState.additionalCombatPhasesPending - 1 }
      : {}),
    ...(additionalMainPhasesPending > 0 || turnState.additionalMainPhasesPending !== undefined
      ? { additionalMainPhasesPending } : {}),
    ...(additionalCombatReturnToMain || turnState.additionalCombatReturnToMain !== undefined
      ? { additionalCombatReturnToMain } : {}),
    additionalCombatAfterPostcombat,
    optionalUntapCardIds: [],
    untapRestrictions: [],
    damageResolved: false,
    prioritySeatId: nextStep === 'untap' || turnState.pendingKeywordChoice
      ? null
      : turnState.activeSeatId,
    passedPrioritySeatIds: [],
  }
  if (skippedByEffect) consumePlayerEffects(nextState, skippedByEffect, turnState.activeSeatId, 1)

  applyLeavingStepCleanups(seats, turnState, nextState, nextStep)

  const stepEvents = turnState.step === 'untap'
    ? [...(turnState.pendingUntapEvents ?? [])]
    : []
  if (turnState.step === 'untap') delete nextState.pendingUntapEvents

  const beginOutcome = applyBeginningOfStepEffects({
    seats,
    turnState,
    nextState,
    nextStep,
    consumesAdditionalCombat,
    fastingLifeGainSeatId,
    stepEvents,
  })
  if (beginOutcome.errorResponse) return beginOutcome.errorResponse
  if (beginOutcome.drawChoicePending) drawChoicePending = true

  const endOutcome = collectEndStepAndEndOfCombatEvents({
    seats,
    turnState,
    nextState,
    nextStep,
    stepEvents,
    queuedTriggerCount,
    drewCard,
    drawnCount,
    stateBasedActions,
    drawChoicePending,
  })
  if (endOutcome.errorResponse) return endOutcome.errorResponse
  if (endOutcome.earlyReturn) return endOutcome.earlyReturn
  drawChoicePending = endOutcome.drawChoicePending
  drewCard = endOutcome.drewCard
  drawnCount = endOutcome.drawnCount
  stateBasedActions = endOutcome.stateBasedActions

  if (stepEvents.length > 0) {
    queuedTriggerCount += queueTriggeredAbilities(seats, nextState, stepEvents, triggerDefinitions)
  }
  return {
    ok: true,
    ...(drawChoicePending ? { pendingKeywordChoice: true } : {}),
    turnState: nextState,
    warning,
    drewCard,
    drawnCount,
    eliminatedSeatIds,
    stateBasedActions,
    queuedTriggerCount,
  }
}
