// TV3: the cards put into graveyards, one `cards-put-into-graveyard` event for
// each graveyard owner and batch: `cardIds` (nontoken cards; a token put into a
// graveyard ceases to exist, 111.7) and `fromLibraryCardIds` (those put there
// from a library). TV4: then one `card-put-into-graveyard` event for each of
// those cards (`cardId`, and the same two lists with that card only). Two sources report them, each card once:
//   - an effect's moves, as the graveyards before and after one rule
//     instruction or one answered decision differ (`zoneSnapshot`,
//     `graveyardEntryEvents`): mills, surveils, effects that put cards there;
//   - the reported moves outside effects, from their events
//     (`eventGraveyardEntries`, in queueTriggeredAbilities): dying and
//     destruction, sacrifices and discards as costs, cycling, countered spells.
// From them, the turn a player last descended (700.14: a permanent card was
// put into their graveyard from anywhere), `recordDescended`.
import { noteGraveyardReentries } from '../engine/object-characteristics.mjs'

const PERMANENT_TYPES = /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/

export const isPermanentCard = (card) => PERMANENT_TYPES.test(String(card?.type_line ?? '').split(/\s+[—-]\s+/, 1)[0])

const withFromBattlefield = (event, ids) => Object.defineProperty(event, 'fromBattlefieldCardIds', {
  value: ids,
  enumerable: false,
  configurable: true,
})

// TV4: the batch events followed by one event for each card.
function withEachCard(batches) {
  return batches.flatMap((batch) => [batch, ...batch.cardIds.map((cardId) => withFromBattlefield({
    type: 'card-put-into-graveyard',
    seatId: batch.seatId, cardId, cardIds: [cardId],
    fromLibraryCardIds: batch.fromLibraryCardIds.includes(cardId) ? [cardId] : [],
  }, (batch.fromBattlefieldCardIds ?? []).includes(cardId) ? [cardId] : []))])
}

const ids = (cards) => new Set((cards ?? []).map((card) => card?.id).filter((id) => typeof id === 'string'))

// Where each seat's cards were before an instruction or a decision.
export function zoneSnapshot(seats) {
  return seats.map((seat) => ({ seatId: seat.id, graveyard: ids(seat.graveyardCards), library: ids(seat.mainDeck), battlefield: ids(seat.battlefieldCards) }))
}

// The graveyard entries since the snapshot, without the cards already reported.
export function graveyardEntryEvents(seats, snapshot, reported = new Set()) {
  if (!Array.isArray(snapshot)) return []
  const libraries = new Set(snapshot.flatMap((entry) => [...entry.library]))
  const battlefields = new Set(snapshot.flatMap((entry) => [...(entry.battlefield ?? [])]))
  const events = []
  for (const before of snapshot) {
    const seat = seats.find((candidate) => candidate.id === before.seatId)
    const entered = (seat?.graveyardCards ?? []).filter((card) => typeof card?.id === 'string' && card.isToken !== true
      && !before.graveyard.has(card.id) && !reported.has(card.id))
    if (!entered.length) continue
    events.push(withFromBattlefield({
      type: 'cards-put-into-graveyard', seatId: seat.id, cardIds: entered.map((card) => card.id),
      fromLibraryCardIds: entered.filter((card) => libraries.has(card.id)).map((card) => card.id),
    }, entered.filter((card) => battlefields.has(card.id)).map((card) => card.id)))
  }
  return withEachCard(events)
}

// The events that move cards to a graveyard outside an effect, and the zone
// each moves them from.
const EVENT_ORIGINS = Object.freeze({ 'cards-milled': 'library', 'card-discarded': 'hand', 'card-cycled': 'hand',
  'creature-died': 'battlefield', 'permanent-destroyed': 'battlefield', 'permanent-sacrificed': 'battlefield',
  'spell-countered': 'stack' })

// The graveyard entries the events report that no `cards-put-into-graveyard`
// event among them has, as such events (one for each graveyard owner).
export function eventGraveyardEntries(seats, events) {
  const reported = new Set(events.filter((event) => event.type === 'cards-put-into-graveyard').flatMap((event) => event.cardIds ?? []))
  const bySeat = new Map()
  for (const event of events) {
    const origin = EVENT_ORIGINS[event.type] ?? (event.destination === 'graveyard' ? 'battlefield' : null)
    if (!origin) continue
    const cardIds = [...(Array.isArray(event.cardIds) ? event.cardIds : []), ...(typeof event.cardId === 'string' ? [event.cardId] : []),
      ...(event.type === 'spell-countered' && typeof event.sourceCardId === 'string' ? [event.sourceCardId] : [])]
    for (const cardId of cardIds) {
      if (reported.has(cardId)) continue
      const owner = seats.find((seat) => (seat.graveyardCards ?? []).some((card) => card.id === cardId && card.isToken !== true))
      if (!owner) continue
      reported.add(cardId)
      const entry = bySeat.get(owner.id) ?? withFromBattlefield(
        { type: 'cards-put-into-graveyard', seatId: owner.id, cardIds: [], fromLibraryCardIds: [] },
        [],
      )
      entry.cardIds.push(cardId)
      if (origin === 'library') entry.fromLibraryCardIds.push(cardId)
      if (origin === 'battlefield') entry.fromBattlefieldCardIds.push(cardId)
      bySeat.set(owner.id, entry)
    }
  }
  return withEachCard([...bySeat.values()])
}

// A7: all the graveyard entries of one batch of events together, whoever owns the graveyards ("whenever one or more nonland
// cards are milled": one trigger when each player mills), as one `cards-put-into-graveyards-together` event without a seat.
export function graveyardEntriesTogether(events) {
  const batches = events.filter((event) => event.type === 'cards-put-into-graveyard')
  if (!batches.length) return []
  const cardIds = batches.flatMap((event) => event.cardIds ?? [])
  const milled = new Set(events.filter((event) => event.type === 'cards-milled').flatMap((event) => event.cardIds ?? []))
  // `milledCardIds`: the ones a mill put there, on the event itself (read by the `eventMilledCards` binding).
  return [{ type: 'cards-put-into-graveyards-together', cardIds, fromLibraryCardIds: batches.flatMap((event) => event.fromLibraryCardIds ?? []),
    milledCardIds: cardIds.filter((cardId) => milled.has(cardId)) }]
}

// The cards of each graveyard-entry event that a mill put there (the `cards-milled` events of the same list), kept beside the event
// (not on it) for `putIntoGraveyard.milled` triggers.
const MILLED = new WeakMap()
export function markMilledEntries(events) {
  const milled = new Set(events.filter((event) => event.type === 'cards-milled').flatMap((event) => event.cardIds ?? []))
  if (!milled.size) return
  for (const event of events) {
    if (event.type === 'cards-put-into-graveyard' || event.type === 'card-put-into-graveyard' || event.type === 'cards-put-into-graveyards-together') {
      MILLED.set(event, (event.cardIds ?? []).filter((cardId) => milled.has(cardId)))
    }
  }
}
export const milledCardIdsOf = (event) => MILLED.get(event) ?? []

// 700.14: the turn each player last had a permanent card put into their graveyard.
// The cards put into a graveyard from anywhere this turn (	urnState.cardsPutIntoGraveyardThisTurn, valid for
// graveyardAnyTrackingTurnNumber; a list from an earlier turn counts as empty).
function recordGraveyardEntriesThisTurn(turnState, events) {
  const entered = events.filter((event) => event.type === 'cards-put-into-graveyard').flatMap((event) => event.cardIds ?? [])
  if (!entered.length) return
  noteGraveyardReentries(turnState, entered)
  const current = turnState.graveyardAnyTrackingTurnNumber === turnState.turnNumber ? turnState.cardsPutIntoGraveyardThisTurn ?? [] : []
  turnState.graveyardAnyTrackingTurnNumber = turnState.turnNumber
  turnState.cardsPutIntoGraveyardThisTurn = [...new Set([...current, ...entered])].slice(-1000)
}

export function recordDescended(seats, turnState, events) {
  recordGraveyardEntriesThisTurn(turnState, events)
  for (const event of events) {
    if (event.type !== 'cards-put-into-graveyard') continue
    const seat = seats.find((candidate) => candidate.id === event.seatId)
    const permanent = (event.cardIds ?? []).some((cardId) =>
      isPermanentCard((seat?.graveyardCards ?? []).find((card) => card.id === cardId)))
    // "if a creature card was put into your graveyard from anywhere this turn"
    // (Cloakwood Hermit): kept even if the card leaves the graveyard again.
    if (seat && (event.cardIds ?? []).some((cardId) => /\bCreature\b/.test(String((seat.graveyardCards ?? [])
      .find((card) => card.id === cardId && card.isToken !== true)?.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]))) {
      turnState.creatureCardIntoGraveyardTurnBySeatId = { ...turnState.creatureCardIntoGraveyardTurnBySeatId, [seat.id]: turnState.turnNumber }
    }
    if (!seat || !permanent) continue
    turnState.descendedTurnBySeatId = { ...turnState.descendedTurnBySeatId, [seat.id]: turnState.turnNumber }
  }
}
