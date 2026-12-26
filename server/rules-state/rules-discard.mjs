// Discarding a chosen card from hand, including the "put it on top of your
// library instead" replacements and the discard riders. Shared by the
// legacy discard choice and the effect engine's `discard` primitive.

import { cardHasEffectiveMadness, exileCardForMadness } from '../engine/domains/casting-and-spells.mjs'
import { landHasRule } from '../engine/card-definition.mjs'
import { moveCardToGraveyard } from '../table/card-movement.mjs'
import { cardHasRule, getCardLandRulesDefinition, getCardRuleDefinition } from '../card-rules.mjs'
import { adjustPermanentCounterForRules, changeLifeTotalForRules, markCardDiscardedThisTurn } from '../rules-state.mjs'
import { putCardIntoGraveyard } from './graveyard-moves.mjs'
import { putPermanentCardOntoBattlefield } from '../rules-permanents.mjs'
import { createTokensForRules } from './rules-tokens.mjs'
import { tagDiscardEventSourceController } from '../engine/domains/zone-and-target-rules.mjs'

// The discarding player may put the card on top of their library instead
// (their own permanent allows it, or an opponent's discard is replaced).
export function canReplaceDiscardWithLibraryTop(seat, stackObject) {
  return seat.battlefieldCards?.some((card) =>
    cardHasRule(card, 'mayPutDiscardedCardsOnLibraryTop') === true)
    || seat.id !== stackObject.controllerSeatId
      && seat.battlefieldCards?.some((card) =>
        landHasRule(card.landRulesDefinition ?? getCardLandRulesDefinition(card), 'replacesOpponentDiscardWithRevealAndLibraryTop'))
}

// The replacement reveals the card instead of discarding it.
function shouldRevealDiscardPutOnLibraryTop(seat, stackObject) {
  return !seat.battlefieldCards?.some((card) =>
    cardHasRule(card, 'mayPutDiscardedCardsOnLibraryTop') === true)
    && seat.id !== stackObject.controllerSeatId
    && seat.battlefieldCards?.some((card) =>
      landHasRule(card.landRulesDefinition ?? getCardLandRulesDefinition(card), 'replacesOpponentDiscardWithRevealAndLibraryTop'))
}

// Discard `cardId` from `seat`'s hand, or put it on top of its owner's
// library (`replaceWithLibraryTop`). Riders (`createTokenIfNonlandDiscarded`,
// `loseLifeByDiscardedCardManaValue` with `lifeLossSeatId`) apply when the
// card counts as discarded; their events go to `riderEvents` first. Returns
// { ok: false, error } or { ok: true, discarded, countsAsDiscard, events },
// where `events` are the reveal and discard events. Moved from the legacy
// discard choice resolver.
export function discardFromHandForRules(seats, turnState, stackObject, seat, cardId, replaceWithLibraryTop, riders,
  riderEvents) {
  const cardIndex = seat?.handCards?.findIndex((card) => card.id === cardId) ?? -1
  if (!seat || cardIndex < 0) return { ok: false, error: 'Choose a card still in your hand to discard.' }
  const discarded = seat.handCards[cardIndex]
  const ownerSeatId = Number.isSafeInteger(discarded.ownerSeatId)
    ? discarded.ownerSeatId
    : seat.id
  const owner = replaceWithLibraryTop
    ? seats.find((item) => item.id === ownerSeatId && !item.isEliminated)
    : undefined
  if (replaceWithLibraryTop && !Array.isArray(owner?.mainDeck)) {
    return { ok: false, error: "The discarded card owner's library is unavailable." }
  }
  const reveal = replaceWithLibraryTop && shouldRevealDiscardPutOnLibraryTop(seat, stackObject)
  const countsAsDiscard = !replaceWithLibraryTop || !reveal
  let madnessExile = null
  if (replaceWithLibraryTop) {
    seat.handCards.splice(cardIndex, 1)
    seat.handCount = seat.handCards.length
    owner.mainDeck.push(discarded)
    owner.deckCount = owner.mainDeck.length
  } else if (cardHasEffectiveMadness(seats, turnState, seat, discarded)) {
    // CR 702.35a: Madness replaces discarding to the graveyard with exiling into the public
    // exile zone; queueTriggeredAbilities puts the Madness trigger onto the stack in APNAP order.
    seat.handCards.splice(cardIndex, 1)
    seat.handCount = seat.handCards.length
    madnessExile = exileCardForMadness(seats, seat, discarded)
  } else {
    const moved = moveCardToGraveyard(seats, {
      id: discarded.id,
      targetSeatId: seat.id,
      sourceZone: 'hand',
    }, { turnState, cause: { discardedByOpponent: stackObject.controllerSeatId !== seat.id }, allowBattlefield: true })
    if (!moved.ok) return { ok: false, error: moved.error }
    // MV2: "If a spell or ability an opponent controls causes you to discard this card, put it onto
    // the battlefield instead [with N +1/+1 counters on it]". It was still discarded.
    if (moved.destination === 'battlefield') {
      const entered = putPermanentCardOntoBattlefield(seats, turnState, seat, discarded, riderEvents, 'hand')
      if (!entered.ok) return { ok: false, error: entered.error }
      if (entered.entered === false) putCardIntoGraveyard(seat, discarded, { from: 'hand', seats, turnState })
      else if (moved.withCounters) {
        adjustPermanentCounterForRules(seat, discarded, moved.withCounters.type, moved.withCounters.amount, riderEvents)
      }
    }
  }
  if (countsAsDiscard) markCardDiscardedThisTurn(turnState, discarded.id)
  if (countsAsDiscard && riders.createTokenIfNonlandDiscarded
    && !/\bLand\b/i.test(discarded.type_line ?? '')) {
    const error = createTokensForRules(seats, turnState, stackObject, {
      tokenName: riders.createTokenIfNonlandDiscarded.tokenName,
      count: 1, tokenDefinition: riders.createTokenIfNonlandDiscarded.tokenDefinition,
    }, riderEvents, () => ({ baseCount: 1, count: 1 }))
    if (error) return { ok: false, error }
  }
  if (countsAsDiscard && riders.loseLifeByDiscardedCardManaValue === true
    && Number.isSafeInteger(riders.lifeLossSeatId)) {
    const manaValue = Number.isFinite(discarded.cmc)
      ? Math.max(0, Math.floor(discarded.cmc))
      : 0
    if (manaValue > 0 && seats.some((item) => item.id === riders.lifeLossSeatId && !item.isEliminated)) {
      changeLifeTotalForRules(seats, turnState, riders.lifeLossSeatId, -manaValue, riderEvents)
    }
  }
  return {
    ok: true,
    discarded,
    countsAsDiscard,
    madnessExiled: Boolean(madnessExile),
    events: [
      ...(reveal
        ? [{
          type: 'card-revealed',
          seatId: seat.id,
          ownerSeatId,
          cardId: discarded.id,
          cardName: discarded.name,
          destination: 'library',
        }]
        : []),
      ...(countsAsDiscard ? [(() => {
        const evt = tagDiscardEventSourceController({ type: 'card-discarded', seatId: seat.id, cardId: discarded.id,
          cardName: discarded.name, typeLine: discarded.type_line,
          causedByOpponent: stackObject.controllerSeatId !== seat.id,
          ...(madnessExile?.madnessEventFields ?? {}) }, stackObject.controllerSeatId, turnState)
        if (riders.atRandom === true) Object.defineProperty(evt, 'atRandom', { value: true, enumerable: false, configurable: true })
        return evt
      })()] : []),
    ],
  }
}
