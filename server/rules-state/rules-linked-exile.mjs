// Exiling cards linked to a source ("until this leaves the battlefield")
// and returning them. Shared by the legacy executors and the effect engine.

import { setTransformed } from '../faces/transform.mjs'
import { replacedCounterAmount } from './counter-replacements.mjs'
import { counterAddedEvent } from '../engine/counter-helpers.mjs'
import { deriveEnteringCardCharacteristics } from '../engine/entering-characteristics.mjs'
import { moveCardToHand } from '../table/card-movement.mjs'
import { isExiledWithObject, linkExiledCard, clearExileState } from '../engine/exile-and-escape-helpers.mjs'
import { deriveCardCharacteristics, effectSourceEntry, findBattlefieldCard, isCreature } from '../rules-characteristics.mjs'
import { exilePermanentForRules } from '../rules-state.mjs'
import { initializeKeywordCounters } from './rules-graveyard-returns.mjs'
import { applyEntryBloodthirst, auraHasNothingToEnchant, bloodthirstCounterAmount, findAvailableBattlefieldPosition } from '../rules-permanents.mjs'
function findLinkedExileCards(seats, sourceCardId) {
  return seats.flatMap((seat) => (seat.exileCards ?? [])
    .filter((card) => card.exiledWithCardId === sourceCardId)
    .map((card) => ({ seat, card })))
}

// `plusOneCounters`: it returns with that many +1/+1 counters (FL2).
// BF1: a card returned from exile is a new object without the counters it had
// as a permanent (122.2, 400.7). (Its card keeps them until then: abilities
// paid for by sacrificing or exiling it read them as last known information.)
const AURA_ATTACHMENT_FIELDS = new Set([
  'attachedToCardId', 'attachedToSeatId', 'attachedToGraveyardCardId',
  'p65eAnimateDeadTargetId', 'p65eAnimateDeadTargetExits', 'invalidAuraAttachment',
])
function withoutCounters(card) {
  return Object.fromEntries(Object.entries(card).filter(([property, value]) =>
    property !== 'counters'
    && !AURA_ATTACHMENT_FIELDS.has(property)
    && !(property.endsWith('Counters') && Number.isSafeInteger(value) && value !== 0)))
}

export function returnExiledCardToBattlefield(seats, turnState, exileSeat, card, controller, tapped, events, plusOneCounters = 0, transformed = false, options = {}) {
  if (!controller || controller.isEliminated) {
    return `The controller returning ${card.name} is no longer in the game.`
  }
  if (!transformed && auraHasNothingToEnchant(seats, turnState, card, controller.id)) return undefined
  const bloodthirst = bloodthirstCounterAmount(card, controller.id, seats, turnState)
  if (!bloodthirst.ok) return bloodthirst.error
  controller.battlefieldCards ??= []
  const position = findAvailableBattlefieldPosition(controller)
  const returnedCard = {
    ...withoutCounters(card),
    ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id,
    isFlipped: false,
    isTransformed: false,
    isMorphedFaceDown: false,
    isDisguisedFaceDown: false,
    isCloakedFaceDown: false,
    isManifestedFaceDown: false,
    rotation: tapped ? 90 : 0,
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
  // TD3: it enters with its other face up, or (a card that isn't transforming) not at all.
  // F3: restore front-face fields before dropping `transformFront` when returning front-face-up.
  if (returnedCard.transformFront) setTransformed(returnedCard, false)
  delete returnedCard.transformFront
  if (transformed) setTransformed(returnedCard, true)
  delete returnedCard.returnFromExileTapped
  delete returnedCard.returnFromExilePlusOneCounters
  delete returnedCard.returnFromExileWith
  clearExileState(returnedCard)
  delete returnedCard.mystifyingMazeReturnTurnNumber
  delete returnedCard.mystifyingMazeControllerSeatId
  const enteringChars = deriveEnteringCardCharacteristics(seats, turnState, returnedCard, controller.id)
  const isEnteringCreature = isCreature(returnedCard, enteringChars)
  const extraPlusOne = isEnteringCreature && Number.isSafeInteger(options.plusOneIfCreature) && options.plusOneIfCreature > 0
    ? options.plusOneIfCreature : 0
  const rawPlusOne = (plusOneCounters > 0 ? plusOneCounters : 0) + extraPlusOne
  const placedPlusOne = rawPlusOne > 0
    ? replacedCounterAmount(seats, turnState, controller, returnedCard, '+1/+1', rawPlusOne, { putterSeatId: controller.id }).amount
    : 0
  returnedCard.plusOneCounters = placedPlusOne
  returnedCard.showPlusOneCounters = placedPlusOne > 0
  const keywordCounterError = initializeKeywordCounters(returnedCard)
  if (keywordCounterError) return keywordCounterError
  // F3 (CR 714.3a, 306.5b, 122.6): Sagas returning from exile enter with a lore counter
  // (and trigger chapter I); Planeswalkers returning from exile enter with starting loyalty.
  const isSaga = /\bSaga\b/i.test(returnedCard.type_line ?? '')
  if (isSaga) returnedCard.loreCounters = replacedCounterAmount(seats, turnState, controller, returnedCard, 'lore', 1).amount
  let placedLoyalty = 0
  if (/\bPlaneswalker\b/i.test(returnedCard.type_line ?? '')
    && typeof returnedCard.loyalty === 'string' && /^\d+$/.test(returnedCard.loyalty)) {
    const printedLoyalty = Number(returnedCard.loyalty)
    const extraLoyalty = Number.isSafeInteger(options.loyaltyIfPlaneswalker) && options.loyaltyIfPlaneswalker > 0
      ? options.loyaltyIfPlaneswalker : 0
    const baseLoyalty = printedLoyalty + extraLoyalty
    const placed = baseLoyalty > 0
      ? replacedCounterAmount(seats, turnState, controller, returnedCard, 'loyalty', baseLoyalty).amount
      : 0
    returnedCard.numberCounter = placed
    returnedCard.showNumberCounter = true
    placedLoyalty = placed
  }
  exileSeat.exileCards.splice(exileSeat.exileCards.indexOf(card), 1)
  exileSeat.exileCount = exileSeat.exileCards.length
  controller.battlefieldCards.push(returnedCard)
  applyEntryBloodthirst(returnedCard, bloodthirst.amount, controller, events, seats, turnState)
  if (placedPlusOne > 0) {
    events.push(counterAddedEvent({ cardId: returnedCard.id, seatId: controller.id, counterType: '+1/+1', amount: placedPlusOne }, controller.id))
  }
  if (isSaga && returnedCard.loreCounters > 0) {
    events.push(counterAddedEvent({ cardId: returnedCard.id, seatId: controller.id, counterType: 'lore', amount: returnedCard.loreCounters }, controller.id))
  }
  if (placedLoyalty > 0) {
    events.push(counterAddedEvent({ cardId: returnedCard.id, seatId: controller.id, counterType: 'loyalty', amount: placedLoyalty }, controller.id))
  }
  events.push({
    type: 'permanent-entered',
    cardId: returnedCard.id,
    seatId: controller.id,
    ownerSeatId: returnedCard.ownerSeatId,
    cardName: returnedCard.name,
    scryfallUri: returnedCard.scryfall_uri,
    typeLine: returnedCard.type_line,
    ...(isSaga && returnedCard.loreCounters > 0 ? { chapterNumber: returnedCard.loreCounters } : {}),
    keywords: returnedCard.keywords ?? [],
    sourceZone: 'exile',
    ...(tapped ? { enteredTapped: true } : {}),
  }, {
    type: 'creature-returned',
    cardId: returnedCard.id,
    seatId: controller.id,
  })
  return null
}

export function returnLinkedExileCards(
  seats,
  turnState,
  sourceCardId,
  controllerSeatId,
  events,
  selectedCardId,
  returnAllToOwners = false,
  creatureOnly = false,
  allowNoCreature = false,
  tapped = false,
  excludeCardId,
  returnAllToController = false,
  stackObject = undefined,
) {
  const linked = findLinkedExileCards(seats, sourceCardId)
    .filter(({ card }) => (stackObject === undefined || isExiledWithObject(card, stackObject, sourceCardId))
      && card.id !== excludeCardId && (!creatureOnly
      || card.isToken !== true && /\bCreature\b/i.test(card.type_line ?? '')))
  const selected = selectedCardId === undefined
    ? null
    : linked.find(({ card }) => card.id === selectedCardId)
  if (selectedCardId !== undefined
    && (!selected || selected.card.isToken === true
      || !/\bCreature\b/i.test(selected.card.type_line ?? ''))) {
    return 'Choose a creature card still exiled with this land.'
  }
  if (!returnAllToOwners && !returnAllToController && !allowNoCreature && linked.some(({ card }) =>
    card.isToken !== true && /\bCreature\b/i.test(card.type_line ?? ''))
    && selectedCardId === undefined) {
    return 'Choose a creature card to return from exile.'
  }
  const controller = seats.find((seat) =>
    seat.id === controllerSeatId && !seat.isEliminated)
  for (const entry of linked) {
    if (entry.card.isToken === true) continue
    if (returnAllToOwners || returnAllToController || selected === entry) {
      const error = returnExiledCardToBattlefield(
        seats,
        turnState,
        entry.seat,
        entry.card,
        returnAllToOwners
          ? seats.find((seat) =>
            seat.id === (Number.isSafeInteger(entry.card.ownerSeatId)
              ? entry.card.ownerSeatId
              : entry.seat.id))
          : controller,
        tapped,
        events,
      )
      if (error) return error
    } else {
      const ownerSeatId = Number.isSafeInteger(entry.card.ownerSeatId)
        ? entry.card.ownerSeatId
        : entry.seat.id
      const owner = seats.find((seat) => seat.id === ownerSeatId)
      if (!owner) return `The owner of ${entry.card.name} is no longer at the table.`
      const moved = moveCardToHand(seats, { id: entry.card.id, targetSeatId: owner.id })
      if (!moved.ok) return moved.error
      delete entry.card.exiledWithCardId
      delete entry.card.mystifyingMazeReturnTurnNumber
      delete entry.card.mystifyingMazeControllerSeatId
      delete entry.card.airbendCastPermission
    }
  }
  return null
}

// Exile the target creature (or artifact, with `allowArtifact`) until the
// source leaves the battlefield. With `returnOtherLinkedExileCardsWhenSuccessful`,
// cards previously exiled with the source return. `instruction` has
// `targetCardId` and those flags. Returns an error message, or undefined.
export function exileUntilSourceLeavesForRules(seats, turnState, stackObject, instruction, events) {
  const target = findBattlefieldCard(seats, instruction.targetCardId)
  // 610.3a, 400.7: nothing is exiled when the source left, also when it has returned.
  const snapshot = stackObject.cardSnapshot
  const source = typeof instruction.untilCardId === 'string'
    ? findBattlefieldCard(seats, instruction.untilCardId)
    : effectSourceEntry(seats, { sourceCardId: stackObject.sourceCardId,
      ...(snapshot?.id === stackObject.sourceCardId ? { sourceExits: snapshot?.battlefieldExits ?? 0 } : {}) })
  const characteristics = target && deriveCardCharacteristics(
    target.card, turnState.continuousEffects ?? [], seats, turnState,
  )
  const canExile = target && (instruction.anyPermanent === true || isCreature(target.card, characteristics)
    || instruction.allowArtifact === true && /\bArtifact\b/i.test(characteristics.typeLine ?? ''))
  if (!target || !source || !canExile) return
  // The common battlefield exile: counters, attachments, tokens, control
  // links and the exiled card's own linked exiles are handled as in any
  // other exile, and it reports the usual 'creature-exiled' or
  // 'permanent-exiled' event (The Ozolith reads its snapshot).
  const exiled = exilePermanentForRules(seats, turnState, target.card.id)
  if (!exiled) return
  if (target.card.isToken !== true) {
    const exiledCard = seats.flatMap((seat) => seat.exileCards ?? []).find((card) => card.id === target.card.id)
    if (exiledCard) linkExiledCard(exiledCard, stackObject, source.card.id)
  }
  source.card.returnLinkedExileOnLeave = true
  events.push({ ...exiled.event, sourceCardId: source.card.id })
  if (instruction.returnOtherLinkedExileCardsWhenSuccessful === true) {
    return returnLinkedExileCards(
      seats, turnState, source.card.id, stackObject.controllerSeatId, events,
      undefined, true, false, true, false, target.card.id,
    )
  }
}

// Return the first card (or, with `all`, every card) exiled with the source
// to its owner's hand. Moved unchanged from the legacy
// `returnAssociatedExileToHand` executor. Returns an error message, or
// undefined.
export function returnLinkedExileToHandForRules(seats, sourceCardId, all, events, stackObject = undefined) {
  const linkedEntries = seats.flatMap((seat) =>
    (seat.exileCards ?? []).map((card) => ({ seat, card })))
    .filter(({ card }) => isExiledWithObject(card, stackObject, sourceCardId))
  for (const linkedEntry of all === true ? linkedEntries : linkedEntries.slice(0, 1)) {
    const owner = seats.find((seat) =>
      seat.id === (Number.isSafeInteger(linkedEntry.card.ownerSeatId)
        ? linkedEntry.card.ownerSeatId
        : linkedEntry.seat.id))
    if (!owner) return `The owner of ${linkedEntry.card.name} is no longer at the table.`
    const moved = moveCardToHand(seats, { id: linkedEntry.card.id, targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    delete linkedEntry.card.exiledWithCardId
    delete linkedEntry.card.airbendCastPermission
    delete linkedEntry.card.faceDown
    events.push({ type: 'card-returned-to-hand', cardId: linkedEntry.card.id,
      seatId: owner.id, sourceCardId })
  }
}
