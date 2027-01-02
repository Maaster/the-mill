import { cardHasRule, getMillReplacementBonus } from '../card-rules.mjs'
import { recordRestrictedActivation } from '../engine/activation-cost-helpers.mjs'
import { payCostParts } from '../engine/costs.mjs'
import { getLoyaltyCostDelta } from '../engine/domains/ability-grants-and-emblems.mjs'
import { cardHasEffectiveMadness, exileCardForMadness } from '../engine/domains/casting-and-spells.mjs'
import { extractManaColorsFromPayment, snapshotManaPayment } from '../engine/domains/mana-rules.mjs'
import { recordPermanentActivatedThisTurn } from '../engine/domains/planeswalkers-and-loyalty.mjs'
import { evidenceCollectedEvents } from '../engine/exile-and-escape-helpers.mjs'
import { recordExhaustActivated } from '../engine/keyword-action-costs.mjs'
import { isFaceDownPermanent, markActivatedSource, printedManaCost } from '../engine/object-characteristics.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { spendManaPayment } from '../rules-mana.mjs'
import { manaSpentRecord } from '../rules-mana/mana-restrictions.mjs'
import {
  exilePermanentForRules,
  markCardDiscardedThisTurn,
  markEnergyPaidOrLostThisTurn,
  sacrificePermanentForRules,
  turnIllusionaryMaskFaceUp,
  untapPermanentForRules,
} from '../rules-state.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { putCardIntoGraveyard, putCardsIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../rules-state/rules-counters.mjs'
import { moveCardToHand, moveCardToLibrary } from '../table/card-movement.mjs'

export function commitActivationCosts(seats, turnState, request, ctx, response, events) {
  const { actorSeatId, abilityIndex, costPayments } = request
  const {
    seat,
    card,
    sourceZone,
    ability,
    grantedEquipment,
    grantedEquipmentCounterCost,
    discardCostCards,
    sacrificedCreature,
    additionalPermanentCostCards,
    sacrificedLand,
    xValue,
    secondTarget,
    graveyardCostCards,
    sourceCounterRemovals,
    exileLandCost,
    hasRemoveAnyCountersCost,
    hasRemoveAllCountersCost,
    secondTargetCounterRemovals,
    payment,
    costParts,
    costPartOptions,
  } = ctx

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
    const previousLoyaltyActivations = card.loyaltyAbilityActivationTurnNumber === turnState.turnNumber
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
  if (sourceZone === 'battlefield' && ability.cost.exert === true) {
    card.doesNotUntapNextTurn = true
    card.exertedTurnNumber = turnState.turnNumber
    events.push({ type: 'creature-exerted', cardId: card.id, seatId: actorSeatId })
  }
  if (sourceZone === 'battlefield' && ability.cost.untapSource === true) untapPermanentForRules(card, actorSeatId, events)
  if (sourceZone === 'battlefield' && ability.cost.unattachEquipment === true) {
    if (grantedEquipment?.card.attachedToCardId === card.id) {
      const attachedId = grantedEquipment.card.attachedToCardId
      delete grantedEquipment.card.attachedToCardId
      events.push({
        type: 'equipment-became-unattached',
        cardId: grantedEquipment.card.id,
        seatId: grantedEquipment.seat.id,
        targetCardId: attachedId,
      })
    }
  }
  if (sourceZone === 'battlefield' && ability.cost.unattachSource === true) {
    const attachedId = card.attachedToCardId
    delete card.attachedToCardId
    events.push({
      type: 'equipment-became-unattached',
      cardId: card.id,
      seatId: actorSeatId,
      targetCardId: attachedId,
    })
  }
  if (sourceZone === 'battlefield' && ability.cost.sacrificeGrantedEquipment === true) {
    const sacrificedEq = sacrificePermanentForRules(seats, turnState, grantedEquipment.card.id)
    if (!sacrificedEq) {
      turnState.stack.pop()
      return { ok: false, error: 'The Equipment granting this ability could not be sacrificed.' }
    }
    events.push(sacrificedEq.event)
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
    const sacrificedLandResult = sacrificePermanentForRules(seats, turnState, sacrificedLand.card.id)
    if (!sacrificedLandResult) {
      turnState.stack.pop()
      return { ok: false, error: 'That land could not be sacrificed to pay the ability cost.' }
    }
    events.push(sacrificedLandResult.event)
  }
  if (sacrificedCreature) {
    const sacrificedCreatureResult = sacrificePermanentForRules(seats, turnState, sacrificedCreature.card.id)
    if (!sacrificedCreatureResult) {
      turnState.stack.pop()
      return { ok: false, error: 'That creature could not be sacrificed to pay the ability cost.' }
    }
    events.push(sacrificedCreatureResult.event)
  }
  if (discardCostCards.length > 0) {
    for (const discardedCard of discardCostCards) {
      seat.handCards.splice(seat.handCards.indexOf(discardedCard), 1)
      seat.handCount = seat.handCards.length
      markCardDiscardedThisTurn(turnState, discardedCard.id)
      const madnessExile = cardHasEffectiveMadness(seats, turnState, seat, discardedCard)
        ? exileCardForMadness(seats, seat, discardedCard)
        : null
      if (!madnessExile) {
        putCardIntoGraveyard(seat, discardedCard, { from: 'hand', seats, turnState })
      }
      events.push({
        type: 'card-discarded',
        seatId: actorSeatId,
        cardId: discardedCard.id,
        cardName: discardedCard.name,
        ...(madnessExile?.madnessEventFields ?? {}),
      })
    }
  }
  if (ability.cost.discardHand === true) {
    const discardedCards = [...seat.handCards]
    seat.handCards.length = 0
    seat.handCount = 0
    for (const discardedCard of discardedCards) {
      markCardDiscardedThisTurn(turnState, discardedCard.id)
      const madnessExile = cardHasEffectiveMadness(seats, turnState, seat, discardedCard)
        ? exileCardForMadness(seats, seat, discardedCard)
        : null
      if (!madnessExile) {
        putCardIntoGraveyard(seat, discardedCard, { from: 'hand', seats, turnState })
      }
      events.push({
        type: 'card-discarded',
        seatId: actorSeatId,
        cardId: discardedCard.id,
        cardName: discardedCard.name,
        ...(madnessExile?.madnessEventFields ?? {}),
      })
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
      if (ability.cost.linkGraveyardCards === true
        || (sourceZone === 'battlefield' && ability.cost.graveyardTotalManaValue !== undefined)) {
        costCard.exiledWithCardId = card.id
      }
      seat.exileCards.push(costCard)
    }
    seat.graveyardCount = seat.graveyardCards.length
    seat.exileCount = seat.exileCards.length
    graveyardDepartureCardIds.push(...graveyardCostCards.map((costCard) => costCard.id))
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
    const removed = adjustPermanentCounter(grantedEquipment.card, counterType, -grantedEquipmentCounterCost)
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
    events.push({ type: 'counter-removed', cardId: card.id, seatId: actorSeatId, counterType, amount: xValue })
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
    const exiled = exilePermanentForRules(seats, turnState, card.id)
    if (!exiled) {
      turnState.stack.pop()
      return { ok: false, error: 'That land could not be exiled to pay the ability cost.' }
    }
    events.push(exiled.event)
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
    const returned = moveCardToHand(seats, { id: card.id, targetSeatId: owner.id })
    if (!returned.ok) {
      turnState.stack.pop()
      return { ok: false, error: 'That land could not be returned to its owner\'s hand to pay the ability cost.' }
    }
  } else if (sourceZone === 'battlefield' && ability.cost.putSourceOnLibraryBottom === true) {
    if (ability.cost.tap === true) card.rotation = 90
    const owner = seats.find((item) => item.id === card.ownerSeatId) ?? seat
    const moved = moveCardToLibrary(seats, { id: card.id, targetSeatId: owner.id, position: 'bottom' })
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
      cardIds: milledCards.map((c) => c.id).filter((id) => typeof id === 'string'),
    })
  }
  if (costParts.length) {
    const costPayment = payCostParts(seats, turnState, actorSeatId, card.id, costParts, costPayments ?? [], costPartOptions)
    events.push(...costPayment.events)
    events.push(...evidenceCollectedEvents(costParts, costPayment.paid, actorSeatId))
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
    const paidDieRoll = costPayment.paid.find((entry) => entry?.kind === 'rollDie' && Number.isSafeInteger(entry.result))
    if (paidDieRoll) response.stackObject.xValue = paidDieRoll.result
  }
  markActivatedSource(seats, response.stackObject, sourceZone)
  const spentLandMana = spendManaPayment(seat, payment)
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
    card.lastNotedManaType = Object.entries(payment).find(([, amount]) => amount > 0)?.[0]
  }
  if (ability.cost.energyX === true) {
    seat.energyCounters = (Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0) - xValue
    markEnergyPaidOrLostThisTurn(turnState, seat.id, xValue)
  }
  if (ability.cost.energy > 0) {
    seat.energyCounters -= ability.cost.energy
    markEnergyPaidOrLostThisTurn(turnState, seat.id, ability.cost.energy)
  }
  return {
    ok: true,
    graveyardDepartureCardIds,
    loyaltyCountersRemoved,
    sacrifice,
    spentLandMana,
    treasureManaSpent,
  }
}
