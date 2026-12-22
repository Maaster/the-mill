import { withDerivationCache } from '../rules-characteristics.mjs'
import { queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../rules-engine.mjs'
import {
  TURN_STEPS,
  getMenaceAttackerIds,
  validateCombatKeywordValues,
} from './shared.mjs'
import { beginMaximumHandSizeChoice } from './untap-and-cleanup.mjs'
import { advanceTurnWithCombat } from './turn-lifecycle.mjs'
import { validateDeclareAttackersStep, validateDeclareBlockersStep } from './finalize-combat-declarations.mjs'
import { getCombatTriggerEvents } from './combat-triggers.mjs'
import { advanceCombatStep } from './phase-transitions.mjs'
import { getBlockingPendingInteractionError } from '../rules-state/pending-interaction.mjs'

export function answerKeywordChoice(seats, turnState, actorSeatId, choice, triggerDefinitions = [], getLocalLandCardName) {
  const answered = resolvePendingKeywordChoice(seats, turnState, actorSeatId, choice, triggerDefinitions, getLocalLandCardName)
  if (!answered.ok) return answered
  const state = answered.turnState ?? turnState
  const { continuePriority, ...response } = { ...answered, turnState: state }
  if (continuePriority === true && !state.pendingKeywordChoice && !seats.some((seat) => seat.pendingMadness)) {
    const passed = passPriority(seats, state, actorSeatId, triggerDefinitions)
    if (!passed.ok) return passed
    return {
      ...passed,
      ...(response.cleanupDiscardedCards ? { cleanupDiscardedCards: response.cleanupDiscardedCards } : {}),
      events: [...(response.events ?? []), ...(passed.events ?? [])],
    }
  }
  if (response.stateBasedActions?.eliminatedSeatIds?.includes(state.activeSeatId) && !response.stateBasedActions.gameOver) {
    response.turnState = advanceTurnWithCombat(seats, state)
    response.turnEnded = true
  }
  return response
}

function validateUnfinalizedAttackers(seats, priorityState) {
  return withDerivationCache(seats, priorityState, () => {
    const stepValidationError = validateDeclareAttackersStep(seats, priorityState)
    if (stepValidationError) return stepValidationError
    const keywordValueError = validateCombatKeywordValues(seats, priorityState)
    if (keywordValueError) return { ok: false, error: keywordValueError }
    return null
  })
}

export function passPriority(seats, turnState, actorSeatId, triggerDefinitions = []) {
  const pendingBlockError = getBlockingPendingInteractionError(turnState, seats, 'passing priority', {
    onlyKeywordCascade: true,
    onlyRulesInspection: true,
  })
  if (pendingBlockError) return { ok: false, error: pendingBlockError }
  if (!turnState.rulesEnabled || turnState.gameOver || !TURN_STEPS.includes(turnState.step)) {
    return { ok: false, error: 'Priority is not available right now.' }
  }
  if (turnState.gemstoneCavernsOpeningWindowOpen === true
    && actorSeatId === turnState.activeSeatId) {
    turnState.gemstoneCavernsOpeningWindowOpen = false
  }
  if (turnState.step === 'untap') {
    if (actorSeatId !== turnState.activeSeatId) return { ok: false, error: 'Only the active player can begin their turn.' }
    return advanceCombatStep(seats, turnState, triggerDefinitions)
  }
  if (['combatDamage', 'firstStrikeDamage'].includes(turnState.step) && !turnState.damageResolved) {
    return { ok: false, error: 'Resolve combat damage before passing priority.' }
  }

  const priorityState = turnState.step === 'declareBlockers' && !Array.isArray(turnState.menaceAttackerIds)
    ? { ...turnState, menaceAttackerIds: getMenaceAttackerIds(seats, turnState) }
    : turnState
  const activePlayers = seats
    .filter((seat) => seat.resumeToken && !seat.isEliminated)
    .sort((first, second) => (priorityState.turnOrderReversed === true ? second.id - first.id : first.id - second.id))
  if (!activePlayers.some((seat) => seat.id === actorSeatId)) {
    return { ok: false, error: 'Only a player still in the game can pass priority.' }
  }
  if (priorityState.prioritySeatId !== actorSeatId) {
    return { ok: false, error: 'It is not your turn to pass priority.' }
  }

  const passed = [...new Set([...(priorityState.passedPrioritySeatIds ?? []), actorSeatId])]
    .filter((seatId) => activePlayers.some((seat) => seat.id === seatId))
  if (passed.length === activePlayers.length) {
    if ((priorityState.stack ?? []).length > 0) {
      const response = resolveTopOfStack(seats, priorityState, triggerDefinitions)
      if (!response.ok) return response
      if (response.pendingKeywordChoice
        || response.waitingForChoice
        || response.pendingLibrarySearch
        || response.pendingReplacementOrder
        || Number.isSafeInteger(response.turnState?.pendingInspectionSeatId)) return response
      if (response.stateBasedActions?.eliminatedSeatIds?.includes(turnState.activeSeatId)
        && !response.stateBasedActions.gameOver) {
        response.turnState = advanceTurnWithCombat(seats, priorityState)
        response.turnEnded = true
      }
      return response
    }
    if (priorityState.step === 'declareAttackers' && !priorityState.attackersFinalized) {
      const atkErr = validateUnfinalizedAttackers(seats, priorityState)
      if (atkErr) return { ...atkErr, attackerCorrectionSeatId: priorityState.activeSeatId }
      const events = getCombatTriggerEvents(seats, priorityState)
      const queuedTriggerCount = events.length > 0
        ? queueTriggeredAbilities(seats, priorityState, events, triggerDefinitions)
        : 0
      if (queuedTriggerCount > 0) {
        return {
          ok: true,
          turnState: {
            ...priorityState,
            attackersFinalized: true,
            prioritySeatId: priorityState.activeSeatId,
            passedPrioritySeatIds: [],
          },
          queuedTriggerCount,
        }
      }
    }
    if (priorityState.step === 'declareBlockers'
      && !priorityState.blockersFinalized
      && !validateDeclareBlockersStep(seats, priorityState)) {
      const keywordValueError = validateCombatKeywordValues(seats, priorityState)
      if (keywordValueError) return { ok: false, error: keywordValueError }
      const events = getCombatTriggerEvents(seats, priorityState)
      const unblockedAttackerSeatIdsThisTurn = priorityState.unblockedAttackerSeatIdsThisTurn ??= []
      for (const event of events) {
        if (event.type === 'attacker-unblocked'
          && Number.isSafeInteger(event.seatId)
          && !unblockedAttackerSeatIdsThisTurn.includes(event.seatId)) {
          unblockedAttackerSeatIdsThisTurn.push(event.seatId)
        }
      }
      const queuedTriggerCount = events.length > 0
        ? queueTriggeredAbilities(seats, priorityState, events, triggerDefinitions)
        : 0
      if (queuedTriggerCount > 0) {
        return {
          ok: true,
          turnState: {
            ...priorityState,
            blockersFinalized: true,
            prioritySeatId: priorityState.activeSeatId,
            passedPrioritySeatIds: [],
          },
          queuedTriggerCount,
        }
      }
    }
    if (priorityState.step === 'cleanup'
      && beginMaximumHandSizeChoice(seats, priorityState)) {
      return { ok: true, turnState: priorityState }
    }
    const response = advanceCombatStep(seats, priorityState, triggerDefinitions)
    if (!response.ok && Number.isSafeInteger(response.blockerCorrectionSeatId)) {
      return {
        ok: true,
        turnState: {
          ...priorityState,
          prioritySeatId: response.blockerCorrectionSeatId,
          passedPrioritySeatIds: [],
          blockerCorrectionRequired: true,
        },
        warning: response.error,
        blockerCorrectionRequired: true,
      }
    }
    if (!response.ok) return response
    return { ...response, passedPrioritySeatIds: passed }
  }

  const currentIndex = activePlayers.findIndex((seat) => seat.id === actorSeatId)
  const nextPlayer = Array.from({ length: activePlayers.length }, (_, offset) => activePlayers[(currentIndex + offset + 1) % activePlayers.length])
    .find((seat) => !passed.includes(seat.id))
  return {
    ok: true,
    turnState: {
      ...priorityState,
      prioritySeatId: nextPlayer.id,
      passedPrioritySeatIds: passed,
    },
  }
}
