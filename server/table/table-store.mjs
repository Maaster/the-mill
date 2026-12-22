import { readFileSync } from 'node:fs'
import { sanitizeRulesRuntimeState } from '../rules-engine.mjs'
import { writeFileAtomicSync } from '../util/atomic-file.mjs'
import { hydrateSavedSeats, serializeSeatsForSave } from './seat-persistence.mjs'
import {
  buildNormalizedTurnState,
  hydrateSavedTurnState,
  serializeTurnStateForSave,
} from './turn-state-persistence.mjs'

export { buildNormalizedTurnState }

const TABLE_STATE_SCHEMA_VERSION = 2

function readSavedTable(filePath) {
  if (!filePath) return null
  try {
    const savedTable = JSON.parse(readFileSync(filePath, 'utf8'))
    if (Array.isArray(savedTable)) return { seats: savedTable, turnState: null, gameLog: [] }
    if (Array.isArray(savedTable?.seats)) return savedTable
  } catch {
    return null
  }
  return null
}

function sanitizeGameLogEntries(entries) {
  if (!Array.isArray(entries)) return []
  const sanitized = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    if (typeof entry.message !== 'string' || entry.message.length === 0) continue
    sanitized.push({
      id: typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : `log-${sanitized.length + 1}`,
      message: entry.message.slice(0, 2000),
      kind: entry.kind === 'life' ? 'life' : 'card',
      timestamp: Number.isFinite(entry.timestamp) ? entry.timestamp : Date.now(),
      turnNumber: Number.isSafeInteger(entry.turnNumber) && entry.turnNumber >= 0 ? entry.turnNumber : 0,
    })
  }
  return sanitized
}

export function loadTableSnapshot(filePath, defaultSeats, { beforeTurnStateHydrate = null } = {}) {
  const savedTable = readSavedTable(filePath)
  const seats = savedTable ? hydrateSavedSeats(savedTable.seats, defaultSeats) : defaultSeats
  if (typeof beforeTurnStateHydrate === 'function') {
    beforeTurnStateHydrate(seats)
  }
  const turnState = hydrateSavedTurnState(savedTable?.turnState ?? null, seats)
  const gameLog = savedTable ? sanitizeGameLogEntries(savedTable.gameLog) : []
  return { seats, turnState, gameLog }
}

export function loadTableState(filePath, defaultSeats) {
  const savedTable = readSavedTable(filePath)
  if (!savedTable) return defaultSeats
  return hydrateSavedSeats(savedTable.seats, defaultSeats)
}

export function loadTurnState(filePath, seats) {
  const savedTurnState = readSavedTable(filePath)?.turnState
  return hydrateSavedTurnState(savedTurnState, seats)
}

export function loadGameLog(filePath) {
  const savedLog = readSavedTable(filePath)?.gameLog
  return sanitizeGameLogEntries(savedLog)
}

export function saveTableState(
  filePath,
  seats,
  turnState = buildNormalizedTurnState({
    creaturesEnteredThisTurnBySeatId: {},
    ...sanitizeRulesRuntimeState(null),
  }),
  gameLog = [],
) {
  const savedSeats = serializeSeatsForSave(seats)
  const savedTurnState = serializeTurnStateForSave(turnState)
  const savedLog = sanitizeGameLogEntries(gameLog)
  writeFileAtomicSync(filePath, JSON.stringify({
    schemaVersion: TABLE_STATE_SCHEMA_VERSION,
    seats: savedSeats,
    turnState: savedTurnState,
    gameLog: savedLog,
  }))
}
