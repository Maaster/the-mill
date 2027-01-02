import { sourceCardOrLast } from './source-object.mjs'
import { isDeathEvent } from './trigger-events.mjs'
// B10: per-source and per-recipient damage history for the current turn and
// per-game combat damage by source name, stored under Symbols (enumerable: `{ ...turnState }` at each step keeps them) on
// turnState so serialized turnState snapshots stay unchanged.

const DAMAGE_EVENTS_THIS_TURN = Symbol.for('mtg.damageEventsThisTurn')
const COMBAT_DAMAGE_BY_NAME_THIS_GAME = Symbol.for('mtg.combatDamageByNameThisGame')
const DAMAGE_DEALT_BY_SEAT_THIS_GAME = Symbol.for('mtg.damageDealtBySeatThisGame')
const COMBAT_DAMAGE_DEALT_BY_SEAT_THIS_GAME = Symbol.for('mtg.combatDamageDealtBySeatThisGame')
const DAMAGE_RECEIVED_BY_SEAT_THIS_GAME = Symbol.for('mtg.damageReceivedBySeatThisGame')

const MAX_DAMAGE_EVENTS_PER_TURN = 2000

const wordMatch = (text, word) => typeof text === 'string' && typeof word === 'string'
  && new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text)

// Records a damage-dealt event for the current turn (and combat damage to a
// player by source name for the current game).
export function recordDamageEvent(turnState, entry) {
  if (!turnState || !Object.isExtensible(turnState) || !entry) return
  const amount = Number.isSafeInteger(entry.amount) ? entry.amount : 0
  if (amount <= 0) return
  const existing = turnState[DAMAGE_EVENTS_THIS_TURN]
  const current = existing && existing.turnNumber === turnState.turnNumber
    ? existing
    : { turnNumber: turnState.turnNumber, events: [] }
  const record = {
    sourceCardId: typeof entry.sourceCardId === 'string' ? entry.sourceCardId : undefined,
    ...(Number.isSafeInteger(entry.sourceExits) ? { sourceExits: entry.sourceExits } : {}),
    sourceName: typeof entry.sourceName === 'string' ? entry.sourceName : '',
    sourceControllerSeatId: Number.isSafeInteger(entry.sourceControllerSeatId) ? entry.sourceControllerSeatId : undefined,
    sourceTypeLine: typeof entry.sourceTypeLine === 'string' ? entry.sourceTypeLine : '',
    sourceColors: Array.isArray(entry.sourceColors) ? [...entry.sourceColors] : [],
    sourceIsCreature: entry.sourceIsCreature === true,
    sourceIsSpell: entry.sourceIsSpell === true,
    targetCardId: typeof entry.targetCardId === 'string' ? entry.targetCardId : undefined,
    ...(Number.isSafeInteger(entry.targetExits) ? { targetExits: entry.targetExits } : {}),
    targetSeatId: Number.isSafeInteger(entry.targetSeatId) ? entry.targetSeatId : undefined,
    targetControllerSeatId: Number.isSafeInteger(entry.targetControllerSeatId) ? entry.targetControllerSeatId : undefined,
    amount,
    combatDamage: entry.combatDamage === true,
    excessDamage: Number.isSafeInteger(entry.excessDamage) && entry.excessDamage > 0 ? entry.excessDamage : 0,
    ...(entry.targetIsCreatureOrPlaneswalker === true ? { targetIsCreatureOrPlaneswalker: true } : {}),
  }
  const events = current.events.length >= MAX_DAMAGE_EVENTS_PER_TURN
    ? [...current.events.slice(-MAX_DAMAGE_EVENTS_PER_TURN + 1), record]
    : [...current.events, record]
  turnState[DAMAGE_EVENTS_THIS_TURN] = { turnNumber: turnState.turnNumber, events }

  // Per-game combat damage to players by source name (Gollum, Obsessed Stalker).
  if (record.combatDamage && Number.isSafeInteger(record.targetSeatId) && record.sourceName) {
    const byName = turnState[COMBAT_DAMAGE_BY_NAME_THIS_GAME] ?? (turnState[COMBAT_DAMAGE_BY_NAME_THIS_GAME] = {})
    const seats = byName[record.sourceName] ?? (byName[record.sourceName] = new Set())
    seats.add(record.targetSeatId)
  }

  // Per-game total damage dealt by each seat (for player profile stats).
  if (Number.isSafeInteger(record.sourceControllerSeatId) && amount > 0) {
    const bySeat = turnState[DAMAGE_DEALT_BY_SEAT_THIS_GAME]
      ?? (turnState[DAMAGE_DEALT_BY_SEAT_THIS_GAME] = {})
    bySeat[record.sourceControllerSeatId] = (bySeat[record.sourceControllerSeatId] ?? 0) + amount
    if (record.combatDamage) {
      const combatBySeat = turnState[COMBAT_DAMAGE_DEALT_BY_SEAT_THIS_GAME]
        ?? (turnState[COMBAT_DAMAGE_DEALT_BY_SEAT_THIS_GAME] = {})
      combatBySeat[record.sourceControllerSeatId] = (combatBySeat[record.sourceControllerSeatId] ?? 0) + amount
    }
  }

  // Per-game total damage received by each player seat (for player profile stats).
  if (Number.isSafeInteger(record.targetSeatId) && amount > 0) {
    const receivedBySeat = turnState[DAMAGE_RECEIVED_BY_SEAT_THIS_GAME]
      ?? (turnState[DAMAGE_RECEIVED_BY_SEAT_THIS_GAME] = {})
    receivedBySeat[record.targetSeatId] = (receivedBySeat[record.targetSeatId] ?? 0) + amount
  }
}

export function getDamageDealtBySeatThisGame(turnState) {
  const fromSymbol = turnState?.[DAMAGE_DEALT_BY_SEAT_THIS_GAME]
  const fromField = turnState?.damageDealtBySeatId
  const out = {}
  for (const source of [fromField, fromSymbol]) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue
    for (const [seatId, amount] of Object.entries(source)) {
      const id = Number(seatId)
      if (Number.isSafeInteger(id) && Number.isFinite(amount) && amount > 0) {
        out[id] = (out[id] ?? 0) + Math.floor(amount)
      }
    }
  }
  return out
}

export function getCombatDamageDealtBySeatThisGame(turnState) {
  const fromSymbol = turnState?.[COMBAT_DAMAGE_DEALT_BY_SEAT_THIS_GAME]
  const out = {}
  if (!fromSymbol || typeof fromSymbol !== 'object' || Array.isArray(fromSymbol)) return out
  for (const [seatId, amount] of Object.entries(fromSymbol)) {
    const id = Number(seatId)
    if (Number.isSafeInteger(id) && Number.isFinite(amount) && amount > 0) {
      out[id] = (out[id] ?? 0) + Math.floor(amount)
    }
  }
  return out
}

export function getDamageReceivedBySeatThisGame(turnState) {
  const fromSymbol = turnState?.[DAMAGE_RECEIVED_BY_SEAT_THIS_GAME]
  const fromField = turnState?.damageReceivedBySeatId
  const out = {}
  for (const source of [fromField, fromSymbol]) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue
    for (const [seatId, amount] of Object.entries(source)) {
      const id = Number(seatId)
      if (Number.isSafeInteger(id) && Number.isFinite(amount) && amount > 0) {
        out[id] = (out[id] ?? 0) + Math.floor(amount)
      }
    }
  }
  return out
}

export function getDamageEventsThisTurn(turnState) {
  const record = turnState?.[DAMAGE_EVENTS_THIS_TURN]
  return record && record.turnNumber === turnState?.turnNumber ? record.events : []
}

function sanitizePerSeatDamageMap(rawMap, validSeatIds = null) {
  const out = {}
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return out
  for (const [seatKey, amount] of Object.entries(rawMap)) {
    const id = Number(seatKey)
    if (!Number.isSafeInteger(id) || (validSeatIds && !validSeatIds.has(id))) continue
    if (Number.isFinite(amount) && amount > 0) {
      out[id] = Math.min(100_000_000, Math.floor(amount))
    }
  }
  return out
}

export function serializeGameDamageHistory(turnState) {
  if (!turnState || typeof turnState !== 'object') return null
  const dealtBySeat = sanitizePerSeatDamageMap(turnState[DAMAGE_DEALT_BY_SEAT_THIS_GAME])
  const combatDealtBySeat = sanitizePerSeatDamageMap(turnState[COMBAT_DAMAGE_DEALT_BY_SEAT_THIS_GAME])
  const receivedBySeat = sanitizePerSeatDamageMap(turnState[DAMAGE_RECEIVED_BY_SEAT_THIS_GAME])

  const combatByNameRaw = turnState[COMBAT_DAMAGE_BY_NAME_THIS_GAME]
  const combatByName = {}
  if (combatByNameRaw && typeof combatByNameRaw === 'object' && !Array.isArray(combatByNameRaw)) {
    for (const [sourceName, seatSet] of Object.entries(combatByNameRaw)) {
      if (typeof sourceName !== 'string' || !sourceName || sourceName.length > 200) continue
      const list = seatSet instanceof Set
        ? [...seatSet].filter(Number.isSafeInteger)
        : Array.isArray(seatSet) ? seatSet.filter(Number.isSafeInteger) : []
      if (list.length > 0) combatByName[sourceName] = [...new Set(list)]
    }
  }

  const hasAny = Object.keys(dealtBySeat).length > 0
    || Object.keys(combatDealtBySeat).length > 0
    || Object.keys(receivedBySeat).length > 0
    || Object.keys(combatByName).length > 0
  if (!hasAny) return null
  return {
    ...(Object.keys(dealtBySeat).length > 0 ? { dealtBySeat } : {}),
    ...(Object.keys(combatDealtBySeat).length > 0 ? { combatDealtBySeat } : {}),
    ...(Object.keys(receivedBySeat).length > 0 ? { receivedBySeat } : {}),
    ...(Object.keys(combatByName).length > 0 ? { combatByName } : {}),
  }
}

export function hydrateGameDamageHistory(turnState, savedHistory, seats = null) {
  if (!turnState || !Object.isExtensible(turnState) || !savedHistory || typeof savedHistory !== 'object') return
  const validSeatIds = Array.isArray(seats) && seats.length > 0
    ? new Set(seats.map((s) => s?.id).filter(Number.isSafeInteger))
    : null

  const dealt = sanitizePerSeatDamageMap(
    savedHistory.dealtBySeat ?? savedHistory[DAMAGE_DEALT_BY_SEAT_THIS_GAME],
    validSeatIds,
  )
  if (Object.keys(dealt).length > 0) {
    turnState[DAMAGE_DEALT_BY_SEAT_THIS_GAME] = dealt
  }

  const combatDealt = sanitizePerSeatDamageMap(
    savedHistory.combatDealtBySeat ?? savedHistory[COMBAT_DAMAGE_DEALT_BY_SEAT_THIS_GAME],
    validSeatIds,
  )
  if (Object.keys(combatDealt).length > 0) {
    turnState[COMBAT_DAMAGE_DEALT_BY_SEAT_THIS_GAME] = combatDealt
  }

  const received = sanitizePerSeatDamageMap(
    savedHistory.receivedBySeat ?? savedHistory[DAMAGE_RECEIVED_BY_SEAT_THIS_GAME],
    validSeatIds,
  )
  if (Object.keys(received).length > 0) {
    turnState[DAMAGE_RECEIVED_BY_SEAT_THIS_GAME] = received
  }

  const rawByName = savedHistory.combatByName ?? savedHistory[COMBAT_DAMAGE_BY_NAME_THIS_GAME]
  if (rawByName && typeof rawByName === 'object' && !Array.isArray(rawByName)) {
    const byName = {}
    for (const [sourceName, list] of Object.entries(rawByName).slice(0, 500)) {
      if (typeof sourceName !== 'string' || !sourceName || sourceName.length > 200) continue
      const items = list instanceof Set ? [...list] : (Array.isArray(list) ? list : [])
      const cleanIds = items.filter((id) => Number.isSafeInteger(id) && (!validSeatIds || validSeatIds.has(id)))
      if (cleanIds.length > 0) byName[sourceName] = new Set(cleanIds)
    }
    if (Object.keys(byName).length > 0) {
      turnState[COMBAT_DAMAGE_BY_NAME_THIS_GAME] = byName
    }
  }
}

// Matches a single recorded damage event against a compact source spec:
// { sourceCardId?, excludeCardId?, sourceName?, sourceControllerSeatId?,
//   sourceIsCreature?, sourceIsSpell?, sourceTypes?, sourceSubtypes?,
//   sourceColors?, sourceAnyOf? (array of specs), combatOnly? }
export function matchesDamageEventSource(entry, spec = {}) {
  if (!entry) return false
  if (spec.combatOnly === true && !entry.combatDamage) return false
  if (spec.noncombatOnly === true && entry.combatDamage) return false
  if (typeof spec.sourceCardId === 'string' && entry.sourceCardId !== spec.sourceCardId) return false
  if (Number.isSafeInteger(spec.sourceExits) && Number.isSafeInteger(entry.sourceExits)
    && entry.sourceExits !== spec.sourceExits) return false
  if (typeof spec.excludeCardId === 'string' && entry.sourceCardId === spec.excludeCardId) return false
  if (typeof spec.sourceName === 'string' && entry.sourceName !== spec.sourceName) return false
  if (Number.isSafeInteger(spec.sourceControllerSeatId)
    && entry.sourceControllerSeatId !== spec.sourceControllerSeatId) return false
  if (spec.sourceIsCreature === true && !entry.sourceIsCreature) return false
  if (spec.sourceIsSpell === true && !entry.sourceIsSpell) return false
  if (Array.isArray(spec.sourceTypes) && spec.sourceTypes.length > 0
    && !spec.sourceTypes.some((type) => wordMatch(entry.sourceTypeLine, type))) return false
  if (Array.isArray(spec.sourceSubtypes) && spec.sourceSubtypes.length > 0
    && !spec.sourceSubtypes.some((subtype) => wordMatch(entry.sourceTypeLine, subtype))) return false
  if (Array.isArray(spec.sourceColors) && spec.sourceColors.length > 0
    && !spec.sourceColors.some((color) => entry.sourceColors.includes(color))) return false
  if (Array.isArray(spec.sourceAnyOf) && spec.sourceAnyOf.length > 0
    && !spec.sourceAnyOf.some((branch) => matchesDamageEventSource(entry, branch))) return false
  return true
}

// Whether `cardId` dealt damage this turn (optionally combat-only and/or to a player).
export function cardDealtDamageThisTurn(turnState, cardId, opts = {}) {
  if (typeof cardId !== 'string') return false
  const events = getDamageEventsThisTurn(turnState)
  if (events.some((entry) => entry.sourceCardId === cardId
    && (!opts.combatOnly || entry.combatDamage)
    && (!opts.toPlayer || Number.isSafeInteger(entry.targetSeatId)))) return true
  if (!opts.combatOnly && !opts.toPlayer) {
    return (Number(turnState?.damageDealtBySourceThisTurn?.[cardId]) || 0) > 0
  }
  return false
}

// Whether `cardId` was dealt excess damage this turn (Maarika, Brutal Gladiator).
export function cardWasDealtExcessDamageThisTurn(turnState, cardId) {
  if (typeof cardId !== 'string') return false
  return getDamageEventsThisTurn(turnState).some((entry) => entry.targetCardId === cardId && entry.excessDamage > 0)
}

// Whether `targetCardId` was dealt damage this turn by a source matching `spec`.
export function cardWasDealtDamageBySpecThisTurn(turnState, targetCardId, spec = {}) {
  if (typeof targetCardId !== 'string') return false
  return getDamageEventsThisTurn(turnState).some((entry) =>
    entry.targetCardId === targetCardId
    && (!Number.isSafeInteger(spec.targetExits) || !Number.isSafeInteger(entry.targetExits) || entry.targetExits === spec.targetExits)
    && matchesDamageEventSource(entry, spec))
}

// Total damage dealt to `targetCardId` this turn by sources matching `spec`
// (Blazing Effigy, Grothama).
export function damageDealtToCardBySpecThisTurn(turnState, targetCardId, spec = {}) {
  if (typeof targetCardId !== 'string') return 0
  let total = 0
  for (const entry of getDamageEventsThisTurn(turnState)) {
    // A15: with `targetExits`, only the damage dealt to that object of the card (400.7).
    if (entry.targetCardId === targetCardId && matchesDamageEventSource(entry, spec)
      && (!Number.isSafeInteger(spec.targetExits) || !Number.isSafeInteger(entry.targetExits) || entry.targetExits === spec.targetExits)) {
      total += entry.amount
    }
  }
  return total
}

// Whether `seatId` was dealt damage this turn by sources matching `spec`,
// optionally requiring at least `minDistinctSources` distinct source card IDs
// (Inferno Trap, Admiral Beckett Brass, Wicked Akuba, Hope of Ghirapur, Suffocation).
export function playerWasDealtDamageBySpecThisTurn(turnState, seatId, spec = {}, minDistinctSources = 1) {
  if (!Number.isSafeInteger(seatId)) return false
  const matching = getDamageEventsThisTurn(turnState).filter((entry) =>
    entry.targetSeatId === seatId && matchesDamageEventSource(entry, spec))
  if (minDistinctSources <= 1) return matching.length > 0
  const distinctSources = new Set(matching.map((entry, index) => entry.sourceCardId ?? `anon:${index}`))
  return distinctSources.size >= minDistinctSources
}

// The last damage event dealt to `seatId` this turn matching `spec` (Suffocation).
export function lastDamageEventToPlayerThisTurn(turnState, seatId, spec = {}) {
  if (!Number.isSafeInteger(seatId)) return null
  const events = getDamageEventsThisTurn(turnState)
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const entry = events[index]
    if (entry.targetSeatId === seatId && matchesDamageEventSource(entry, spec)) return entry
  }
  return null
}

// Count of seats in `seatIds` that were dealt damage this turn by sources matching `spec`
// (Tymna the Weaver, Estinien Varlineau, Lost Monarch of Ifnir).
export function countPlayersDealtDamageBySpecThisTurn(turnState, seatIds, spec = {}) {
  if (!Array.isArray(seatIds) || seatIds.length === 0) return 0
  const allowed = new Set(seatIds)
  const hit = new Set()
  for (const entry of getDamageEventsThisTurn(turnState)) {
    if (Number.isSafeInteger(entry.targetSeatId) && allowed.has(entry.targetSeatId)
      && matchesDamageEventSource(entry, spec)) {
      hit.add(entry.targetSeatId)
    }
  }
  return hit.size
}

// Whether `seatId` was dealt combat damage this game by a source named `sourceName`
// (Gollum, Obsessed Stalker).
export function playerWasDealtCombatDamageThisGameByName(turnState, seatId, sourceName) {
  if (!Number.isSafeInteger(seatId) || typeof sourceName !== 'string' || !sourceName) return false
  return Boolean(turnState?.[COMBAT_DAMAGE_BY_NAME_THIS_GAME]?.[sourceName]?.has(seatId))
}

// Whether a creature or planeswalker an opponent controlled was dealt excess damage this turn (Rith, Liberated Primeval).
export function opponentCreatureOrPlaneswalkerDealtExcessDamageThisTurn(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return false
  return getDamageEventsThisTurn(turnState).some((entry) =>
    entry.excessDamage > 0
    && entry.targetIsCreatureOrPlaneswalker === true
    && Number.isSafeInteger(entry.targetControllerSeatId)
    && entry.targetControllerSeatId !== seatId)
}

// Total damage dealt to the given seats this turn (Notorious Throng, Discordant Spirit).
export function totalDamageDealtToSeatsThisTurn(turnState, seatIds) {
  if (!Array.isArray(seatIds) || seatIds.length === 0) return 0
  let total = 0
  for (const seatId of seatIds) {
    const dealt = Number(turnState?.damageDealtToSeatsThisTurn?.[seatId]) || 0
    if (dealt > 0) total += dealt
  }
  return total
}

// --- Merged from crew-history.mjs ---
// The creatures that crewed a Vehicle this turn, each as the object it was then: one that left the battlefield and came back didn't
// crew it (400.7). `crewedByCardIdsThisTurn` keeps the ids (their number is "the number of creatures that crewed it this turn").

const CREW_EXITS = Symbol('crewExitsThisTurn')
const crewExitsOf = (card) => Number.isSafeInteger(card?.battlefieldExits) ? card.battlefieldExits : 0

export function noteCrewedBy(vehicle, crew) {
  if (!Array.isArray(vehicle.crewedByCardIdsThisTurn)) vehicle.crewedByCardIdsThisTurn = []
  if (!vehicle.crewedByCardIdsThisTurn.includes(crew.id)) vehicle.crewedByCardIdsThisTurn.push(crew.id)
  vehicle[CREW_EXITS] = { ...vehicle[CREW_EXITS], [crew.id]: crewExitsOf(crew) }
}

// Whether this object crewed the Vehicle this turn. `exits`: how often the card had left the battlefield when it was this object.
export function crewedThisTurn(vehicle, cardId, exits) {
  if (!(vehicle?.crewedByCardIdsThisTurn ?? []).includes(cardId)) return false
  const noted = vehicle[CREW_EXITS]?.[cardId]
  return !Number.isSafeInteger(noted) || !Number.isSafeInteger(exits) || noted === exits
}

// --- Merged from d20-tables.mjs ---
// B3: dice results this turn, for "as long as you've rolled a 6 this turn". Recorded from the `dice-rolled` events
// queueTriggeredAbilities sees (rules-stack.mjs), under an enumerable Symbol key of turnState (kept by `{ ...turnState }`
// across steps, left out of JSON snapshots); a record from an earlier turn counts as empty.
const DICE_RESULTS = Symbol.for('mtg.diceResultsThisTurn')

export function recordDiceResults(turnState, event) {
  if (event?.type !== 'dice-rolled' || !Number.isSafeInteger(event.seatId) || !turnState) return
  const results = (Array.isArray(event.results) ? event.results : [event.result]).filter(Number.isSafeInteger)
  if (results.length === 0) return
  const record = turnState[DICE_RESULTS]?.turnNumber === turnState.turnNumber ? turnState[DICE_RESULTS]
    : { turnNumber: turnState.turnNumber, bySeat: {} }
  record.bySeat[event.seatId] = [...(record.bySeat[event.seatId] ?? []), ...results].slice(-200)
  turnState[DICE_RESULTS] = record
}

// Whether the player rolled a die showing `value` this turn (a natural result).
export function rolledThisTurn(turnState, seatId, value) {
  const record = turnState?.[DICE_RESULTS]
  return record?.turnNumber === turnState.turnNumber && (record.bySeat[seatId] ?? []).includes(value)
}

// --- Merged from entry-batch.mjs ---
// RV46S: the permanents one step of an effect puts onto the battlefield enter at the same time. While the step runs, an Aura can't be
// put onto the battlefield attached to one of them (303.4f: it stays where it is when nothing else can be enchanted, 303.4g), and
// as they enter none of them can be chosen: not as what an Aura enchants, not as what one enters as a copy of (614.12).

const batches = new WeakMap()
const loopStarts = new WeakMap()

// The index in `events` where the batch of this step starts: the step itself, or the first round of a `forEach` whose whole body is
// this one step ("return each of those cards" is one event).
export function entryBatchStart(events, frame) {
  const now = events?.length ?? 0
  if (!frame.loop || frame.steps.length !== 1) return now
  if (frame.loop.index === 0 || !(loopStarts.get(frame.loop) <= now)) loopStarts.set(frame.loop, now)
  return loopStarts.get(frame.loop)
}

// Runs `run`, whose entry events are added to `events` from index `start` on, as one batch.
export function inEntryBatch(turnState, events, start, run) {
  if (!turnState || !Array.isArray(events)) return run()
  const outer = batches.get(turnState)
  batches.set(turnState, { events, start })
  try { return run() } finally {
    if (outer) batches.set(turnState, outer)
    else batches.delete(turnState)
  }
}

// Whether the permanent with this id was put onto the battlefield by the batch that runs now.
export function enteredInThisBatch(turnState, cardId) {
  const batch = turnState ? batches.get(turnState) : undefined
  if (!batch) return false
  for (let index = batch.start; index < batch.events.length; index += 1) {
    if (batch.events[index]?.type === 'permanent-entered' && batch.events[index].cardId === cardId) return true
  }
  return false
}

// The entries of these events that were one batch, or came later than the one of `event`: what it can't choose as it enters.
// Kept on the event (`enteredWith`) while its choices wait for another one.
export function notYetEntered(events, event) {
  if (Array.isArray(event.enteredWith)) return event.enteredWith
  const index = events.indexOf(event)
  if (index < 0) return []
  return events.filter((other, position) => other.type === 'permanent-entered' && typeof other.cardId === 'string' && other.cardId !== event.cardId
    && (position > index || event.enteredInStep !== undefined && other.enteredInStep === event.enteredInStep)).map((other) => other.cardId).slice(0, 100)
}

// --- Merged from game-cast-history.mjs ---
// A8C: Per-game spell cast counts by player and card name (Approach of the Second Sun, etc.).
// Stored under an enumerable Symbol on turnState (`{ ...turnState }` at each step change keeps it), so serialized turnState snapshots are unaffected.

const GAME_CAST_HISTORY = Symbol.for('mtg.gameCastHistory')
const GAME_FIRST_SPELL_ID = Symbol.for('mtg.gameFirstSpellId')

function getHistory(turnState, create = false) {
  if (!turnState || typeof turnState !== 'object') return null
  let map = turnState[GAME_CAST_HISTORY]
  if (!map && create) {
    map = new Map()
    Object.defineProperty(turnState, GAME_CAST_HISTORY, { value: map, enumerable: true, writable: true, configurable: true })
  }
  return map ?? null
}

function getFirstSpellMap(turnState, create = false) {
  if (!turnState || typeof turnState !== 'object') return null
  let map = turnState[GAME_FIRST_SPELL_ID]
  if (!map && create) {
    map = new Map()
    Object.defineProperty(turnState, GAME_FIRST_SPELL_ID, { value: map, enumerable: true, writable: true, configurable: true })
  }
  return map ?? null
}

export function recordSpellCastThisGame(turnState, seatId, cardName, stackObjectId = undefined) {
  if (!Number.isSafeInteger(seatId) || typeof cardName !== 'string' || !cardName) return
  const map = getHistory(turnState, true)
  if (!map) return
  let byName = map.get(seatId)
  if (!byName) {
    byName = new Map()
    map.set(seatId, byName)
  }
  if (byName.size === 0 && typeof stackObjectId === 'string' && stackObjectId.length > 0) {
    const firstMap = getFirstSpellMap(turnState, true)
    if (firstMap && !firstMap.has(seatId)) firstMap.set(seatId, stackObjectId)
  }
  byName.set(cardName, (byName.get(cardName) ?? 0) + 1)
}

export function isFirstSpellCastThisGame(turnState, seatId, stackObjectId) {
  if (!Number.isSafeInteger(seatId) || typeof stackObjectId !== 'string' || !stackObjectId) return false
  return getFirstSpellMap(turnState, false)?.get(seatId) === stackObjectId
}

export function countSpellsCastThisGameNamed(turnState, seatId, cardName) {
  if (!Number.isSafeInteger(seatId) || typeof cardName !== 'string' || !cardName) return 0
  return getHistory(turnState, false)?.get(seatId)?.get(cardName) ?? 0
}

// B27: every spell the player has cast this game ("if this spell is the first spell you've cast this game").
export function countSpellsCastThisGame(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return 0
  return [...(getHistory(turnState, false)?.get(seatId)?.values() ?? [])].reduce((total, count) => total + count, 0)
}

// --- Merged from graveyard-from-battlefield.mjs ---
// RV47: "cards in graveyards that were put there from the battlefield this turn" (`turnState.cardsPutIntoGraveyardFromBattlefieldThisTurn`):
// every permanent that went to a graveyard (dying, destruction, sacrifice, the legend rule, an Aura that fell off), whatever it was on the
// battlefield. A card that left the graveyard since is another object (400.7): back there from a hand, a library or the stack, it doesn't count.
const wentToGraveyard = (event) => typeof event?.cardId === 'string' && isDeathEvent(event)
  && (event.destination === 'graveyard' || event.type === 'creature-died' && event.destination === undefined)
  || ['permanent-destroyed', 'permanent-sacrificed'].includes(event?.type) && event.destination === 'graveyard' && typeof event.cardId === 'string'

export function recordGraveyardCardsFromBattlefield(seats, turnState, events) {
  const cardIds = new Set(turnState.cardsPutIntoGraveyardFromBattlefieldThisTurn ?? [])
  const stillThere = (cardId) => seats.some((seat) => (seat.graveyardCards ?? []).some((card) => card.id === cardId))
  for (const event of events) {
    if (wentToGraveyard(event)) cardIds.add(event.cardId)
    // (One effect can return a card and have it die again before the leaving is reported: then it is there, from the battlefield.)
    else if (event.type === 'cards-left-graveyard') for (const cardId of event.cardIds ?? []) if (!stillThere(cardId)) cardIds.delete(cardId)
  }
  turnState.cardsPutIntoGraveyardFromBattlefieldThisTurn = [...cardIds].slice(-1000)
}

// --- Merged from milled-history.mjs ---
// A7: the cards milled this turn (701.17: put from the top of a library into a
// graveyard by a mill, not a surveil or another library move), kept on the turn
// state under a Symbol key so serialized turn-state snapshots stay unchanged.
// Read by the object filter `milledThisTurn` ("card in a graveyard that was
// milled this turn": Raul, Trouble Shooter; Tato Farmer; The Master, Transcendent).
const MILLED_THIS_TURN = Symbol.for('mtg.milledThisTurn')

const milledIdsOf = (event) => event?.type === 'cards-milled' ? (event.cardIds ?? [])
  : event?.type === 'card-milled' && typeof event.cardId === 'string' ? [event.cardId] : []

// Records the cards the events report as milled, and the cards the graveyard-entry
// events report as put there from a library (a mill's moves bypass the turn
// history's `putIntoGraveyard` entries), for the current turn.
export function recordMilledCards(turnState, events) {
  if (!turnState || !Object.isExtensible(turnState) || !Array.isArray(events)) return
  const current = turnState[MILLED_THIS_TURN]?.turnNumber === turnState.turnNumber ? turnState[MILLED_THIS_TURN] : null
  const cardIds = new Set(current?.cardIds ?? [])
  const fromLibraryCardIds = new Set(current?.fromLibraryCardIds ?? [])
  let mutated = false
  for (const event of events) {
    for (const id of milledIdsOf(event)) {
      if (typeof id === 'string') {
        cardIds.add(id)
        fromLibraryCardIds.add(id)
        mutated = true
      }
    }
    if (event?.type === 'cards-put-into-graveyard') {
      for (const id of event.fromLibraryCardIds ?? []) {
        if (typeof id === 'string') {
          fromLibraryCardIds.add(id)
          mutated = true
        }
      }
    } else if (event?.type === 'cards-left-graveyard') {
      // CR 400.7: a card that leaves a graveyard becomes a new object; returning later does not preserve "milled this turn".
      for (const id of event.cardIds ?? []) {
        if (cardIds.delete(id)) mutated = true
        if (fromLibraryCardIds.delete(id)) mutated = true
      }
    }
  }
  if (!mutated) return
  turnState[MILLED_THIS_TURN] = {
    turnNumber: turnState.turnNumber,
    cardIds: [...cardIds].slice(-1000),
    fromLibraryCardIds: [...fromLibraryCardIds].slice(-1000),
  }
}

// Whether the card was put into a graveyard from a library this turn (milled, surveilled, ...).
export function wasPutIntoGraveyardFromLibraryThisTurn(turnState, cardId) {
  const record = turnState?.[MILLED_THIS_TURN]
  return record?.turnNumber === turnState?.turnNumber && (record.fromLibraryCardIds ?? []).includes(cardId)
}

// Whether the card was milled this turn (a list from an earlier turn counts as empty).
export function wasMilledThisTurn(turnState, cardId) {
  const record = turnState?.[MILLED_THIS_TURN]
  return record?.turnNumber === turnState?.turnNumber && record.cardIds.includes(cardId)
}

// --- Merged from played-lands.mjs ---
// RV45: which lands were played (rules-mana playLand applies how they enter itself). Keyed by the card and the moment it entered, so
// the same card put onto the battlefield later isn't a played one. No imports.
const played = new WeakMap()
export const notePlayedLand = (card) => { played.set(card, card.battlefieldTimestamp) }
export const isPlayedLand = (card) => played.has(card) && played.get(card) === card.battlefieldTimestamp

// --- Merged from public-reveals.mjs ---
// R45: cards revealed to all players, in the order they are revealed, for the game log. An effect that asks something
// after a reveal reports its events only when it has finished, so the reveal is noted here at once (the interpreter
// after each step, and the costs that reveal) and the table server writes it to the log with its next update.
// Stored under an enumerable Symbol of turnState (`{ ...turnState }` at each step change keeps it; snapshots don't show it).
const PUBLIC_REVEALS = Symbol('r45PublicReveals')
const LIMIT = 50

const ZONES = ['mainDeck', 'handCards', 'battlefieldCards', 'graveyardCards', 'exileCards']
const findCard = (seats, cardId) => seats.flatMap((seat) => ZONES.flatMap((zone) => seat[zone] ?? [])).find((card) => card.id === cardId)

function revealedNames(seats, event) {
  if (event?.type === 'card-revealed') return [event.cardName ?? event.name ?? findCard(seats, event.cardId)?.name]
  if (event?.type !== 'cards-revealed') return []
  return Array.isArray(event.cardNames) ? event.cardNames : (event.cardIds ?? []).map((cardId) => findCard(seats, cardId)?.name)
}

// One entry for each player's cards revealed by the same step or cost.
export function notePublicReveals(turnState, seats, events) {
  if (!turnState || !Array.isArray(events)) return
  const bySeat = new Map()
  for (const event of events) {
    const names = revealedNames(seats, event).filter((name) => typeof name === 'string' && name)
    if (names.length) bySeat.set(event.seatId, [...(bySeat.get(event.seatId) ?? []), ...names])
  }
  if (!bySeat.size) return
  const noted = [...(turnState[PUBLIC_REVEALS] ?? []), ...[...bySeat].map(([seatId, cardNames]) => ({ seatId, cardNames }))]
  turnState[PUBLIC_REVEALS] = noted.slice(-LIMIT)
}

// The reveals noted since the last call.
export function takePublicReveals(turnState) {
  const noted = turnState?.[PUBLIC_REVEALS] ?? []
  if (noted.length) delete turnState[PUBLIC_REVEALS]
  return noted
}

// --- Merged from saddle-history.mjs ---
// RV46: the creatures that saddled a Mount this turn (702.171c), each as the object it was as it was tapped: one that left the
// battlefield and came back didn't saddle it (400.7). Plain fields, so that a Mount's last known information keeps them:
// `saddledByCardIds` the ids, `saddledByExits` how often each card had left the battlefield.
const saddleExitsOf = (card) => card?.battlefieldExits ?? 0

// The data of the `mountSaddled` mark for the creatures tapped to pay the saddle cost.
export function saddledByData(creatures) {
  return { saddledByCardIds: creatures.map((card) => card.id), saddledByExits: Object.fromEntries(creatures.map((card) => [card.id, saddleExitsOf(card)])) }
}

export function noteSaddledBy(mount, { saddledByCardIds = [], saddledByExits = {} } = {}) {
  const ids = saddledByCardIds.filter((id) => typeof id === 'string')
  if (ids.length === 0) return ids
  mount.saddledByCardIds = [...new Set([...(mount.saddledByCardIds ?? []), ...ids])]
  mount.saddledByExits = { ...mount.saddledByExits, ...saddledByExits }
  return ids
}

// Whether this object saddled the ability's source this turn; a Mount that left is read as it last existed (608.2h).
export function saddledSourceThisTurn(ctx, card) {
  const mount = sourceCardOrLast(ctx)
  if (!mount || mount.saddledTurnNumber !== ctx.turnState?.turnNumber || !mount.saddledByCardIds?.includes(card.id)) return false
  const exits = mount.saddledByExits?.[card.id]
  return !Number.isSafeInteger(exits) || exits === saddleExitsOf(card)
}

// --- Merged from trk-mechanics.mjs ---
// Star Trek (TRK / TRC) shared engine helpers:
//   - Face a dilemma (CR 700.17): choosing one or more modes for a spell or ability
//   - Beam me up (CR 702.196): granted graveyard beam-me-up permissions (Scotty, Miracle Worker)

export function recordDilemmaFaced(turnState, seatId, sourceCardId, events) {
  if (!turnState || !Number.isSafeInteger(seatId)) return
  turnState.dilemmasFacedThisTurnBySeatId ??= {}
  turnState.dilemmasFacedThisTurnBySeatId[seatId] = (turnState.dilemmasFacedThisTurnBySeatId[seatId] ?? 0) + 1
  if (Array.isArray(events)) {
    events.push({
      type: 'faced-dilemma',
      seatId,
      ...(typeof sourceCardId === 'string' ? { sourceCardId } : {}),
    })
  }
}

export function dilemmasFacedThisTurn(turnState, seatId) {
  if (!turnState || !Number.isSafeInteger(seatId)) return 0
  return Number.isSafeInteger(turnState.dilemmasFacedThisTurnBySeatId?.[seatId])
    ? turnState.dilemmasFacedThisTurnBySeatId[seatId]
    : 0
}

// CR 702.196: Scotty, Miracle Worker — "During your main phase, each card in your graveyard
// has beam me up. The beam me up cost is equal to that spell's mana cost. Scotty can't be
// beamed up to cast a spell this way."
export function getGrantedBeamMeUp(seats, turnState, seatId, card, { getCardSpell, cardHasRule, hasLostAllAbilities }) {
  if (!Array.isArray(seats) || !turnState || !Number.isSafeInteger(seatId) || !card) return null
  const seat = seats.find((entry) => entry.id === seatId && !entry.isEliminated)
  if (!seat) return null
  const typeHead = String(card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
  if (!/\b(?:Instant|Sorcery)\b/i.test(typeHead)) return null
  const spell = getCardSpell?.(card)
  if (!spell?.cost?.mana || spell.cost?.noMana === true) return null

  const isYourMainPhase = turnState.activeSeatId === seatId
    && (turnState.step === 'precombatMain' || turnState.step === 'postcombatMain')
  if (!isYourMainPhase) return null

  const grantSources = (seat.battlefieldCards ?? []).filter((perm) =>
    cardHasRule?.(perm, 'grantsBeamMeUpFromGraveyard', seats, turnState) === true
    && !hasLostAllAbilities?.(perm, seats, turnState))
  if (grantSources.length === 0) return null

  // If the player controls only one granting source (Scotty), that source cannot be beamed up
  // to cast a spell via its own grant (CR 702.196b). With two Scottys, either can be beamed up
  // using the other's grant.
  const excludeCardIds = grantSources.length === 1 ? [grantSources[0].id] : []
  return {
    manaCost: { ...spell.cost.mana },
    excludeCardIds,
    granted: true,
  }
}
