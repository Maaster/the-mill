import { randomUUID } from 'node:crypto'
import { abilityLoss } from '../rules-characteristics.mjs'
import { cardHasRule, getCardRuleDefinition, isLibrarySearchProhibited } from '../card-rules.mjs'
import { getOpponentSearchTopCardsLimit } from '../engine/domains/zone-and-target-rules.mjs'
import {
  FETCHABLE_BASIC_LANDS,
  drawCard,
  hasLandSubtype,
  isBasicLandOfType,
  matchesCyclingSearch,
  resolveLandcycling,
  setLibraryEntryHistoryRecorder,
  shuffleCards,
  shuffleLibraryForEffect,
} from '../rules-library/library-search.mjs'
import {
  beginCascade,
  beginDiscover,
  beginRipple,
  resolveCascade,
  resolveDiscover,
} from '../rules-library/cascade-discover.mjs'
import {
  beginInspection,
  inspectOneMore,
  resolveInspection,
} from '../rules-library/library-inspection.mjs'

export {
  beginCascade,
  beginDiscover,
  beginInspection,
  beginRipple,
  drawCard,
  hasLandSubtype,
  inspectOneMore,
  matchesCyclingSearch,
  resolveCascade,
  resolveDiscover,
  resolveInspection,
  resolveLandcycling,
  setLibraryEntryHistoryRecorder,
  shuffleCards,
  shuffleLibraryForEffect,
}

export function mulligan(seat, turnState, random = Math.random) {
  if (!Array.isArray(seat?.mainDeck) || !Array.isArray(seat?.handCards)) {
    return { ok: false, error: 'Your hand or library is unavailable.' }
  }
  if (turnState?.rulesEnabled === true && turnState?.gameStarted === false) {
    return { ok: false, error: 'Start the game before taking a mulligan.' }
  }
  if (turnState?.mulliganWindowOpen !== true) {
    return { ok: false, error: 'The opening-hand mulligan window has closed.' }
  }
  if (seat.openingHandLockedIn === true) {
    return { ok: false, error: 'You have already locked in your opening hand.' }
  }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingLandcycling) return { ok: false, error: 'Resolve your current library choice first.' }
  if (seat.battlefieldCards?.length > 0) {
    return { ok: false, error: 'Move all cards off your battlefield before taking a mulligan.' }
  }
  if (seat.mainDeck.length + seat.handCards.length < 7) {
    return { ok: false, error: 'You need at least 7 cards in your hand and library to mulligan.' }
  }

  const returnedCards = seat.handCards.map((card) => (
    typeof card?.id === 'string' && card.id ? card : { ...card, id: randomUUID() }
  ))
  const shuffledLibrary = [...seat.mainDeck, ...returnedCards]
  shuffleCards(shuffledLibrary, random)

  const newHand = []
  for (let count = 0; count < 7; count += 1) {
    const drawn = shuffledLibrary.pop()
    newHand.push(typeof drawn?.id === 'string' && drawn.id ? drawn : { ...drawn, id: randomUUID() })
  }

  seat.mainDeck = shuffledLibrary
  seat.handCards = newHand
  seat.handCount = newHand.length
  return { ok: true }
}

export function serumPowderMulligan(seat, drawCards, turnState) {
  if (!Array.isArray(seat?.mainDeck) || !Array.isArray(seat?.handCards)) {
    return { ok: false, error: 'Your hand or library is unavailable.' }
  }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade
    || seat.pendingMadness || seat.pendingLandcycling) {
    return { ok: false, error: 'Resolve your current library choice first.' }
  }
  if (turnState?.rulesEnabled === true && turnState?.gameStarted === false) {
    return { ok: false, error: 'Start the game before using Serum Powder.' }
  }
  if (turnState?.mulliganWindowOpen !== true) {
    return { ok: false, error: 'The opening-hand mulligan window has closed.' }
  }
  if (seat.openingHandLockedIn === true) {
    return { ok: false, error: 'You have already locked in your opening hand.' }
  }
  if (seat.battlefieldCards?.length > 0) {
    return { ok: false, error: 'Move all cards off your battlefield before using Serum Powder.' }
  }
  const serumPowderCard = seat.handCards.find((card) => cardHasRule(card, 'serumPowderMulligan') === true)
  if (!serumPowderCard) {
    return { ok: false, error: 'Serum Powder must be in your hand to use this ability.' }
  }
  if (typeof drawCards !== 'function') {
    return { ok: false, error: 'The shared draw handler is unavailable.' }
  }

  const exiledCount = seat.handCards.length
  const sourceCardId = serumPowderCard.id
  seat.exileCards ??= []
  seat.exileCards.push(...seat.handCards)
  seat.exileCount = seat.exileCards.length
  seat.handCards = []
  seat.handCount = 0
  const draw = drawCards(exiledCount, sourceCardId)
  if (!draw?.ok) return draw ?? { ok: false, error: 'The shared draw handler failed.' }
  return {
    ...draw,
    ok: true,
    exiledCount,
    drawnCount: draw.drawnCount ?? 0,
  }
}

export function shuffleLibrary(seat, random = Math.random) {
  if (!Array.isArray(seat?.mainDeck)) return { ok: false, error: 'Your library is unavailable.' }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingLandcycling) return { ok: false, error: 'Resolve your current library choice first.' }

  shuffleCards(seat.mainDeck, random)
  delete seat.temporalAperturePermission
  return { ok: true }
}

export function getLibrarySearchCards(seat, zone = 'library', seats = [seat], turnState = null) {
  if (zone === 'library' && isLibrarySearchProhibited(seats, turnState, seat?.id)) {
    return { ok: false, error: 'Players cannot search libraries while Mindlock Orb is on the battlefield.' }
  }
  const topLimit = zone === 'library' && seat && Array.isArray(seats)
    ? getOpponentSearchTopCardsLimit(seats, turnState, seat.id, getCardRuleDefinition, abilityLoss)
    : null
  const deck = zone === 'library'
    ? (Number.isSafeInteger(topLimit) && topLimit >= 1 ? (seat?.mainDeck ?? []).slice(-topLimit) : seat?.mainDeck)
    : zone === 'attraction' ? seat?.attractionPile
      : zone === 'contraption' ? seat?.contraptionPile
        : zone === 'special' ? [...(seat?.attractionPile ?? []), ...(seat?.contraptionPile ?? [])]
          : null
  if (!Array.isArray(deck)) return { ok: false, error: 'That deck is unavailable.' }

  const existingIds = new Set()
  let assignedIds = false
  const cards = deck.map((card) => {
    if (typeof card.id !== 'string' || !card.id || existingIds.has(card.id)) {
      card.id = randomUUID()
      assignedIds = true
    }
    existingIds.add(card.id)
    return {
      id: card.id,
      name: card.name,
      type_line: card.type_line,
      imageUrl: card.imageUrl,
      tags: card.tags,
    }
  })
  return { ok: true, cards, assignedIds }
}

export function drawSupplementalCard(seat, pile) {
  const deck = pile === 'attraction' ? seat?.attractionPile
    : pile === 'contraption' ? seat?.contraptionPile : null
  if (!Array.isArray(deck)) return { ok: false, error: 'Choose an Attraction or Contraption deck.' }
  if (!Array.isArray(seat.handCards)) return { ok: false, error: 'Your hand is unavailable.' }
  if (deck.length === 0) return { ok: false, error: `Your ${pile} deck is empty.` }

  seat.handCards.push(deck.pop())
  seat.handCount = seat.handCards.length
  return { ok: true }
}

export function fetchBasicLand(seat, landType, random = Math.random, seats = [seat]) {
  if (!FETCHABLE_BASIC_LANDS.includes(landType) || !seat?.fetchableBasicLands?.includes(landType)) {
    return { ok: false, error: 'That basic land type was not in your deck when it was imported.' }
  }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingLandcycling) return { ok: false, error: 'Resolve your current library choice first.' }
  if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.battlefieldCards)) {
    return { ok: false, error: 'Your library or battlefield is unavailable.' }
  }
  if (isLibrarySearchProhibited(seats)) {
    return { ok: false, error: 'Players cannot search libraries while Mindlock Orb is on the battlefield.' }
  }

  const cardIndex = seat.mainDeck.findIndex((card) => isBasicLandOfType(card, landType))
  if (cardIndex < 0) return { ok: false, error: `No Basic ${landType} remains in your library.` }

  const [card] = seat.mainDeck.splice(cardIndex, 1)
  seat.battlefieldCards.push({
    ...card,
    isFlipped: false,
    isTransformed: false,
    rotation: 0,
    x: 50,
    y: 50,
  })
  shuffleCards(seat.mainDeck, random)
  return { ok: true }
}
