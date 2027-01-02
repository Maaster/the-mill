// Returning cards from graveyards to the battlefield or a hand. Shared by
// the legacy executors and the effect engine.

import { counterAddedEvent } from '../engine/counter-helpers.mjs'
import { replacedCounterAmount } from './counter-replacements.mjs'
import { placePrintedEntryCounters } from '../engine/entry-counters.mjs'
import { isBattlefieldEntryProhibitedFromZone, cardHasRule } from '../card-rules.mjs'
import { shouldKeepCountersOnMove } from '../engine/domains/layers-and-text.mjs'
import { stripZoneChangeCounters } from '../engine/zone-generation.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, getKeywordValue, hasKeyword } from '../rules-characteristics.mjs'
import { moveCardToHand } from '../table/card-movement.mjs'
import { getCounterProperty } from './rules-counters.mjs'
import { isFlipCard } from '../faces/face-facts.mjs'
import { isTransformingCard, setTransformed } from '../faces/transform.mjs'
import {
  applyEntryBloodthirst,
  attachEquipmentToTarget,
  auraHasNothingToEnchant,
  bloodthirstCounterAmount,
  findAvailableBattlefieldPosition,
} from '../rules-permanents.mjs'

// ZN2: the counters a creature card returned from a graveyard may enter with,
// besides +1/+1 and finality counters.
export const ENTRY_COUNTER_TYPES = Object.freeze(['-1/-1', 'flying', 'first strike', 'deathtouch', 'hexproof',
  'indestructible', 'lifelink', 'menace', 'reach', 'trample', 'vigilance', 'time',
  // B18: "with a corpse counter on it" (From the Catacombs).
  'corpse',
  // B21: "with a mannequin counter on it" (Makeshift Mannequin).
  'mannequin'])

// SU1: "Vanishing" without a number (702.63b, Tidewalker): only the upkeep
// and sacrifice abilities; its time counters come from elsewhere.
export function hasNumberlessVanishing(card) {
  return /(?:^|\n)Vanishing(?: \(|$|\n)/.test(String(card?.oracle_text ?? ''))
}

export function initializeKeywordCounters(card) {
  const characteristics = deriveCardCharacteristics(card)
  for (const [keyword, property] of [['Fading', 'fadeCounters'], ['Vanishing', 'timeCounters']]) {
    if (keyword === 'Vanishing' && hasNumberlessVanishing(card)) continue
    const amount = getKeywordValue(card, keyword)
    if (hasKeyword(characteristics, keyword) && amount === null) {
      return `${card.name} needs a structured ${keyword} value.`
    }
    if (amount === null
      && !(property === 'timeCounters'
        && (card.impendingUntilCounterless === true || card.impendingPaid === true))) {
      delete card[property]
    }
    else card[property] = amount
  }
  if (hasKeyword(characteristics, 'Cumulative upkeep')) card.ageCounters = 0
  else delete card.ageCounters
  delete card.enlistPowerBonus
  return null
}

export function returnGraveyardPermanentToBattlefield(
  seats,
  turnState,
  targetCardId,
  controller,
  events,
  options = {},
) {
  const owner = seats.find((seat) =>
    (seat.graveyardCards ?? []).some((card) =>
      card.id === targetCardId && card.isToken !== true))
  const card = owner?.graveyardCards.find((candidate) =>
    candidate.id === targetCardId && candidate.isToken !== true)
  const transformed = options?.transformed === true
  if (!owner || !card
    // 712.14a / 710: a card that isn't a transforming DFC (or a flip card returning flipped) cannot return transformed.
    || (transformed && !isTransformingCard(card) && !isFlipCard(card))
    // RV38S (CR 304.4 / 307.4 / 712.14a): an instant or sorcery face can never enter the battlefield.
    || /\b(?:Instant|Sorcery)\b/i.test(transformed ? (card.card_faces?.[1]?.type_line ?? '') : (card.card_faces?.[0]?.type_line ?? card.type_line ?? ''))
    || isBattlefieldEntryProhibitedFromZone(seats, card, 'graveyard', turnState)
    || !transformed && auraHasNothingToEnchant(seats, turnState, card, controller?.id)) return
  if (options?.attachToSeatId !== undefined) {
    const targetSeat = seats.find((seat) => seat.id === options.attachToSeatId && !seat.isEliminated)
    if (!targetSeat) return
  }
  const position = findAvailableBattlefieldPosition(controller)
  const baseCard = shouldKeepCountersOnMove(card, 'battlefield', cardHasRule)
    ? { ...card }
    : stripZoneChangeCounters({ ...card })
  const returnedCard = {
    ...baseCard,
    ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : owner.id,
    isFlipped: false,
    isTransformed: false,
    isMorphedFaceDown: false,
    isDisguisedFaceDown: false,
    isCloakedFaceDown: false,
    isManifestedFaceDown: false,
    rotation: 0,
    x: position.x,
    y: position.y,
    enteredTurnNumber: turnState.turnNumber,
    damageMarked: 0,
    deathtouchDamageMarked: false,
    plusOneCounters: 0,
    minusOneCounters: 0,
    showPlusOneCounters: false,
    isRenowned: false,
  }
  delete returnedCard.attachedToCardId
  delete returnedCard.attachedToSeatId
  delete returnedCard.attachedToGraveyardCardId
  delete returnedCard.p65eAnimateDeadTargetId
  delete returnedCard.p65eAnimateDeadTargetExits
  delete returnedCard.returnToBattlefieldAtNextEndStep
  delete returnedCard.returnToBattlefieldAtNextEndStepControllerSeatId
  delete returnedCard.returnToBattlefieldAtNextEndStepSourceCardId
  if (transformed) setTransformed(returnedCard, true)
  if (options?.attachToSeatId !== undefined) returnedCard.attachedToSeatId = options.attachToSeatId
  const counterError = initializeKeywordCounters(returnedCard)
  if (counterError) return counterError
  if (Array.isArray(options?.counters)) {
    for (const { type, amount } of options.counters) {
      const property = ENTRY_COUNTER_TYPES.includes(type) ? getCounterProperty(type) : null
      if (!property || !Number.isSafeInteger(amount) || amount <= 0) continue
      const placed = replacedCounterAmount(seats, turnState, controller, returnedCard, type, amount).amount
      if (placed <= 0) continue
      returnedCard[property] = (Number.isSafeInteger(returnedCard[property]) ? returnedCard[property] : 0) + placed
      events.push(counterAddedEvent({ cardId: returnedCard.id, seatId: controller.id, counterType: type, amount: placed }, controller.id))
    }
  }
  // RV37S: its starting loyalty (306.5b), or a Saga's lore counter (714.3a).
  const chapter = placePrintedEntryCounters(seats, turnState, controller, returnedCard)
  owner.graveyardCards.splice(owner.graveyardCards.indexOf(card), 1)
  owner.graveyardCount = owner.graveyardCards.length
  controller.battlefieldCards ??= []
  controller.battlefieldCards.push(returnedCard)
  controller.battlefieldCount = controller.battlefieldCards.length
  events.push({
    type: 'permanent-entered',
    cardId: returnedCard.id,
    seatId: controller.id,
    ownerSeatId: returnedCard.ownerSeatId,
    cardName: returnedCard.name,
    typeLine: returnedCard.type_line,
    keywords: returnedCard.keywords ?? [],
    scryfallUri: returnedCard.scryfall_uri,
    ...chapter,
    sourceZone: 'graveyard',
  })
}

// Return a nontoken creature card from a graveyard to the battlefield under
// the stack object's controller, with Bloodthirst, keyword counters, an
// optional added subtype, a finality counter, and optionally the source
// Equipment attached. `instruction` has `targetCardId`, `subtype`,
// `finality`, and `attachSource`; `stackInstruction` is the instruction on
// the stack that attachment follow-up choices locate. Moved unchanged from
// the legacy `returnCreatureCardFromGraveyard` executor. Returns an error
// message, or undefined.
// RV47S: return one or more nontoken creature cards from graveyards to the
// battlefield simultaneously (CR 603.6a / 614.12): validate entry prohibitions,
// bloodthirst, and entry counters for every card before any enters the
// battlefield, then move all of them together.
export function returnCreaturesFromGraveyardForRules(seats, turnState, stackObject, cardIds, instruction, events,
  stackInstruction = instruction) {
  const seen = new Set()
  const prepared = []
  for (const targetCardId of cardIds) {
    if (typeof targetCardId !== 'string' || seen.has(targetCardId)) continue
    seen.add(targetCardId)
    const graveyard = seats.find((seat) =>
      seat.graveyardCards?.some((item) => item.id === targetCardId))
    const card = graveyard?.graveyardCards.find((item) =>
      item.id === targetCardId)
    if (!graveyard || !card || card.isToken === true
      || !/\bCreature\b/i.test(card.type_line ?? '')
      || isBattlefieldEntryProhibitedFromZone(seats, card, 'graveyard', turnState)) continue
    // GT3: "under its owner's control" (the player whose graveyard holds it).
    const controller = instruction.underOwner === true
      ? seats.find((seat) => seat.id === graveyard.id && !seat.isEliminated)
      : seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller) return 'The creature controller is no longer in the game.'
    const bloodthirst = bloodthirstCounterAmount(card, controller.id, seats, turnState)
    if (!bloodthirst.ok) return bloodthirst.error
    const baseCreature = shouldKeepCountersOnMove(card, 'battlefield', cardHasRule)
      ? { ...card }
      : stripZoneChangeCounters({ ...card })
    const returnedCard = {
      ...baseCreature,
      ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : graveyard.id,
      isFlipped: false,
      isTransformed: false,
      isMorphedFaceDown: false,
      isDisguisedFaceDown: false,
      isCloakedFaceDown: false,
      isManifestedFaceDown: false,
      rotation: instruction.tapped === true ? 90 : 0,
      enteredTurnNumber: turnState.turnNumber,
      damageMarked: 0,
      deathtouchDamageMarked: false,
      plusOneCounters: 0,
      minusOneCounters: 0,
      showPlusOneCounters: false,
      isRenowned: false,
    }
    if (instruction.subtype) {
      const [typeLineTypes, subtypeLine = ''] = (returnedCard.type_line ?? '').split(/\s+[—-]\s+/, 2)
      const subtypes = subtypeLine.split(/\s+/).filter(Boolean)
      if (!subtypes.some((subtype) => subtype.toLocaleLowerCase('en')
        === instruction.subtype.toLocaleLowerCase('en'))) subtypes.push(instruction.subtype)
      returnedCard.type_line = `${typeLineTypes} — ${subtypes.join(' ')}`
    }
    const keywordCounterError = initializeKeywordCounters(returnedCard)
    if (keywordCounterError) return keywordCounterError
    const finalityAmount = instruction.finality === true
      ? replacedCounterAmount(seats, turnState, controller, returnedCard, 'finality', 1).amount : 0
    const entryCounters = []
    for (const { type, amount } of Array.isArray(instruction.counters) ? instruction.counters : []) {
      const property = ENTRY_COUNTER_TYPES.includes(type) ? getCounterProperty(type) : null
      if (!property || !Number.isSafeInteger(amount) || amount < 1) continue
      const placed = replacedCounterAmount(seats, turnState, controller, returnedCard, type, amount).amount
      if (placed <= 0) continue
      entryCounters.push({ property, type, amount: placed })
    }
    prepared.push({ graveyard, card, controller, returnedCard, bloodthirst, finalityAmount, entryCounters })
  }
  for (const { graveyard, card } of prepared) {
    const index = graveyard.graveyardCards.indexOf(card)
    if (index >= 0) graveyard.graveyardCards.splice(index, 1)
    graveyard.graveyardCount = graveyard.graveyardCards.length
  }
  for (const { controller, returnedCard, bloodthirst, finalityAmount, entryCounters } of prepared) {
    const position = findAvailableBattlefieldPosition(controller)
    returnedCard.x = position.x
    returnedCard.y = position.y
    if (finalityAmount > 0) returnedCard.finalityCounters = finalityAmount
    controller.battlefieldCards ??= []
    controller.battlefieldCards.push(returnedCard)
    applyEntryBloodthirst(returnedCard, bloodthirst.amount, controller, events, seats, turnState)
    // ZC9: "return it ... with two +1/+1 counters on it" (it enters with them, 122.6).
    if (Number.isSafeInteger(instruction.plusOneCounters) && instruction.plusOneCounters > 0) {
      applyEntryBloodthirst(returnedCard, instruction.plusOneCounters, controller, events, seats, turnState)
    }
    // ZN2: "with a -1/-1 counter on it", "with a lifelink counter on it": it
    // enters with them too.
    const addedCounters = []
    for (const { property, type, amount } of entryCounters) {
      returnedCard[property] = (Number.isSafeInteger(returnedCard[property]) ? returnedCard[property] : 0) + amount
      addedCounters.push({ type, amount, remaining: returnedCard[property] })
    }
    events.push({
      type: 'permanent-entered',
      cardId: returnedCard.id,
      seatId: controller.id,
      ownerSeatId: returnedCard.ownerSeatId,
      cardName: returnedCard.name,
      scryfallUri: returnedCard.scryfall_uri,
      typeLine: returnedCard.type_line,
      keywords: returnedCard.keywords ?? [],
      sourceZone: 'graveyard',
      ...(instruction.tapped === true ? { enteredTapped: true } : {}),
    })
    events.push({
      type: 'creature-returned',
      cardId: returnedCard.id,
      seatId: controller.id,
    })
    if (instruction.finality === true) events.push(counterAddedEvent({
      cardId: returnedCard.id, seatId: controller.id, counterType: 'finality', amount: 1, remaining: 1 }, controller.id))
    for (const { type, amount, remaining } of addedCounters) {
      events.push(counterAddedEvent({ cardId: returnedCard.id, seatId: controller.id, counterType: type, amount, remaining }, controller.id))
    }
    if (instruction.attachSource === true) {
      const equipment = findBattlefieldCard(seats, stackObject.sourceCardId)
      if (equipment && equipment.seat.id === controller.id) {
        attachEquipmentToTarget(seats, equipment.card, returnedCard, events, turnState, stackObject, stackInstruction)
      }
    }
  }
}

export function returnCreatureFromGraveyardForRules(seats, turnState, stackObject, instruction, events,
  stackInstruction = instruction) {
  return returnCreaturesFromGraveyardForRules(seats, turnState, stackObject, [instruction.targetCardId],
    instruction, events, stackInstruction)
}

// Return a nontoken graveyard card to its owner's hand if it matches the
// legacy `targetFilter` and `targetManaValueAtMost`. Moved unchanged from
// the legacy `returnCardFromGraveyardToHand` executor. Returns an error
// message, or undefined.
export function returnGraveyardCardToHandForRules(seats, instruction) {
  const owner = seats.find((seat) => seat.graveyardCards?.some((card) => card.id === instruction.targetCardId))
  const card = owner?.graveyardCards.find((item) => item.id === instruction.targetCardId)
  const typeLine = card?.type_line ?? ''
  const matchesTargetFilter = instruction.targetFilter === undefined
    || instruction.targetFilter === 'creature' && /\bCreature\b/i.test(typeLine)
    || instruction.targetFilter === 'artifact' && /\bArtifact\b/i.test(typeLine)
    || instruction.targetFilter === 'enchantment' && /\bEnchantment\b/i.test(typeLine)
    || instruction.targetFilter === 'instantOrSorcery' && /\b(?:Instant|Sorcery)\b/i.test(typeLine)
    || instruction.targetFilter === 'creatureOrVehicle'
      && /\b(?:Creature|Vehicle)\b/i.test(typeLine)
  const manaValueMatches = instruction.targetManaValueAtMost === undefined
    || Number.isFinite(card?.cmc) && card.cmc <= instruction.targetManaValueAtMost
  if (!owner || !card || card.isToken === true || !matchesTargetFilter || !manaValueMatches) return
  // The card goes to its owner's hand, even from another player's graveyard.
  const handSeat = seats.find((seat) => seat.id === card.ownerSeatId) ?? owner
  const moved = moveCardToHand(seats, {
    id: card.id,
    targetSeatId: handSeat.id,
  })
  if (!moved.ok) return moved.error
}

// Move a card chosen from the controller's graveyard (or from `graveyard`, RV46) to its owner's hand, the
// top of its owner's library, or the battlefield (tapped) under the
// controller's control. Returns an error message, or undefined. Moved from
// the legacy `land-graveyard-card` choice resolver.
export function moveChosenGraveyardCardForRules(seats, turnState, controller, card, destination, events, graveyard = controller) {
  const owner = seats.find((seat) =>
    seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : graveyard.id)
    && !seat.isEliminated)
  if (!owner) return 'The chosen card owner is no longer in the game.'
  if (destination === 'hand') {
    const moved = moveCardToHand(seats, { id: card.id, targetSeatId: owner.id })
    return moved.ok ? undefined : moved.error
  }
  if (destination === 'libraryTop') {
    graveyard.graveyardCards.splice(graveyard.graveyardCards.indexOf(card), 1)
    graveyard.graveyardCount = graveyard.graveyardCards.length
    owner.mainDeck ??= []
    owner.mainDeck.push(card)
    owner.deckCount = owner.mainDeck.length
    return undefined
  }
  const graveyardIndex = graveyard.graveyardCards.indexOf(card)
  if (graveyardIndex < 0) return 'The chosen permanent left the graveyard.'
  graveyard.graveyardCards.splice(graveyardIndex, 1)
  graveyard.graveyardCount = graveyard.graveyardCards.length
  const position = findAvailableBattlefieldPosition(controller)
  const returnedCard = { ...card, isFlipped: false, isTransformed: false,
    isMorphedFaceDown: false, isDisguisedFaceDown: false, isCloakedFaceDown: false,
    isManifestedFaceDown: false, rotation: destination === 'battlefieldTapped' ? 90 : 0,
    x: position.x, y: position.y, enteredTurnNumber: turnState.turnNumber,
    damageMarked: 0, plusOneCounters: 0, minusOneCounters: 0, showPlusOneCounters: false }
  controller.battlefieldCards ??= []
  controller.battlefieldCards.push(returnedCard)
  controller.battlefieldCount = controller.battlefieldCards.length
  events.push({ type: 'permanent-entered', cardId: card.id, seatId: controller.id,
    ownerSeatId: owner.id, cardName: card.name, typeLine: card.type_line, sourceZone: 'graveyard' })
  return undefined
}
