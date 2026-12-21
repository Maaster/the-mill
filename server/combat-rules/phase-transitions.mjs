import { endNextUpkeepEffects, expireWhileTappedCopies } from '../engine/duration-cleanups.mjs'
import { activateScheduledNextTurnRestrictions, endUntilYourNextUpkeepEffects } from '../engine/domains/mana-rules.mjs'
import {
  expireFirestormPhoenixLocksOnTurnStart,
  findOptionalSkipDrawStepSources,
} from '../engine/domains/zone-and-target-rules.mjs'
import { expireTextChangeEffects } from '../engine/domains/layers-and-text.mjs'
import {
  clearLastCombatAttackedOnUnattacked,
  clearPutIntoGraveyardThisCombat,
  recordLastCombatAttackedOpponent,
} from '../engine/domains/choices-and-players.mjs'
import { endTemporaryControl, exileIfDefaultControllerLeftGame } from '../rules-state/control-effects.mjs'
import { isAttractionCard } from '../engine/attractions.mjs'
import { performRollToVisitAttractions } from '../engine/ops/attractions.mjs'
import { isContraptionCard, performCrankUpkeep } from '../engine/contraptions.mjs'
import {
  getLandRulesDefinition,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'
import { attackedThisTurn } from '../../shared/attacked-key.ts'
import { applyDayNightToPermanents } from '../faces/transform.mjs'
import { expireCopyLayers } from '../card-rules/card-copy.mjs'
import { paradigmCastProgram } from '../engine/common-programs.mjs'
import { clearCombatScopedEffects } from '../engine/combat-restrictions.mjs'
import { consumePlayerEffects, endCombatPlayerEffects, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { noteP65fCombatEnded, noteP65fUpkeepBegan } from '../engine/domains/combat-and-damage-shields.mjs'
import {
  clearActiveCombatAttackerFilter,
  clearChaosDragonCantAttack,
  consumeQueuedExtraCombatAttackerFilter,
} from '../engine/domains/combat-statics.mjs'
import {
  clearActiveExtraCombatSpec,
  hasPendingPostSecondMainCombat,
  popNextExtraCombatSpec,
  recordCouldAttackThisTurn,
} from '../engine/domains/combat-runtime.mjs'
import { clearCamouflageThisTurn } from '../engine/domains/zone-statics-and-locks.mjs'
import {
  END_OF_COMBAT_STEP_EVENT,
  startDrawProgramReplacement,
  startDrawReplacement,
  startDrawReplacementOrder,
  startLifeGainReplacementOrder,
} from '../engine/index.mjs'
import { moveCardToHand } from '../table/card-movement.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { resolveRadCounters } from '../rules-state/rules-mill.mjs'
import {
  cardHasRule,
  getCardSpellDefinition,
  getCardTriggers,
  getCopiedTriggers,
  getPlayerStatics,
  grantedAbilitiesOf,
} from '../card-rules.mjs'
import { landHasRule, normalizeTrigger } from '../engine/card-definition.mjs'
import {
  deriveCardCharacteristics,
  expireEndOfTurnEffects,
  performDrawEvent,
  performStateBasedActions,
  putObjectOnStack,
  queueTriggeredAbilities,
} from '../rules-engine.mjs'
import {
  changeLifeTotalForRules,
  exilePermanentForRules,
  sacrificePermanentForRules,
} from '../rules-state.mjs'
import {
  clearExtraSteps,
  dropSkippedExtraSteps,
  noteStepBegan,
  peekExtraStepRoute,
  skipsAllCombatPhases,
  takeExtraStepRoute,
} from '../engine/turn-step-scheduling.mjs'
import {
  CAN_ATTACK_WITH_DEFENDER,
  TURN_STEPS,
  blockRequirementsForTurn,
  findBattlefieldCard,
  getAttackers,
  getCharacteristics,
  hasFirstStrikeCombatant,
  hasKeyword,
} from './shared.mjs'
import {
  beginMaximumHandSizeChoice,
  clearManaPools,
  clearMarkedDamage,
  expireEndStepPlayPermissions,
  skipsExtraStep,
  untapSeat,
} from './untap-and-cleanup.mjs'
import { advanceTurnWithCombat } from './turn-lifecycle.mjs'
import {
  finalizeUntapStep,
  validateDeclareAttackersStep,
  validateDeclareBlockersStep,
} from './finalize-combat-declarations.mjs'
import { getBlockingPendingInteractionError } from '../rules-state/pending-interaction.mjs'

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
    // RV44 (724.1): the rest of the turn is skipped, additional steps too.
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
  // B23: additional steps (engine/b23-control-turns.mjs): after the last one, the turn goes on as if the step they followed had ended.
  // RV44 (500.11, 614.10): an additional step that is skipped just doesn't happen; the next one waiting comes, or the turn goes on.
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

  const currentIndex = TURN_STEPS.indexOf(turnState.step)
  let nextStep = TURN_STEPS[currentIndex + 1]
  let consumesAdditionalCombat = false
  let additionalMainPhasesPending = Number.isSafeInteger(turnState.additionalMainPhasesPending)
    ? Math.max(0, turnState.additionalMainPhasesPending) : 0
  let additionalCombatReturnToMain = turnState.additionalCombatReturnToMain === true
  // 500.8: an additional combat phase is created after the phase the effect names. One added during the
  // postcombat main phase follows it directly (no main phase is added unless additionalMainPhasesPending > 0), then the turn goes on to the end step.
  let additionalCombatAfterPostcombat = turnState.additionalCombatAfterPostcombat === true
  if (turnState.step === 'endOfCombat' && (turnState.additionalCombatPhasesPending ?? 0) > 0 && additionalMainPhasesPending > 0
    && !hasPendingPostSecondMainCombat(turnState)) {
    // Extra combat created with an additional main phase during precombatMain: go to the additional main phase first, then the remaining combat returns to postcombatMain.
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
      if (blockerError) return blockerError
    }
    nextStep = hasFirstStrikeCombatant(seats, turnState) ? 'firstStrikeDamage' : 'combatDamage'
  } else if (turnState.step === 'firstStrikeDamage') {
    nextStep = 'combatDamage'
  }
  if (extraStepRoute?.step) {
    // B23: the next additional step comes first; the turn's own next step (and its phase bookkeeping) waits until they are done.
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
  // V9A: "Skip your upkeep step" (500.11): the step doesn't happen.
  if (nextStep === 'upkeep' && Number.isSafeInteger(turnState.activeSeatId)
    && getPlayerStatics(seats, turnState, turnState.activeSeatId).skipUpkeepStep) {
    nextStep = 'draw'
  }
  // RL3: "Skip your draw step" (500.11): the step doesn't happen.
  if (nextStep === 'draw' && Number.isSafeInteger(turnState.activeSeatId)
    && getPlayerStatics(seats, turnState, turnState.activeSeatId).skipDrawStep) {
    nextStep = 'precombatMain'
  }
  // P6.4E: Fasting — optional skip draw step replacement ("If you would begin your draw step, you may skip that step instead. If you do, you gain 2 life.")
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
  // MZ5: "skips their next draw step / next combat phase" (614.10): that step
  // or phase doesn't happen, and the effect is used up (on the next state, below).
  let skippedByEffect = null
  const afterSkippedCombat = () => ({ ...turnState, step: 'endOfCombat', additionalMainPhasesPending, additionalCombatReturnToMain, additionalCombatAfterPostcombat,
    ...(consumesAdditionalCombat ? { additionalCombatPhasesPending: turnState.additionalCombatPhasesPending - 1 } : {}) })
  if (nextStep === 'draw' && Number.isSafeInteger(turnState.activeSeatId)
    && hasPlayerEffect(turnState, 'skipAllDrawStepsThisTurn', turnState.activeSeatId)) {
    nextStep = 'precombatMain'
  }
  if (nextStep === 'draw' && Number.isSafeInteger(turnState.activeSeatId)
    && hasPlayerEffect(turnState, 'skipNextDrawStep', turnState.activeSeatId)) {
    nextStep = 'precombatMain'
    skippedByEffect = 'skipNextDrawStep'
  }
  // P6.3C: Fatespinner — skip each main phase this turn.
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
    // An additional combat phase skipped this way is still used up; the turn goes on as if that phase had ended (RV44, 500.8).
    if (hasPlayerEffect(turnState, 'skipNextCombatPhase', turnState.activeSeatId)) {
      consumePlayerEffects(turnState, 'skipNextCombatPhase', turnState.activeSeatId, 1)
    }
    return advanceCombatStep(seats, afterSkippedCombat(), triggerDefinitions)
  } else if (nextStep === 'beginningOfCombat' && Number.isSafeInteger(turnState.activeSeatId)
    && skipsAllCombatPhases(turnState, turnState.activeSeatId)) {
    // B23: every combat phase of this turn is skipped (an additional one is still used up).
    return advanceCombatStep(seats, afterSkippedCombat(), triggerDefinitions)
  }
  // P6.3C: Secret of Bloodbending — combat-phase player control begins at beginningOfCombat and ends after combat.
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
  if (!nextStep) {
    clearMarkedDamage(seats, turnState)
    const nextState = advanceTurnWithCombat(seats, turnState)
    return { ok: true, turnState: nextState }
  }

  let warning
  let drewCard = false
  let drawnCount = 0
  let queuedTriggerCount = 0
  let eliminatedSeatIds = []
  let drawChoicePending = false
  let drawStepResponse = null
  if (nextStep === 'draw') {
    const activeSeat = seats.find((seat) => seat.id === turnState.activeSeatId)
    // Several replacement effects whose order matters stop the draw for the
    // active player's choice (rule 616.1). CR 504.1: the turn-based draw happens during the draw step.
    const prevStepForDraw = turnState.step
    turnState.step = 'draw'
    let response
    try {
      response = performDrawEvent(seats, turnState, activeSeat.id, 1, null, false, false, { resumable: true, drawStepDraw: true })
    } finally {
      turnState.step = prevStepForDraw
    }
    if (!response.ok) {
      return { ok: false, error: `Draw step: ${response.error}` }
    }
    drawStepResponse = response
    // A draw that stops for a choice (Dredge, Ring of Ma'rûf, or the order
    // of replacement effects) finishes as a procedure when the player
    // answers. The step itself goes on, so its "beginning of the draw step"
    // triggers still trigger; priority waits for the answer.
    const programEvents = []
    const started = response.pendingReplacementOrder
      ? startDrawReplacementOrder(seats, turnState, response.pendingReplacementOrder, 'Draw step')
      : response.pendingDredgeChoice
        ? startDrawReplacement(seats, turnState, response.pendingDredgeChoice, 'Dredge')
        : response.pendingDrawProgram
          ? startDrawProgramReplacement(seats, turnState, response.pendingDrawProgram, 'Draw step', programEvents)
          : null
    if (started?.status === 'error') return { ok: false, error: `Draw step: ${started.error}` }
    // B15: a draw replacement's program that needed no choice is done; the step goes on with its events.
    if (started?.status === 'done' && response.pendingDrawProgram) {
      drawStepResponse = { ...response, events: [...response.events, ...programEvents],
        drawnCount: response.drawnCount + programEvents.filter((event) => event.type === 'card-drawn' && event.seatId === activeSeat.id).length }
    } else if (started) drawChoicePending = true
  }
  if (nextStep === 'draw' && !drawChoicePending) {
    const activeSeat = seats.find((seat) => seat.id === turnState.activeSeatId)
    const response = drawStepResponse
    drewCard = response.drawnCount > 0
    drawnCount = response.drawnCount
    const stateBasedActions = performStateBasedActions(seats, turnState)
    // TV6: the turn's draw (504.1), for "except the first one they draw in each of their draw steps".
    const turnDraw = response.events.find((event) => event.type === 'card-drawn' && event.seatId === activeSeat.id)
    if (turnDraw) turnDraw.drawStepDraw = true
    const events = [...response.events, ...stateBasedActions.events]
    queuedTriggerCount += queueTriggeredAbilities(seats, turnState, events, triggerDefinitions)
    if (stateBasedActions.eliminatedSeatIds.includes(activeSeat.id)) {
      const loss = stateBasedActions.events.find((event) => event.type === 'player-lost' && event.seatId === activeSeat.id)
      warning = loss?.reason === 'draw'
        ? `${activeSeat.playerName ?? `Player ${activeSeat.id}`} lost for attempting to draw from an empty library.`
        : `${activeSeat.playerName ?? `Player ${activeSeat.id}`} lost the game.`
      eliminatedSeatIds = stateBasedActions.eliminatedSeatIds
      if (stateBasedActions.gameOver) {
        return {
          ok: true,
          turnState: {
            ...turnState,
            activeSeatId: null,
            step: null,
            attackers: [],
            blockers: [],
            damageResolved: false,
            prioritySeatId: null,
            passedPrioritySeatIds: [],
            gameOver: true,
            winnerSeatId: stateBasedActions.winnerSeatId,
            stack: [],
          },
          warning,
          drewCard,
          drawnCount,
          eliminatedSeatIds,
          queuedTriggerCount: 0,
        }
      }
      const nextState = advanceTurnWithCombat(seats, turnState)
      return { ok: true, turnState: nextState, warning, drewCard, drawnCount, eliminatedSeatIds, queuedTriggerCount }
    }
  }
  clearManaPools(seats, nextStep !== 'postcombatMain', true, turnState)
  let stateBasedActions
  if (nextStep === 'cleanup') {
    const delayedLandReturns = []
    for (const controller of seats) {
      for (let index = (controller.battlefieldCards?.length ?? 0) - 1; index >= 0; index -= 1) {
        const card = controller.battlefieldCards[index]
        if (card.sacrificeAtNextCleanup === true) {
          delete card.sacrificeAtNextCleanup
          const sacrificed = sacrificePermanentForRules(seats, turnState, card.id)
          if (sacrificed?.event) delayedLandReturns.push(sacrificed.event)
          continue
        }
        if (card.returnToOwnerAtNextCleanup !== true) continue
        delete card.returnToOwnerAtNextCleanup
        const owner = seats.find((seat) => seat.id === card.ownerSeatId) ?? controller
        const moved = moveCardToHand(seats, { id: card.id, targetSeatId: owner.id })
        if (!moved.ok) throw new Error(moved.error)
        delayedLandReturns.push({
          type: 'land-returned-to-owner-hand',
          cardId: card.id,
          seatId: owner.id,
          controllerSeatId: controller.id,
        })
      }
      for (const zone of ['handCards', 'graveyardCards', 'exileCards']) {
        for (const card of controller[zone] ?? []) {
          delete card.returnToOwnerAtNextCleanup
          delete card.confessionDialEscapePermission
          delete card.confessionDialEscapeGrantedTurnNumber
          delete card.grimCaptainEscapePermission
          delete card.grimCaptainEscapeGrantedTurnNumber
        }
      }
      for (const card of controller.battlefieldCards ?? []) {
        delete card.confessionDialEscapePermission
        delete card.confessionDialEscapeGrantedTurnNumber
        delete card.grimCaptainEscapePermission
        delete card.grimCaptainEscapeGrantedTurnNumber
      }
    }
    clearMarkedDamage(seats, turnState)
    expireTextChangeEffects(seats, turnState)
    for (const seat of seats) delete seat.spendWhiteAsAnyColorTurnNumber
    for (const seat of seats) {
      for (const card of seat.battlefieldCards ?? []) {
        delete card.saddledTurnNumber
        delete card.saddledByCardIds
        delete card.saddledByExits
      }
    }
    // B23: the control changes of permanents whose temporary control ended trigger too.
    const controlReturnEvents = []
    expireEndOfTurnEffects(turnState, seats, controlReturnEvents)
    stateBasedActions = performStateBasedActions(seats, turnState)
    queuedTriggerCount += queueTriggeredAbilities(
      seats,
      turnState,
      [{ type: 'cleanup-step-begins', seatId: turnState.activeSeatId }, ...delayedLandReturns, ...controlReturnEvents, ...stateBasedActions.events],
      triggerDefinitions,
    )
    if (stateBasedActions.gameOver) {
      return {
        ok: true,
        turnState: {
          ...turnState,
          activeSeatId: null,
          step: null,
          prioritySeatId: null,
          passedPrioritySeatIds: [],
          gameOver: true,
          winnerSeatId: stateBasedActions.winnerSeatId,
          stack: [],
        },
        stateBasedActions,
        queuedTriggerCount,
      }
    }
    if (stateBasedActions.eliminatedSeatIds.includes(turnState.activeSeatId)) {
      const nextState = advanceTurnWithCombat(seats, turnState)
      return { ok: true, turnState: nextState, stateBasedActions, queuedTriggerCount }
    }
  }

  if (nextStep === 'cleanup') beginMaximumHandSizeChoice(seats, turnState)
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
  // RV45: a copy "for as long as that creature remains tapped" ends with the untap step, before the upkeep's triggers (611.2b).
  if (turnState.step === 'untap') expireWhileTappedCopies(seats, expireCopyLayers)
  // A14: "until the end of your next upkeep": ends as its controller's upkeep of a later turn ends.
  if (turnState.step === 'upkeep') nextState.continuousEffects = endNextUpkeepEffects(nextState.continuousEffects ?? [], turnState)
  // P6.3F: "until your next upkeep" (Xenic Poltergeist): ends as its controller's next upkeep begins.
  if (nextStep === 'upkeep') {
    nextState.continuousEffects = endUntilYourNextUpkeepEffects(nextState.continuousEffects ?? [], nextState)
    noteP65fUpkeepBegan(nextState, nextState.activeSeatId)
  }
  if (turnState.step === 'endOfCombat') {
    nextState.continuousEffects = (nextState.continuousEffects ?? [])
      .filter((effect) => effect.duration !== 'untilEndOfCombat')
    clearCombatScopedEffects(seats, nextState)
    // P6.5D (Storrev): clear combat-scoped graveyard tracking when combat ends.
    clearPutIntoGraveyardThisCombat(nextState)
    // P6.5D (Brazen Cannonade): expire exile play permissions lasting until end of combat on controller's next turn.
    for (const s of seats) {
      for (const c of s.exileCards ?? []) {
        const perm = c.landImpulsePermission
        if (perm?.duration === 'untilEndOfCombatOnYourNextTurn'
          && perm.controllerSeatId === turnState.activeSeatId
          && turnState.turnNumber > perm.grantedAtTurnNumber) {
          delete c.landImpulsePermission
        }
      }
    }
    // P6.5D (Tahngarth): return permanents whose control lasted until end of combat.
    for (const s of seats) {
      for (const c of [...(s.battlefieldCards ?? [])]) {
        if (c.temporaryControlReturnAtEndOfCombat !== true) continue
        const returnToSeatId = endTemporaryControl(c, s.id)
        if (Number.isSafeInteger(returnToSeatId) && returnToSeatId !== s.id) {
          const dest = seats.find((item) => item.id === returnToSeatId && !item.isEliminated)
          if (dest) {
            const idx = s.battlefieldCards.findIndex((item) => item.id === c.id)
            if (idx >= 0) {
              s.battlefieldCards.splice(idx, 1)
              s.battlefieldCount = s.battlefieldCards.length
              dest.battlefieldCards.push(c)
              dest.battlefieldCount = dest.battlefieldCards.length
            }
          } else {
            exileIfDefaultControllerLeftGame(seats, nextState, c, s, returnToSeatId)
          }
        }
      }
    }
    noteP65fCombatEnded(nextState)
  }
  if (nextStep === 'untap') {
    delete nextState.combatOccurredThisTurn
    clearCamouflageThisTurn(nextState)
    untapSeat(seats, seats.find((seat) => seat.id === nextState.activeSeatId), nextState)
  }
  if (turnState.step === 'declareBlockers') {
    delete nextState.menaceAttackerIds
    delete nextState.blockerCorrectionRequired
    delete nextState.blockersFinalized
    nextState.provokeBlockRequirements = blockRequirementsForTurn(turnState)
  } else if (turnState.step === 'declareAttackers') {
    // P6.5D (Territorial Hellkite): record opponent attacked in this combat, clear for non-attacking creatures.
    const activeSeatForAttackRec = seats.find((s) => s.id === turnState.activeSeatId)
    const attackedIds = new Set()
    for (const atk of getAttackers(turnState)) {
      const entry = findBattlefieldCard(seats, atk.cardId)
      if (entry && entry.seat.id === turnState.activeSeatId) {
        attackedIds.add(entry.card.id)
        if (Number.isSafeInteger(atk.defenderSeatId) && !atk.defenderCardId) {
          recordLastCombatAttackedOpponent(turnState, entry.card, atk.defenderSeatId)
        }
      }
    }
    clearLastCombatAttackedOnUnattacked(activeSeatForAttackRec, turnState, attackedIds)
    delete nextState.attackersFinalized
  }
  if (nextStep === 'beginningOfCombat') {
    nextState.combatPhaseNumber = (turnState.combatPhaseNumber ?? 0) + 1
    nextState.attackers = []
    nextState.blockers = []
    delete nextState.attackersFinalized
    delete nextState.blockersFinalized
    delete nextState.menaceAttackerIds
    clearCamouflageThisTurn(nextState)
    nextState.provokeBlockRequirements = blockRequirementsForTurn(turnState)
  }
  // RV44 (511.3): leaving the combat phase for any step, an additional upkeep too, removes everything from combat.
  if (nextStep === 'precombatMain' || nextStep === 'postcombatMain' || turnState.step === 'endOfCombat') {
    if (turnState.step === 'endOfCombat') nextState.combatOccurredThisTurn = true
    nextState.attackers = []
    nextState.blockers = []
    clearActiveExtraCombatSpec(nextState)
    clearActiveCombatAttackerFilter(nextState)
    clearChaosDragonCantAttack(nextState)
    clearCamouflageThisTurn(nextState)
    endCombatPlayerEffects(nextState)
  }
  if (nextStep === 'precombatMain') {
    for (const paradigm of nextState.paradigmSpells ?? []) {
      if (paradigm.seatId !== nextState.activeSeatId) continue
      const source = paradigm.spellObject
      if (!seats.some((seat) => seat.exileCards?.some((card) =>
        card.id === source.sourceCardId))) continue
      const response = putObjectOnStack(seats, nextState, paradigm.seatId, {
        kind: 'triggeredAbility',
        controllerSeatId: paradigm.seatId,
        ownerSeatId: source.ownerSeatId,
        sourceCardId: source.sourceCardId,
        cardSnapshot: source.cardSnapshot,
        label: `${source.label}'s Paradigm`,
        instructions: [paradigmCastProgram(source.sourceCardId)],
      })
      if (!response.ok) return response
    }
  }
  const stepEvents = turnState.step === 'untap'
    ? [...(turnState.pendingUntapEvents ?? [])]
    : []
  if (turnState.step === 'untap') delete nextState.pendingUntapEvents
  if (nextStep === 'beginningOfCombat') {
    const extraSpec = consumesAdditionalCombat
      ? popNextExtraCombatSpec(nextState, turnState.step === 'postcombatMain')
      : null
    if (consumesAdditionalCombat) consumeQueuedExtraCombatAttackerFilter(nextState)
    stepEvents.push({
      type: 'beginning-of-combat',
      seatId: nextState.activeSeatId,
      ...(extraSpec?.id ? { extraCombatId: extraSpec.id } : {}),
    })
  }
  if (nextStep === 'declareAttackers') {
    stepEvents.push({ type: 'declare-attackers-begins', seatId: nextState.activeSeatId })
    // P6.3B (Season of the Witch): snapshot creatures the active player controls that could attack this step.
    const activeSeat = seats.find((s) => s.id === nextState.activeSeatId && !s.isEliminated)
    const opponents = seats.filter((s) => s.id !== nextState.activeSeatId && !s.isEliminated && s.resumeToken)
    if (activeSeat && opponents.length > 0) {
      const ableIds = (activeSeat.battlefieldCards ?? [])
        .filter((c) => {
          if (c.isPhasedOut === true || (c.rotation ?? 0) !== 0) return false
          const ch = getCharacteristics(c, seats, nextState)
          if (!isCreature(c, ch) || ch.cantAttack === true || hasKeyword(c, "Can't attack", seats, nextState)) return false
          if (hasKeyword(c, 'Defender', seats, nextState) && !hasKeyword(c, CAN_ATTACK_WITH_DEFENDER, seats, nextState)) return false
          if (c.enteredTurnNumber === nextState.turnNumber && !hasKeyword(c, 'Haste', seats, nextState)) return false
          return true
        })
        .map((c) => c.id)
      if (ableIds.length > 0) recordCouldAttackThisTurn(nextState, ableIds)
    }
  }
  if (nextStep === 'upkeep' || nextStep === 'endStep') noteStepBegan(nextState, nextStep)
  if (nextStep === 'endStep') {
    expireEndStepPlayPermissions(seats, nextState)
    stepEvents.push({ type: 'turn-end-step-begins', seatId: nextState.activeSeatId })
    for (const seat of seats) {
      for (const card of seat.battlefieldCards ?? []) {
        if (cardHasRule(card, 'emitsEndStepSourceTriggerEvent', seats, nextState) !== true
          || !getCardTriggers(card).some((ability) =>
            ability.event?.type === 'end-step-begins'
              && ability.event.cardId === 'sourceCard')) continue
        stepEvents.push({ type: 'end-step-begins', cardId: card.id,
          seatId: nextState.activeSeatId, sourceTriggeredAbilityEvent: true })
      }
    }
  }
  if (nextStep === 'precombatMain') {
    // DF2: the active player puts a lore counter on each Saga they control as
    // their precombat main phase begins (714.3b; "after your draw step").
    const activeSeat = seats.find((seat) => seat.id === nextState.activeSeatId)
    for (const card of activeSeat?.battlefieldCards ?? []) {
      if (!/\bSaga\b/i.test(card.type_line ?? '')) continue
      const addedLore = replacedCounterAmount(seats, nextState, activeSeat, card, 'lore', 1, { notByEffect: true }).amount
      const beforeLore = Number.isSafeInteger(card.loreCounters) && card.loreCounters >= 0 ? card.loreCounters : 0
      card.loreCounters = Math.min(999, beforeLore + addedLore)
      if (card.loreCounters > beforeLore) {
        stepEvents.push({ type: 'saga-chapter', cardId: card.id, seatId: nextState.activeSeatId, chapterNumber: card.loreCounters,
          ...(card.loreCounters > beforeLore + 1 ? { firstChapter: beforeLore + 1 } : {}) })
      }
    }
    // CR 505.5 / 703.4g / 718.4: active player rolls to visit their Attractions
    // at the beginning of their precombat main phase if they control any.
    if ((activeSeat?.battlefieldCards ?? []).some(isAttractionCard)) {
      performRollToVisitAttractions(seats, nextState, activeSeat, stepEvents)
    }
    // P6.4E: Fasting — gain 2 life when draw step was skipped via Fasting.
    if (fastingLifeGainSeatId !== null) {
      const fastingGain = changeLifeTotalForRules(seats, nextState, fastingLifeGainSeatId, 2, stepEvents, {},
        { allowDecision: !nextState.pendingKeywordChoice })
      if (fastingGain?.pendingReplacementOrder) {
        const started = startLifeGainReplacementOrder(seats, nextState, fastingGain.pendingReplacementOrder, 'Fasting', stepEvents)
        if (started?.status === 'error') return { ok: false, error: `Fasting: ${started.error}` }
        if (started?.status === 'waiting') {
          drawChoicePending = true
          nextState.prioritySeatId = null
          nextState.passedPrioritySeatIds = []
        }
      }
    }
    // Rule 727: the active player's rad counters mill cards, costing life and counters per nonland card.
    const radRes = resolveRadCounters(seats, nextState, nextState.activeSeatId, stepEvents,
      { resumable: !nextState.pendingKeywordChoice })
    if (radRes?.pendingReplacementOrder) {
      const started = startLifeGainReplacementOrder(seats, nextState, radRes.pendingReplacementOrder, 'Rad counter', stepEvents)
      if (started?.status === 'error') return { ok: false, error: `Rad counter: ${started.error}` }
      if (started?.status === 'waiting') {
        drawChoicePending = true
        nextState.prioritySeatId = null
        nextState.passedPrioritySeatIds = []
      }
    }
    stepEvents.push({
      type: 'first-main-phase-begins',
      seatId: nextState.activeSeatId,
    })
  } else if (nextStep === 'draw') {
    stepEvents.push({
      type: 'draw-step-begins',
      seatId: nextState.activeSeatId,
    })
  } else if (nextStep === 'postcombatMain') {
    // PH1: "At the beginning of your second (postcombat) main phase".
    stepEvents.push({ type: 'second-main-phase-begins', seatId: nextState.activeSeatId })
  }
  if (nextStep === 'upkeep') {
    const activeSeat = seats.find((seat) => seat.id === turnState.activeSeatId)
    if (activeSeat && nextState.initiativeSeatId === activeSeat.id) {
      stepEvents.push({ type: 'initiative-upkeep-begins', seatId: activeSeat.id })
    }
    // "At the beginning of the next (your next) upkeep" delayed triggers.
    if (activeSeat) {
      activateScheduledNextTurnRestrictions(nextState, activeSeat.id)
      expireFirestormPhoenixLocksOnTurnStart(nextState, activeSeat.id)
      stepEvents.push({ type: 'turn-upkeep-begins', seatId: activeSeat.id })
      // Unstable Contraptions (#386): advance CRANK! counter and crank Contraptions on that sprocket.
      if ((activeSeat.battlefieldCards ?? []).some(isContraptionCard)) {
        performCrankUpkeep(seats, nextState, activeSeat, stepEvents)
      }
    }
    const previousDayNight = nextState.dayNight
    // 731.2a: the turn that just ended and its active player's spells.
    const priorSpellCount = Number.isSafeInteger(nextState.previousTurnActiveSeatId)
      ? nextState.previousTurnSpellCastCountsBySeatId?.[nextState.previousTurnActiveSeatId] ?? 0 : undefined
    let transformedEvents = []
    if (nextState.dayNight === 'day' && priorSpellCount === 0) {
      nextState.dayNight = 'night'
      transformedEvents = applyDayNightToPermanents(seats, nextState.dayNight, undefined, nextState)
    } else if (nextState.dayNight === 'night' && priorSpellCount >= 2) {
      nextState.dayNight = 'day'
      transformedEvents = applyDayNightToPermanents(seats, nextState.dayNight, undefined, nextState)
    }
    if (nextState.dayNight !== previousDayNight
      && (nextState.dayNight === 'day' || nextState.dayNight === 'night')) {
      stepEvents.push({
        type: 'day-night-changed',
        previousDayNight,
        dayNight: nextState.dayNight,
      }, ...transformedEvents)
    }
    for (const card of activeSeat?.battlefieldCards ?? []) {
      const hasUpkeepAbility = ['Fading', 'Vanishing', 'Cumulative upkeep']
        .some((keyword) => hasKeyword(card, keyword, seats, nextState))
        // CL1: a triggered ability a copy kept ("except it has this ability").
        || [...getCardTriggers(card), ...getCopiedTriggers(card, seats, nextState)]
          .some((ability) => ability.event?.type === 'upkeep-begins')
        // O1B: an upkeep trigger a static ability grants this permanent ("Enchanted permanent has 'At the beginning of your upkeep, ...'").
        || grantedAbilitiesOf(card, seats, nextState).some((grant) => (grant.triggeredAbilities ?? [])
          .some((trigger) => normalizeTrigger(structuredClone(trigger))?.event?.type === 'upkeep-begins'))
      const hasLandUpkeepAbility =
        normalizeTrigger(getLandRulesDefinition(card)?.triggeredAbility)?.event?.type === 'upkeep-begins'
      const hasArtifactUpkeepAbility =
        /\bArtifact\b/i.test((card.type_line ?? '').split('—', 1)[0])
        && (card.oracle_text ?? '').split(/\r?\n/).some((line) =>
          /^At the beginning of your upkeep, you may pay \{4\}\. If you do, untap (?:this artifact|Mana Vault)\.$/i
            .test(line))
      if ((hasKeyword(card, 'Echo', seats, nextState) || Boolean(getCardSpellDefinition(card)?.echoProgram)) && card.echoDue === true) {
        card.echoDue = false
        stepEvents.push({ type: 'upkeep-begins', cardId: card.id, seatId: activeSeat.id })
      } else if (hasUpkeepAbility || hasLandUpkeepAbility || hasArtifactUpkeepAbility) {
        stepEvents.push({ type: 'upkeep-begins', cardId: card.id, seatId: activeSeat.id })
      }
    }
    // B28: a commander in the command zone with an upkeep ability that works there ("if Oloro is in the command zone").
    for (const card of [activeSeat?.commanderCard, activeSeat?.partnerCommanderCard]) {
      if (card && typeof card.id === 'string' && getCardTriggers(card).some((ability) => ability.event?.type === 'upkeep-begins'
        && ability.zones?.includes('command'))) stepEvents.push({ type: 'upkeep-begins', cardId: card.id, seatId: activeSeat.id })
    }
    const tabernacleOnBattlefield = seats.some((seat) =>
      (seat.battlefieldCards ?? []).some((card) =>
        landHasRule(getLandRulesDefinition(card), 'grantsTabernacleUpkeep')))
    if (tabernacleOnBattlefield) {
      for (const card of activeSeat?.battlefieldCards ?? []) {
        const characteristics = deriveCardCharacteristics(
          card,
          nextState.continuousEffects ?? [],
          seats,
          nextState,
        )
        if (!/\bCreature\b/i.test(characteristics.typeLine)) continue
        stepEvents.push({
          type: 'tabernacle-upkeep-begins',
          cardId: card.id,
          seatId: activeSeat.id,
          name: card.name,
          typeLine: characteristics.typeLine,
        })
      }
    }
    for (const card of activeSeat?.exileCards ?? []) {
      if (card.suspendInExile !== true || card.suspendControllerSeatId !== activeSeat?.id
        || !Number.isSafeInteger(card.timeCounters) || card.timeCounters <= 0) continue
      stepEvents.push({
        type: 'suspend-upkeep-begins',
        cardId: card.id,
        seatId: activeSeat.id,
        name: card.name,
        typeLine: card.type_line,
        scryfallUri: card.scryfall_uri,
        keywords: card.keywords ?? [],
        timeCounters: card.timeCounters,
        suspendInExile: true,
        suspendControllerSeatId: card.suspendControllerSeatId,
      })
    }
    for (const card of activeSeat?.exileCards ?? []) {
      if (card.reboundDue !== true || card.reboundControllerSeatId !== activeSeat?.id) continue
      stepEvents.push({
        type: 'rebound-upkeep-begins',
        cardId: card.id,
        seatId: activeSeat.id,
        name: card.name,
        typeLine: card.type_line,
        scryfallUri: card.scryfall_uri,
        keywords: card.keywords ?? [],
        keywordValues: card.keywordValues,
        reboundDue: true,
        reboundControllerSeatId: card.reboundControllerSeatId,
      })
    }
    for (const epic of nextState.epicSpells ?? []) {
      if (epic.seatId !== activeSeat?.id) continue
      const source = epic.spellObject
      const copy = putObjectOnStack(seats, nextState, epic.seatId, {
        kind: 'spell',
        controllerSeatId: epic.seatId,
        ownerSeatId: epic.seatId,
        sourceCardId: source.sourceCardId,
        cardSnapshot: source.cardSnapshot,
        label: `${source.label} epic copy`,
        targets: source.targets,
        instructions: source.instructions,
        spellCopy: true,
        epicCopy: true,
        // 702.50a: the copy's controller may choose new targets for it.
        ...(source.instructions?.length > 0 ? { copyTargetSelectionPending: true, copyTargetIndex: 0 } : {}),
      })
      if (!copy.ok) return copy
    }
  }
  if (nextStep === 'endStep') {
    // B20: only at the monarch's own end step (725.2: "at the beginning of the monarch's end step, that player draws").
    const monarch = seats.find((seat) =>
      seat.id === nextState.monarchSeatId && seat.id === nextState.activeSeatId && !seat.isEliminated)
    if (monarch) {
      const draw = performDrawEvent(seats, nextState, monarch.id, 1, null, false, false, { resumable: true })
      if (!draw.ok) return { ok: false, error: `Monarch draw: ${draw.error}` }
      // A draw that stops for a choice finishes as a procedure; the end step
      // goes on (its other triggers) and priority waits for the answer.
      const programEvents = []
      const started = draw.pendingReplacementOrder
        ? startDrawReplacementOrder(seats, nextState, draw.pendingReplacementOrder, 'Monarch')
        : draw.pendingDredgeChoice
          ? startDrawReplacement(seats, nextState, draw.pendingDredgeChoice, 'Monarch')
          : draw.pendingDrawProgram
            ? startDrawProgramReplacement(seats, nextState, draw.pendingDrawProgram, 'Monarch', programEvents)
            : null
      if (started?.status === 'error') return { ok: false, error: `Monarch draw: ${started.error}` }
      if (started?.status === 'done' && draw.pendingDrawProgram) draw.events.push(...programEvents)
      if (started && !(started.status === 'done' && draw.pendingDrawProgram)) {
        drawChoicePending = true
        nextState.prioritySeatId = null
        nextState.passedPrioritySeatIds = []
      } else {
        drewCard = draw.drawnCount > 0
        drawnCount = draw.drawnCount
        stepEvents.push(...draw.events)
        stateBasedActions = performStateBasedActions(seats, nextState)
        stepEvents.push(...stateBasedActions.events)
        if (stateBasedActions.gameOver) {
          return {
            ok: true,
            turnState: {
              ...nextState,
              activeSeatId: null,
              step: null,
              prioritySeatId: null,
              passedPrioritySeatIds: [],
              gameOver: true,
              winnerSeatId: stateBasedActions.winnerSeatId,
              stack: [],
            },
            drewCard,
            drawnCount,
            eliminatedSeatIds: stateBasedActions.eliminatedSeatIds,
            stateBasedActions,
            queuedTriggerCount,
          }
        }
        if (stateBasedActions.eliminatedSeatIds.includes(monarch.id)) {
          nextState.monarchSeatId = seats.find((seat) =>
            seat.id === nextState.activeSeatId && !seat.isEliminated)?.id
            ?? seats.find((seat) => !seat.isEliminated)?.id
            ?? null
        }
      }
    }
    for (const seat of seats) {
      if (seat.battlefieldCards?.some((card) => card.keywords?.some((keyword) =>
        typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'storied'))) {
        stepEvents.push({ type: 'storied-end-step', seatId: seat.id })
      }
    }
    for (const seat of seats) {
      for (const card of seat.battlefieldCards ?? []) {
        const returnsToOwnerAtNextEndStep = card.returnToOwnerAtNextEndStep === true
        if (card.exileAtNextEndStepTurnNumber === turnState.turnNumber) {
          delete card.exileAtNextEndStepTurnNumber
          stepEvents.push({
            type: 'permanent-next-end-step-exile',
            cardId: card.id,
            seatId: seat.id,
          })
        }
        if (card.blitzSacrificeTurnNumber === turnState.turnNumber
          || card.dashReturnTurnNumber === turnState.turnNumber
          || card.encoreTokenTurnNumber === turnState.turnNumber
          || (seat.id === turnState.activeSeatId && card.mobilizeToken === true
            && card.mobilizeSacrificeTurnNumber === turnState.turnNumber)) {
          stepEvents.push({ type: 'end-step-begins', cardId: card.id, seatId: seat.id })
        }
        if (returnsToOwnerAtNextEndStep) {
          stepEvents.push({ type: 'end-step-begins', cardId: card.id, seatId: seat.id })
        }
        // RV43S: an ability the permanent has ("At the beginning of the end step, sacrifice this token") doesn't trigger while it
        // has lost its abilities (613.1f); it may at a later end step.
        if (card.sacrificeAtNextEndStepTurnNumber === turnState.turnNumber && card.sacrificeAtNextEndStepAsAbility === true
          && hasLostAllAbilities(card, seats, turnState)) {
          card.sacrificeAtNextEndStepTurnNumber = turnState.turnNumber + 1
        } else if (card.sacrificeAtNextEndStepTurnNumber === turnState.turnNumber) {
          delete card.sacrificeAtNextEndStepTurnNumber
          delete card.sacrificeAtNextEndStepAsAbility
          const delayedSacrificeControllerSeatId =
            card.sacrificeAtNextEndStepControllerSeatId
          const delayedSacrificeSourceCardId = card.sacrificeAtNextEndStepSourceCardId
          delete card.sacrificeAtNextEndStepControllerSeatId
          delete card.sacrificeAtNextEndStepSourceCardId
          stepEvents.push(Number.isSafeInteger(delayedSacrificeControllerSeatId)
            ? {
              type: 'permanent-next-end-step-sacrifice',
              cardId: card.id,
              seatId: seat.id,
              controllerSeatId: delayedSacrificeControllerSeatId,
              ...(typeof delayedSacrificeSourceCardId === 'string'
                ? { sourceCardId: delayedSacrificeSourceCardId }
                : {}),
            }
            : {
              type: 'dalkovan-token-end-step-sacrifice',
              cardId: card.id,
              seatId: seat.id,
            })
        }
        if (card.destroyAtNextEndStepTurnNumber === turnState.turnNumber) {
          delete card.destroyAtNextEndStepTurnNumber
          const controllerSeatId = card.destroyAtNextEndStepControllerSeatId
          const sourceCardId = card.destroyAtNextEndStepSourceCardId
          const cantBeRegenerated = card.destroyAtNextEndStepCantBeRegenerated === true
          delete card.destroyAtNextEndStepControllerSeatId
          delete card.destroyAtNextEndStepSourceCardId
          delete card.destroyAtNextEndStepCantBeRegenerated
          stepEvents.push({
            type: 'permanent-next-end-step-destroy',
            cardId: card.id,
            seatId: seat.id,
            ...(Number.isSafeInteger(controllerSeatId) ? { controllerSeatId } : {}),
            ...(typeof sourceCardId === 'string' ? { sourceCardId } : {}),
            cantBeRegenerated,
          })
        }
        if (card.destroyIfDidNotAttackAtNextEndStepTurnNumber === turnState.turnNumber) {
          delete card.destroyIfDidNotAttackAtNextEndStepTurnNumber
          const controllerSeatId = card.destroyIfDidNotAttackControllerSeatId
          const sourceCardId = card.destroyIfDidNotAttackSourceCardId
          delete card.destroyIfDidNotAttackControllerSeatId
          delete card.destroyIfDidNotAttackSourceCardId
          if (!attackedThisTurn(turnState, card)) {
            stepEvents.push({
              type: 'permanent-next-end-step-destroy',
              cardId: card.id,
              seatId: seat.id,
              ...(Number.isSafeInteger(controllerSeatId) ? { controllerSeatId } : {}),
              ...(typeof sourceCardId === 'string' ? { sourceCardId } : {}),
              cantBeRegenerated: false,
            })
          }
        }
        if (getLandRulesDefinition(card)?.endStepSacrificeCondition
          || (!returnsToOwnerAtNextEndStep
            && getCardTriggers(card).some((ability) => ability.event?.type === 'end-step-begins'))) {
          stepEvents.push({ type: 'end-step-begins', cardId: card.id, seatId: seat.id })
        }
        if (card.rainbowValeControlTransferAtEndStep === true) {
          delete card.rainbowValeControlTransferAtEndStep
          stepEvents.push({
            type: 'rainbow-vale-end-step',
            cardId: card.id,
            seatId: card.rainbowValeControlTransferControllerSeatId ?? seat.id,
          })
          delete card.rainbowValeControlTransferControllerSeatId
        }
        if (card.unearthThisTurn === true
          && card.unearthControllerSeatId === turnState.activeSeatId
          && card.unearthTurnNumber === turnState.turnNumber) {
          stepEvents.push({ type: 'unearth-expires', cardId: card.id, seatId: seat.id })
        }
        if (card.warpExileTurnNumber === turnState.turnNumber) {
          stepEvents.push({ type: 'warp-expires', cardId: card.id, seatId: seat.id })
        }
        if (card.keywords?.some((keyword) =>
          typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'solved')
          && card.isCaseSolved !== true) {
          stepEvents.push({ type: 'case-check', cardId: card.id, seatId: seat.id })
        }
      }
      for (const card of seat.exileCards ?? []) {
        if (card.returnFromExileAtNextEndStep === true) {
          stepEvents.push({ type: 'end-step-begins', cardId: card.id, seatId: seat.id })
        }
      }
    }
    for (const seat of seats) {
      for (const card of seat.exileCards ?? []) {
        if (card.mystifyingMazeReturnTurnNumber !== turnState.turnNumber) continue
        stepEvents.push({
          type: 'mystifying-maze-return',
          cardId: card.id,
          seatId: seat.id,
          controllerSeatId: card.mystifyingMazeControllerSeatId ?? seat.id,
          turnNumber: turnState.turnNumber,
        })
      }
    }
    for (const seat of seats) {
      for (const card of seat.graveyardCards ?? []) {
        if (card.returnToBattlefieldAtNextEndStep !== true) continue
        stepEvents.push({
          type: 'end-step-begins',
          cardId: card.id,
          seatId: seat.id,
        })
      }
    }
  }
  if (nextStep === 'endOfCombat') {
    // 603.7: "at end of combat" delayed triggers fire at the end of combat
    // step whether or not the creature they name is still in combat. They
    // wait for this one step event; printed per-creature triggers keep the
    // participation check of `end-of-combat-begins` below.
    stepEvents.push({ type: END_OF_COMBAT_STEP_EVENT, seatId: nextState.activeSeatId })
    const combatParticipantCardIds = new Set([
      ...(turnState.attackers ?? []).map((attacker) => attacker.cardId),
      ...(turnState.blockers ?? []).map((blocker) => blocker.cardId),
    ].filter((cardId) => typeof cardId === 'string'))
    for (const cardId of combatParticipantCardIds) {
      const participant = findBattlefieldCard(seats, cardId)
      if (!participant) continue
      stepEvents.push({ type: 'end-of-combat-begins', cardId, seatId: participant.seat.id })
    }
    for (const seat of seats) {
      for (const card of seat.battlefieldCards ?? []) {
        if (card.myriadTokenTurnNumber === turnState.turnNumber) {
          stepEvents.push({
            type: 'myriad-end-of-combat',
            cardId: card.id,
            seatId: seat.id,
          })
        }
      }
    }
    for (const attack of turnState.attackers ?? []) {
      const attacker = findBattlefieldCard(seats, attack.cardId)
      if (attacker && hasKeyword(attacker.card, 'Decayed', seats, nextState)) {
        stepEvents.push({
          type: 'decayed-end-of-combat',
          cardId: attacker.card.id,
          seatId: attacker.seat.id,
        })
      }
    }
  }
  for (const event of stepEvents.filter((item) => item.type === 'permanent-next-end-step-exile')) {
    const result = exilePermanentForRules(seats, nextState, event.cardId)
    if (result?.event) stepEvents.push(result.event)
  }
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
