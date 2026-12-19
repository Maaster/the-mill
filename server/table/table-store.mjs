import { readFileSync } from 'node:fs'
import { sanitizeRulesRuntimeState } from '../rules-engine.mjs'
import { writeFileAtomicSync } from '../util/atomic-file.mjs'
import { hydrateSavedSeats, serializeSeatsForSave } from './seat-persistence.mjs'
import { buildNormalizedTurnState, hydrateSavedTurnState } from './turn-state-persistence.mjs'

export { buildNormalizedTurnState }

function readSavedTable(filePath) {
  try {
    const savedTable = JSON.parse(readFileSync(filePath, 'utf8'))
    if (Array.isArray(savedTable)) return { seats: savedTable, turnState: null }
    if (Array.isArray(savedTable?.seats)) return savedTable
  } catch {
    return null
  }
  return null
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

export function saveTableState(filePath, seats, turnState = buildNormalizedTurnState({
  creaturesEnteredThisTurnBySeatId: {},
  ...sanitizeRulesRuntimeState(null),
})) {
  const savedSeats = serializeSeatsForSave(seats)
  writeFileAtomicSync(filePath, JSON.stringify({ seats: savedSeats, turnState }))
}
