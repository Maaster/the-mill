// Canonical movement of a permanent from the battlefield to its owner's hand,
// library, or exile by a rules effect. Moved unchanged from the legacy
// combined return/exile/library executor; target filtering now happens in the
// caller.
//
// `kind` is the legacy instruction name the behavior came from:
// 'returnCreature' | 'returnPermanent' | 'putPermanentOnLibrary' |
// 'exileCreature' | 'exileCreatureUntilNextEndStep' | 'exilePermanent'.
// options: { libraryPosition, topOffsetDice, shuffleAfter, exiledWithCardId,
//   airbend, mystifyingMazeReturn, reportDestination }. With
// `reportDestination`, a return to hand reports `destination: 'hand'`.

import { noteLastAttachments } from '../engine/source-object.mjs'
import { clearLeaveBattlefieldExile, leavesBattlefieldToExile } from '../engine/zone-replacements.mjs'
import { randomInt } from '../engine/random.mjs'
import { cardHasRule, isBattlefieldEntryProhibitedFromZone } from '../card-rules.mjs'
import { shouldKeepCountersOnMove, unmeldCardInZone } from '../engine/domains/layers-and-text.mjs'
import { bumpExileGen, stripZoneChangeCounters } from '../engine/zone-generation.mjs'
import { moveCardToHand } from '../table/card-movement.mjs'
import { shuffleLibraryForEffect } from '../table/library-actions.mjs'
import { noteExileLink } from '../engine/exile-and-escape-helpers.mjs'
import { clearStickersOnHiddenZone } from '../engine/stickers.mjs'
import { clearRulesFaceDownFlags } from '../faces/face-down-identity.mjs'
import { isCreature, restoreAwakenedLandCharacteristics } from '../rules-characteristics.mjs'
import { attachedCardIdsOf, clearCardAttachments, countBattlefieldExit, lookBackEventFields, recordLastKnownInformation,
  restoreControlLinkedPermanents, returnCardsLinkedToLeavingSource } from '../rules-state.mjs'

// `target` is a battlefield entry ({ card, seat }); `characteristics` are its
// current characteristics. Returns an error message or undefined.
export function movePermanentForRules(seats, turnState, stackObject, target, characteristics, kind, options, events) {
  const ownerSeatId = Number.isSafeInteger(target.card.ownerSeatId)
    ? target.card.ownerSeatId
    : target.seat.id
  const earthbendReturn = target.card.earthbendReturnPending === true
  // The card as it last existed on the battlefield, before its counters and
  // marks are cleared (LB1).
  const lookBack = { ...lookBackEventFields(target.card, characteristics), ...attachedCardIdsOf(seats, target.card.id) }
  const owner = seats.find((seat) => seat.id === ownerSeatId)
  if (!owner) {
    return kind === 'returnCreature' || kind === 'exileCreature'
      || kind === 'exileCreatureUntilNextEndStep'
      ? 'The creature owner is no longer at the table.'
      : 'The permanent owner is no longer at the table.'
  }
  recordLastKnownInformation(turnState, target.card.id, characteristics, target.card, target.seat.id)
  noteLastAttachments(seats, turnState, target.card.id, lookBack)
  // EK1: a return to the hand is counted by card-movement's moveCardToHand.
  // B18: "if it would leave the battlefield, exile it instead of putting it anywhere else" (as Unearth).
  const leaveExile = target.card.unearthThisTurn === true || leavesBattlefieldToExile(target.card, seats, turnState)
  clearLeaveBattlefieldExile(target.card)
  const returnsToHand = target.card.isToken !== true && !leaveExile
    && ['returnCreature', 'returnPermanent'].includes(kind)
  if (!returnsToHand) countBattlefieldExit(target.card)
  delete target.card.imprintedCardId
  delete target.card.imprintedCardColors
  const isToken = target.card.isToken === true
  const unearthToExile = leaveExile
  const libraryPlacementRoll = kind === 'putPermanentOnLibrary'
    && options.topOffsetDice === 10
    ? randomInt(10) + 1
    : undefined
  if (!isToken) {
    const destZone = unearthToExile || kind === 'exileCreature' || kind === 'exileCreatureUntilNextEndStep' || kind === 'exilePermanent'
      ? 'exile'
      : kind === 'putPermanentOnLibrary' ? 'library' : 'hand'
    if (!shouldKeepCountersOnMove(target.card, destZone, cardHasRule)) {
      target.card.plusOneCounters = 0
      target.card.minusOneCounters = 0
      target.card.chargeCounters = 0
      delete target.card.miningCounters
      target.card.showPlusOneCounters = false
    }
    delete target.card.chosenLandName
    target.card.isCaseSolved = false
    delete target.card.warpExileTurnNumber
    target.card.isRenowned = false
    target.card.isMonstrous = false
    target.card.damageMarked = 0
    target.card.deathtouchDamageMarked = false
  }
  if (!isToken && !unearthToExile
    && ['returnCreature', 'returnPermanent'].includes(kind)) {
    const moved = moveCardToHand(seats, { id: target.card.id, targetSeatId: owner.id })
    if (!moved.ok) return moved.error
  } else {
    restoreAwakenedLandCharacteristics(target.card)
    clearRulesFaceDownFlags(target.card)
    if (target.card.isFlipped === true) target.card.isFlipped = false
    clearCardAttachments(seats, target.card.id)
    target.seat.battlefieldCards.splice(target.seat.battlefieldCards.indexOf(target.card), 1)
    target.seat.battlefieldCount = target.seat.battlefieldCards.length
    if (!isToken && kind === 'putPermanentOnLibrary' && !unearthToExile) {
      owner.mainDeck ??= []
      if (options.libraryPosition === 'top') {
        owner.mainDeck.push(target.card)
      } else if (options.libraryPosition === 'bottom') {
        owner.mainDeck.unshift(target.card)
      } else if (options.libraryPosition === 'secondFromTop') {
        // LR5: beneath the top card (on top of an empty library).
        owner.mainDeck.splice(Math.max(0, owner.mainDeck.length - 1), 0, target.card)
      } else if (Number.isSafeInteger(options.libraryDepth)) {
        // V5Y: beneath the top X cards (on the bottom of a library of X cards or fewer).
        owner.mainDeck.splice(Math.max(0, owner.mainDeck.length - options.libraryDepth), 0, target.card)
      } else if (options.libraryPosition === 'thirdFromTop') {
        // A3E: beneath the top two cards (at the top of a library of fewer than two).
        owner.mainDeck.splice(Math.max(0, owner.mainDeck.length - 2), 0, target.card)
      } else if (options.libraryPosition === 'fourthFromTop') {
        // O22: beneath the top three cards (at the top of a library of fewer than three).
        owner.mainDeck.splice(Math.max(0, owner.mainDeck.length - 3), 0, target.card)
      } else if (libraryPlacementRoll !== undefined) {
        owner.mainDeck.splice(
          Math.max(0, owner.mainDeck.length - libraryPlacementRoll),
          0,
          target.card,
        )
      } else {
        owner.mainDeck.push(target.card)
      }
      owner.deckCount = owner.mainDeck.length
    } else if (!isToken) {
      const exGen = bumpExileGen(target.card)
      if (kind === 'exileCreatureUntilNextEndStep') {
        target.card.returnFromExileAtNextEndStep = true
        target.card.returnFromExileControllerSeatId = options.returnUnderYourControl === true ? stackObject.controllerSeatId : owner.id
        Object.defineProperty(target.card, 'returnFromExileGen', { value: exGen, enumerable: false, writable: true, configurable: true })
        // RV46S: the cards one spell or ability exiles come back together (engine/delayed-returns.mjs).
        if (typeof stackObject?.id === 'string') target.card.returnFromExileWith = stackObject.id
        if (options.returnTapped === true) target.card.returnFromExileTapped = true
        if (Number.isSafeInteger(options.returnPlusOneCounters)) target.card.returnFromExilePlusOneCounters = options.returnPlusOneCounters
      }
      owner.exileCards ??= []
      owner.exileCards.push(target.card)
      owner.exileCount = owner.exileCards.length
      if (['exileCreature', 'exilePermanent'].includes(kind)) {
        const exiledWithCardId = options.exiledWithCardId === 'sourceCard'
          ? stackObject.sourceCardId
          : options.exiledWithCardId
        if (typeof exiledWithCardId === 'string') {
          target.card.exiledWithCardId = exiledWithCardId
          noteExileLink(target.card, stackObject)
        }
        if (options.airbend === true) {
          target.card.airbendCastPermission = {
            ownerSeatId: owner.id,
            sourceCardId: stackObject.sourceCardId,
          }
        }
        if (options.mystifyingMazeReturn === true) {
          target.card.mystifyingMazeReturnTurnNumber = turnState.turnNumber
            + (turnState.step === 'endStep' ? 1 : 0)
          target.card.mystifyingMazeControllerSeatId = stackObject.controllerSeatId
        }
      }
      // CR 712.21 / 712.21c: a melded permanent exiled separates into both cards, both inheriting exile links.
      if (target.card.isMelded === true) {
        unmeldCardInZone(owner.exileCards, target.card, [
          'exiledWithCardId', 'exiledWithExits', 'returnFromExileAtNextEndStep',
          'returnFromExileControllerSeatId', 'returnFromExileWith',
          'returnFromExileTapped', 'returnFromExilePlusOneCounters',
          'airbendCastPermission', 'mystifyingMazeReturnTurnNumber', 'mystifyingMazeControllerSeatId',
        ])
        owner.exileCount = owner.exileCards.length
      }
    }
  }
  // CR 712.21: melded permanent returned to hand or put into library separates into both physical cards.
  if (target.card.isMelded === true) {
    if (unmeldCardInZone(owner.handCards, target.card)) owner.handCount = owner.handCards.length
    if (unmeldCardInZone(owner.mainDeck, target.card)) owner.deckCount = owner.mainDeck.length
  }
  if (target.card.unearthGrantedHaste) {
    target.card.keywords = target.card.keywords.filter((keyword) =>
      keyword.toLocaleLowerCase('en') !== 'haste')
  }
  delete target.card.blitzDeathDraw
  delete target.card.blitzSacrificeTurnNumber
  delete target.card.blitzHasteUntilTurnEnd
  delete target.card.dashHasteUntilTurnEnd
  delete target.card.dashReturnTurnNumber
  delete target.card.riotHasteUntilTurnEnd
  delete target.card.unearthGrantedHaste
  delete target.card.unearthThisTurn
  delete target.card.unearthControllerSeatId
  delete target.card.unearthTurnNumber
  delete target.card.earthbendReturnPending
  // TF3 (round 29): a battle's protector and defense, and a Siege's defeat (400.7).
  for (const field of ['battleProtectorSeatId', 'defenseCounters', 'showDefenseCounters', 'siegeDefeated', 'siegeDefeatTriggerOnStack']) delete target.card[field]
  turnState.continuousEffects = (turnState.continuousEffects ?? [])
    .filter((effect) => effect.targetCardId !== target.card.id)
  turnState.replacementEffects = (turnState.replacementEffects ?? [])
    .filter((effect) => effect.targetCardId !== target.card.id)
  events.push({
    type: unearthToExile || kind === 'exileCreature' || kind === 'exileCreatureUntilNextEndStep'
      || kind === 'exilePermanent' && isCreature(target.card, characteristics)
      ? 'creature-exiled'
      : kind === 'exilePermanent' ? 'permanent-exiled'
        : kind === 'putPermanentOnLibrary' && !unearthToExile
          ? 'permanent-put-on-library'
          : kind === 'returnPermanent' ? 'permanent-returned' : 'creature-returned',
    cardId: target.card.id,
    cardName: target.card.name,
    controllerSeatId: target.seat.id,
    ownerSeatId,
    isToken,
    // Look-back fields, as a death's (LB1): the controller as it left is `seatId`.
    seatId: target.seat.id,
    name: target.card.name,
    typeLine: target.card.type_line,
    keywords: target.card.keywords ?? [],
    ...lookBack,
    ...(options.reportDestination === true && ['returnCreature', 'returnPermanent'].includes(kind) && !unearthToExile
      ? { destination: 'hand' } : {}),
    ...(libraryPlacementRoll !== undefined ? { libraryPlacementRoll } : {}),
    ...(earthbendReturn ? { earthbendReturn: true } : {}),
  })
  // DF2: what it exiled until it leaves the battlefield returns (610.3).
  events.push(...returnCardsLinkedToLeavingSource(seats, target.card))
  // Control for as long as it remains on the battlefield (or is controlled) ends (611.2b).
  restoreControlLinkedPermanents(seats, target.card.id, true, { turnState, events })
  if (kind === 'putPermanentOnLibrary' && options.shuffleAfter === true) {
    owner.mainDeck ??= []
    shuffleLibraryForEffect(owner, events)
    owner.deckCount = owner.mainDeck.length
  }
  return undefined
}

// Move a nontoken graveyard card to its owner's hand, the top or bottom of
// its owner's library, or the battlefield under the stack object's
// controller. Moved unchanged from the legacy `moveTargetGraveyardCard`
// executor. Returns an error message, or undefined.
export function moveGraveyardCardForRules(seats, stackObject, cardId, destination, events, options = {}) {
  // T4A: `orExile` also takes the card from an exile zone ("dies or is put into exile from the battlefield, put it into your library third from the top").
  let zoneField = 'graveyardCards'
  let graveyard = seats.find((seat) =>
    seat.graveyardCards?.some((card) => card.id === cardId))
  if (!graveyard && options.orExile === true) {
    graveyard = seats.find((seat) => seat.exileCards?.some((card) => card.id === cardId))
    zoneField = 'exileCards'
  }
  const card = graveyard?.[zoneField].find((item) => item.id === cardId)
  if (!graveyard || !card || card.isToken === true) return
  if (destination === 'battlefield'
    && isBattlefieldEntryProhibitedFromZone(seats, card, 'graveyard')) return
  const owner = seats.find((seat) =>
    seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : graveyard.id)
    && !seat.isEliminated)
  if (!owner) return 'The card owner is no longer in the game.'
  graveyard[zoneField].splice(graveyard[zoneField].indexOf(card), 1)
  if (zoneField === 'graveyardCards') graveyard.graveyardCount = graveyard.graveyardCards.length
  if (destination === 'battlefield') {
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId
      && !seat.isEliminated)
    if (!controller) return 'The controller is no longer in the game.'
    controller.battlefieldCards ??= []
    controller.battlefieldCards.push(card)
    card.controllerSeatId = controller.id
    events.push({ type: 'permanent-entered', cardId: card.id, seatId: controller.id,
      sourceCardId: stackObject.sourceCardId })
  } else if (destination === 'hand') {
    clearStickersOnHiddenZone(card)
    owner.handCards ??= []
    owner.handCards.push(card)
    owner.handCount = owner.handCards.length
  } else {
    clearStickersOnHiddenZone(card)
    owner.mainDeck ??= []
    if (destination === 'libraryTop') owner.mainDeck.push(card)
    // O14: third from the top (the top of the library is the end of the list).
    else if (destination === 'libraryThirdFromTop') owner.mainDeck.splice(Math.max(0, owner.mainDeck.length - 2), 0, card)
    // T4A: second and fifth from the top (the cards above it are the last n-1 of the list).
    else if (destination === 'librarySecondFromTop') owner.mainDeck.splice(Math.max(0, owner.mainDeck.length - 1), 0, card)
    else if (destination === 'libraryFifthFromTop') owner.mainDeck.splice(Math.max(0, owner.mainDeck.length - 4), 0, card)
    else owner.mainDeck.unshift(card)
    owner.deckCount = owner.mainDeck.length
    if (options.reportEvent !== false) events.push({
      type: 'permanent-put-on-library',
      cardId: card.id,
      cardName: card.name,
      ownerSeatId: owner.id,
    })
  }
}
