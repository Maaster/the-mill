// B14: snapshot-safe per-turn zone-move history keyed by a Symbol on `turnState`
// (like server/engine/milled-history.mjs and damage-history.mjs), so serialized
// `turnState` snapshots stay unchanged while quantities and conditions can query
// zone transitions this turn:
//   - `putIntoHandFromBattlefield`: a permanent was returned to a player's hand from the battlefield (Barrin)
//   - `leftGraveyard`: a card left a player's graveyard (Bonecache Overseer, Syrix)
//   - `putIntoExile`: a card was put into exile (with optional `from` zone and `manaValue`)
//   - `putIntoLibrary`: a card was put into a library from anywhere

import { matchesObject } from './filters.mjs'
import { resolvePlayers } from './refs.mjs'
import { getExileEventOrigin } from './exile-and-escape-helpers.mjs'

const ZONE_MOVE_HISTORY = Symbol.for('mtg.zoneMoveHistory')
const MAX_ENTRIES = 1000
const PROCESSED_EVENTS = new WeakSet()

const RETURN_TO_HAND_EVENTS = new Set([
  'permanent-returned', 'creature-returned', 'permanent-returned-to-hand', 'land-returned-to-owner-hand',
])
const EXILE_EVENTS = new Set([
  'card-exiled', 'creature-exiled', 'permanent-exiled', 'land-impulse-card-exiled',
])
const GRAVEYARD_CAST_ZONES = new Set([
  'graveyard', 'graveyardPermission', 'flashback', 'escape', 'disturb', 'aftermath', 'harmonize', 'beamMeUp', 'retrace', 'unearth', 'jumpStart', 'embalm', 'eternalize', 'encore', 'mayhem',
])

function bucketFor(turnState) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  const turnNumber = turnState.turnNumber
  const current = turnState[ZONE_MOVE_HISTORY]
  if (current && current.turnNumber === turnNumber && Array.isArray(current.entries)) return current
  const fresh = { turnNumber, entries: [] }
  turnState[ZONE_MOVE_HISTORY] = fresh
  return fresh
}

function pushEntry(turnState, entry) {
  const bucket = bucketFor(turnState)
  if (!bucket) return
  if (bucket.entries.length >= MAX_ENTRIES) return
  bucket.entries.push(entry)
}

function cardMeta(card, seatId, extra = {}) {
  return {
    seatId,
    cardId: String(card?.id ?? extra.cardId ?? '').slice(0, 64),
    name: String(card?.name ?? extra.name ?? '').slice(0, 200),
    typeLine: String(card?.type_line ?? extra.typeLine ?? '').slice(0, 300),
    colors: Array.isArray(card?.colors) ? card.colors.map((c) => String(c).toUpperCase()).filter((c) => /^[WUBRG]$/.test(c)) : [],
    isToken: card?.isToken === true || extra.isToken === true,
    ...(Number.isSafeInteger(card?.ownerSeatId) ? { ownerSeatId: card.ownerSeatId } : Number.isSafeInteger(extra.ownerSeatId) ? { ownerSeatId: extra.ownerSeatId } : {}),
    ...(Number.isSafeInteger(card?.cmc) ? { manaValue: card.cmc } : Number.isSafeInteger(extra.manaValue) ? { manaValue: extra.manaValue } : {}),
    ...(extra.from ? { from: extra.from } : {}),
  }
}

export function recordLeftGraveyard(turnState, seatId, card) {
  if (!turnState || !Number.isSafeInteger(seatId) || !card || card.isToken === true) return
  pushEntry(turnState, { event: 'leftGraveyard', ...cardMeta(card, seatId) })
}

export function recordZoneMove(turnState, event, seatId, card, extra = {}) {
  if (!turnState || !Number.isSafeInteger(seatId)) return
  pushEntry(turnState, { event, ...cardMeta(card, seatId, extra) })
}

function findCardById(seats, cardId) {
  if (typeof cardId !== 'string' || !cardId) return null
  for (const seat of seats ?? []) {
    for (const zone of ['battlefieldCards', 'handCards', 'graveyardCards', 'exileCards', 'mainDeck']) {
      const hit = (seat[zone] ?? []).find((c) => c?.id === cardId)
      if (hit) return { card: hit, seat }
    }
  }
  return null
}

// Called from recordTurnHistory so every game event passing through trigger queuing
// automatically populates the Symbol-keyed zone-move log.
export function recordZoneMoveEvents(seats, turnState, events) {
  if (!turnState || !Array.isArray(events) || events.length === 0) return
  for (const event of events) {
    if (!event || typeof event !== 'object' || PROCESSED_EVENTS.has(event)) continue
    PROCESSED_EVENTS.add(event)
    if (RETURN_TO_HAND_EVENTS.has(event.type)) {
      const found = findCardById(seats, event.cardId)
      const ownerSeatId = Number.isSafeInteger(event.ownerSeatId) ? event.ownerSeatId
        : Number.isSafeInteger(found?.card?.ownerSeatId) ? found.card.ownerSeatId
          : Number.isSafeInteger(event.seatId) ? event.seatId : null
      if (Number.isSafeInteger(ownerSeatId)) {
        pushEntry(turnState, {
          event: 'putIntoHandFromBattlefield',
          ...cardMeta(found?.card, ownerSeatId, { cardId: event.cardId, name: event.cardName ?? event.name, typeLine: event.typeLine, ownerSeatId }),
        })
      }
      continue
    }
    if (EXILE_EVENTS.has(event.type)) {
      const found = findCardById(seats, event.cardId)
      const seatId = Number.isSafeInteger(event.ownerSeatId) ? event.ownerSeatId
        : Number.isSafeInteger(event.seatId) ? event.seatId : found?.seat?.id
      const origin = getExileEventOrigin(event)
      if (Number.isSafeInteger(seatId)) {
        const from = origin ?? (event.type === 'land-impulse-card-exiled' ? 'library'
          : (event.type === 'creature-exiled' || event.type === 'permanent-exiled') ? 'battlefield' : undefined)
        pushEntry(turnState, {
          event: 'putIntoExile',
          ...cardMeta(found?.card, seatId, { cardId: event.cardId, name: event.cardName ?? event.name, typeLine: event.typeLine, from }),
        })
      }
      if (origin === 'graveyard' && Number.isSafeInteger(seatId) && found?.card?.isToken !== true) {
        pushEntry(turnState, {
          event: 'leftGraveyard',
          ...cardMeta(found?.card, seatId, { cardId: event.cardId, name: event.cardName ?? event.name, typeLine: event.typeLine }),
        })
      }
      continue
    }
    if (event.type === 'card-moved') {
      const found = findCardById(seats, event.cardId)
      const seatId = Number.isSafeInteger(event.seatId) ? event.seatId : found?.seat?.id
      if (event.from === 'graveyard' && Number.isSafeInteger(seatId) && found?.card?.isToken !== true) {
        pushEntry(turnState, {
          event: 'leftGraveyard',
          ...cardMeta(found?.card, seatId, { cardId: event.cardId, name: event.cardName ?? event.name, typeLine: event.typeLine }),
        })
      }
      if (event.to === 'exile' && Number.isSafeInteger(seatId)) {
        pushEntry(turnState, {
          event: 'putIntoExile',
          ...cardMeta(found?.card, seatId, { cardId: event.cardId, name: event.cardName ?? event.name, typeLine: event.typeLine, from: event.from }),
        })
      }
      if (event.to === 'library' && Number.isSafeInteger(seatId)) {
        pushEntry(turnState, {
          event: 'putIntoLibrary',
          ...cardMeta(found?.card, seatId, { cardId: event.cardId, name: event.cardName ?? event.name, typeLine: event.typeLine, from: event.from }),
        })
      }
      continue
    }
    if (event.type === 'permanent-put-on-library' || event.type === 'card-put-into-library') {
      const found = findCardById(seats, event.cardId)
      const seatId = Number.isSafeInteger(event.ownerSeatId) ? event.ownerSeatId : event.seatId
      if (Number.isSafeInteger(seatId)) {
        pushEntry(turnState, {
          event: 'putIntoLibrary',
          ...cardMeta(found?.card, seatId, { cardId: event.cardId, name: event.cardName ?? event.name, typeLine: event.typeLine, from: event.from ?? 'battlefield' }),
        })
      }
      continue
    }
    if (event.type === 'card-returned-from-graveyard' || (event.type === 'permanent-entered' && event.sourceZone === 'graveyard')
      || (event.type === 'spell-cast' && GRAVEYARD_CAST_ZONES.has(event.sourceZone))) {
      const found = findCardById(seats, event.cardId)
      const seatId = Number.isSafeInteger(event.ownerSeatId) ? event.ownerSeatId
        : Number.isSafeInteger(found?.card?.ownerSeatId) ? found.card.ownerSeatId : event.seatId
      if (Number.isSafeInteger(seatId) && found?.card?.isToken !== true) {
        pushEntry(turnState, {
          event: 'leftGraveyard',
          ...cardMeta(found?.card, seatId, { cardId: event.cardId, name: event.cardName ?? event.name, typeLine: event.typeLine }),
        })
      }
    }
  }
}

export const ZONE_MOVE_EVENTS = Object.freeze([
  'putIntoHandFromBattlefield', 'leftGraveyard', 'putIntoExile', 'putIntoLibrary',
])

export function countZoneMovesThisTurn(ctx, { event, players = 'all', where, from } = {}) {
  const bucket = ctx.turnState?.[ZONE_MOVE_HISTORY]
  if (!bucket || bucket.turnNumber !== ctx.turnState?.turnNumber || !Array.isArray(bucket.entries)) return 0
  const allowedSeats = new Set(resolvePlayers(ctx, players).map((seat) => seat.id))
  const allowedFrom = from === undefined ? null : new Set(Array.isArray(from) ? from : [from])
  let total = 0
  for (const entry of bucket.entries) {
    if (entry.event !== event) continue
    if (!allowedSeats.has(entry.seatId)) continue
    if (allowedFrom && !allowedFrom.has(entry.from)) continue
    if (where !== undefined) {
      const fakeCard = {
        id: entry.cardId, name: entry.name, type_line: entry.typeLine, colors: entry.colors,
        isToken: entry.isToken, ownerSeatId: entry.ownerSeatId ?? entry.seatId, cmc: entry.manaValue ?? 0,
      }
      const seat = (ctx.seats ?? []).find((s) => s.id === entry.seatId) ?? { id: entry.seatId }
      if (!matchesObject(ctx, fakeCard, seat, where)) continue
    }
    total += 1
  }
  return total
}
