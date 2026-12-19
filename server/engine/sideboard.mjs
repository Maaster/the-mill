// Sideboard / "outside the game" (CR 400.11) canonical helpers:
// - individual `sideboardCards` list (each card has an `id` and `ownerSeatId`)
//   kept in sync with the aggregated `sideboard` drawer summary;
// - backwards compatibility with callers/tests that only populate `seat.sideboard`;
// - opponent redaction for `server/table-view.mjs` (`sideboardCount` only);
// - pre-game sideboard editing and Companion declaration from sideboard.

import { randomUUID } from 'node:crypto'

export const MAX_SIDEBOARD_CARDS = 1000

const CARD_FIELDS = [
  'name',
  'type_line',
  'imageUrl',
  'backImageUrl',
  'scryfall_uri',
  'cmc',
  'mana_cost',
  'colors',
  'color_identity',
  'oracle_text',
  'card_faces',
  'layout',
  'tags',
  'keywords',
  'keywordValues',
  'keywordCosts',
  'produced_mana',
  'landRulesDefinitions',
  'landRulesDefinition',
  'tokens',
  'power',
  'toughness',
  'loyalty',
  'defense',
  'all_parts',
]

function copyCardFields(source) {
  const copy = {}
  for (const field of CARD_FIELDS) {
    if (source[field] !== undefined) copy[field] = structuredClone(source[field])
  }
  if (typeof copy.name === 'string') copy.name = copy.name.trim()
  if (typeof copy.type_line === 'string') copy.type_line = copy.type_line.slice(0, 160)
  return copy
}

// Expand aggregated decklist sideboard entries (`{ name, ..., quantity }`) into
// individual card objects with unique ids and `ownerSeatId`.
export function expandSideboardEntriesToCards(entries, ownerSeatId, idFactory = randomUUID) {
  if (!Array.isArray(entries)) return []
  const cards = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string' || !entry.name.trim()) continue
    const quantity = Number.isSafeInteger(entry.quantity) && entry.quantity > 0 ? Math.min(entry.quantity, 250) : 1
    for (let copyIndex = 0; copyIndex < quantity; copyIndex += 1) {
      if (cards.length >= MAX_SIDEBOARD_CARDS) return cards
      const id = quantity === 1 && typeof entry.id === 'string' && entry.id.length > 0 && entry.id.length <= 64
        ? entry.id
        : idFactory()
      cards.push({
        ...copyCardFields(entry),
        id,
        ownerSeatId: Number.isSafeInteger(entry.ownerSeatId) ? entry.ownerSeatId : ownerSeatId,
      })
    }
  }
  return cards
}

// Aggregate individual `sideboardCards` back into `{ ...card, quantity }` entries
// for the sideboard drawer and deck summaries.
export function summarizeSideboardCards(cards) {
  if (!Array.isArray(cards)) return []
  const byName = new Map()
  for (const card of cards) {
    if (!card || typeof card !== 'object' || typeof card.name !== 'string' || !card.name.trim()) continue
    const key = card.name.trim().toLocaleLowerCase('en')
    const existing = byName.get(key)
    if (existing) {
      existing.quantity += 1
      continue
    }
    byName.set(key, {
      ...copyCardFields(card),
      quantity: 1,
    })
  }
  return [...byName.values()]
}

// Sanitize a saved `sideboardCards` array when restoring from persistence.
export function sanitizeSideboardCards(cards, ownerSeatId) {
  if (!Array.isArray(cards)) return []
  const sanitized = []
  const seenIds = new Set()
  for (const card of cards.slice(0, MAX_SIDEBOARD_CARDS)) {
    if (!card || typeof card !== 'object' || typeof card.name !== 'string' || !card.name.trim()) continue
    const rawId = typeof card.id === 'string' && card.id.length > 0 && card.id.length <= 64 ? card.id : randomUUID()
    const id = seenIds.has(rawId) ? randomUUID() : rawId
    seenIds.add(id)
    sanitized.push({
      ...copyCardFields(card),
      id,
      ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : ownerSeatId,
    })
  }
  return sanitized
}

// Whether a legacy `seat.sideboard` array holds individual card objects (with `.id`)
// rather than aggregated `{ name, quantity }` drawer entries.
function isIndividualCardList(list) {
  return Array.isArray(list) && list.length > 0
    && list.every((item) => item && typeof item === 'object' && typeof item.id === 'string' && item.id.length > 0
      && (!Number.isSafeInteger(item.quantity) || item.quantity === 1))
}

// Deterministic expansion for legacy aggregated `seat.sideboard` entries
// when `seat.sideboardCards` has not been populated yet (does not mutate `seat`).
function expandLegacySideboardDeterministic(entries, ownerSeatId) {
  let seq = 0
  return expandSideboardEntriesToCards(entries, ownerSeatId, () => `sideboard:${ownerSeatId ?? 0}:${seq++}`)
}

// Canonical list of individual sideboard card objects for a seat.
// - Prefers `seat.sideboardCards` when present and populated (or when `seat.sideboard` is empty).
// - Falls back seamlessly to `seat.sideboard` without mutating `seat` when a unit test or
//   legacy caller populated `seat.sideboard` directly.
export function getSeatSideboardCards(seat) {
  if (!seat || typeof seat !== 'object') return []
  if (Array.isArray(seat.sideboardCards) && seat.sideboardCards.length > 0) {
    return seat.sideboardCards
  }
  if (Array.isArray(seat.sideboard) && seat.sideboard.length > 0) {
    if (isIndividualCardList(seat.sideboard)) return seat.sideboard
    return expandLegacySideboardDeterministic(seat.sideboard, seat.id)
  }
  return Array.isArray(seat.sideboardCards) ? seat.sideboardCards : []
}

// Keep `seat.sideboard` summary in sync whenever `seat.sideboardCards` is mutated.
export function syncSeatSideboardSummary(seat) {
  if (!seat || typeof seat !== 'object' || !Array.isArray(seat.sideboardCards)) return
  seat.sideboard = summarizeSideboardCards(seat.sideboardCards)
}

// Total number of cards in a seat's sideboard (handles both `sideboardCards` and `sideboard`).
export function countSeatSideboardCards(seat) {
  if (!seat || typeof seat !== 'object') return 0
  if (Array.isArray(seat.sideboardCards) && (seat.sideboardCards.length > 0 || !Array.isArray(seat.sideboard) || seat.sideboard.length === 0)) {
    return seat.sideboardCards.length
  }
  if (!Array.isArray(seat.sideboard)) return 0
  return seat.sideboard.reduce((total, entry) => {
    if (!entry || typeof entry !== 'object') return total
    const qty = Number.isSafeInteger(entry.quantity) && entry.quantity > 0 ? entry.quantity : 1
    return total + qty
  }, 0)
}

// Remove one card by `id` from a seat's sideboard (works with both `sideboardCards`
// and legacy `seat.sideboard`). Returns the removed card or `null`.
export function removeSeatSideboardCard(seat, cardId) {
  if (!seat || typeof cardId !== 'string' || !cardId) return null
  if (Array.isArray(seat.sideboardCards) && seat.sideboardCards.length > 0) {
    const index = seat.sideboardCards.findIndex((card) => card?.id === cardId)
    if (index < 0) return null
    const [removed] = seat.sideboardCards.splice(index, 1)
    syncSeatSideboardSummary(seat)
    return removed
  }
  if (Array.isArray(seat.sideboard) && seat.sideboard.length > 0) {
    if (isIndividualCardList(seat.sideboard)) {
      const index = seat.sideboard.findIndex((card) => card?.id === cardId)
      if (index < 0) return null
      const [removed] = seat.sideboard.splice(index, 1)
      return removed
    }
    const expanded = expandLegacySideboardDeterministic(seat.sideboard, seat.id)
    const index = expanded.findIndex((card) => card?.id === cardId)
    if (index < 0) return null
    const [removed] = expanded.splice(index, 1)
    seat.sideboardCards = expanded
    syncSeatSideboardSummary(seat)
    return removed
  }
  return null
}

// Remove one card by name (for drag-to-battlefield in sandbox/non-rules mode).
export function removeSeatSideboardCardByName(seat, cardName) {
  if (!seat || typeof cardName !== 'string' || !cardName) return null
  const cards = getSeatSideboardCards(seat)
  const target = cards.find((card) => card?.name === cardName)
  if (!target) return null
  return removeSeatSideboardCard(seat, target.id)
}

// Replace a seat's sideboard with a list of card entries or individual cards.
export function setSeatSideboard(seat, entries, idFactory = randomUUID) {
  if (!seat || typeof seat !== 'object') return []
  const cards = expandSideboardEntriesToCards(entries, seat.id, idFactory)
  seat.sideboardCards = cards
  seat.sideboard = summarizeSideboardCards(cards)
  return cards
}

// Redacted view of a seat's sideboard for client broadcasts (CR 400.11 / table-view.mjs):
// - Owning player sees `sideboard`, `sideboardCards`, and `sideboardCount`.
// - Opponents see `sideboardCount` only (`sideboard: []`, `sideboardCards: []`).
export function getSideboardViewForSeat(seat, canView) {
  const sideboardCount = countSeatSideboardCards(seat)
  if (!canView) {
    return {
      sideboard: [],
      sideboardCards: [],
      sideboardCount,
    }
  }
  const sideboardCards = getSeatSideboardCards(seat)
  const sideboard = Array.isArray(seat?.sideboardCards) && seat.sideboardCards.length > 0
    ? summarizeSideboardCards(seat.sideboardCards)
    : Array.isArray(seat?.sideboard) ? seat.sideboard : []
  return {
    sideboard,
    sideboardCards,
    sideboardCount,
  }
}

// Whether a seat may still prepare/edit its sideboard freely before the game starts.
export function canEditSideboardNow(turnState) {
  if (!turnState || typeof turnState !== 'object') return true
  if (turnState.rulesEnabled !== true) return true
  return (turnState.turnNumber ?? 0) === 0 || turnState.mulliganWindowOpen === true
}

// Pre-game sideboard editor mutation (`action: 'add' | 'remove' | 'clear' | 'set' | 'setCompanion'`).
export function applySideboardUpdate(seat, turnState, payload, findCatalogCard, idFactory = randomUUID) {
  if (!seat || typeof seat !== 'object') return { ok: false, error: 'Take a seat before editing your sideboard.' }
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'Invalid sideboard update.' }
  const action = payload.action
  if (!['add', 'remove', 'clear', 'set', 'setCompanion'].includes(action)) {
    return { ok: false, error: 'Choose a valid sideboard action.' }
  }
  if (!canEditSideboardNow(turnState)) {
    return { ok: false, error: 'The sideboard can only be edited before the game begins.' }
  }

  // Ensure seat.sideboardCards is initialized from any existing seat.sideboard.
  if (!Array.isArray(seat.sideboardCards)) {
    seat.sideboardCards = Array.isArray(seat.sideboard) && seat.sideboard.length > 0
      ? expandSideboardEntriesToCards(seat.sideboard, seat.id, idFactory)
      : []
  }

  if (action === 'clear') {
    seat.sideboardCards = []
    seat.sideboard = []
    return { ok: true, sideboardCount: 0 }
  }

  if (action === 'remove') {
    const cardId = typeof payload.cardId === 'string' ? payload.cardId : null
    const cardName = typeof payload.name === 'string' ? payload.name.trim() : null
    const removed = cardId
      ? removeSeatSideboardCard(seat, cardId)
      : cardName ? removeSeatSideboardCardByName(seat, cardName) : null
    if (!removed) return { ok: false, error: 'That card is not in your sideboard.' }
    return { ok: true, removedName: removed.name, sideboardCount: seat.sideboardCards.length }
  }

  if (action === 'setCompanion') {
    const cardId = typeof payload.cardId === 'string' ? payload.cardId : null
    const cardName = typeof payload.name === 'string' ? payload.name.trim() : null
    const target = cardId
      ? seat.sideboardCards.find((card) => card.id === cardId)
      : cardName ? seat.sideboardCards.find((card) => card.name.toLocaleLowerCase('en') === cardName.toLocaleLowerCase('en')) : null
    if (!target) return { ok: false, error: 'Choose a Companion card from your sideboard.' }
    const hasCompanion = Array.isArray(target.keywords)
      && target.keywords.some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'companion')
    if (!hasCompanion) {
      return { ok: false, error: `${target.name} does not have the Companion ability.` }
    }
    // Return any previous undeclared companion back to the sideboard before swapping.
    if (seat.companionCard && !seat.companionHasBeenCast) {
      seat.sideboardCards.push({ ...seat.companionCard, ownerSeatId: seat.id })
    }
    const removed = removeSeatSideboardCard(seat, target.id)
    seat.companionCard = removed
    seat.companionHasBeenCast = false
    return { ok: true, companionName: removed.name, sideboardCount: seat.sideboardCards.length }
  }

  if (action === 'add') {
    const quantity = payload.quantity === undefined ? 1 : payload.quantity
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 40) {
      return { ok: false, error: 'Choose a valid card quantity to add to your sideboard.' }
    }
    if (seat.sideboardCards.length + quantity > MAX_SIDEBOARD_CARDS) {
      return { ok: false, error: `Sideboard cannot exceed ${MAX_SIDEBOARD_CARDS} cards.` }
    }
    const cardInput = payload.card && typeof payload.card === 'object' ? payload.card : null
    const lookupName = typeof payload.name === 'string' ? payload.name.trim() : cardInput?.name?.trim()
    if (!lookupName) return { ok: false, error: 'Specify a card name to add to your sideboard.' }
    const catalogCard = typeof findCatalogCard === 'function' ? findCatalogCard(lookupName) : null
    const source = catalogCard ? { ...cardInput, ...catalogCard } : cardInput
    if (!source || typeof source.name !== 'string' || typeof source.type_line !== 'string') {
      return { ok: false, error: `Could not find "${lookupName}" in the local card catalog.` }
    }
    const added = expandSideboardEntriesToCards([{ ...source, quantity }], seat.id, idFactory)
    seat.sideboardCards.push(...added)
    syncSeatSideboardSummary(seat)
    return { ok: true, addedName: source.name, quantity, sideboardCount: seat.sideboardCards.length }
  }

  // action === 'set': replace sideboard from an array of `{ name, quantity? }` or full card entries.
  const entries = payload.entries
  if (!Array.isArray(entries) || entries.length > MAX_SIDEBOARD_CARDS) {
    return { ok: false, error: 'Provide a valid list of sideboard cards.' }
  }
  const resolved = []
  let total = 0
  for (const entry of entries) {
    const name = typeof entry?.name === 'string' ? entry.name.trim() : ''
    const quantity = entry?.quantity === undefined ? 1 : entry.quantity
    if (!name || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 250) {
      return { ok: false, error: 'Each sideboard entry needs a valid card name and quantity.' }
    }
    total += quantity
    if (total > MAX_SIDEBOARD_CARDS) {
      return { ok: false, error: `Sideboard cannot exceed ${MAX_SIDEBOARD_CARDS} cards.` }
    }
    const catalogCard = typeof findCatalogCard === 'function' ? findCatalogCard(name) : null
    const source = catalogCard ? { ...entry, ...catalogCard } : entry
    if (typeof source?.type_line !== 'string') {
      return { ok: false, error: `Could not find "${name}" in the local card catalog.` }
    }
    resolved.push({ ...source, quantity })
  }
  setSeatSideboard(seat, resolved, idFactory)
  return { ok: true, sideboardCount: seat.sideboardCards.length }
}
