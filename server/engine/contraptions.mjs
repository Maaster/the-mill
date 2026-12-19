// Unstable Contraptions (#386):
// - Supplementary Contraption deck in command zone (`seat.contraptionPile`, 15+ unique cards)
// - 3 Sprockets (`1`, `2`, `3`) on the battlefield (`card.sprocket = 1 | 2 | 3`)
// - CRANK! counter (`seat.crankSprocket = 1 | 2 | 3`) advances at beginning of upkeep and
//   triggers ("cranks") every Contraption on that sprocket.
// - Scrapyard (`seat.scrapyardCards`): Contraptions put into graveyard/hand/library go
//   to their owner's scrapyard in the command zone instead.

import { randomUUID } from 'node:crypto'
import { randomInt } from './random.mjs'
import { CONTRAPTION_METADATA_BY_NAME } from './supplemental-card-metadata.mjs'

export const SPROCKETS = Object.freeze([1, 2, 3])

export const DEFAULT_CONTRAPTION_NAMES = Object.freeze([
  'Accessories to Murder', 'Applied Aeronautics', 'Arms Depot', 'Auto-Key', 'Bee-Bee Gun',
  'Boomflinger', 'Buzz Buggy', 'Deadly Poison Sampler', 'Dictation Quillograph', 'Dispatch Dispensary',
  'Division Table', 'Dogsnail Engine', 'Dual Doomsuits', 'Duplication Device', 'Faerie Aerie',
  'Genetic Recombinator', 'Gift Horse', 'Gnomeball Machine', 'Goblin Slingshot', 'Guest List',
  'Hard Hat Area', 'Head Banger', 'Hypnotic Swirly Disc', 'Inflation Station', 'Insufferable Syphon',
  'Jamming Device', 'Lackey Recycler', 'Mandatory Friendship Shackles', 'Neural Network', 'Oaken Power Suit',
  'Optical Optimizer', 'Pet Project', 'Quick-Stick Lick Trick', 'Rapid Prototyper', 'Record Store',
  'Refibrillator', 'Sap Sucker', 'Sundering Fork', 'Targeting Rocket', 'Thud-for-Duds',
  'Top-Secret Tunnel', 'Tread Mill', 'Turbo-Thwacking Auto-Hammer', 'Twiddlestick Charger', 'Widget Contraption',
])

export function isContraptionCard(card) {
  if (!card || typeof card !== 'object') return false
  return /\bContraption\b/i.test(String(card.type_line ?? card.typeLine ?? ''))
}

export function getNextCrankSprocket(current) {
  if (current === 1) return 2
  if (current === 2) return 3
  return 1
}

export function moveContraptionToScrapyard(seats, card) {
  if (!isContraptionCard(card)) return false
  const owner = (seats ?? []).find((s) => s.id === (card.ownerSeatId ?? card.controllerSeatId))
  if (!owner) return false
  owner.scrapyardCards ??= []
  if (!owner.scrapyardCards.some((c) => c.id === card.id)) {
    const clean = { ...card }
    delete clean.sprocket
    delete clean.attachedToCardId
    delete clean.attachedToSeatId
    delete clean.x
    delete clean.y
    delete clean.rotation
    owner.scrapyardCards.push(clean)
  }
  return true
}

// Seed a default 15-card Contraption deck when a seat assembles a Contraption
// without a pre-populated `contraptionPile`.
export function ensureSeatContraptionDeck(seat, defaultNames = DEFAULT_CONTRAPTION_NAMES, catalogLookup = null) {
  if (!seat || typeof seat !== 'object') return []
  if (Array.isArray(seat.contraptionPile) && seat.contraptionPile.length > 0) {
    return seat.contraptionPile
  }
  if (seat.contraptionDeckInitialized === true) return seat.contraptionPile ?? []
  const pool = [...defaultNames]
  const chosen = []
  while (chosen.length < 15 && pool.length > 0) {
    const idx = randomInt(pool.length)
    chosen.push(pool.splice(idx, 1)[0])
  }
  seat.contraptionPile = chosen.map((name) => {
    const catalogCard = typeof catalogLookup === 'function' ? catalogLookup(name) : null
    const meta = CONTRAPTION_METADATA_BY_NAME[name] ?? null
    return {
      id: randomUUID(),
      catalogId: catalogCard?.catalogId ?? catalogCard?.id ?? meta?.catalogId ?? null,
      name,
      type_line: catalogCard?.type_line ?? meta?.type_line ?? 'Artifact — Contraption',
      oracle_text: catalogCard?.oracle_text ?? meta?.oracle_text ?? '',
      scryfall_uri: catalogCard?.scryfall_uri ?? meta?.scryfall_uri ?? '',
      imageUrl: catalogCard?.imageUrl ?? catalogCard?.image_url ?? meta?.imageUrl ?? '',
      colors: [],
      keywords: [],
      cmc: 0,
      ownerSeatId: seat.id,
      controllerSeatId: seat.id,
    }
  })
  seat.contraptionDeckInitialized = true
  return seat.contraptionPile
}

export function performCrankUpkeep(seats, turnState, seat, events = []) {
  if (!seat || seat.isEliminated) return null
  const contraptions = (seat.battlefieldCards ?? []).filter(isContraptionCard)
  if (contraptions.length === 0) return null
  const nextSprocket = getNextCrankSprocket(seat.crankSprocket)
  seat.crankSprocket = nextSprocket
  events.push({
    type: 'crank-counter-moved',
    seatId: seat.id,
    sprocket: nextSprocket,
  })
  const crankedCardIds = []
  for (const c of contraptions) {
    if (c.sprocket !== nextSprocket) continue
    crankedCardIds.push(c.id)
    events.push({
      type: 'contraption-cranked',
      seatId: seat.id,
      cardId: c.id,
      cardName: c.name,
      sprocket: nextSprocket,
    })
  }
  return { sprocket: nextSprocket, crankedCardIds }
}
