// Where a spell's card goes when it leaves the stack (resolved, countered,
// or moved by a replacement such as Rebound, Buyback, or Abandoned
// Sarcophagus). Shared by the legacy stack and the effect engine.

import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { cardHasRule, getCardRuleDefinition } from '../card-rules.mjs'
import { wouldAbandonedSarcophagusExileCard } from '../rules-state.mjs'
import { randomUUID } from 'node:crypto'
import { randomInt } from '../engine/random.mjs'
import { applyExileAsResolves } from '../engine/exile-and-escape-helpers.mjs'
import { grantCastFromAdventure, restoreSpellFaceCard, spellFaceDestination } from '../faces/spell-faces.mjs'

// The resolving spell's own instruction moves its card ("Exile Restock",
// "Shuffle Beacon of Creation into its owner's library", "Return Hanabi Blast
// to its owner's hand", S2): the card moves now, and resolution leaves it
// there (`stackObject.resolvedSpellMovedTo`). A flashback spell is exiled
// instead (RV45S: `exileIfLeavesStack`; a spell that is only exiled instead of
// going to a graveyard, as disturb and "if that spell would be put into a
// graveyard" do, goes where the instruction says). Returns the destination, or undefined when nothing moved.
export function moveResolvingSpellCard(seats, stackObject, to, libraryDepth = undefined) {
  if (!stackObject?.cardSnapshot || stackObject.kind !== 'spell' || stackObject.spellCopy === true
    || stackObject.resolvedSpellMovedTo !== undefined) return undefined
  const owner = seats.find((seat) => seat.id === stackObject.ownerSeatId)
  if (!owner || owner.isEliminated) return undefined
  const card = restoreSpellFaceCard(structuredClone(stackObject.cardSnapshot))
  for (const field of ['offspringPaid', 'morphCast', 'giftPromised', 'giftTargetSeatId', 'harmonizePaid']) delete card[field]
  const destination = stackObject.exileIfLeavesStack === true ? 'exile' : to
  if (destination === 'exile') {
    owner.exileCards ??= []
    owner.exileCards.push(card)
    owner.exileCount = owner.exileCards.length
  } else if (destination === 'hand') {
    owner.handCards ??= []
    owner.handCards.push(card)
    owner.handCount = owner.handCards.length
  } else if (destination === 'libraryBottom') {
    // O13K: "Put <this spell> on the bottom of its owner's library" (the bottom is the start of the deck array).
    owner.mainDeck ??= []
    owner.mainDeck.unshift(card)
    owner.deckCount = owner.mainDeck.length
  } else if (destination === 'libraryTop') {
    // A8C: "Put <this spell> into its owner's library Nth from the top" (depth 1 = on top; depth 7 = 6 cards above it, or on bottom if fewer).
    owner.mainDeck ??= []
    const depth = Number.isSafeInteger(libraryDepth) && libraryDepth >= 1 ? libraryDepth : 1
    const insertAt = Math.max(0, owner.mainDeck.length - (depth - 1))
    owner.mainDeck.splice(insertAt, 0, card)
    owner.deckCount = owner.mainDeck.length
  } else {
    owner.mainDeck ??= []
    owner.mainDeck.push(card)
    for (let index = owner.mainDeck.length - 1; index > 0; index -= 1) {
      const swapIndex = randomInt(index + 1)
      ;[owner.mainDeck[index], owner.mainDeck[swapIndex]] = [owner.mainDeck[swapIndex], owner.mainDeck[index]]
    }
    owner.deckCount = owner.mainDeck.length
  }
  stackObject.resolvedSpellMovedTo = destination === 'libraryShuffled' || destination === 'libraryBottom' || destination === 'libraryTop' ? 'library' : destination
  return stackObject.resolvedSpellMovedTo
}

export function moveResolvedSpellToGraveyard(seats, stackObject, resolved = false, exileForParadigm = false, turnState = undefined) {
  if (!stackObject.cardSnapshot) return
  // RV45S: flashback, jump-start, aftermath and harmonize exile the card instead of putting it anywhere else (702.34a, 702.133a,
  // 702.127a, 702.180a), also where another effect would put it into a hand or library.
  const onlyExile = stackObject.exileIfLeavesStack === true
  const harmonized = stackObject.cardSnapshot.harmonizePaid === true
  delete stackObject.cardSnapshot.offspringPaid
  delete stackObject.cardSnapshot.morphCast
  delete stackObject.cardSnapshot.giftPromised
  delete stackObject.cardSnapshot.giftTargetSeatId
  delete stackObject.cardSnapshot.harmonizePaid
  const owner = seats.find((seat) => seat.id === stackObject.ownerSeatId)
  // MF1: a resolved Adventure is exiled, and its controller may cast the
  // creature from there; a resolved Omen is shuffled into its owner's library.
  const faceDestination = resolved ? spellFaceDestination(stackObject) : null
  restoreSpellFaceCard(stackObject.cardSnapshot)
  if (!owner || owner.isEliminated) return
  if (faceDestination === 'exile') {
    grantCastFromAdventure(stackObject.cardSnapshot, stackObject.controllerSeatId)
    owner.exileCards ??= []
    owner.exileCards.push(stackObject.cardSnapshot)
    owner.exileCount = owner.exileCards.length
    return 'exile'
  }
  if (faceDestination === 'library' && !onlyExile) {
    owner.mainDeck ??= []
    owner.mainDeck.push(stackObject.cardSnapshot)
    owner.deckCount = owner.mainDeck.length
    for (let index = owner.mainDeck.length - 1; index > 0; index -= 1) {
      const swapIndex = randomInt(index + 1)
      ;[owner.mainDeck[index], owner.mainDeck[swapIndex]] = [owner.mainDeck[swapIndex], owner.mainDeck[index]]
    }
    return 'library'
  }
  // A12: "If that spell would be put into a graveyard, put it on the bottom of its owner's library instead" (a play permission's
  // spell, resolved or countered).
  if (stackObject.libraryBottomIfWouldEnterGraveyard === true && stackObject.exileIfWouldEnterGraveyard !== true
    && stackObject.spellCopy !== true) {
    owner.mainDeck ??= []
    owner.mainDeck.unshift(stackObject.cardSnapshot)
    owner.deckCount = owner.mainDeck.length
    return 'library bottom'
  }
  if (stackObject.exileIfWouldEnterGraveyard === true
    && stackObject.spellCopy !== true) {
    owner.exileCards ??= []
    owner.exileCards.push(stackObject.cardSnapshot)
    owner.exileCount = owner.exileCards.length
    return 'exile'
  }
  if (!onlyExile && cardHasRule(stackObject.cardSnapshot, 'shufflesIntoOwnerLibraryIfPutIntoGraveyard') === true) {
    owner.mainDeck ??= []
    owner.mainDeck.push(stackObject.cardSnapshot)
    owner.deckCount = owner.mainDeck.length
    for (let index = owner.mainDeck.length - 1; index > 0; index -= 1) {
      const swapIndex = randomInt(index + 1)
      ;[owner.mainDeck[index], owner.mainDeck[swapIndex]] =
        [owner.mainDeck[swapIndex], owner.mainDeck[index]]
    }
    return 'library'
  }
  if (resolved && stackObject.spellCopy !== true
    && /\b(?:Instant|Sorcery)\b/i.test(
    (stackObject.cardSnapshot.type_line ?? '').split('//', 1)[0])) {
    const rod = seats.flatMap((seat) => seat.battlefieldCards ?? [])
      .find((card) => cardHasRule(card, 'exilesResolvedInstantsAndSorceries', seats, turnState) === true)
    if (rod) {
      stackObject.cardSnapshot.exiledWithCardId = rod.id
      owner.exileCards ??= []
      owner.exileCards.push(stackObject.cardSnapshot)
      owner.exileCount = owner.exileCards.length
      return 'exile'
    }
  }
  if (resolved && exileForParadigm) {
    owner.exileCards ??= []
    owner.exileCards.push(stackObject.cardSnapshot)
    owner.exileCount = owner.exileCards.length
    return 'exile'
  }
  if (resolved && stackObject.buybackPaid && !onlyExile) {
    owner.handCards ??= []
    owner.handCards.push(stackObject.cardSnapshot)
    owner.handCount = owner.handCards.length
    return 'hand'
  }
  if (resolved && stackObject.reboundOnResolve) {
    stackObject.cardSnapshot.reboundDue = true
    stackObject.cardSnapshot.reboundControllerSeatId = stackObject.controllerSeatId
    owner.exileCards ??= []
    owner.exileCards.push(stackObject.cardSnapshot)
    owner.exileCount = owner.exileCards.length
    return 'exile'
  }
  if (resolved && stackObject.bottomOfLibraryOnResolve === true && !onlyExile) {
    owner.mainDeck ??= []
    owner.mainDeck.unshift(stackObject.cardSnapshot)
    owner.deckCount = owner.mainDeck.length
    return 'library bottom'
  }
  // B24: "exile that spell instead of putting it into your graveyard as it resolves" (an effect noted it on the spell:
  // engine/b24-exile-keywords.mjs; it becomes plotted, or gets a counter).
  if (resolved && stackObject.spellCopy !== true && stackObject.exileAsResolves) {
    owner.exileCards ??= []
    owner.exileCards.push(stackObject.cardSnapshot)
    owner.exileCount = owner.exileCards.length
    applyExileAsResolves(stackObject.cardSnapshot, stackObject.exileAsResolves, owner.id, turnState)
    // P6.3F (Feather, the Redeemed): "If you do, return it to your hand at the beginning of the next end step."
    if (Number.isSafeInteger(stackObject.featherReturnToHandSeatId) && turnState) {
      turnState.delayedTriggers ??= []
      const exiledId = stackObject.cardSnapshot.id
      turnState.delayedTriggers.push({
        id: randomUUID(),
        when: { events: ['turn-end-step-begins'] },
        controllerSeatId: stackObject.featherReturnToHandSeatId,
        sourceCardId: exiledId,
        cardSnapshot: structuredClone(stackObject.cardSnapshot),
        label: 'Return the exiled card to your hand.',
        program: [
          { op: 'returnExiledCardToHand', card: exiledId },
        ],
      })
    }
    return 'exile'
  }
  if (stackObject.exileOnResolve || harmonized) {
    owner.exileCards ??= []
    owner.exileCards.push(stackObject.cardSnapshot)
    owner.exileCount = owner.exileCards.length
    return 'exile'
  }
  if (stackObject.cardSnapshot.bosiumStripCast === true) {
    owner.exileCards ??= []
    owner.exileCards.push(stackObject.cardSnapshot)
    owner.exileCount = owner.exileCards.length
    delete stackObject.cardSnapshot.bosiumStripCast
    return 'exile'
  }
  if (wouldAbandonedSarcophagusExileCard(seats, stackObject.cardSnapshot)) {
    owner.exileCards ??= []
    owner.exileCards.push(stackObject.cardSnapshot)
    owner.exileCount = owner.exileCards.length
    return 'exile'
  }
  if (resolved
    && stackObject.sourceZone === 'hand'
    && /\b(?:Instant|Sorcery)\b/i.test(stackObject.cardSnapshot.type_line ?? '')) {
    const diary = seats.flatMap((seat) => seat.battlefieldCards ?? [])
      .find((card) =>
        cardHasRule(card, 'exilesInstantSorcerySpellsFromHandOnResolutionWithSource') === true)
    if (diary) {
      stackObject.cardSnapshot.exiledWithCardId = diary.id
      owner.exileCards ??= []
      owner.exileCards.push(stackObject.cardSnapshot)
      owner.exileCount = owner.exileCards.length
      return 'exile'
    }
  }
  const placed = putCardIntoGraveyard(owner, stackObject.cardSnapshot, { from: 'stack', seats, turnState, skipTurnHistory: true })
  return placed?.destination ?? 'graveyard'
}
