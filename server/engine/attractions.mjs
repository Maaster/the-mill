// CR 718: Attraction Cards, CR 701.51: Open an Attraction,
// CR 701.52: Roll to Visit Your Attractions, CR 718.6: Junkyard (#385).

import { randomUUID } from 'node:crypto'
import { randomInt } from './random.mjs'
import { ATTRACTION_METADATA_BY_NAME } from './supplemental-card-metadata.mjs'

// All 20 Commander-legal Unfinity Attraction artifact cards and their
// canonical lit-up number variants (CR 718.1: 6 is always lit, 1 is never lit).
export const LEGAL_ATTRACTIONS = Object.freeze([
  { name: 'Bounce Chamber', lights: [2, 6] },
  { name: 'Bumper Cars', lights: [2, 6] },
  { name: 'Concession Stand', lights: [2, 6] },
  { name: 'Costume Shop', lights: [3, 6] },
  { name: 'Drop Tower', lights: [2, 6] },
  { name: 'Ferris Wheel', lights: [4, 6] },
  { name: 'Foam Weapons Kiosk', lights: [3, 6] },
  { name: 'Fortune Teller', lights: [2, 4, 6] },
  { name: 'Hall of Mirrors', lights: [4, 6] },
  { name: 'Haunted House', lights: [4, 6] },
  { name: 'Information Booth', lights: [3, 6] },
  { name: 'Kiddie Coaster', lights: [2, 4, 6] },
  { name: 'Merry-Go-Round', lights: [3, 6] },
  { name: 'Pick-a-Beeble', lights: [2, 6] },
  { name: 'Roller Coaster', lights: [3, 6] },
  { name: 'Spinny Ride', lights: [2, 6] },
  { name: 'Storybook Ride', lights: [3, 6] },
  { name: 'Swinging Ship', lights: [4, 6] },
  { name: 'Trash Bin', lights: [2, 6] },
  { name: 'Tunnel of Love', lights: [3, 6] },
])

export const ATTRACTION_LIGHTS_BY_NAME = new Map(
  LEGAL_ATTRACTIONS.map((entry) => [entry.name, Object.freeze([...entry.lights])]),
)

export function isAttractionCard(card) {
  if (!card || typeof card !== 'object') return false
  return /\bAttraction\b/i.test(String(card.type_line ?? ''))
}

export function getAttractionLights(card) {
  if (!card || typeof card !== 'object') return []
  if (Array.isArray(card.attractionLights) && card.attractionLights.length > 0) {
    return card.attractionLights.filter((n) => Number.isSafeInteger(n) && n >= 1 && n <= 6)
  }
  const canonical = ATTRACTION_LIGHTS_BY_NAME.get(card.name)
  return canonical ? [...canonical] : [2, 6]
}

export function ensureAttractionLights(card) {
  if (!isAttractionCard(card)) return card
  if (!Array.isArray(card.attractionLights) || card.attractionLights.length === 0) {
    card.attractionLights = getAttractionLights(card)
  }
  return card
}

// CR 718.2a: Constructed Attraction deck has at least 10 unique Attraction cards.
// If `seat.attractionPile` is empty when a player needs to open an Attraction
// (e.g. in tests or decks loaded without a pre-built Attraction deck), seed a
// shuffled 10-card legal Attraction deck automatically.
export function ensureSeatAttractionDeck(seat, catalogLookup = null) {
  if (!seat || typeof seat !== 'object') return []
  if (Array.isArray(seat.attractionPile) && seat.attractionPile.length > 0) {
    for (const card of seat.attractionPile) ensureAttractionLights(card)
    return seat.attractionPile
  }
  if (seat.attractionDeckInitialized === true) return seat.attractionPile ?? []
  const pool = [...LEGAL_ATTRACTIONS]
  const chosen = []
  while (chosen.length < 10 && pool.length > 0) {
    const idx = randomInt(pool.length)
    chosen.push(pool.splice(idx, 1)[0])
  }
  seat.attractionPile = chosen.map((entry) => {
    const catalogCard = typeof catalogLookup === 'function' ? catalogLookup(entry.name) : null
    const meta = ATTRACTION_METADATA_BY_NAME[entry.name] ?? null
    return {
      id: randomUUID(),
      catalogId: catalogCard?.catalogId ?? catalogCard?.id ?? meta?.catalogId ?? null,
      name: entry.name,
      type_line: catalogCard?.type_line ?? meta?.type_line ?? 'Artifact — Attraction',
      oracle_text: catalogCard?.oracle_text ?? meta?.oracle_text ?? '',
      scryfall_uri: catalogCard?.scryfall_uri ?? meta?.scryfall_uri ?? '',
      imageUrl: catalogCard?.imageUrl ?? catalogCard?.image_url ?? meta?.imageUrl ?? '',
      colors: [],
      keywords: [],
      cmc: 0,
      ownerSeatId: seat.id,
      controllerSeatId: seat.id,
      attractionLights: [...entry.lights],
    }
  })
  seat.attractionDeckInitialized = true
  return seat.attractionPile
}

// CR 718.6: Move an Attraction card to its owner's junkyard (in the command zone)
// instead of graveyard, hand, or library.
export function moveAttractionToJunkyard(seats, card) {
  if (!isAttractionCard(card)) return false
  const owner = (seats ?? []).find((s) => s.id === (card.ownerSeatId ?? card.controllerSeatId))
  if (!owner) return false
  owner.junkyardCards ??= []
  if (!owner.junkyardCards.some((c) => c.id === card.id)) {
    const clean = { ...card }
    delete clean.attachedToCardId
    delete clean.attachedToSeatId
    delete clean.x
    delete clean.y
    delete clean.rotation
    owner.junkyardCards.push(clean)
  }
  return true
}

// Count Attractions visited by `seatId` this turn (Storybook Ride, Black Hole,
// Squirrel Squatters, Soul Swindler).
export function countAttractionsVisitedThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return 0
  const list = turnState.attractionsVisitedThisTurn
  if (!Array.isArray(list)) return 0
  return list.filter((entry) => entry?.turnNumber === turnState.turnNumber && entry.seatId === seatId).length
}

export function recordAttractionVisited(turnState, seatId, cardId) {
  if (!turnState || typeof turnState !== 'object') return
  const turnNumber = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 0
  turnState.attractionsVisitedThisTurn = [
    ...(turnState.attractionsVisitedThisTurn ?? []).filter((e) => e?.turnNumber === turnNumber),
    { turnNumber, seatId, cardId },
  ]
}

export function wasAttractionVisitedThisTurn(turnState, cardId) {
  if (!turnState || typeof cardId !== 'string') return false
  return (turnState.attractionsVisitedThisTurn ?? []).some(
    (entry) => entry?.turnNumber === turnState.turnNumber && entry.cardId === cardId,
  )
}
