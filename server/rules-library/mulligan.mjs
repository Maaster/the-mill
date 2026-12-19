import { randomUUID } from 'node:crypto'
import { cardHasRule } from '../card-rules.mjs'
import { shuffleCards } from './library-search.mjs'

export function mulligan(seat, turnState, random = Math.random) {
  if (!Array.isArray(seat?.mainDeck) || !Array.isArray(seat?.handCards)) {
    return { ok: false, error: 'Your hand or library is unavailable.' }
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
