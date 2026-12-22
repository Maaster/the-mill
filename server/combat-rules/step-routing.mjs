import { findOptionalSkipDrawStepSources } from '../engine/domains/zone-and-target-rules.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { consumePlayerEffects, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { hasPendingPostSecondMainCombat } from '../engine/domains/combat-runtime.mjs'
import { cardHasRule, getPlayerStatics } from '../card-rules.mjs'
import { skipsAllCombatPhases, takeExtraStepRoute } from '../engine/turn-step-scheduling.mjs'
import { TURN_STEPS, hasFirstStrikeCombatant } from './shared.mjs'
import { validateDeclareBlockersStep } from './finalize-combat-declarations.mjs'

export function resolveNextCombatStepRoute(seats, turnState, extraStepRoute) {
  const currentIndex = TURN_STEPS.indexOf(turnState.step)
  let nextStep = TURN_STEPS[currentIndex + 1]
  let consumesAdditionalCombat = false
  let additionalMainPhasesPending = Number.isSafeInteger(turnState.additionalMainPhasesPending)
    ? Math.max(0, turnState.additionalMainPhasesPending) : 0
  let additionalCombatReturnToMain = turnState.additionalCombatReturnToMain === true
  let additionalCombatAfterPostcombat = turnState.additionalCombatAfterPostcombat === true
  if (turnState.step === 'endOfCombat' && (turnState.additionalCombatPhasesPending ?? 0) > 0 && additionalMainPhasesPending > 0
    && !hasPendingPostSecondMainCombat(turnState)) {
    nextStep = 'postcombatMain'
    additionalMainPhasesPending -= 1
    additionalCombatReturnToMain = true
    additionalCombatAfterPostcombat = false
  } else if ((turnState.step === 'endOfCombat' && !hasPendingPostSecondMainCombat(turnState) || turnState.step === 'postcombatMain')
    && (turnState.additionalCombatPhasesPending ?? 0) > 0) {
    nextStep = 'beginningOfCombat'
    consumesAdditionalCombat = true
    if (turnState.step === 'postcombatMain') {
      if (additionalCombatReturnToMain) {
        additionalCombatReturnToMain = false
        additionalCombatAfterPostcombat = false
      } else if (additionalMainPhasesPending > 0) {
        additionalMainPhasesPending -= 1
        additionalCombatAfterPostcombat = false
      } else {
        additionalCombatAfterPostcombat = true
      }
    }
  } else if (turnState.step === 'endOfCombat' && additionalCombatAfterPostcombat) {
    nextStep = 'endStep'
    additionalCombatAfterPostcombat = false
  }
  if (turnState.step === 'declareBlockers') {
    if (!turnState.blockersFinalized) {
      const blockerError = validateDeclareBlockersStep(seats, turnState)
      if (blockerError) return { blockerError }
    }
    nextStep = hasFirstStrikeCombatant(seats, turnState) ? 'firstStrikeDamage' : 'combatDamage'
  } else if (turnState.step === 'firstStrikeDamage') {
    nextStep = 'combatDamage'
  }
  if (extraStepRoute?.step) {
    takeExtraStepRoute(turnState)
    nextStep = extraStepRoute.step
    consumesAdditionalCombat = false
    additionalMainPhasesPending = Number.isSafeInteger(turnState.additionalMainPhasesPending) ? Math.max(0, turnState.additionalMainPhasesPending) : 0
    additionalCombatReturnToMain = turnState.additionalCombatReturnToMain === true
    additionalCombatAfterPostcombat = turnState.additionalCombatAfterPostcombat === true
  }
  if (nextStep === 'upkeep'
    && seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) =>
      cardHasRule(permanent, 'skipsUpkeepStepsForAllPlayers') === true))) {
    nextStep = 'draw'
  }
  if (nextStep === 'upkeep' && Number.isSafeInteger(turnState.activeSeatId)
    && getPlayerStatics(seats, turnState, turnState.activeSeatId).skipUpkeepStep) {
    nextStep = 'draw'
  }
  if (nextStep === 'draw' && Number.isSafeInteger(turnState.activeSeatId)
    && getPlayerStatics(seats, turnState, turnState.activeSeatId).skipDrawStep) {
    nextStep = 'precombatMain'
  }
  let fastingLifeGainSeatId = null
  if (nextStep === 'draw' && Number.isSafeInteger(turnState.activeSeatId)) {
    const activeSeatForFasting = seats.find((s) => s.id === turnState.activeSeatId && !s.isEliminated)
    const fastingSources = findOptionalSkipDrawStepSources(seats, turnState, turnState.activeSeatId, cardHasRule, hasLostAllAbilities)
    if (activeSeatForFasting && fastingSources.length > 0 && activeSeatForFasting.skipNextDrawStepForFasting === true) {
      delete activeSeatForFasting.skipNextDrawStepForFasting
      nextStep = 'precombatMain'
      fastingLifeGainSeatId = activeSeatForFasting.id
    }
  }
  let skippedByEffect = null
  const afterSkippedCombat = () => ({
    ...turnState,
    step: 'endOfCombat',
    additionalMainPhasesPending,
    additionalCombatReturnToMain,
    additionalCombatAfterPostcombat,
    ...(consumesAdditionalCombat ? { additionalCombatPhasesPending: turnState.additionalCombatPhasesPending - 1 } : {}),
  })
  if (nextStep === 'draw' && Number.isSafeInteger(turnState.activeSeatId)
    && hasPlayerEffect(turnState, 'skipAllDrawStepsThisTurn', turnState.activeSeatId)) {
    nextStep = 'precombatMain'
  }
  if (nextStep === 'draw' && Number.isSafeInteger(turnState.activeSeatId)
    && hasPlayerEffect(turnState, 'skipNextDrawStep', turnState.activeSeatId)) {
    nextStep = 'precombatMain'
    skippedByEffect = 'skipNextDrawStep'
  }
  if (nextStep === 'precombatMain' && Number.isSafeInteger(turnState.activeSeatId)
    && hasPlayerEffect(turnState, 'skipAllMainPhasesThisTurn', turnState.activeSeatId)) {
    nextStep = 'beginningOfCombat'
  } else if (nextStep === 'postcombatMain' && Number.isSafeInteger(turnState.activeSeatId)
    && hasPlayerEffect(turnState, 'skipAllMainPhasesThisTurn', turnState.activeSeatId)) {
    nextStep = 'endStep'
  }
  if (nextStep === 'beginningOfCombat' && Number.isSafeInteger(turnState.activeSeatId)
    && (hasPlayerEffect(turnState, 'skipNextCombatPhase', turnState.activeSeatId)
      || hasPlayerEffect(turnState, 'skipAllCombatPhasesThisTurn', turnState.activeSeatId))) {
    if (hasPlayerEffect(turnState, 'skipNextCombatPhase', turnState.activeSeatId)) {
      consumePlayerEffects(turnState, 'skipNextCombatPhase', turnState.activeSeatId, 1)
    }
    return { skippedCombatNextState: afterSkippedCombat() }
  }
  if (nextStep === 'beginningOfCombat' && Number.isSafeInteger(turnState.activeSeatId)
    && skipsAllCombatPhases(turnState, turnState.activeSeatId)) {
    return { skippedCombatNextState: afterSkippedCombat() }
  }
  if (nextStep === 'beginningOfCombat' && Number.isSafeInteger(turnState.activeSeatId)
    && Array.isArray(turnState.pendingPlayerControlEffects)) {
    const combatIndex = turnState.pendingPlayerControlEffects.findIndex((effect) =>
      effect?.phase === 'combat' && effect.targetSeatId === turnState.activeSeatId)
    if (combatIndex >= 0) {
      const [combatControl] = turnState.pendingPlayerControlEffects.splice(combatIndex, 1)
      turnState.controlledPlayerTurn = {
        controllerSeatId: combatControl.controllerSeatId,
        targetSeatId: combatControl.targetSeatId,
        combatOnly: true,
      }
    }
  } else if ((nextStep === 'postcombatMain' || nextStep === 'endStep' || nextStep === 'cleanup')
    && turnState.controlledPlayerTurn?.combatOnly === true) {
    turnState.controlledPlayerTurn = null
  }
  return {
    nextStep,
    consumesAdditionalCombat,
    additionalMainPhasesPending,
    additionalCombatReturnToMain,
    additionalCombatAfterPostcombat,
    fastingLifeGainSeatId,
    skippedByEffect,
  }
}
