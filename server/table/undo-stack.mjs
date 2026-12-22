// Bounded in-memory undo stack for reverting the last player-initiated action.
// Uses symbol-aware deep cloning so runtime Symbol-keyed buckets on turnState
// (e.g. combat restrictions, layer histories) are preserved faithfully.

export const DEFAULT_MAX_UNDO_DEPTH = 20

const LIVE_SEAT_KEYS = [
  'ownerSocketId',
  'resumeToken',
  'playerName',
  'playerId',
  'isAi',
  'autoPassEnabled',
]

export function cloneWithSymbols(value, seen = new WeakMap()) {
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return seen.get(value)
  if (value instanceof Date) return new Date(value.getTime())
  if (value instanceof RegExp) return new RegExp(value.source, value.flags)
  if (Array.isArray(value)) {
    const copy = []
    seen.set(value, copy)
    for (let i = 0; i < value.length; i += 1) {
      copy[i] = cloneWithSymbols(value[i], seen)
    }
    for (const sym of Object.getOwnPropertySymbols(value)) {
      copy[sym] = cloneWithSymbols(value[sym], seen)
    }
    return copy
  }
  if (value instanceof Map) {
    const copy = new Map()
    seen.set(value, copy)
    for (const [k, v] of value.entries()) {
      copy.set(cloneWithSymbols(k, seen), cloneWithSymbols(v, seen))
    }
    return copy
  }
  if (value instanceof Set) {
    const copy = new Set()
    seen.set(value, copy)
    for (const v of value.values()) {
      copy.add(cloneWithSymbols(v, seen))
    }
    return copy
  }
  const copy = {}
  seen.set(value, copy)
  for (const key of Object.keys(value)) {
    copy[key] = cloneWithSymbols(value[key], seen)
  }
  for (const sym of Object.getOwnPropertySymbols(value)) {
    copy[sym] = cloneWithSymbols(value[sym], seen)
  }
  return copy
}

export function createUndoStack({ maxDepth = DEFAULT_MAX_UNDO_DEPTH } = {}) {
  const stack = []

  function capture(seatId, actionLabel, { seats, turnState, gameLog }) {
    if (!Number.isSafeInteger(seatId)) return null
    if (!turnState || turnState.gameOver === true) return null
    const label = typeof actionLabel === 'string' && actionLabel.trim().length > 0
      ? actionLabel.trim().slice(0, 80)
      : 'action'
    return {
      seatId,
      actionLabel: label,
      seats: cloneWithSymbols(seats),
      turnState: cloneWithSymbols(turnState),
      gameLog: Array.isArray(gameLog) ? gameLog.map((entry) => ({ ...entry })) : [],
    }
  }

  function push(snapshot) {
    if (!snapshot) return false
    stack.push(snapshot)
    while (stack.length > maxDepth) {
      stack.shift()
    }
    return true
  }

  function clear() {
    stack.length = 0
  }

  function getState() {
    const top = stack.at(-1)
    if (!top) {
      return {
        available: false,
        seatId: null,
        actionLabel: null,
      }
    }
    return {
      available: true,
      seatId: top.seatId,
      actionLabel: top.actionLabel,
    }
  }

  function canUndoForSeat(seatId) {
    const top = stack.at(-1)
    return Boolean(top) && Number.isSafeInteger(seatId) && top.seatId === seatId
  }

  function popForSeat(seatId) {
    const top = stack.at(-1)
    if (!top) {
      return { ok: false, error: 'Nothing to undo.' }
    }
    if (!Number.isSafeInteger(seatId) || top.seatId !== seatId) {
      return { ok: false, error: 'Only the player who took the last action can undo it.' }
    }
    stack.pop()
    return { ok: true, snapshot: top }
  }

  function restoreSeatsInPlace(seats, snapshotSeats) {
    if (!Array.isArray(seats) || !Array.isArray(snapshotSeats)) return
    for (let i = 0; i < seats.length; i += 1) {
      const current = seats[i]
      const restored = snapshotSeats[i]
      if (!current || !restored) continue
      const preserved = {}
      for (const key of LIVE_SEAT_KEYS) {
        if (Object.prototype.hasOwnProperty.call(current, key)) {
          preserved[key] = current[key]
        }
      }
      const next = cloneWithSymbols(restored)
      for (const key of Object.keys(current)) delete current[key]
      for (const sym of Object.getOwnPropertySymbols(current)) delete current[sym]
      Object.assign(current, next, preserved)
      for (const sym of Object.getOwnPropertySymbols(next)) {
        current[sym] = next[sym]
      }
    }
  }

  return {
    capture,
    push,
    clear,
    getState,
    canUndoForSeat,
    popForSeat,
    restoreSeatsInPlace,
    get depth() { return stack.length },
  }
}
