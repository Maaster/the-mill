import { isLandCard, shuffleCards } from './library-search.mjs'

export function beginDiscover(seat, manaValue, random = Math.random) {
  if (!Number.isSafeInteger(manaValue) || manaValue < 0 || manaValue > 1000) {
    return { ok: false, error: 'Enter a whole-number mana value from 0 to 1,000.' }
  }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingLandcycling) {
    return { ok: false, error: 'Resolve your current library choice first.' }
  }
  if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.battlefieldCards)) {
    return { ok: false, error: 'Your library or battlefield is unavailable.' }
  }

  const bottomCards = []
  let discoveredCard
  while (seat.mainDeck.length > 0) {
    const card = seat.mainDeck.pop()
    if (!isLandCard(card) && Number.isFinite(card.cmc) && card.cmc <= manaValue) {
      discoveredCard = card
      break
    }
    bottomCards.push(card)
  }

  shuffleCards(bottomCards, random)
  seat.mainDeck.unshift(...bottomCards)
  seat.deckCount = seat.mainDeck.length
  if (!discoveredCard) return { ok: true, found: false, exiledCount: bottomCards.length }

  seat.pendingDiscover = { manaValue, card: discoveredCard, exiledCount: bottomCards.length + 1 }
  return { ok: true, found: true, pendingDiscover: seat.pendingDiscover }
}

export function beginCascade(seat, manaValue, random = Math.random, { holdExiledIfEmpty = false } = {}) {
  if (!Number.isSafeInteger(manaValue) || manaValue < 0 || manaValue > 1000) {
    return { ok: false, error: 'Enter a whole-number mana value from 0 to 1,000.' }
  }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingLandcycling) {
    return { ok: false, error: 'Resolve your current library choice first.' }
  }
  if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.battlefieldCards)) {
    return { ok: false, error: 'Your library or battlefield is unavailable.' }
  }

  const exiledCards = []
  let discoveredCard
  while (seat.mainDeck.length > 0) {
    const card = seat.mainDeck.pop()
    if (!isLandCard(card) && Number.isFinite(card.cmc) && card.cmc < manaValue) {
      discoveredCard = card
      break
    }
    exiledCards.push(card)
  }

  if (!discoveredCard) {
    if (holdExiledIfEmpty && exiledCards.some((c) => isLandCard(c))) {
      seat.pendingCascade = {
        manaValue,
        card: null,
        exiledCards,
        exiledCount: exiledCards.length,
        avernaOnly: true,
      }
      return { ok: true, found: false, exiledCount: exiledCards.length, avernaOnly: true }
    }
    shuffleCards(exiledCards, random)
    seat.mainDeck.unshift(...exiledCards)
    return { ok: true, found: false, exiledCount: exiledCards.length }
  }

  seat.pendingCascade = {
    manaValue,
    card: discoveredCard,
    exiledCards,
    exiledCount: exiledCards.length + 1,
  }
  return { ok: true, found: true, pendingCascade: seat.pendingCascade }
}

export function beginRipple(seat, amount, cardName, random = Math.random) {
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 200
    || typeof cardName !== 'string' || !cardName.trim()) {
    return { ok: false, error: 'Ripple needs a valid amount and source card name.' }
  }
  if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingLandcycling) {
    return { ok: false, error: 'Resolve your current library choice first.' }
  }
  if (!Array.isArray(seat.mainDeck)) return { ok: false, error: 'Your library is unavailable.' }
  const count = Math.min(amount, seat.mainDeck.length)
  const revealedCards = seat.mainDeck.splice(seat.mainDeck.length - count, count)
  const matchIndex = revealedCards.findIndex((card) =>
    card.name?.toLocaleLowerCase('en') === cardName.toLocaleLowerCase('en'))
  if (matchIndex < 0) {
    shuffleCards(revealedCards, random)
    seat.mainDeck.unshift(...revealedCards)
    seat.deckCount = seat.mainDeck.length
    return { ok: true, found: false, exiledCount: count }
  }
  const [card] = revealedCards.splice(matchIndex, 1)
  seat.pendingCascade = {
    manaValue: 0,
    card,
    exiledCards: revealedCards,
    exiledCount: count,
    keywordCascade: true,
    keywordRipple: true,
  }
  seat.deckCount = seat.mainDeck.length
  return { ok: true, found: true, pendingCascade: seat.pendingCascade }
}

export function resolveCascade(seat, choice, random = Math.random) {
  if (!seat?.pendingCascade || !['cast', 'bottom'].includes(choice)) {
    return { ok: false, error: 'There is no valid Cascade choice to resolve.' }
  }

  const { card, exiledCards } = seat.pendingCascade
  const bottomCards = choice === 'cast' ? exiledCards : [...exiledCards, card]
  shuffleCards(bottomCards, random)
  seat.mainDeck.unshift(...bottomCards)
  if (choice === 'cast') {
    seat.battlefieldCards.push({
      ...card,
      isFlipped: false,
      rotation: 0,
      x: 50,
      y: 50,
    })
  }
  seat.pendingCascade = null
  return { ok: true, destination: choice === 'cast' ? 'battlefield' : 'library' }
}

export function resolveDiscover(seat, choice) {
  if (!seat?.pendingDiscover || choice !== 'hand') {
    return { ok: false, error: 'There is no valid Discover choice to resolve.' }
  }

  const { card } = seat.pendingDiscover
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  seat.pendingDiscover = null
  return { ok: true, destination: 'hand' }
}
