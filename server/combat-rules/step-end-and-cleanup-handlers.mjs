import { endNextUpkeepEffects, expireWhileTappedCopies } from '../engine/duration-cleanups.mjs'
import { expireTextChangeEffects } from '../engine/domains/layers-and-text.mjs'
import {
  clearLastCombatAttackedOnUnattacked,
  clearPutIntoGraveyardThisCombat,
  recordLastCombatAttackedOpponent,
} from '../engine/domains/choices-and-players.mjs'
import { endTemporaryControl, exileIfDefaultControllerLeftGame } from '../rules-state/control-effects.mjs'
import { getLandRulesDefinition, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { attackedThisTurn } from '../../shared/attacked-key.ts'
import { expireCopyLayers } from '../card-rules/card-copy.mjs'
import { clearCombatScopedEffects } from '../engine/combat-restrictions.mjs'
import { endCombatPlayerEffects } from '../rules-state/player-effects.mjs'
import { noteP65fCombatEnded } from '../engine/domains/combat-and-damage-shields.mjs'
import { clearActiveCombatAttackerFilter, clearChaosDragonCantAttack } from '../engine/domains/combat-statics.mjs'
import { clearActiveExtraCombatSpec } from '../engine/domains/combat-runtime.mjs'
import { clearCamouflageThisTurn } from '../engine/domains/zone-statics-and-locks.mjs'
import {
  END_OF_COMBAT_STEP_EVENT,
  startDrawProgramReplacement,
  startDrawReplacement,
  startDrawReplacementOrder,
} from '../engine/index.mjs'
import { moveCardToHand } from '../table/card-movement.mjs'
import { cardHasRule, getCardTriggers } from '../card-rules.mjs'
import {
  expireEndOfTurnEffects,
  performDrawEvent,
  performStateBasedActions,
  queueTriggeredAbilities,
} from '../rules-engine.mjs'
import { exilePermanentForRules, sacrificePermanentForRules } from '../rules-state.mjs'
import {
  blockRequirementsForTurn,
  findBattlefieldCard,
  getAttackers,
  hasKeyword,
} from './shared.mjs'
import {
  beginMaximumHandSizeChoice,
  clearMarkedDamage,
  expireEndStepPlayPermissions,
} from './untap-and-cleanup.mjs'
import { advanceTurnWithCombat } from './turn-lifecycle.mjs'

export function runCleanupStepActions(seats, turnState, triggerDefinitions, priorQueuedTriggerCount) {
  let queuedTriggerCount = priorQueuedTriggerCount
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
  const controlReturnEvents = []
  expireEndOfTurnEffects(turnState, seats, controlReturnEvents)
  const stateBasedActions = performStateBasedActions(seats, turnState)
  queuedTriggerCount += queueTriggeredAbilities(
    seats,
    turnState,
    [{ type: 'cleanup-step-begins', seatId: turnState.activeSeatId }, ...delayedLandReturns, ...controlReturnEvents, ...stateBasedActions.events],
    triggerDefinitions,
  )
  if (stateBasedActions.gameOver) {
    return {
      earlyReturn: {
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
      },
    }
  }
  if (stateBasedActions.eliminatedSeatIds.includes(turnState.activeSeatId)) {
    const nextState = advanceTurnWithCombat(seats, turnState)
    return { earlyReturn: { ok: true, turnState: nextState, stateBasedActions, queuedTriggerCount } }
  }
  beginMaximumHandSizeChoice(seats, turnState)
  return { stateBasedActions, queuedTriggerCount }
}

export function applyLeavingStepCleanups(seats, turnState, nextState, nextStep) {
  if (turnState.step === 'untap') expireWhileTappedCopies(seats, expireCopyLayers)
  if (turnState.step === 'upkeep') {
    nextState.continuousEffects = endNextUpkeepEffects(nextState.continuousEffects ?? [], turnState)
  }
  if (turnState.step === 'endOfCombat') {
    nextState.continuousEffects = (nextState.continuousEffects ?? [])
      .filter((effect) => effect.duration !== 'untilEndOfCombat')
    clearCombatScopedEffects(seats, nextState)
    clearPutIntoGraveyardThisCombat(nextState)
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
  if (turnState.step === 'declareBlockers') {
    delete nextState.menaceAttackerIds
    delete nextState.blockerCorrectionRequired
    delete nextState.blockersFinalized
    nextState.provokeBlockRequirements = blockRequirementsForTurn(turnState)
  } else if (turnState.step === 'declareAttackers') {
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
}

export function collectEndStepAndEndOfCombatEvents({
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
}) {
  if (nextStep === 'endStep') {
    expireEndStepPlayPermissions(seats, nextState)
    stepEvents.push({ type: 'turn-end-step-begins', seatId: nextState.activeSeatId })
    for (const seat of seats) {
      for (const card of seat.battlefieldCards ?? []) {
        if (cardHasRule(card, 'emitsEndStepSourceTriggerEvent', seats, nextState) !== true
          || !getCardTriggers(card).some((ability) =>
            ability.event?.type === 'end-step-begins'
              && ability.event.cardId === 'sourceCard')) continue
        stepEvents.push({
          type: 'end-step-begins',
          cardId: card.id,
          seatId: nextState.activeSeatId,
          sourceTriggeredAbilityEvent: true,
        })
      }
    }
    const monarch = seats.find((seat) =>
      seat.id === nextState.monarchSeatId && seat.id === nextState.activeSeatId && !seat.isEliminated)
    if (monarch) {
      const draw = performDrawEvent(seats, nextState, monarch.id, 1, null, false, false, { resumable: true })
      if (!draw.ok) return { errorResponse: { ok: false, error: `Monarch draw: ${draw.error}` } }
      const programEvents = []
      const started = draw.pendingReplacementOrder
        ? startDrawReplacementOrder(seats, nextState, draw.pendingReplacementOrder, 'Monarch')
        : draw.pendingDredgeChoice
          ? startDrawReplacement(seats, nextState, draw.pendingDredgeChoice, 'Monarch')
          : draw.pendingDrawProgram
            ? startDrawProgramReplacement(seats, nextState, draw.pendingDrawProgram, 'Monarch', programEvents)
            : null
      if (started?.status === 'error') return { errorResponse: { ok: false, error: `Monarch draw: ${started.error}` } }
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
            earlyReturn: {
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
            },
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
          stepEvents.push({ type: 'permanent-next-end-step-exile', cardId: card.id, seatId: seat.id })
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
        if (card.sacrificeAtNextEndStepTurnNumber === turnState.turnNumber && card.sacrificeAtNextEndStepAsAbility === true
          && hasLostAllAbilities(card, seats, turnState)) {
          card.sacrificeAtNextEndStepTurnNumber = turnState.turnNumber + 1
        } else if (card.sacrificeAtNextEndStepTurnNumber === turnState.turnNumber) {
          delete card.sacrificeAtNextEndStepTurnNumber
          delete card.sacrificeAtNextEndStepAsAbility
          const delayedSacrificeControllerSeatId = card.sacrificeAtNextEndStepControllerSeatId
          const delayedSacrificeSourceCardId = card.sacrificeAtNextEndStepSourceCardId
          delete card.sacrificeAtNextEndStepControllerSeatId
          delete card.sacrificeAtNextEndStepSourceCardId
          stepEvents.push(Number.isSafeInteger(delayedSacrificeControllerSeatId)
            ? {
              type: 'permanent-next-end-step-sacrifice',
              cardId: card.id,
              seatId: seat.id,
              controllerSeatId: delayedSacrificeControllerSeatId,
              ...(typeof delayedSacrificeSourceCardId === 'string' ? { sourceCardId: delayedSacrificeSourceCardId } : {}),
            }
            : { type: 'dalkovan-token-end-step-sacrifice', cardId: card.id, seatId: seat.id })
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
        stepEvents.push({ type: 'end-step-begins', cardId: card.id, seatId: seat.id })
      }
    }
  }
  if (nextStep === 'endOfCombat') {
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
          stepEvents.push({ type: 'myriad-end-of-combat', cardId: card.id, seatId: seat.id })
        }
      }
    }
    for (const attack of turnState.attackers ?? []) {
      const attacker = findBattlefieldCard(seats, attack.cardId)
      if (attacker && hasKeyword(attacker.card, 'Decayed', seats, nextState)) {
        stepEvents.push({ type: 'decayed-end-of-combat', cardId: attacker.card.id, seatId: attacker.seat.id })
      }
    }
  }
  for (const event of stepEvents.filter((item) => item.type === 'permanent-next-end-step-exile')) {
    const result = exilePermanentForRules(seats, nextState, event.cardId)
    if (result?.event) stepEvents.push(result.event)
  }
  return { drawChoicePending, drewCard, drawnCount, stateBasedActions }
}
