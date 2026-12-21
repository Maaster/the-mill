import { getLandRulesDefinition, withDerivationCache } from '../rules-characteristics.mjs'
import { someDefenderAllowsAttack } from './defender-conditions.mjs'
import { attackerFinalizationError, canProbeAttackAnyOpponent } from '../engine/combat-restrictions.mjs'
import { creatureCombatPayment } from './payments.mjs'
import { landHasRule } from '../engine/card-definition.mjs'
import { CANT_ATTACK_ALONE, CAN_ONLY_ATTACK_ALONE } from './block-requirements.mjs'
import { queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../rules-engine.mjs'
import {
  TURN_STEPS,
  findUnderblockedMenace,
  findUnderblockedSubtypeRequirement,
  getAttackers,
  getCharacteristics,
  getMenaceAttackerIds,
  getPower,
  hasKeyword,
  isCreatureWithEffects,
  validateCombatKeywordValues,
} from './shared.mjs'
import { beginMaximumHandSizeChoice } from './untap-and-cleanup.mjs'
import { advanceTurnWithCombat } from './turn-lifecycle.mjs'
import { attackAloneError, declareAttacker, directedAttackError } from './declare-attackers.mjs'
import { blockingRequirementError } from './declare-blockers.mjs'
import { validateDeclareAttackersStep } from './finalize-combat-declarations.mjs'
import { getCombatTriggerEvents } from './combat-triggers.mjs'
import { advanceCombatStep } from './phase-transitions.mjs'
import { getBlockingPendingInteractionError } from '../rules-state/pending-interaction.mjs'

// PRE45: the answer to a pending choice, as the server applies it. Most answers finish what was resolving, and then the rules
// say who has priority: the answering player keeps the chance to act. Only a choice that stands between two steps of a round of
// passes (the cleanup discard, a copy's targets) goes on with that player's pass. Before, every answer also passed priority.
export function answerKeywordChoice(seats, turnState, actorSeatId, choice, triggerDefinitions = [], getLocalLandCardName) {
  const answered = resolvePendingKeywordChoice(seats, turnState, actorSeatId, choice, triggerDefinitions, getLocalLandCardName)
  if (!answered.ok) return answered
  const state = answered.turnState ?? turnState
  const { continuePriority, ...response } = { ...answered, turnState: state }
  if (continuePriority === true && !state.pendingKeywordChoice && !seats.some((seat) => seat.pendingMadness)) {
    const passed = passPriority(seats, state, actorSeatId, triggerDefinitions)
    if (!passed.ok) return passed
    return { ...passed, ...(response.cleanupDiscardedCards ? { cleanupDiscardedCards: response.cleanupDiscardedCards } : {}),
      events: [...(response.events ?? []), ...(passed.events ?? [])] }
  }
  if (response.stateBasedActions?.eliminatedSeatIds?.includes(state.activeSeatId) && !response.stateBasedActions.gameOver) {
    response.turnState = advanceTurnWithCombat(seats, state)
    response.turnEnded = true
  }
  return response
}

function validateUnfinalizedAttackers(seats, priorityState) {
  return withDerivationCache(seats, priorityState, () => validateUnfinalizedAttackersUncached(seats, priorityState))
}

function validateUnfinalizedAttackersUncached(seats, priorityState) {
  const declaredAttackerIds = new Set(getAttackers(priorityState).map((attack) => attack.cardId))
  // CW2: "can't attack alone" / "can only attack alone" (506.5).
  const alone = attackAloneError(seats, priorityState)
  if (alone) return alone
  const directed = directedAttackError(seats, priorityState)
  if (directed) return directed
  const a9AttackerFinal = attackerFinalizationError(seats, priorityState, declareAttacker)
  if (a9AttackerFinal) return a9AttackerFinal
  const forcedAttacker = seats
    .filter((seat) => seat.id === priorityState.activeSeatId && !seat.isEliminated)
    .flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({ seat, card })))
    .find(({ seat, card }) => {
      const characteristics = getCharacteristics(card, seats, priorityState)
      const requiredByStaticAbility = characteristics.mustAttack === true
      if (card.mustAttackTurnNumber !== priorityState.turnNumber
        && card.mustAttackCombat !== true
        && !requiredByStaticAbility
        || declaredAttackerIds.has(card.id)
        || characteristics.cantAttack === true
        // CW2: attacking would break its "alone" restriction (506.5).
        || declaredAttackerIds.size === 0 && hasKeyword(card, CANT_ATTACK_ALONE, seats, priorityState)
        || declaredAttackerIds.size > 0 && hasKeyword(card, CAN_ONLY_ATTACK_ALONE, seats, priorityState)
        // SC6: no defending player it could attack.
        || !someDefenderAllowsAttack(seats, priorityState, characteristics, seat.id)
        // MY4: a cost to attack is never required to be paid (508.1d).
        || creatureCombatPayment(seats, priorityState, characteristics, 'attack') > 0
        || !isCreatureWithEffects(card, seats, priorityState)
        || getPower(card, seats, priorityState) === null
        || (card.rotation ?? 0) !== 0
        || hasKeyword(card, 'Defender', seats, priorityState)
        || card.cantAttackThisTurn === true
        || typeof card.prohibitAttackAndBlockWhileSourceCardId === 'string'
        || card.enteredTurnNumber === priorityState.turnNumber
          && !hasKeyword(card, 'Haste', seats, priorityState)
        || seat.battlefieldCards.some((permanent) =>
          landHasRule(getLandRulesDefinition(permanent), 'prohibitsControllerCreaturesAttacking'))) {
        return false
      }
      const hallsOfMistActive = seats.some((owner) =>
        (owner.battlefieldCards ?? []).some((permanent) =>
          landHasRule(getLandRulesDefinition(permanent), 'preventsAttackIfAttackedLastTurn')))
      return !(hallsOfMistActive
        && card.hallsMistAttackedLastTurn === true
        && card.hallsMistAttackedControllerSeatId === seat.id)
        // RV42: "if able" (508.1d): some attack it could be declared for is legal.
        && canProbeAttackAnyOpponent(seats, priorityState, seat.id, card.id, declareAttacker)
    })
  if (forcedAttacker) {
    return {
      ok: false,
      error: `${forcedAttacker.card.name ?? 'That creature'} must attack this turn if able.`,
    }
  }
  const stepValidationError = validateDeclareAttackersStep(seats, priorityState)
  if (stepValidationError) return stepValidationError
  const keywordValueError = validateCombatKeywordValues(seats, priorityState)
  if (keywordValueError) return { ok: false, error: keywordValueError }
  return null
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
    .sort((first, second) => first.id - second.id)
  if (!activePlayers.some((seat) => seat.id === actorSeatId)) {
    return { ok: false, error: 'Only a player still in the game can pass priority.' }
  }
  if (priorityState.prioritySeatId !== actorSeatId) {
    return { ok: false, error: 'It is not your turn to pass priority.' }
  }

  // Prevent the active player from passing priority out of attacker declarations with an illegal attacker set
  // (so priority never strands on an opponent who cannot declare attackers for the active player).
  if (
    priorityState.step === 'declareAttackers'
    && !priorityState.attackersFinalized
    && (priorityState.stack ?? []).length === 0
    && actorSeatId === priorityState.activeSeatId
  ) {
    const atkErr = validateUnfinalizedAttackers(seats, priorityState)
    if (atkErr) return atkErr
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
      if (atkErr) {
        if (actorSeatId !== priorityState.activeSeatId) {
          return {
            ok: true,
            warning: atkErr.error,
            turnState: {
              ...priorityState,
              prioritySeatId: priorityState.activeSeatId,
              passedPrioritySeatIds: [],
            },
          }
        }
        return atkErr
      }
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
      && !findUnderblockedMenace(seats, priorityState)
      && !findUnderblockedSubtypeRequirement(seats, priorityState)
      // CW1, CW2: left to advanceCombatStep, which reports them for correction.
      && !blockingRequirementError(seats, priorityState)) {
      const stepValidationError = validateDeclareAttackersStep(seats, priorityState)
  if (stepValidationError) return stepValidationError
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
