import { recordDilemmaFaced, notePublicReveals } from '../engine/damage-history.mjs'
import { currentManaValue, isFaceDownPermanent, printedManaCost, markActivatedSource } from '../engine/object-characteristics.mjs'
import { restoreSpellFaceCard } from '../faces/spell-faces.mjs'
import { noteCounterRemover } from '../engine/combat-and-notes.mjs'
import { spendEffectKey } from '../engine/mana-spend-programs.mjs'
import { manaSpentRecord } from '../rules-mana/mana-spent.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { putCardIntoGraveyard, putCardsIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { startProcedure } from '../engine/index.mjs'
import { resolveTopOfStack } from '../rules-resolution.mjs'
import { evidenceCollectedEvents } from '../engine/exile-and-escape-helpers.mjs'
import { payCostParts } from '../engine/costs.mjs'
import { isSacrificeEvent } from '../engine/trigger-events.mjs'
import { cardHasEffectiveMadness } from '../engine/domains/casting-and-spells.mjs'
import { extractManaColorsFromPayment, snapshotManaPayment, totalManaInPayment } from '../engine/domains/mana-rules.mjs'
import { payLifeWithReplacement } from '../engine/domains/combat-runtime.mjs'
import { getLoyaltyCostDelta } from '../engine/domains/ability-grants-and-emblems.mjs'
import { incrementWitheringWispsUsedCount, recordActivatedAbilityFromGraveyard } from '../engine/domains/trigger-and-counter-statics.mjs'
import { recordFirstActivationReductions } from '../engine/activation-cost-helpers.mjs'
import { recordExhaustActivated } from '../engine/keyword-action-costs.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { countBattlefieldExit, markCardDiscardedThisTurn, markEnergyPaidOrLostThisTurn, markSeatLostLifeThisTurn, performStateBasedActions, exilePermanentForRules, sacrificePermanentForRules, untapPermanentForRules, turnIllusionaryMaskFaceUp } from '../rules-state.mjs'
import { spendManaPayment } from '../rules-mana.mjs'
import { cardHasRule, getMillReplacementBonus, getBattlefieldTriggeredAbilities } from '../card-rules.mjs'
import {
  isCreateTokensInstruction,
  isDealDamageToEachOpponentInstruction,
  isDestroyPermanentInstruction,
} from '../../shared/program-inspect.ts'
import { adjustPermanentCounter, getCounterAmount } from '../rules-state/rules-counters.mjs'
import { moveCardToHand, moveCardToLibrary } from '../table/card-movement.mjs'
import { recordRestrictedActivation } from '../engine/activation-restrictions.mjs'
import { recordPermanentActivatedThisTurn } from '../engine/domains/planeswalkers-and-loyalty.mjs'
import { markFirstCreatureTargetActivationUsed } from '../engine/domains/zone-and-target-rules.mjs'
import { noteTapAdditions } from '../rules-mana/triggered-mana.mjs'
import { costEventsAlreadyQueued, queueTriggeredAbilities } from '../rules-triggers/queue.mjs'

// The permanents an activation's costs used, as binding entries for a
// compiled program's seed bindings. Their characteristics are taken as the
// cost is paid (last known information).
const COST_BINDINGS = {
  // The creature sacrificed as a cost; `amount` is its power.
  costSacrificedCreature: ({ seats, turnState, sacrificedPermanents }) => {
    for (const permanent of sacrificedPermanents ?? []) {
      if (!permanent?.card) continue
      const characteristics = deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(permanent.card, characteristics)) continue
      return { cardId: permanent.card.id, seatId: permanent.seat?.id,
        amount: Number.isSafeInteger(characteristics.power) ? Math.max(0, characteristics.power) : 0 }
    }
    return null
  },
  // The creatures tapped (or sacrificed) as a cost, with their creature types.
  costTappedCreatures: ({ seats, turnState, sacrificedPermanents }) => {
    const entries = (sacrificedPermanents ?? []).flatMap((permanent) => {
      if (!permanent?.card) return []
      const characteristics = deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(permanent.card, characteristics)) return []
      const creatureTypes = (characteristics.typeLine?.split(/\s+[—-]\s+/, 2)[1] ?? '').split(/\s+/).filter(Boolean)
      return [{ cardId: permanent.card.id, seatId: permanent.seat?.id, creatureTypes: creatureTypes.slice(0, 40) }]
    })
    return entries.length > 0 ? entries : null
  },
  // The creatures sacrificed as a cost; each `amount` is its power.
  costSacrificedCreatures: ({ seats, turnState, sacrificedPermanents }) => {
    const entries = (sacrificedPermanents ?? []).flatMap((permanent) => {
      if (!permanent?.card) return []
      const characteristics = deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState)
      return [{ cardId: permanent.card.id, seatId: permanent.seat?.id,
        amount: Number.isSafeInteger(characteristics.power) ? characteristics.power : 0 }]
    })
    return entries.length > 0 ? entries : null
  },
  // The artifact sacrificed as a cost; `amount` is its mana value.
  costSacrificedArtifact: ({ seats, turnState, sacrificedPermanents }) => {
    const artifact = (sacrificedPermanents ?? []).find((permanent) => permanent?.card && /\bArtifact\b/i.test(
      deriveCardCharacteristics(permanent.card, turnState.continuousEffects ?? [], seats, turnState).typeLine))
    return artifact ? { cardId: artifact.card.id, seatId: artifact.seat?.id,
      amount: currentManaValue(artifact.card) } : null
  },
  // The card milled as a cost (the library's top card as the ability is
  // activated), with its mana cost.
  costMilledCard: ({ milledCard }) => milledCard
    ? { cardId: milledCard.id, manaCost: printedManaCost(milledCard).slice(0, 100) }
    : null,
  // The land sacrificed as a cost, with its type line.
  costSacrificedLand: ({ sacrificedLand }) => sacrificedLand?.card
    ? { cardId: sacrificedLand.card.id, seatId: sacrificedLand.seat?.id, typeLine: sacrificedLand.card.type_line ?? '' }
    : null,
}

export function resolveCostBindings(bindings, costs) {
  return Object.fromEntries(Object.entries(bindings).flatMap(([name, value]) => {
    if (typeof value !== 'string' || !COST_BINDINGS[value]) return [[name, value]]
    const entry = COST_BINDINGS[value](costs)
    return entry === null ? [] : [[name, entry]]
  }))
}

export function executeActivationPhase(seats, turnState, request, ctx, response) {
  const {
    actorSeatId,
    cardId,
    abilityIndex,
    targetCardId,
    targetSeatId,
    damageTargetSeatId,
    costPayments,
  } = request
  const {
    seat,
    activationSource,
    card,
    sourceZone,
    ability,
    isManaAbility,
    grantedEquipment,
    grantedEquipmentCounterCost,
    discardCostCards,
    revealedHandCostCards,
    sacrificedCreature,
    additionalPermanentCostCards,
    sacrificedLand,
    xValue,
    selectedTargetSeatIds,
    target,
    costStackObject,
    secondTarget,
    graveyardTarget,
    graveyardCostCards,
    sourceCounterRemovals,
    targetSeat,
    oppChoiceFilter,
    opponentChoiceChooserSeat,
    exileLandCost,
    hasRemoveAnyCountersCost,
    hasRemoveAllCountersCost,
    secondTargetCounterRemovals,
    activationCostChangeResult,
    targetedCreatureSeatIds,
    payment,
    lifeCost,
    isAnimationAbility,
    isTargetAnimationAbility,
    isTargetBonusAbility,
    isTargetCopyAbility,
    instructions,
    costParts,
    costPartOptions,
    additionalSacrificeSnapshots,
  } = ctx
  if (grantedEquipment?.card?.id) {
    response.stackObject.grantingAuraCardId = grantedEquipment.card.id
  }
  recordFirstActivationReductions(turnState, activationCostChangeResult.usedFirstReductions)
  if (targetedCreatureSeatIds.includes(actorSeatId) && turnState.activeSeatId === actorSeatId) {
    markFirstCreatureTargetActivationUsed(turnState, actorSeatId)
  }
  if (sourceZone === 'hand' && ability.revealSource === true) {
    card.revealedInHand = true
  }
  noteTapAdditions(seats, turnState, response.stackObject, card)
  if (additionalSacrificeSnapshots.length) {
    response.stackObject.paidCosts = [{ kind: 'sacrifice', cards: additionalSacrificeSnapshots }]
  }
  if (ability.restrictions.condition?.type === 'attractionVisitAvailable') {
    card.attractionVisitedTurnNumber = turnState.turnNumber
  }
  const events = []
  if (revealedHandCostCards.length === 2) events.push({
    type: 'cards-revealed', seatId: actorSeatId,
    cardIds: revealedHandCostCards.map((revealed) => revealed.id),
    cardNames: revealedHandCostCards.map((revealed) => revealed.name),
    sourceCardId: card.id,
  })
  notePublicReveals(turnState, seats, events)
  const graveyardDepartureCardIds = []
  let loyaltyCountersRemoved = 0
  if (sourceZone === 'battlefield') recordPermanentActivatedThisTurn(turnState, card)
  if (ability.cost.loyalty !== undefined) {
    const loyaltyDelta = getLoyaltyCostDelta(seats, turnState, actorSeatId, { cardHasRule, hasLostAllAbilities })
    const loyaltyChange = (ability.cost.loyaltyX === true ? -xValue : ability.cost.loyalty) + loyaltyDelta
    if (loyaltyChange < 0) {
      loyaltyCountersRemoved = -loyaltyChange
      card.numberCounter = Math.max(0, (Number.isSafeInteger(card.numberCounter)
        ? card.numberCounter : getCounterAmount(card, 'loyalty')) + loyaltyChange)
      events.push({ type: 'counter-removed', cardId: card.id, seatId: actorSeatId,
        counterType: 'loyalty', amount: -loyaltyChange,
        remaining: card.numberCounter })
    } else {
      const placedLoyalty = loyaltyChange > 0
        ? replacedCounterAmount(seats, turnState, seat, card, 'loyalty', loyaltyChange, { notByEffect: true }).amount
        : 0
      card.numberCounter = (Number.isSafeInteger(card.numberCounter)
        ? card.numberCounter : getCounterAmount(card, 'loyalty')) + placedLoyalty
      if (placedLoyalty > 0) {
        events.push({ type: 'counter-added', cardId: card.id, seatId: actorSeatId,
          counterType: 'loyalty', amount: placedLoyalty,
          remaining: card.numberCounter })
      }
    }
    const previousLoyaltyActivations = card.loyaltyAbilityActivationTurnNumber
        === turnState.turnNumber
      ? Number.isSafeInteger(card.loyaltyAbilityActivationsThisTurn)
        ? card.loyaltyAbilityActivationsThisTurn
        : card.loyaltyAbilityTurnNumber === turnState.turnNumber ? 1 : 0
      : card.loyaltyAbilityTurnNumber === turnState.turnNumber ? 1 : 0
    card.loyaltyAbilityTurnNumber = turnState.turnNumber
    card.loyaltyAbilityActivationTurnNumber = turnState.turnNumber
    card.loyaltyAbilityActivationsThisTurn = previousLoyaltyActivations + 1
    turnState.loyaltyAbilityActivatedTurnNumbersBySeatId ??= {}
    turnState.loyaltyAbilityActivatedTurnNumbersBySeatId[actorSeatId] = turnState.turnNumber
  }
  if (ability.restrictions.oncePerTurn === true) {
    card.activatedAbilityTurnNumbersByIndex ??= {}
    card.activatedAbilityTurnNumbersByIndex[abilityIndex] = turnState.turnNumber
  }
  recordRestrictedActivation(card, abilityIndex, turnState, ability.restrictions.activation)
  if (ability.restrictions.exhaust === true) recordExhaustActivated(turnState, actorSeatId)
  if (ability.restrictions.oncePerObject === true || ability.restrictions.exhaust === true) {
    card.activatedAbilityUsedIndexes ??= []
    card.activatedAbilityUsedIndexes.push(abilityIndex)
  }
  if (sourceZone === 'battlefield' && ability.cost.tap === true) {
    card.rotation = 90
    events.push({
      type: 'permanent-became-tapped',
      cardId: card.id,
      seatId: actorSeatId,
      ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : actorSeatId,
      name: card.name,
      typeLine: card.type_line,
      keywords: card.keywords ?? [],
    })
  }
  // CW3: an exerted permanent won't untap during its controller's next untap
  // step (701.43a); exerting it again changes nothing (701.43b).
  if (sourceZone === 'battlefield' && ability.cost.exert === true) {
    card.doesNotUntapNextTurn = true
    card.exertedTurnNumber = turnState.turnNumber
    // EX2: "whenever you exert a creature".
    events.push({ type: 'creature-exerted', cardId: card.id, seatId: actorSeatId })
  }
  // RV45: a stun counter is removed instead of untapping it; the cost is paid (122.1d, 118.11).
  if (sourceZone === 'battlefield' && ability.cost.untapSource === true) untapPermanentForRules(card, actorSeatId, events)
  if (sourceZone === 'battlefield' && ability.cost.unattachEquipment === true) {
    if (grantedEquipment?.card.attachedToCardId === card.id) {
      const targetCardId = grantedEquipment.card.attachedToCardId
      delete grantedEquipment.card.attachedToCardId
      events.push({
        type: 'equipment-became-unattached',
        cardId: grantedEquipment.card.id,
        seatId: grantedEquipment.seat.id,
        targetCardId,
      })
    }
  }
  if (sourceZone === 'battlefield' && ability.cost.unattachSource === true) {
    const targetCardId = card.attachedToCardId
    delete card.attachedToCardId
    events.push({
      type: 'equipment-became-unattached',
      cardId: card.id,
      seatId: actorSeatId,
      targetCardId,
    })
  }
  if (sourceZone === 'battlefield' && ability.cost.sacrificeGrantedEquipment === true) {
    const sacrifice = sacrificePermanentForRules(seats, turnState, grantedEquipment.card.id)
    if (!sacrifice) {
      turnState.stack.pop()
      return { ok: false, error: 'The Equipment granting this ability could not be sacrificed.' }
    }
    events.push(sacrifice.event)
  }
  if (sourceZone === 'battlefield' && ability.cost.exileGrantedEquipment === true) {
    const exiled = exilePermanentForRules(seats, turnState, grantedEquipment.card.id)
    if (!exiled) {
      turnState.stack.pop()
      return { ok: false, error: 'The Equipment granting this ability could not be exiled.' }
    }
    events.push(exiled.event)
  }
  let remainingCounterCost = ability.cost.additionalPermanent?.action === 'removeCounters'
    ? ability.cost.additionalPermanent.amount
    : 0
  for (const permanent of additionalPermanentCostCards) {
    if (ability.cost.additionalPermanent.action === 'removeCounters') {
      const { counterType } = ability.cost.additionalPermanent
      const removed = Math.min(remainingCounterCost, getCounterAmount(permanent.card, counterType))
      if (removed > 0) {
        adjustPermanentCounter(permanent.card, counterType, -removed)
        events.push({
          type: 'counter-removed',
          cardId: permanent.card.id,
          seatId: permanent.seat.id,
          counterType,
          amount: removed,
          remaining: getCounterAmount(permanent.card, counterType),
        })
        if (counterType === 'oil') turnState.oilCounterChangedThisTurn = turnState.turnNumber
        remainingCounterCost -= removed
      }
      continue
    }
    if (ability.cost.additionalPermanent.action === 'tap') {
      turnIllusionaryMaskFaceUp(permanent.card, permanent.seat.id, events)
      permanent.card.rotation = 90
      events.push({
        type: 'permanent-became-tapped',
        cardId: permanent.card.id,
        seatId: actorSeatId,
      })
      continue
    }
    if (ability.cost.additionalPermanent.action === 'untap') {
      untapPermanentForRules(permanent.card, permanent.seat.id, events)
      continue
    }
    if (ability.cost.additionalPermanent.action === 'returnToHand') {
      const owner = seats.find((item) => item.id === permanent.card.ownerSeatId) ?? permanent.seat
      const returned = moveCardToHand(seats, {
        id: permanent.card.id,
        targetSeatId: owner.id,
      })
      if (!returned.ok) {
        turnState.stack.pop()
        return { ok: false, error: 'The chosen tapped creature could not be returned to its owner’s hand.' }
      }
      continue
    }
    const result = ability.cost.additionalPermanent.action === 'exile'
      ? exilePermanentForRules(seats, turnState, permanent.card.id)
      : sacrificePermanentForRules(seats, turnState, permanent.card.id)
    if (!result) {
      turnState.stack.pop()
      return {
        ok: false,
        error: ability.cost.additionalPermanent.action === 'exile'
          ? 'A chosen permanent could not be exiled to pay the ability cost.'
          : 'A chosen permanent could not be sacrificed to pay the ability cost.',
      }
    }
    if (ability.cost.additionalPermanent.action === 'exile'
      && ability.linkExiledPermanentsToSource === true) {
      const exiledCard = seats.flatMap((owner) => owner.exileCards ?? [])
        .find((item) => item.id === permanent.card.id)
      if (exiledCard && exiledCard.isToken !== true) exiledCard.exiledWithCardId = card.id
    }
    events.push(result.event)
  }
  if (sacrificedLand) {
    const sacrificedLandResult = sacrificePermanentForRules(
      seats,
      turnState,
      sacrificedLand.card.id,
    )
    if (!sacrificedLandResult) {
      turnState.stack.pop()
      return { ok: false, error: 'That land could not be sacrificed to pay the ability cost.' }
    }
    events.push(sacrificedLandResult.event)
  }
  if (sacrificedCreature) {
    const sacrificedCreatureResult = sacrificePermanentForRules(
      seats,
      turnState,
      sacrificedCreature.card.id,
    )
    if (!sacrificedCreatureResult) {
      turnState.stack.pop()
      return { ok: false, error: 'That creature could not be sacrificed to pay the ability cost.' }
    }
    events.push(sacrificedCreatureResult.event)
  }
  if (discardCostCards.length > 0) {
    const madnessCards = []
    for (const discardedCard of discardCostCards) {
      seat.handCards.splice(seat.handCards.indexOf(discardedCard), 1)
      seat.handCount = seat.handCards.length
      markCardDiscardedThisTurn(turnState, discardedCard.id)
      const hasMadness = cardHasEffectiveMadness(seats, turnState, seat, discardedCard)
      if (hasMadness) {
        madnessCards.push(discardedCard)
      } else {
        putCardIntoGraveyard(seat, discardedCard, { from: 'hand', seats, turnState })
      }
      events.push({ type: 'card-discarded', seatId: actorSeatId, cardId: discardedCard.id })
    }
    if (madnessCards.length > 0) {
      seat.pendingMadness = { card: madnessCards[0], additionalCards: madnessCards.slice(1) }
    }
  }
  if (ability.cost.discardHand === true) {
    const discardedCards = [...seat.handCards]
    seat.handCards.length = 0
    seat.handCount = 0
    for (const discardedCard of discardedCards) {
      markCardDiscardedThisTurn(turnState, discardedCard.id)
      putCardIntoGraveyard(seat, discardedCard, { from: 'hand', seats, turnState })
      events.push({ type: 'card-discarded', seatId: actorSeatId, cardId: discardedCard.id })
    }
    seat.graveyardCount = seat.graveyardCards.length
  }
  if (exileLandCost) {
    seat.graveyardCards.splice(seat.graveyardCards.indexOf(exileLandCost), 1)
    seat.graveyardCount = seat.graveyardCards.length
    seat.exileCards ??= []
    seat.exileCards.push(exileLandCost)
    seat.exileCount = seat.exileCards.length
    graveyardDepartureCardIds.push(exileLandCost.id)
  }
  if (graveyardCostCards.length > 0) {
    for (const costCard of graveyardCostCards) {
      seat.graveyardCards.splice(seat.graveyardCards.indexOf(costCard), 1)
      seat.exileCards ??= []
      if (ability.cost.linkGraveyardCards === true) {
        costCard.exiledWithCardId = card.id
      }
      seat.exileCards.push(costCard)
    }
    seat.graveyardCount = seat.graveyardCards.length
    seat.exileCount = seat.exileCards.length
    graveyardDepartureCardIds.push(...graveyardCostCards.map((costCard) => costCard.id))
    // B24: a legacy "Collect evidence N" cost ("whenever you collect evidence").
    if (ability.cost.graveyardTotalManaValue !== undefined) {
      events.push({ type: 'evidence-collected', seatId: actorSeatId, amount: ability.cost.graveyardTotalManaValue,
        cardIds: graveyardCostCards.map((costCard) => costCard.id) })
    }
  }
  if (ability.cost.removeTimeCounters !== undefined) {
    card.timeCounters -= ability.cost.removeTimeCounters
  }
  const sourceCounterPayments = ability.cost.removeCounter === undefined ? []
    : ability.cost.removeCounter.counterType === 'any' ? sourceCounterRemovals
      : [{ counterType: ability.cost.removeCounter.counterType, amount: ability.cost.removeCounter.amount === 'x'
        ? (Number.isSafeInteger(xValue) ? xValue : 0)
        : ability.cost.removeCounter.amount }]
  for (const { counterType, amount } of sourceCounterPayments) {
    const removed = adjustPermanentCounter(card, counterType, -amount)
    if (removed !== -amount) {
      turnState.stack.pop()
      return { ok: false, error: `That ability could not remove the required ${counterType} counters.` }
    }
    events.push({
      type: 'counter-removed',
      cardId: card.id,
      seatId: actorSeatId,
      counterType,
      amount,
      remaining: getCounterAmount(card, counterType),
    })
    if (counterType === 'oil') turnState.oilCounterChangedThisTurn = turnState.turnNumber
  }
  for (const { counterType, amount } of secondTargetCounterRemovals) {
    const removed = adjustPermanentCounter(secondTarget.card, counterType, -amount)
    if (removed !== -amount) {
      turnState.stack.pop()
      return { ok: false, error: `That ability could not remove the required ${counterType} counters.` }
    }
    events.push({
      type: 'counter-removed',
      cardId: secondTarget.card.id,
      seatId: secondTarget.seat.id,
      counterType,
      amount,
      remaining: getCounterAmount(secondTarget.card, counterType),
    })
    if (counterType === 'oil') turnState.oilCounterChangedThisTurn = turnState.turnNumber
  }
  if (ability.cost.addCounter !== undefined) {
    const { counterType, amount } = ability.cost.addCounter
    const added = adjustPermanentCounter(card, counterType, amount)
    if (added !== amount) {
      turnState.stack.pop()
      return { ok: false, error: `That ability could not add the required ${counterType} counters.` }
    }
    events.push({ type: 'counter-added', cardId: card.id, seatId: actorSeatId,
      counterType, amount, total: getCounterAmount(card, counterType) })
  }
  if (ability.removeAllCountersFromGrantedEquipment !== undefined && grantedEquipment) {
    const counterType = ability.removeAllCountersFromGrantedEquipment
    const removed = adjustPermanentCounter(grantedEquipment.card, counterType,
      -grantedEquipmentCounterCost)
    if (removed !== -grantedEquipmentCounterCost) {
      turnState.stack.pop()
      return { ok: false, error: `That ability could not remove all ${counterType} counters.` }
    }
    events.push({ type: 'counter-removed', cardId: grantedEquipment.card.id,
      seatId: grantedEquipment.seat.id, counterType, amount: grantedEquipmentCounterCost,
      remaining: getCounterAmount(grantedEquipment.card, counterType) })
  }
  if (hasRemoveAnyCountersCost && xValue > 0) {
    const { counterType } = ability.cost.removeAnyCounters
    const removed = adjustPermanentCounter(card, counterType, -xValue)
    if (removed !== -xValue) {
      turnState.stack.pop()
      return { ok: false, error: `That ability could not remove the selected ${counterType} counters.` }
    }
    events.push({
      type: 'counter-removed',
      cardId: card.id,
      seatId: actorSeatId,
      counterType,
      amount: xValue,
    })
  }
  if (hasRemoveAllCountersCost) {
    const { counterType } = ability.cost.removeAllCounters
    const removed = adjustPermanentCounter(card, counterType, -xValue)
    if (removed !== -xValue) {
      turnState.stack.pop()
      return { ok: false, error: `That ability could not remove all ${counterType} counters.` }
    }
    events.push({ type: 'counter-removed', cardId: card.id, seatId: actorSeatId,
      counterType, amount: xValue, remaining: getCounterAmount(card, counterType) })
  }
  let sacrifice
  if (sourceZone === 'battlefield' && ability.cost.exileSource !== true
    && ability.cost.sacrificeSource !== false && ability.cost.unattachSource !== true) {
    sacrifice = sacrificePermanentForRules(seats, turnState, card.id)
    if (!sacrifice) {
      turnState.stack.pop()
      return { ok: false, error: 'That land could not be sacrificed to pay the ability cost.' }
    }
    events.push(sacrifice.event)
  } else if (sourceZone === 'battlefield' && ability.cost.exileSource === true) {
    const sourceIndex = seat.battlefieldCards.findIndex((item) => item.id === card.id)
    if (sourceIndex < 0) {
      turnState.stack.pop()
      return { ok: false, error: 'That land could not be exiled to pay the ability cost.' }
    }
    seat.battlefieldCards.splice(sourceIndex, 1)
    countBattlefieldExit(card)
    seat.battlefieldCount = seat.battlefieldCards.length
    seat.exileCards ??= []
    seat.exileCards.push(card)
    seat.exileCount = seat.exileCards.length
  } else if (sourceZone === 'graveyard' && ability.cost.exileSource === true) {
    const sourceIndex = seat.graveyardCards.findIndex((item) => item.id === card.id)
    if (sourceIndex < 0) {
      turnState.stack.pop()
      return { ok: false, error: 'That land could not be exiled to pay the ability cost.' }
    }
    seat.graveyardCards.splice(sourceIndex, 1)
    seat.graveyardCount = seat.graveyardCards.length
    seat.exileCards ??= []
    seat.exileCards.push(card)
    seat.exileCount = seat.exileCards.length
    graveyardDepartureCardIds.push(card.id)
  } else if (sourceZone === 'battlefield' && ability.cost.returnSourceToHand === true) {
    const owner = seats.find((item) => item.id === card.ownerSeatId) ?? seat
    const returned = moveCardToHand(seats, {
      id: card.id,
      targetSeatId: owner.id,
    })
    if (!returned.ok) {
      turnState.stack.pop()
      return { ok: false, error: 'That land could not be returned to its owner\'s hand to pay the ability cost.' }
    }
  } else if (sourceZone === 'battlefield' && ability.cost.putSourceOnLibraryBottom === true) {
    if (ability.cost.tap === true) card.rotation = 90
    const owner = seats.find((item) => item.id === card.ownerSeatId) ?? seat
    const moved = moveCardToLibrary(seats, {
      id: card.id,
      targetSeatId: owner.id,
      position: 'bottom',
    })
    if (!moved.ok) {
      turnState.stack.pop()
      return { ok: false, error: 'That permanent could not be put on the bottom of its owner\'s library to pay the ability cost.' }
    }
  } else if (sourceZone === 'graveyard' && ability.cost.putSourceOnLibraryBottom === true) {
    const owner = seats.find((item) => item.id === card.ownerSeatId) ?? seat
    const moved = moveCardToLibrary(seats, {
      id: card.id,
      sourceZone: 'graveyard',
      sourceSeatId: seat.id,
      targetSeatId: owner.id,
      position: 'bottom',
    })
    if (!moved.ok) {
      turnState.stack.pop()
      return { ok: false, error: 'That card could not be put on the bottom of its owner\'s library to pay the ability cost.' }
    }
    graveyardDepartureCardIds.push(card.id)
  } else if (sourceZone === 'battlefield' && ability.cost.tap === true) {
    card.rotation = 90
  }
  if (ability.cost.millTopCard === true) {
    // The top card, and more with a mill replacement bonus.
    const milledCardIds = (seat.mainDeck ?? []).slice(-Math.min(seat.mainDeck?.length ?? 0,
      1 + getMillReplacementBonus(seats, actorSeatId))).reverse().map((item) => item.id)
    if (milledCardIds.length === 0) {
      turnState.stack.pop()
      return { ok: false, error: 'The top card could not be milled to pay the ability cost.' }
    }
    const milledCards = []
    for (let index = 0; index < milledCardIds.length; index += 1) {
      milledCards.push(seat.mainDeck.pop())
    }
    seat.deckCount = seat.mainDeck.length
    putCardsIntoGraveyard(seat, milledCards, { from: 'library', seats, turnState })
    response.stackObject.pendingResolutionEvents ??= []
    response.stackObject.pendingResolutionEvents.push({
      type: 'cards-milled',
      seatId: actorSeatId,
      cardIds: milledCards.map((card) => card.id)
        .filter((cardId) => typeof cardId === 'string'),
    })
  }
  if (costParts.length) {
    const costPayment = payCostParts(seats, turnState, actorSeatId, card.id, costParts, costPayments ?? [], costPartOptions)
    events.push(...costPayment.events)
    // B24: "whenever you collect evidence" (a collect-evidence activation cost).
    events.push(...evidenceCollectedEvents(costParts, costPayment.paid, actorSeatId))
    // What paid the costs, for effects that refer to it ("the sacrificed creature").
    response.stackObject.paidCosts = [...(response.stackObject.paidCosts ?? []), ...costPayment.paid.map((entry) => ({ kind: entry.kind,
      ...(entry.amount !== undefined ? { amount: entry.amount } : {}),
      ...(entry.result !== undefined ? { result: entry.result } : {}),
      ...(entry.cards ? { cards: entry.cards.map((paidCard) => ({ id: paidCard.id, name: paidCard.name,
        power: paidCard.power, toughness: paidCard.toughness, manaValue: isFaceDownPermanent(paidCard) ? 0 : paidCard.cmc, mana_cost: printedManaCost(paidCard),
          ...(Array.isArray(paidCard.colors) ? { colors: [...paidCard.colors] } : {}),
          ...(typeof paidCard.type_line === 'string' ? { type_line: paidCard.type_line } : {}),
          ...(Array.isArray(paidCard.keywords) ? { keywords: [...paidCard.keywords] } : {}),
          ...(typeof paidCard.oracle_text === 'string' ? { oracle_text: paidCard.oracle_text } : {}),
          ...(paidCard.allCreatureTypes === true ? { allCreatureTypes: true } : {}),
          ...(paidCard.creatureTypesReplaced === true ? { creatureTypesReplaced: true } : {}) })) } : {}) }))]
    // P6.4B: Clay Golem — Roll a d8 as activation cost part sets X to the die roll result.
    const paidDieRoll = costPayment.paid.find((entry) => entry?.kind === 'rollDie' && Number.isSafeInteger(entry.result))
    if (paidDieRoll) response.stackObject.xValue = paidDieRoll.result
  }
  markActivatedSource(seats, response.stackObject, sourceZone)
  const spentLandMana = spendManaPayment(seat, payment)
  // A8N: record mana spent (including Treasure provenance) to activate this ability (e.g. Forsworn Paladin).
  const treasureManaSpent = spentLandMana.filter((source) => source.fromTreasure === true).length
  const activatedManaSpent = manaSpentRecord({
    ...payment,
    ...(treasureManaSpent > 0 ? { treasure: treasureManaSpent } : {}),
  })
  if (Object.keys(activatedManaSpent).length > 0 && response.stackObject) {
    response.stackObject.activatedManaSpent = activatedManaSpent
  }
  if (response.stackObject) {
    response.stackObject.activationManaPaid = snapshotManaPayment(payment)
    response.stackObject.activationManaColorsSpent = extractManaColorsFromPayment(payment)
    response.stackObject.activationTreasureManaSpent = treasureManaSpent
  }
  if (ability.cost.sourceCounter) {
    const { counterType, amount } = ability.cost.sourceCounter
    if (adjustPermanentCounter(card, counterType, -amount) !== -amount) {
      turnState.stack.pop()
      return { ok: false, error: 'The source counter cost could not be paid.' }
    }
    response.stackObject.pendingResolutionEvents ??= []
    response.stackObject.pendingResolutionEvents.push({ type: 'counters-removed',
      cardId: card.id, seatId: actorSeatId, counterType, amount })
  }
  if (ability.noteManaTypeSpent === true) {
    card.lastNotedManaType = Object.entries(payment)
      .find(([, amount]) => amount > 0)?.[0]
  }
  if (ability.cost.energyX === true) {
    seat.energyCounters = (Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0) - xValue
    markEnergyPaidOrLostThisTurn(turnState, seat.id, xValue)
  }
  if (ability.cost.energy > 0) {
    seat.energyCounters -= ability.cost.energy
    markEnergyPaidOrLostThisTurn(turnState, seat.id, ability.cost.energy)
  }
  const copyProvenance = spentLandMana.filter((source) =>
    source.effect?.type === 'copySpellOrAbility')
  const copyTriggers = []
  const copyTriggerDefinitions = []
  const seenCopySources = new Set()
  for (const source of copyProvenance) {
    // RV46R: one for all the mana of an activation (engine/mana-spend-programs.mjs).
    if (seenCopySources.has(spendEffectKey(source))) continue
    seenCopySources.add(spendEffectKey(source))
    if (!copyTriggers.some((event) => event.sourceCardId === source.sourceCardId)) copyTriggers.push({
      type: 'land-mana-spent',
      cardId: card.id,
      seatId: actorSeatId,
      sourceCardId: source.sourceCardId,
      stackObjectId: response.stackObject.id,
    })
    copyTriggerDefinitions.push({
      eventType: 'land-mana-spent',
      filterSourceCardId: source.sourceCardId,
      controllerSeatId: actorSeatId,
      sourceCardSnapshot: {
        id: source.sourceCardId,
        name: source.sourceCardName,
        type_line: 'Land',
      },
      label: `${source.sourceCardName}'s mana ability`,
      instructions: [{ type: 'effectProgram', program: [{ op: 'copyStackObject', mayChooseNewTargets: true,
        source: structuredClone(response.stackObject) }] }],
    })
  }
  // P6.4B: Dynaheir, Invoker Adept — when you next activate a non-mana ability this turn spending 4+ mana, copy it.
  if (ability.mana?.ability !== true && totalManaInPayment(payment) >= 4) {
    const dynaheirEff = (turnState.playerEffects ?? []).find((e) =>
      e?.kind === 'copyNextNonManaAbility4PlusMana'
      && e.seatId === actorSeatId
      && e.used !== true
      && (e.expiresAtTurnNumber === undefined || e.expiresAtTurnNumber >= (turnState.turnNumber ?? 0)))
    if (dynaheirEff) {
      dynaheirEff.used = true
      const dynaId = dynaheirEff.sourceCardId || card.id
      copyTriggers.push({
        type: 'land-mana-spent',
        cardId: card.id,
        seatId: actorSeatId,
        sourceCardId: dynaId,
        stackObjectId: response.stackObject.id,
      })
      copyTriggerDefinitions.push({
        eventType: 'land-mana-spent',
        filterSourceCardId: dynaId,
        controllerSeatId: actorSeatId,
        sourceCardSnapshot: { id: dynaId, name: 'Dynaheir, Invoker Adept', type_line: 'Creature' },
        label: 'Copy activated ability (4+ mana spent)',
        instructions: [{ type: 'effectProgram', program: [{ op: 'copyStackObject', mayChooseNewTargets: true,
          source: structuredClone(response.stackObject) }] }],
      })
    }
  }
  if (targetSeat && targetSeat.id !== actorSeatId
    || target && target.seat.id !== actorSeatId
    || graveyardTarget && seats.some((item) => item.id !== actorSeatId
      && item.graveyardCards?.includes(graveyardTarget))) {
    events.push({
      type: 'crime-committed',
      seatId: actorSeatId,
      targetSeatId: targetSeat?.id ?? target?.seat.id
        ?? seats.find((item) => item.graveyardCards?.includes(graveyardTarget))?.id,
      targetCardId: target?.card.id ?? graveyardTarget?.id,
    })
  }
  const tapEvents = events.filter((event) => event.type === 'permanent-became-tapped')
  if (ability.mana.ability === true && tapEvents.length > 0) {
    response.stackObject.pendingResolutionEvents ??= []
    response.stackObject.pendingResolutionEvents.push(...tapEvents)
  }
  const untapEvents = events.filter((event) => event.type === 'permanent-became-untapped')
  const activationTapEvents = ability.mana.ability === true
    ? []
    : [...tapEvents, ...untapEvents]
  const stackPutEvents = ability.mana.ability !== true && Array.isArray(response.stackObject?.targets) && response.stackObject.targets.length === 1
    ? [{ type: 'stack-object-put-on-stack', stackObjectId: response.stackObject.id, seatId: actorSeatId }]
    : []
  const psychicBattleTargetEvents = ability.mana.ability !== true && (
    target || targetSeat || (Array.isArray(response.stackObject?.targets) && response.stackObject.targets.length > 0)
  ) ? [{ type: 'target-chosen', stackObjectId: response.stackObject.id, seatId: actorSeatId }] : []
  if (ability.cost.loyalty !== undefined && response.stackObject) {
    response.stackObject.isLoyaltyAbility = true
  }
  if (ability.restrictions.witheringWispsSnowSwampLimit === true) {
    incrementWitheringWispsUsedCount(turnState, card)
  }
  if (sourceZone === 'graveyard') {
    recordActivatedAbilityFromGraveyard(turnState, actorSeatId)
  }
  if (ability.restrictions.cantBeCopied === true && response.stackObject) {
    response.stackObject.cantBeCopied = true
  }
  const sacrificedPermanentForActivation = ability.cost.sacrificeSource === true
    || Boolean(ability.cost.additionalPermanentCost?.kind === 'sacrifice')
    || ability.cost.sacrificeCreature === true
    || ability.cost.sacrificeArtifact === true
    || ability.cost.sacrificeNonlandPermanent === true
    || (response.stackObject?.paidCosts ?? []).some((e) => e?.kind === 'sacrifice' && (e.cards?.length ?? 0) > 0)
  const activationEvents = [...stackPutEvents, ...psychicBattleTargetEvents, {
    type: 'activated-ability-activated',
    cardId: card.id,
    sourceCardId: card.id,
    seatId: actorSeatId,
    sourceZone,
    // The controller of the permanent whose ability it is (a player may activate another player's permanent).
    sourceControllerSeatId: findBattlefieldCard(seats, card.id)?.seat.id ?? actorSeatId,
    isManaAbility: ability.mana.ability === true,
    isLoyaltyAbility: ability.cost.loyalty !== undefined,
    ...(sacrificedPermanentForActivation ? { sacrificedPermanent: true } : {}),
    ...(ability.restrictions.exhaust === true ? { isExhaust: true } : {}),
    ...(ability.cost.manaX === true || ability.cost.energyX === true || ability.cost.loyaltyX === true ? { hasXInCost: true } : {}),
    ...(loyaltyCountersRemoved > 0 ? { loyaltyCountersRemoved } : {}),
    // O21J: whether {T} is in the activation cost ("without {T} in its activation cost").
    hasTapCost: ability.cost.tap === true,
    ...(lifeCost > 0 ? { lifePaid: lifeCost } : {}),
    ...(treasureManaSpent > 0 ? { treasureManaSpent: true } : {}),
    stackObjectId: response.stackObject.id,
    stackObjectSnapshot: structuredClone(response.stackObject),
  }]
  if (ability?.chooseModeOnActivation === true) {
    recordDilemmaFaced(turnState, actorSeatId, card.id, activationEvents)
  }
  const activationTargetSeatIds = [...new Set([
    ...(Number.isSafeInteger(targetSeatId) ? [targetSeatId] : []),
    ...(Array.isArray(selectedTargetSeatIds) ? selectedTargetSeatIds : []),
    ...(ability.target.additionalDamage === true && Number.isSafeInteger(damageTargetSeatId)
      ? [damageTargetSeatId] : []),
  ])]
  const activationTargetEvents = [
    ...(request?.randomTargetSelected === true ? [{ type: 'random-target-selected', seatId: actorSeatId, cardId: card.id }] : []),
    // TM1: a permanent the ability targets "becomes the target" too (Ward,
    // "whenever a creature becomes the target of a spell or ability").
    ...(target ? [{
      type: 'ability-targeted',
      cardId: card.id,
      seatId: actorSeatId,
      targetCardId: target.card.id,
      stackObjectId: response.stackObject.id,
    }] : []),
    ...activationTargetSeatIds.map((targetSeatId) => ({
      type: 'ability-targeted',
      cardId: card.id,
      seatId: actorSeatId,
      targetSeatId,
      stackObjectId: response.stackObject.id,
    })),
  ]
  if (graveyardDepartureCardIds.length > 0) {
    events.push({
      type: 'cards-left-graveyard',
      seatId: actorSeatId,
      cardIds: [...new Set(graveyardDepartureCardIds)],
    })
  }
  const graveyardTriggerEvents = events.filter((event) => event.type === 'cards-left-graveyard')
  const sacrificeCostEvents = events.filter((event) => event.type === 'creature-died' || isSacrificeEvent(event))
  const counterCostEvents = events.filter((event) =>
    ['counter-added', 'counter-removed'].includes(event.type))
  // RV42: counters removed to pay a cost are removed by the player who pays it.
  for (const event of counterCostEvents) if (event.type === 'counter-removed') noteCounterRemover(event, actorSeatId)
  const exileCostEvents = []
  if (Number.isSafeInteger(ability.cost.exileTopCards)) {
    const exiledCards = []
    for (let index = 0; index < ability.cost.exileTopCards; index += 1) {
      const [exiled] = seat.mainDeck.splice(-1, 1)
      exiled.ownerSeatId ??= seat.id
      seat.exileCards ??= []
      seat.exileCards.push(exiled)
      exiledCards.push(exiled)
      events.push({ type: 'card-exiled', seatId: seat.id, cardId: exiled.id,
        sourceCardId: card.id })
      exileCostEvents.push(events.at(-1))
    }
    seat.deckCount = seat.mainDeck.length
    seat.exileCount = seat.exileCards.length
    if (exiledCards.length > 0 && response.stackObject) {
      response.stackObject.exiledTopLibraryManaValue = Number.isSafeInteger(exiledCards[0]?.cmc) ? exiledCards[0].cmc : 0
    }
    events.push({ type: 'cards-exiled-as-cost', seatId: seat.id,
      sourceCardId: card.id, cardIds: exiledCards.map((item) => item.id) })
  }
  if (activationSource.stackSpell && response.stackObject) {
    response.stackObject.sourceStackObjectId = activationSource.stackSpell.id
  }
  if (costStackObject) {
    const spellIndex = turnState.stack.indexOf(costStackObject)
    if (spellIndex >= 0) turnState.stack.splice(spellIndex, 1)
    if (costStackObject.spellCopy !== true && costStackObject.cardSnapshot) {
      const spellOwnerId = costStackObject.ownerSeatId
        ?? costStackObject.cardSnapshot.ownerSeatId
        ?? actorSeatId
      const spellOwner = seats.find((item) => item.id === spellOwnerId) ?? seat
      const exiledSpell = restoreSpellFaceCard(structuredClone(costStackObject.cardSnapshot))
      exiledSpell.ownerSeatId ??= spellOwner.id
      spellOwner.exileCards ??= []
      spellOwner.exileCards.push(exiledSpell)
      spellOwner.exileCount = spellOwner.exileCards.length
      events.push({ type: 'card-exiled', seatId: spellOwner.id,
        cardId: exiledSpell.id, sourceCardId: card.id,
        exiledAsCostForStackObjectId: response.stackObject.id })
      exileCostEvents.push(events.at(-1))
    }
  }
  const activationTriggerEvents = [
    ...copyTriggers,
    ...activationTapEvents,
    ...activationEvents,
    ...activationTargetEvents,
    ...graveyardTriggerEvents,
    ...sacrificeCostEvents,
    ...counterCostEvents,
    ...exileCostEvents,
  ]
  // PRE45: what a mana ability's costs trigger is queued once it has resolved (605.3b, 603.3).
  const queuedTriggerCount = ability.mana.ability === true ? 0 : queueTriggeredAbilities(
    seats,
    turnState,
    activationTriggerEvents,
    [
      ...getBattlefieldTriggeredAbilities(
        seats, [...activationTapEvents, ...activationEvents, ...activationTargetEvents,
          ...graveyardTriggerEvents, ...sacrificeCostEvents, ...counterCostEvents,
          ...exileCostEvents], turnState,
      ),
      ...copyTriggerDefinitions,
    ],
  )
  if (lifeCost > 0) {
    const lifePayEvents = []
    payLifeWithReplacement(seats, turnState, seat, lifeCost, lifePayEvents, markSeatLostLifeThisTurn)
    events.push(...lifePayEvents)
    if (ability.mana.ability !== true && lifePayEvents.length > 0) {
      queueTriggeredAbilities(seats, turnState, lifePayEvents, getBattlefieldTriggeredAbilities(seats, lifePayEvents, turnState))
      for (const event of lifePayEvents) costEventsAlreadyQueued.add(event)
    }
    if (ability.mana.ability !== true) events.push(...performStateBasedActions(seats, turnState).events)
  }
  if (ability.mana.ability !== true) for (const event of activationTriggerEvents) costEventsAlreadyQueued.add(event)
  if (ability.target.opponentChoosesCreature === true || ability.target.opponentChooses === true) {
    // "Target creature/any target of an opponent's choice": the chosen
    // opponent picks the target as the ability is put on the stack (CR 602.2b).
    const instructionIndex = response.stackObject.instructions.findIndex((instruction) =>
      ability.target.opponentChooses === true ? instruction.secondTargetCardId === 'opponentChoiceCard'
        : instruction.targetCardId === 'opponentChoiceCard')
    const chooserId = opponentChoiceChooserSeat?.id ?? targetSeat?.id
    const targetSpec = oppChoiceFilter === 'anyDamageTarget'
      ? { requirePermanent: true, requireAnyDamageTarget: true, requirePlayer: true }
      : oppChoiceFilter === 'anyCreature'
        ? { requireCreature: true }
        : { requireCreature: true, requireOpponentControlled: true, requireControllerSeatId: chooserId }
    const promptText = oppChoiceFilter === 'anyDamageTarget'
      ? `${card.name.slice(0, 200)}: choose any target.`
      : oppChoiceFilter === 'anyCreature'
        ? `${card.name.slice(0, 200)}: choose target creature.`
        : `${card.name.slice(0, 200)}: choose target creature you control.`
    const started = startProcedure(seats, turnState, { kind: 'activationTarget', controllerSeatId: actorSeatId,
      stackObjectId: response.stackObject.id, sourceCardId: card.id, label: card.name, program: [
        { do: 'chooseTarget', chooser: { seat: chooserId }, addTarget: true, bind: 'opponentChoice',
          prompt: promptText,
          target: targetSpec },
        { op: 'mark', mark: 'instructionCardChosen', cardFrom: 'opponentChoice', data: { instructionIndex } },
      ] }, events)
    if (started.status === 'error') return { ok: false, error: started.error }
  } else if (ability.target.opponentChoosesRedirect === true) {
    // Nova Pentacle: the targeted opponent chooses the creature they control
    // that receives the redirected damage, as the ability is put on the stack.
    const instructionIndex = response.stackObject.instructions.findIndex((instruction) =>
      instruction.targetCardId === 'opponentChoiceCard')
    const started = startProcedure(seats, turnState, { kind: 'activationTarget', controllerSeatId: actorSeatId,
      stackObjectId: response.stackObject.id, sourceCardId: card.id, label: card.name, program: [
        { do: 'chooseTarget', chooser: { seat: targetSeat.id }, addTarget: true, bind: 'opponentChoice',
          prompt: `${card.name.slice(0, 200)}: choose a creature you control to receive the next damage from the chosen source.`,
          target: { requireCreature: true, requireOpponentControlled: true, requireControllerSeatId: targetSeat.id } },
        { op: 'mark', mark: 'instructionCardChosen', cardFrom: 'opponentChoice', data: { instructionIndex } },
      ] }, events)
    if (started.status === 'error') return { ok: false, error: started.error }
  }
  const untilNextTurn = card.activatedAbilitiesDisabledUntilNextTurn
  if (untilNextTurn && turnState.turnNumber > untilNextTurn.turnNumber
    && turnState.activeSeatId === untilNextTurn.controllerSeatId) {
    delete card.activatedAbilitiesDisabledUntilNextTurn
  }
  turnState.passedPrioritySeatIds = []
  const manaResolution = ability.mana.ability === true
    ? resolveManaAbility(seats, turnState, response.stackObject, [...new Set([...events, ...activationTriggerEvents])]) : null
  if (manaResolution && !manaResolution.ok) return manaResolution
  return {
    ok: true,
    cardName: card.name,
    ability: ability.effect.some((instruction) => instruction.program?.some((step) => step.op === 'fight'))
      ? 'fight creatures'
      : ability.effect.some((instruction) =>
        instruction.program?.[1]?.objects?.all?.manaValueIsBound === 'manaValue'
        || isDestroyPermanentInstruction(instruction))
        ? 'destroy a permanent'
        : ability.effect.some((instruction) => instruction.program?.[1]?.objects?.all?.notBound === 'saved')
          ? 'destroy creatures'
          : ability.effect.some((instruction) => isDealDamageToEachOpponentInstruction(instruction))
            ? 'deal damage to each opponent'
                    : ability.effect.some((instruction) => isCreateTokensInstruction(instruction))
                      ? 'create creature tokens'
                      : `resolve ${card.name}'s ability`,
    ...(ability.target.opponentChoosesRedirect === true || ((ability.target.opponentChoosesCreature === true
      || ability.target.opponentChooses === true) && turnState.pendingKeywordChoice)
      ? { waitingForChoice: true } : {}),
    ...(lifeCost > 0 ? { lifePaid: lifeCost } : {}),
    ...(manaResolution ? { manaAbilityResolved: true, ...(manaResolution.waitingForChoice ? { waitingForChoice: true } : {}) } : {}),
    ...(queuedTriggerCount + (manaResolution?.queuedTriggerCount ?? 0) > 0
      ? { queuedTriggerCount: queuedTriggerCount + (manaResolution?.queuedTriggerCount ?? 0) } : {}),
    ...((manaResolution?.events ?? events).length > 0 ? { events: manaResolution?.events ?? events } : {}),
    ...(sacrifice ? {
      event: sacrifice.event,
      source: sacrifice.source,
      destination: sacrifice.destination,
    } : {}),
  }
}

// PRE45 (605.3b): an activated mana ability resolves immediately after it is activated, before anything on the stack and
// without priority for anyone. Only then are the triggers of its costs and of its mana put on the stack. A choice its effect
// asks for (a color) leaves it waiting on top of the stack; the answer finishes it.
function resolveManaAbility(seats, turnState, stackObject, events) {
  stackObject.pendingResolutionEvents = [...new Set([...(stackObject.pendingResolutionEvents ?? []), ...events])]
  const resolution = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
  if (!resolution.ok) {
    const index = turnState.stack.indexOf(stackObject)
    if (index >= 0) turnState.stack.splice(index, 1)
    return resolution
  }
  for (const event of resolution.events ?? []) costEventsAlreadyQueued.add(event)
  for (const event of events) costEventsAlreadyQueued.add(event)
  // P6.3D: Tyvar the Bellicose ("Whenever a mana ability of this creature resolves, put +1/+1 counters equal to the amount of mana produced").
  const totalManaProduced = (resolution.events ?? [])
    .filter((ev) => ev?.type === 'mana-produced' && ev.sourceCardId === stackObject.sourceCardId && Number.isSafeInteger(ev.amount) && ev.amount > 0)
    .reduce((sum, ev) => sum + ev.amount, 0)
  let extraQueued = 0
  if (totalManaProduced > 0 && typeof stackObject.sourceCardId === 'string') {
    const resolvedEvent = {
      type: 'mana-ability-resolved',
      sourceCardId: stackObject.sourceCardId,
      cardId: stackObject.sourceCardId,
      seatId: stackObject.controllerSeatId,
      amount: totalManaProduced,
    }
    extraQueued = queueTriggeredAbilities(
      seats,
      turnState,
      [resolvedEvent],
      getBattlefieldTriggeredAbilities(seats, [resolvedEvent], turnState),
    )
  }
  return { ok: true, events: resolution.events ?? events, queuedTriggerCount: (resolution.queuedTriggerCount ?? 0) + extraQueued,
    waitingForChoice: resolution.pendingKeywordChoice === true || resolution.waitingForChoice === true }
}
