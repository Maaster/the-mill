import { deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { matchesObject } from './filters.mjs'
import { resolvePlayers } from './refs.mjs'
import { COUNTER_PUTTERS, noteCounterPutter } from './counter-helpers.mjs'
import { LEFT_BATTLEFIELD_EVENTS } from './delayed.mjs'
import { isSacrificeEvent, isDeathEvent } from './trigger-events.mjs'
import { recordZoneMoveEvents } from './zone-move-history.mjs'
import { recordP64aTurnEvents } from './domains/turn-event-tracking.mjs'
import { recordP65cTurnHistory } from './domains/layers-and-text.mjs'
import { recordP65aTurnEvents } from './domains/trigger-and-counter-statics.mjs'
import { recordSorceryDamageEvents } from './domains/casting-and-spells.mjs'
import { syncDiscardEventControllers } from './domains/zone-and-target-rules.mjs'
import { recordPlayerStatEvents } from './player-stats.mjs'
import { markLandPlayedThisTurn } from '../rules-mana.mjs'
// TW1: what happened this turn, for "this turn" counts with a filter
// (turnState.turnHistory = { turnNumber, entries }). Each entry records an
// object as it was when the event happened:
//   entered                          a permanent entered the battlefield (its controller then);
//   putIntoGraveyardFromBattlefield  a permanent was put into a graveyard from the battlefield (last known information);
//   sacrificed                       a permanent was sacrificed (by its controller; last known information);
//   drew / discarded                 a player drew or discarded a card;
//   counterPut                       counters were put on a permanent (`amount`, `counterType`).
// Recorded from the events queueTriggeredAbilities sees (rules-stack.mjs); a
// history from an earlier turn counts as empty.

// B1: auxiliary turn-history entries (`attacked`, `spellCounteredByOpponent`)
// keyed by an enumerable Symbol so `{ ...turnState }` preserves them across
// step transitions while JSON serialization / migration snapshots stay unchanged.
const AUX_TURN_HISTORY = Symbol.for('mtg.auxTurnHistory')
const COUNTERED_SPELL_META = new WeakMap()

export function noteSpellCountered(event, meta) {
  if (event?.type === 'spell-countered' && meta) COUNTERED_SPELL_META.set(event, meta)
}

export function getCounteredSpellMeta(event) {
  return event ? (COUNTERED_SPELL_META.get(event) ?? null) : null
}

export const TURN_HISTORY_LIMIT = 1000
export const TURN_HISTORY_EVENTS = Object.freeze(['entered', 'leftBattlefield', 'putIntoGraveyardFromBattlefield', 'putIntoGraveyard', 'exiled', 'sacrificed', 'drew', 'discarded',
  'counterPut', 'castSpellFromHand', 'attacked', 'spellCounteredByOpponent', 'turnedFaceUp',
  // B18: a player searched their library (the event's seat is the searcher: "if an opponent searched their library this turn").
  'librarySearched',
  // B19: a player tapped a land for mana (a land's mana ability with a tap cost produced mana; the event's seat is that player).
  'tappedLandForMana'])

const FACE_DOWN_FIELDS = ['faceDown', 'isFaceDown', 'isCloakedFaceDown', 'isManifestedFaceDown', 'isMorphedFaceDown', 'isDisguisedFaceDown']
const LEFT_TO_GRAVEYARD = new Set(['creature-died', 'permanent-destroyed', 'permanent-sacrificed'])
const LEFT_BATTLEFIELD_EVENT_TYPES = new Set([
  ...LEFT_BATTLEFIELD_EVENTS.filter((type) => type !== 'creature-returned'),
  'permanent-returned-to-hand',
])
const EXILED_EVENTS = new Set(['card-exiled', 'creature-exiled', 'permanent-exiled'])

function isLeftBattlefieldEvent(event) {
  return LEFT_BATTLEFIELD_EVENT_TYPES.has(event.type)
    || event.type === 'creature-returned' && typeof event.typeLine === 'string'
}

function snapshotEntry(event, seatId, card, characteristics) {
  const entry = {
    event,
    seatId,
    cardId: String(card?.id ?? '').slice(0, 64),
    name: String(characteristics?.name ?? card?.name ?? '').slice(0, 200),
    typeLine: String(characteristics?.typeLine ?? card?.type_line ?? '').slice(0, 300),
    colors: (characteristics?.colors ?? card?.colors ?? []).map((color) => String(color).toUpperCase()).filter((color) => /^[WUBRG]$/.test(color)),
    isToken: card?.isToken === true,
    // A face-down permanent (morph, disguise, manifest, cloak): "a face-down creature entered".
    ...(FACE_DOWN_FIELDS.some((field) => card?.[field] === true) ? { faceDown: true } : {}),
    ...(Number.isSafeInteger(card?.ownerSeatId) ? { ownerSeatId: card.ownerSeatId } : {}),
    ...(Number.isSafeInteger(card?.cmc) ? { manaValue: card.cmc } : {}),
    ...(Number.isSafeInteger(characteristics?.power) ? { power: characteristics.power }
      : Number.isSafeInteger(Number(card?.power)) ? { power: Number(card.power) } : {}),
  }
  const kw = Array.isArray(characteristics?.keywords) && characteristics.keywords.length
    ? [...characteristics.keywords]
    : Array.isArray(card?.keywords) && card.keywords.length ? [...card.keywords] : null
  if (kw) Object.defineProperty(entry, 'keywords', { value: kw, enumerable: false, configurable: true })
  return entry
}

function lastKnown(turnState, cardId) {
  return (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === cardId)
}


// The events already in the history: a count during a resolution reads the
// resolution's own events that aren't recorded yet ("destroy all artifacts,
// then ... the number of artifacts put into graveyards this turn").
const RECORDED = new WeakSet()

export { noteCounterPutter }

// The entries these events give (none for the events it doesn't read).
function auxEntriesFor(seats, turnState, events, add) {
  for (const event of events) {
    if (!event || typeof event !== 'object' || RECORDED.has(event)) continue
    if (event.type === 'creature-attacks' && typeof event.cardId === 'string' && Number.isSafeInteger(event.seatId)) {
      const holder = seats.find((seat) => seat.id === event.seatId)
      const card = holder?.battlefieldCards?.find((entry) => entry.id === event.cardId)
      if (card) add(snapshotEntry('attacked', holder.id, card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)))
    } else if (event.type === 'permanent-turned-face-up' && typeof event.cardId === 'string' && Number.isSafeInteger(event.seatId)) {
      const holder = seats.find((seat) => (seat.battlefieldCards ?? []).some((entry) => entry.id === event.cardId))
      const card = holder?.battlefieldCards?.find((entry) => entry.id === event.cardId)
      add(snapshotEntry('turnedFaceUp', event.seatId, card ?? { id: event.cardId, name: event.cardName, type_line: event.typeLine },
        card ? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState) : null))
    } else if (event.type === 'mana-produced' && event.isPermanentTappedForMana === true && Number.isSafeInteger(event.seatId)
      && /\bLand\b/i.test(String(event.typeLine ?? '').split('—', 1)[0])) {
      add({ event: 'tappedLandForMana', seatId: event.seatId, cardId: String(event.sourceCardId ?? event.cardId ?? '').slice(0, 64) })
    } else if (event.type === 'library-searched' && Number.isSafeInteger(event.seatId)) {
      add(snapshotEntry('librarySearched', event.seatId, { id: '' }, null))
    } else if (event.type === 'spell-countered') {
      const meta = COUNTERED_SPELL_META.get(event)
      const spellControllerSeatId = meta?.controllerSeatId ?? event.seatId
      const counteredBySeatId = meta?.counteredBySeatId
      if (Number.isSafeInteger(spellControllerSeatId) && Number.isSafeInteger(counteredBySeatId) && counteredBySeatId !== spellControllerSeatId) {
        const card = meta?.cardSnapshot ?? { id: event.sourceCardId, name: event.cardName, type_line: '' }
        add(snapshotEntry('spellCounteredByOpponent', spellControllerSeatId, card, null))
      }
    }
  }
}

function entriesFor(seats, turnState, events, add) {
  for (const event of events) {
    if (!event || typeof event !== 'object' || RECORDED.has(event)) continue
    if (event.type === 'permanent-entered' && typeof event.cardId === 'string') {
      const holder = seats.find((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === event.cardId))
      const card = holder?.battlefieldCards.find((entry) => entry.id === event.cardId)
      if (!card) continue
      // RV46S: a token that a copy of a permanent spell became (608.3f): it wasn't created (`created`).
      const entry = snapshotEntry('entered', holder.id, card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState))
      if (card.isToken === true && event.wasCast === true) entry.fromSpellCopy = true
      add(entry)
    } else if (isLeftBattlefieldEvent(event) && typeof event.cardId === 'string') {
      const known = lastKnown(turnState, event.cardId)
      const card = known?.card ?? event.cardSnapshot ?? { id: event.cardId, type_line: event.typeLine, name: event.name, isToken: event.isToken }
      const seatId = Number.isSafeInteger(known?.controllerSeatId)
        ? known.controllerSeatId
        : Number.isSafeInteger(event.controllerSeatId) ? event.controllerSeatId : event.seatId
      if (!Number.isSafeInteger(seatId)) continue
      add(snapshotEntry('leftBattlefield', seatId, card, known?.characteristics))
      if (EXILED_EVENTS.has(event.type) && event.isToken !== true && card?.isToken !== true) {
        add({ event: 'exiled', seatId: Number.isSafeInteger(seatId) ? seatId : (event.seatId ?? 0), cardId: String(event.cardId).slice(0, 64) })
      }
      // A sacrificed creature is reported as having died, with the reason; RV46R: one exiled instead as exiled (701.21a).
      if (isSacrificeEvent(event)) add(snapshotEntry('sacrificed', seatId, card, known?.characteristics))
      if (!LEFT_TO_GRAVEYARD.has(event.type)) continue
      // A creature that died went to a graveyard (700.4; its event may name no
      // destination), a token too before it ceased to exist (111.7).
      if (event.destination === 'graveyard' || (event.destination === 'ceases to exist' && event.isToken === true)
        || (event.type === 'creature-died' && event.destination === undefined)) {
        // O21N: whether it was modified as it died (700.9: a counter, an Equipment, or an Aura its controller controlled).
        const hadCounter = Object.values(card.counters ?? {}).some((amount) => Number.isSafeInteger(amount) && amount > 0)
          || ['plusOneCounters', 'minusOneCounters', 'loyaltyCounters'].some((field) => Number.isSafeInteger(card[field]) && card[field] > 0)
        const isCreature = /\bCreature\b/i.test(String(known?.characteristics?.typeLine ?? card.type_line ?? ''))
        const modified = isCreature && (hadCounter || (event.attachedEquipmentCardIds ?? []).length > 0 || (event.attachedAuraControllerSeatIds ?? []).includes(seatId))
        add({ ...snapshotEntry('putIntoGraveyardFromBattlefield', seatId, card, known?.characteristics), ...(modified ? { modified: true } : {}) })
      }
    } else if (EXILED_EVENTS.has(event.type) && typeof event.cardId === 'string' && event.isToken !== true) {
      add({ event: 'exiled', seatId: Number.isSafeInteger(event.seatId) ? event.seatId : 0, cardId: String(event.cardId).slice(0, 64) })
    } else if (event.type === 'spell-cast' && Number.isSafeInteger(event.seatId)
      && (event.castOriginZone === 'hand' || (event.castOriginZone === undefined && event.sourceZone === 'hand'))) {
      add({ event: 'castSpellFromHand', seatId: event.seatId, cardId: String(event.cardId ?? '').slice(0, 64) })
    } else if (event.type === 'card-drawn' && Number.isSafeInteger(event.seatId)) {
      add({ event: 'drew', seatId: event.seatId, cardId: String(event.cardId ?? '').slice(0, 64) })
    } else if (event.type === 'card-discarded' && Number.isSafeInteger(event.seatId)) {
      const discarded = typeof event.cardId === 'string'
        ? seats.flatMap((candidate) => [...(candidate.graveyardCards ?? []), ...(candidate.exileCards ?? []),
          ...(candidate.handCards ?? []), ...(candidate.battlefieldCards ?? []), ...(candidate.mainDeck ?? []),
          ...[candidate.pendingMadness?.card, ...(candidate.pendingMadness?.additionalCards ?? [])].filter(Boolean)])
          .find((item) => item?.id === event.cardId)
        : null
      add(discarded ? snapshotEntry('discarded', event.seatId, discarded, null)
        : { event: 'discarded', seatId: event.seatId, cardId: String(event.cardId ?? '').slice(0, 64) })
    } else if (event.type === 'counter-added' && typeof event.cardId === 'string' && Number.isSafeInteger(event.amount) && event.amount > 0) {
      const holder = seats.find((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === event.cardId))
      const card = holder?.battlefieldCards.find((entry) => entry.id === event.cardId)
      if (!card) continue
      add({ ...snapshotEntry('counterPut', holder.id, card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)),
        amount: Math.min(10000, event.amount), counterType: String(event.counterType ?? '').slice(0, 40),
        // RW1: who put them, when that isn't the permanent's controller.
        ...(COUNTER_PUTTERS.has(event) && COUNTER_PUTTERS.get(event) !== holder.id ? { putBySeatId: COUNTER_PUTTERS.get(event) } : {}) })
    }
  }
}

// A4F: record a nontoken card put into a player's graveyard from anywhere this turn (Macabre Reconstruction, descend / The Mycotyrant).
export function recordGraveyardEntry(turnState, seatId, card, from = undefined) {
  if (!turnState || !Object.isExtensible(turnState) || !Number.isSafeInteger(seatId) || !card || card.isToken === true) return
  const current = turnState.turnHistory?.turnNumber === turnState.turnNumber && Array.isArray(turnState.turnHistory?.entries)
    ? turnState.turnHistory.entries : []
  const entry = snapshotEntry('putIntoGraveyard', seatId, card, null)
  if (typeof from === 'string') Object.defineProperty(entry, 'from', { value: from, enumerable: false, configurable: true })
  turnState.turnHistory = { turnNumber: turnState.turnNumber, entries: [...current, entry].slice(0, TURN_HISTORY_LIMIT) }
}

export function recordTurnHistory(seats, turnState, events) {
  if (!Array.isArray(events) || events.length === 0 || !turnState || !Array.isArray(seats)) return
  syncDiscardEventControllers(turnState, events)
  recordSorceryDamageEvents(seats, turnState, events)
  recordZoneMoveEvents(seats, turnState, events)
  recordP64aTurnEvents(seats, turnState, events, { deriveCardCharacteristics, cardHasRule })
  recordP65cTurnHistory(seats, turnState, events)
  recordP65aTurnEvents(seats, turnState, events, { deriveCardCharacteristics, cardHasRule })
  recordPlayerStatEvents(seats, turnState, events)
  const added = []
  const auxAdded = []
  entriesFor(seats, turnState, events, (entry) => added.push(entry))
  auxEntriesFor(seats, turnState, events, (entry) => auxAdded.push(entry))
  for (const event of events) if (event && typeof event === 'object') RECORDED.add(event)
  // The history is created with its first entry (and a new turn starts a new one).
  if (Object.isExtensible(turnState) && auxAdded.length > 0) {
    const currentAux = turnState[AUX_TURN_HISTORY]?.turnNumber === turnState.turnNumber && Array.isArray(turnState[AUX_TURN_HISTORY]?.entries)
      ? turnState[AUX_TURN_HISTORY].entries : []
    turnState[AUX_TURN_HISTORY] = { turnNumber: turnState.turnNumber, entries: [...currentAux, ...auxAdded].slice(0, TURN_HISTORY_LIMIT) }
  }
  if (added.length === 0 || !Object.isExtensible(turnState)) return
  const current = turnState.turnHistory?.turnNumber === turnState.turnNumber && Array.isArray(turnState.turnHistory?.entries)
    ? turnState.turnHistory.entries : []
  turnState.turnHistory = { turnNumber: turnState.turnNumber, entries: [...current, ...added].slice(0, TURN_HISTORY_LIMIT) }
}

// `{ thisTurn: { event, players?, where?, counterType? } }`: the entries of
// this turn for that event whose player (the controller, for permanents) is
// one of `players` (all by default) and whose object matched `where` as it was
// then; for counterPut the number of counters (of `counterType`, any without;
// put by `putBy`, anyone without).
// A15: the card types of a recorded entry (`distinctCardTypes`).
const HISTORY_CARD_TYPES = new Set(['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Tribal', 'Land', 'Planeswalker', 'Sorcery'])
export function countTurnHistory(ctx, { event, players = 'all', where, counterType, putBy, mostByAPlayer, sumPower, from, notFrom, distinctCardTypes, created }) {
  const cardTypes = new Set()
  const turnState = ctx.turnState ?? {}
  const recorded = turnState.turnHistory?.turnNumber === turnState.turnNumber ? turnState.turnHistory?.entries ?? [] : []
  const recordedAux = turnState[AUX_TURN_HISTORY]?.turnNumber === turnState.turnNumber ? turnState[AUX_TURN_HISTORY]?.entries ?? [] : []
  const pending = []
  if (Array.isArray(ctx.events) && ctx.seats) {
    entriesFor(ctx.seats, turnState, ctx.events, (entry) => pending.push(entry))
    auxEntriesFor(ctx.seats, turnState, ctx.events, (entry) => pending.push(entry))
  }
  const seats = resolvePlayers(ctx, players)
  const putters = putBy === undefined ? null : resolvePlayers(ctx, putBy)
  const allowedOrigins = from === undefined ? null : new Set(Array.isArray(from) ? from : [from])
  // "Another": the entry is a snapshot, so the source is told apart by its id.
  // T5C: `isSource`: only the entries of the source itself ("a counter was put on this creature this turn").
  // O21N: `modified` is read from the entry (a creature that died modified; recorded as it died).
  const { another, isSource, modified, ...rest } = where ?? {}
  const filter = Object.keys(rest).length ? rest : undefined
  let total = 0
  // RW2: `mostByAPlayer`: the greatest number by one of the players ("an opponent had two or more creatures enter").
  const byPlayer = new Map()
  for (const entry of [...recorded, ...recordedAux, ...pending]) {
    if (entry.event !== event) continue
    // RV46S: `created`: "tokens you created this turn".
    if (created === true && (entry.isToken !== true || entry.fromSpellCopy === true)) continue
    if (allowedOrigins && !allowedOrigins.has(entry.from)) continue
    if (notFrom !== undefined && (!entry.from || entry.from === notFrom)) continue
    const seat = seats.find((candidate) => candidate.id === entry.seatId)
    if (!seat) continue
    if (another === true && entry.cardId === ctx.stackObject?.sourceCardId) continue
    if (isSource === true && entry.cardId !== ctx.stackObject?.sourceCardId) continue
    if (modified !== undefined && (entry.modified === true) !== modified) continue
    if (counterType !== undefined && entry.counterType !== counterType) continue
    if (putters && !putters.some((candidate) => candidate.id === (entry.putBySeatId ?? entry.seatId))) continue
    if (filter) {
      const card = { id: `history:${entry.cardId}`, name: entry.name, type_line: entry.typeLine, colors: entry.colors,
        color_identity: entry.colors, keywords: entry.keywords ?? [], card_faces: [], tokens: [], mana_cost: '', cmc: entry.manaValue ?? 0,
        isToken: entry.isToken === true, ...(entry.faceDown === true ? { isFaceDown: true } : {}),
        // An entry without an owner is its player's own.
        ownerSeatId: Number.isSafeInteger(entry.ownerSeatId) ? entry.ownerSeatId : entry.seatId }
      if (!matchesObject(ctx, card, seat, filter)) continue
    }
    const added = event === 'counterPut' ? entry.amount ?? 0
      : sumPower === true ? Math.max(0, Number.isSafeInteger(entry.power) ? entry.power : 0) : 1
    total += added
    byPlayer.set(seat.id, (byPlayer.get(seat.id) ?? 0) + added)
    if (distinctCardTypes === true) {
      for (const word of String(entry.typeLine ?? '').split(/\s+[—-]\s+/, 1)[0].split(/\s+/)) {
        if (HISTORY_CARD_TYPES.has(word)) cardTypes.add(word === 'Tribal' ? 'Kindred' : word)
      }
    }
  }
  if (distinctCardTypes === true) return cardTypes.size
  return Math.min(10000, mostByAPlayer ? Math.max(0, ...byPlayer.values()) : total)
}

// --- Merged from effect-land-plays.mjs ---
// RV45: a land played while a spell or ability resolves ("you may play that card"): it uses a land play of the turn (305.2) and is
// reported as played. How it enters is applied from its entry event (engine/land-entries.mjs), as for any land an effect puts there.
export function noteLandPlayedByEffect(ctx, seat, card, sourceZone) {
  const { turnState } = ctx
  markLandPlayedThisTurn(turnState, seat.id)
  if (sourceZone === 'exile') {
    const { turnNumber, seatIds } = turnState.playedFromExileThisTurn ?? {}
    turnState.playedFromExileThisTurn = { turnNumber: turnState.turnNumber,
      seatIds: [...new Set([...(turnNumber === turnState.turnNumber ? seatIds ?? [] : []), seat.id])] }
  }
  ctx.events.push({ type: 'land-played', cardId: card.id, seatId: seat.id, ownerSeatId: card.ownerSeatId ?? seat.id,
    name: card.name, typeLine: card.type_line, sourceZone, playedByEffect: true,
    ...(typeof card.exiledWithCardId === 'string' ? { exiledWithCardId: card.exiledWithCardId } : {}),
    ...(card.exiledWithLink ? { exiledWithLink: structuredClone(card.exiledWithLink) } : {}) })
}
