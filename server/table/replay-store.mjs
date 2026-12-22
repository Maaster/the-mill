import { existsSync, readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { serializeSeatsForSave } from './seat-persistence.mjs'
import { buildNormalizedTurnState } from './turn-state-persistence.mjs'
import { writeFileAtomicSync } from '../util/atomic-file.mjs'

export const REPLAY_SCHEMA_VERSION = 1

const ZONE_KEYS = [
  'mainDeck',
  'sideboard',
  'handCards',
  'battlefieldCards',
  'graveyardCards',
  'exileCards',
]

// Dynamic per-card fields stripped from the static cardsById base definition
// so base entries stay small and mostly immutable across frames.
const DYNAMIC_CARD_KEYS = new Set([
  'tapped',
  'x',
  'y',
  'rotation',
  'plusOneCounters',
  'minusOneCounters',
  'damageMarked',
  'loreCounters',
  'loyaltyCounters',
  'defenseCounters',
  'counters',
  'summoningSick',
  'faceDown',
  'exerted',
  'attachedToCardId',
  'enteredTurnNumber',
  'chosenCreatureType',
  'monstrous',
  'renowned',
  'suspected',
  'saddled',
  'ringBearer',
])

const SEAT_SCALAR_KEYS = [
  'id',
  'occupied',
  'isAi',
  'playerName',
  'playerId',
  'lifeTotal',
  'isEliminated',
  'speed',
  'commanderDamage',
  'manaCounters',
  'commandCounters',
  'poisonCounters',
  'energyCounters',
  'experienceCounters',
  'radCounters',
  'ticketCounters',
  'acornCounters',
]

function shallowCloneJson(value) {
  if (value === undefined) return undefined
  return JSON.parse(JSON.stringify(value))
}

function valuesEqual(a, b) {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  return JSON.stringify(a) === JSON.stringify(b)
}

function splitStaticAndDynamicCard(card) {
  const staticPart = {}
  const dynamicPart = {}
  for (const key of Object.keys(card)) {
    const val = card[key]
    if (val === undefined) continue
    if (DYNAMIC_CARD_KEYS.has(key)) {
      dynamicPart[key] = val
    } else {
      staticPart[key] = val
    }
  }
  return { staticPart, dynamicPart }
}

function registerCardAndComputeOverride(cardsById, card) {
  if (!card || typeof card !== 'object' || typeof card.id !== 'string' || card.id.length === 0) {
    return null
  }
  const { staticPart, dynamicPart } = splitStaticAndDynamicCard(card)
  if (!Object.prototype.hasOwnProperty.call(cardsById, card.id)) {
    cardsById[card.id] = shallowCloneJson(staticPart)
    return Object.keys(dynamicPart).length > 0 ? shallowCloneJson(dynamicPart) : null
  }

  const base = cardsById[card.id]
  const override = {}
  for (const key of Object.keys(staticPart)) {
    if (!valuesEqual(base[key], staticPart[key])) {
      override[key] = shallowCloneJson(staticPart[key])
    }
  }
  for (const key of Object.keys(dynamicPart)) {
    override[key] = shallowCloneJson(dynamicPart[key])
  }
  return Object.keys(override).length > 0 ? override : null
}

function serializeReplaySeat(cardsById, seat) {
  const out = {}
  for (const key of SEAT_SCALAR_KEYS) {
    if (seat[key] !== undefined) {
      out[key] = shallowCloneJson(seat[key])
    }
  }
  out.occupied = seat.resumeToken !== null || seat.occupied === true
  out.zones = {}
  const cardOverrides = {}

  for (const zoneKey of ZONE_KEYS) {
    const list = Array.isArray(seat[zoneKey]) ? seat[zoneKey] : []
    const ids = []
    for (const card of list) {
      const override = registerCardAndComputeOverride(cardsById, card)
      if (!card || typeof card.id !== 'string' || card.id.length === 0) continue
      ids.push(card.id)
      if (override) cardOverrides[card.id] = override
    }
    out.zones[zoneKey] = ids
  }

  if (seat.commanderCard && typeof seat.commanderCard.id === 'string') {
    const override = registerCardAndComputeOverride(cardsById, seat.commanderCard)
    out.commanderId = seat.commanderCard.id
    if (override) cardOverrides[seat.commanderCard.id] = override
  } else {
    out.commanderId = null
  }

  if (seat.companionCard && typeof seat.companionCard.id === 'string') {
    const override = registerCardAndComputeOverride(cardsById, seat.companionCard)
    out.companionId = seat.companionCard.id
    if (override) cardOverrides[seat.companionCard.id] = override
  } else {
    out.companionId = null
  }

  if (Object.keys(cardOverrides).length > 0) {
    out.cardOverrides = cardOverrides
  }
  return out
}

function formatReplayLabel(turnState, seats, { isFinal = false } = {}) {
  const turn = Number.isSafeInteger(turnState?.turnNumber) ? turnState.turnNumber : 0
  if (isFinal || turnState?.gameOver === true) {
    const winner = seats.find((s) => s.id === turnState?.winnerSeatId)
    return winner?.playerName
      ? `Turn ${turn} · Final (${winner.playerName} won)`
      : `Turn ${turn} · Final`
  }
  const active = seats.find((s) => s.id === turnState?.activeSeatId)
  const seatLabel = active?.playerName || (active ? `Seat ${active.id}` : 'Table')
  return `Turn ${turn} · ${seatLabel}`
}

export function createReplayRecorder({ tableId = 'default' } = {}) {
  let cardsById = {}
  let frames = []
  let lastTurnKey = null

  function reset() {
    cardsById = {}
    frames = []
    lastTurnKey = null
  }

  function recordFrame({ seats, turnState, gameLog = [], label = null, force = false } = {}) {
    if (!Array.isArray(seats) || !turnState || typeof turnState !== 'object') return false
    const turnNumber = Number.isSafeInteger(turnState.turnNumber) ? turnState.turnNumber : 0
    const activeSeatId = Number.isSafeInteger(turnState.activeSeatId) ? turnState.activeSeatId : null
    const isFinal = turnState.gameOver === true
    const turnKey = isFinal ? `final:${turnNumber}` : `${turnNumber}:${activeSeatId ?? 'none'}`

    if (!force && turnKey === lastTurnKey) return false
    lastTurnKey = turnKey

    const savedSeats = serializeSeatsForSave(seats)
    const serializedSeats = savedSeats.map((seat) => serializeReplaySeat(cardsById, seat))
    const normalizedTurnState = shallowCloneJson(buildNormalizedTurnState(turnState))
    const frame = {
      index: frames.length,
      turnNumber,
      activeSeatId,
      step: typeof turnState.step === 'string' ? turnState.step : null,
      label: label || formatReplayLabel(turnState, seats, { isFinal }),
      timestamp: Date.now(),
      gameLogLength: Array.isArray(gameLog) ? gameLog.length : 0,
      seats: serializedSeats,
      turnState: normalizedTurnState,
    }
    frames.push(frame)
    return true
  }

  function toJSON() {
    return {
      schemaVersion: REPLAY_SCHEMA_VERSION,
      tableId,
      cardsById,
      frames,
    }
  }

  function saveGzippedSync(filePath) {
    if (!filePath || frames.length === 0) return null
    const json = JSON.stringify(toJSON())
    const compressed = gzipSync(Buffer.from(json, 'utf8'))
    writeFileAtomicSync(filePath, compressed)
    return {
      frameCount: frames.length,
      cardCount: Object.keys(cardsById).length,
      rawBytes: Buffer.byteLength(json, 'utf8'),
      gzipBytes: compressed.length,
    }
  }

  return {
    reset,
    recordFrame,
    toJSON,
    saveGzippedSync,
    get frameCount() { return frames.length },
    get cardCount() { return Object.keys(cardsById).length },
  }
}

export function loadReplayGzipped(filePath) {
  if (!filePath || !existsSync(filePath)) return null
  try {
    const compressed = readFileSync(filePath)
    const json = gunzipSync(compressed).toString('utf8')
    const parsed = JSON.parse(json)
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.frames)) return null
    return parsed
  } catch {
    return null
  }
}

export function getReplaySummary(replay) {
  if (!replay || !Array.isArray(replay.frames)) return null
  return {
    schemaVersion: replay.schemaVersion ?? REPLAY_SCHEMA_VERSION,
    tableId: replay.tableId ?? null,
    frameCount: replay.frames.length,
    cardCount: replay.cardsById ? Object.keys(replay.cardsById).length : 0,
    frames: replay.frames.map((frame, index) => ({
      index,
      turnNumber: frame.turnNumber ?? 0,
      activeSeatId: frame.activeSeatId ?? null,
      step: frame.step ?? null,
      label: frame.label ?? `Frame ${index + 1}`,
      timestamp: frame.timestamp ?? 0,
      gameLogLength: frame.gameLogLength ?? 0,
    })),
  }
}

function hydrateReplayCard(cardsById, cardId, overrides) {
  const base = cardsById?.[cardId]
  if (!base) return null
  const override = overrides?.[cardId]
  if (!override) return { ...base }
  return { ...base, ...override }
}

export function reconstructReplayFrame(replay, index) {
  if (!replay || !Array.isArray(replay.frames)) return null
  if (!Number.isSafeInteger(index) || index < 0 || index >= replay.frames.length) return null
  const frame = replay.frames[index]
  const cardsById = replay.cardsById ?? {}

  const seats = (frame.seats ?? []).map((seat) => {
    const overrides = seat.cardOverrides ?? {}
    const rebuilt = {
      id: seat.id,
      occupied: seat.occupied === true,
      isAi: seat.isAi === true,
      playerName: seat.playerName ?? `Player ${seat.id}`,
      playerId: seat.playerId ?? null,
      ownerSocketId: null,
      resumeToken: seat.occupied === true ? 'replay' : null,
      lifeTotal: seat.lifeTotal ?? 40,
      isEliminated: seat.isEliminated === true,
      speed: seat.speed ?? 0,
      commanderDamage: seat.commanderDamage ?? {},
      manaCounters: seat.manaCounters ?? {},
      commandCounters: seat.commandCounters ?? { commander: 0, partner: 0 },
      poisonCounters: seat.poisonCounters ?? 0,
      energyCounters: seat.energyCounters ?? 0,
      experienceCounters: seat.experienceCounters ?? 0,
      radCounters: seat.radCounters ?? 0,
      ticketCounters: seat.ticketCounters ?? 0,
      acornCounters: seat.acornCounters ?? 0,
      commanderCard: seat.commanderId ? hydrateReplayCard(cardsById, seat.commanderId, overrides) : null,
      companionCard: seat.companionId ? hydrateReplayCard(cardsById, seat.companionId, overrides) : null,
    }
    for (const zoneKey of ZONE_KEYS) {
      const ids = Array.isArray(seat.zones?.[zoneKey]) ? seat.zones[zoneKey] : []
      rebuilt[zoneKey] = ids
        .map((id) => hydrateReplayCard(cardsById, id, overrides))
        .filter(Boolean)
    }
    return rebuilt
  })

  return {
    index,
    turnNumber: frame.turnNumber ?? 0,
    activeSeatId: frame.activeSeatId ?? null,
    step: frame.step ?? null,
    label: frame.label ?? `Frame ${index + 1}`,
    timestamp: frame.timestamp ?? 0,
    gameLogLength: frame.gameLogLength ?? 0,
    seats,
    turnState: frame.turnState ? { ...frame.turnState } : {},
  }
}
