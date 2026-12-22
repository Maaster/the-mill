// Per-game player statistics accumulator stored under an enumerable Symbol on
// `turnState` so `{ ...turnState }` preserves it across turn/step transitions
// while serialized turnState snapshots remain untouched.

import { PLAYER_STAT_DEFINITIONS } from '../../shared/player-stat-definitions.ts'
import {
  getCombatDamageDealtBySeatThisGame,
  getDamageDealtBySeatThisGame,
  getDamageEventsThisTurn,
  getDamageReceivedBySeatThisGame,
} from './damage-history.mjs'
import { isSacrificeEvent } from './trigger-events.mjs'

const PLAYER_GAME_STATS = Symbol.for('mtg.playerGameStats')
const RECORDED_STAT_EVENTS = new WeakSet()

function createEmptySeatStats() {
  const stats = {}
  for (const def of PLAYER_STAT_DEFINITIONS) {
    stats[def.gameKey] = 0
  }
  return stats
}

function getOrCreateGameStats(turnState) {
  if (!turnState || !Object.isExtensible(turnState)) return null
  if (!turnState[PLAYER_GAME_STATS]) {
    turnState[PLAYER_GAME_STATS] = {
      bySeatId: {},
      eliminationOrder: [],
    }
  }
  return turnState[PLAYER_GAME_STATS]
}

function getOrCreateSeatStats(turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return null
  const gameStats = getOrCreateGameStats(turnState)
  if (!gameStats) return null
  if (!gameStats.bySeatId[seatId]) {
    gameStats.bySeatId[seatId] = createEmptySeatStats()
  }
  return gameStats.bySeatId[seatId]
}

export function incrementPlayerGameStat(turnState, seatId, field, amount = 1) {
  if (!Number.isSafeInteger(seatId) || !Number.isSafeInteger(amount) || amount <= 0) return
  const seatStats = getOrCreateSeatStats(turnState, seatId)
  if (!seatStats || !(field in seatStats)) return
  seatStats[field] += amount
}

export function recordEliminationWave(turnState, eliminatedSeatIds) {
  if (!Array.isArray(eliminatedSeatIds) || eliminatedSeatIds.length === 0) return
  const gameStats = getOrCreateGameStats(turnState)
  if (!gameStats) return
  const alreadyRecorded = new Set(gameStats.eliminationOrder.flat())
  const freshWave = [...new Set(
    eliminatedSeatIds.filter((seatId) => Number.isSafeInteger(seatId) && !alreadyRecorded.has(seatId)),
  )]
  if (freshWave.length > 0) {
    gameStats.eliminationOrder.push(freshWave)
  }
}

function isCreatureEvent(event) {
  if (!event || typeof event !== 'object') return false
  if (event.type === 'creature-died' || event.type === 'creature-exiled') return true
  if (event.isCreature === true) return true
  const typeLine = String(event.typeLine ?? event.cardSnapshot?.type_line ?? '')
  return /\bCreature\b/i.test(typeLine)
}

function isCreatureRemovalEvent(event) {
  if (!event || typeof event !== 'object') return false
  if (event.type === 'creature-died' || event.type === 'creature-exiled') return true
  if (
    (event.type === 'permanent-destroyed'
      || event.type === 'permanent-exiled'
      || event.type === 'permanent-left-battlefield'
      || event.type === 'permanent-returned-to-hand'
      || event.type === 'permanent-sacrificed')
    && isCreatureEvent(event)
  ) {
    return true
  }
  return false
}

function resolveCreatureDestroyerSeatIds(turnState, event, resolvingSeatId = null) {
  if (Number.isSafeInteger(event.causeControllerSeatId)) {
    return [event.causeControllerSeatId]
  }
  if (typeof event.cardId === 'string') {
    const damageEvents = getDamageEventsThisTurn(turnState)
    const damagers = new Set()
    for (const dmg of damageEvents) {
      if (dmg.targetCardId === event.cardId && Number.isSafeInteger(dmg.sourceControllerSeatId)) {
        damagers.add(dmg.sourceControllerSeatId)
      }
    }
    if (damagers.size > 0) return [...damagers]
  }
  if (Number.isSafeInteger(resolvingSeatId)) {
    return [resolvingSeatId]
  }
  return []
}

function getMilledCardCount(event) {
  if (Array.isArray(event.cardIds)) return event.cardIds.length
  if (Array.isArray(event.milledCardIds)) return event.milledCardIds.length
  if (Number.isSafeInteger(event.amount) && event.amount > 0) return event.amount
  if (Number.isSafeInteger(event.count) && event.count > 0) return event.count
  return 0
}

export function recordPlayerStatEvents(seats, turnState, events, options = {}) {
  if (!turnState || !Array.isArray(events) || events.length === 0) return
  const resolvingSeatId = Number.isSafeInteger(options.resolvingSeatId) ? options.resolvingSeatId : null

  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    if (RECORDED_STAT_EVENTS.has(event)) continue
    RECORDED_STAT_EVENTS.add(event)

    if (event.type === 'life-changed' && Number.isSafeInteger(event.seatId) && Number.isSafeInteger(event.delta)) {
      if (event.delta > 0) {
        incrementPlayerGameStat(turnState, event.seatId, 'lifeGained', event.delta)
      } else if (event.delta < 0) {
        incrementPlayerGameStat(turnState, event.seatId, 'lifeLost', -event.delta)
      }
      continue
    }

    if (event.type === 'cards-milled' && Number.isSafeInteger(event.seatId)) {
      const count = getMilledCardCount(event)
      if (count <= 0) continue
      const actorSeatId = Number.isSafeInteger(event.milledBySeatId)
        ? event.milledBySeatId
        : (resolvingSeatId ?? event.seatId)
      if (actorSeatId === event.seatId) {
        incrementPlayerGameStat(turnState, actorSeatId, 'cardsMilledSelf', count)
      } else {
        incrementPlayerGameStat(turnState, actorSeatId, 'cardsMilledOpponents', count)
      }
      continue
    }

    if (event.type === 'spell-countered') {
      const counteredBySeatId = Number.isSafeInteger(event.counteredBySeatId)
        ? event.counteredBySeatId
        : resolvingSeatId
      const controllerSeatId = Number.isSafeInteger(event.controllerSeatId)
        ? event.controllerSeatId
        : (Number.isSafeInteger(event.seatId) ? event.seatId : null)
      if (Number.isSafeInteger(counteredBySeatId)) {
        incrementPlayerGameStat(turnState, counteredBySeatId, 'spellsCountered', 1)
      }
      if (Number.isSafeInteger(controllerSeatId)) {
        incrementPlayerGameStat(turnState, controllerSeatId, 'spellsHadCountered', 1)
      }
      continue
    }

    if (event.type === 'spell-cast' && Number.isSafeInteger(event.seatId)) {
      incrementPlayerGameStat(turnState, event.seatId, 'spellsCast', 1)
      const origin = event.castOriginZone ?? event.sourceZone
      if (origin === 'command' || event.isCommander === true) {
        incrementPlayerGameStat(turnState, event.seatId, 'commanderCasts', 1)
      }
      continue
    }

    if (event.type === 'land-played' && Number.isSafeInteger(event.seatId)) {
      incrementPlayerGameStat(turnState, event.seatId, 'landsPlayed', 1)
      continue
    }

    if (event.type === 'card-drawn' && Number.isSafeInteger(event.seatId)) {
      incrementPlayerGameStat(turnState, event.seatId, 'cardsDrawn', 1)
      continue
    }

    if (event.type === 'card-discarded' && Number.isSafeInteger(event.seatId)) {
      incrementPlayerGameStat(turnState, event.seatId, 'cardsDiscarded', 1)
      continue
    }

    if (event.type === 'library-searched' && Number.isSafeInteger(event.seatId)) {
      incrementPlayerGameStat(turnState, event.seatId, 'librariesSearched', 1)
      continue
    }

    if (event.type === 'creature-attacks' && Number.isSafeInteger(event.seatId)) {
      incrementPlayerGameStat(turnState, event.seatId, 'attacksDeclared', 1)
      continue
    }

    if (event.type === 'permanent-entered' && typeof event.cardId === 'string' && event.wasCast !== true) {
      let isToken = event.isToken === true
      let seatId = Number.isSafeInteger(event.seatId) ? event.seatId : null
      if (!isToken && Array.isArray(seats)) {
        const holder = seats.find((seat) => (seat.battlefieldCards ?? []).some((card) => card.id === event.cardId))
        const card = holder?.battlefieldCards?.find((entry) => entry.id === event.cardId)
        if (card?.isToken === true) {
          isToken = true
          seatId ??= holder.id
        }
      }
      if (isToken && Number.isSafeInteger(seatId)) {
        incrementPlayerGameStat(turnState, seatId, 'tokensCreated', 1)
      }
      continue
    }

    if (isSacrificeEvent(event) || event.wasSacrificed === true) {
      const seatId = Number.isSafeInteger(event.controllerSeatId)
        ? event.controllerSeatId
        : (Number.isSafeInteger(event.seatId) ? event.seatId : null)
      if (Number.isSafeInteger(seatId)) {
        incrementPlayerGameStat(turnState, seatId, 'permanentsSacrificed', 1)
      }
      continue
    }

    if (event.type === 'creature-died' || event.type === 'creature-exiled'
      || (event.type === 'permanent-destroyed' && isCreatureEvent(event))) {
      const destroyers = resolveCreatureDestroyerSeatIds(turnState, event, resolvingSeatId)
      for (const seatId of destroyers) {
        incrementPlayerGameStat(turnState, seatId, 'creaturesDestroyed', 1)
      }
    }
  }
}

export function recordStackResolutionStats(seats, turnState, stackObject, events) {
  if (!turnState || !stackObject || !Array.isArray(events) || events.length === 0) return
  const controllerSeatId = Number.isSafeInteger(stackObject.controllerSeatId)
    ? stackObject.controllerSeatId
    : null

  recordPlayerStatEvents(seats, turnState, events, { resolvingSeatId: controllerSeatId })

  if (!Number.isSafeInteger(controllerSeatId)) return

  // Detect boardwipe: a single resolving spell/ability (plus its immediate SBA
  // pass) removes 3+ distinct creatures, OR an untargeted spell removes 2+
  // distinct creatures involving at least one opponent or multiple seats.
  const removedCreatureIds = new Set()
  const affectedSeatIds = new Set()
  let removedOpponentCreature = false
  let fallbackIndex = 0
  for (const event of events) {
    if (!isCreatureRemovalEvent(event)) continue
    const key = typeof event.cardId === 'string' && event.cardId
      ? event.cardId
      : `anon-${fallbackIndex++}`
    removedCreatureIds.add(key)
    if (Number.isSafeInteger(event.seatId)) {
      affectedSeatIds.add(event.seatId)
      if (event.seatId !== controllerSeatId) removedOpponentCreature = true
    }
  }

  const count = removedCreatureIds.size
  const isUntargetedSpell = stackObject.kind === 'spell'
    && (!Array.isArray(stackObject.targets) || stackObject.targets.length === 0)
  if (count >= 3 || (isUntargetedSpell && count >= 2 && (removedOpponentCreature || affectedSeatIds.size >= 2))) {
    incrementPlayerGameStat(turnState, controllerSeatId, 'boardwipesPlayed', 1)
  }
}

export function getPlayerGameStats(turnState) {
  const raw = turnState?.[PLAYER_GAME_STATS]
  const bySeatId = {}
  if (raw?.bySeatId && typeof raw.bySeatId === 'object') {
    for (const [seatIdKey, stats] of Object.entries(raw.bySeatId)) {
      const seatId = Number(seatIdKey)
      if (!Number.isSafeInteger(seatId) || !stats || typeof stats !== 'object') continue
      bySeatId[seatId] = { ...createEmptySeatStats(), ...stats }
    }
  }
  const damageMaps = [
    ['damageDealt', getDamageDealtBySeatThisGame(turnState)],
    ['combatDamageDealt', getCombatDamageDealtBySeatThisGame(turnState)],
    ['damageReceived', getDamageReceivedBySeatThisGame(turnState)],
  ]
  for (const [field, map] of damageMaps) {
    for (const [seatIdKey, amount] of Object.entries(map)) {
      const seatId = Number(seatIdKey)
      if (!Number.isSafeInteger(seatId) || amount <= 0) continue
      bySeatId[seatId] ??= createEmptySeatStats()
      bySeatId[seatId][field] += amount
    }
  }
  const eliminationOrder = Array.isArray(raw?.eliminationOrder)
    ? raw.eliminationOrder.map((wave) => [...wave])
    : []
  return { bySeatId, eliminationOrder }
}

const DERIVED_DAMAGE_STAT_KEYS = new Set(['damageDealt', 'combatDamageDealt', 'damageReceived'])

export function serializePlayerGameStats(turnState) {
  const raw = turnState?.[PLAYER_GAME_STATS]
  if (!raw || typeof raw !== 'object') return null
  const bySeatId = {}
  let hasAny = false
  if (raw.bySeatId && typeof raw.bySeatId === 'object') {
    for (const [seatIdKey, stats] of Object.entries(raw.bySeatId)) {
      const seatId = Number(seatIdKey)
      if (!Number.isSafeInteger(seatId) || !stats || typeof stats !== 'object') continue
      const clean = {}
      let seatHasNonZero = false
      for (const def of PLAYER_STAT_DEFINITIONS) {
        if (DERIVED_DAMAGE_STAT_KEYS.has(def.gameKey)) continue
        const val = Number.isSafeInteger(stats[def.gameKey]) && stats[def.gameKey] > 0
          ? stats[def.gameKey]
          : 0
        if (val > 0) {
          clean[def.gameKey] = val
          seatHasNonZero = true
        }
      }
      if (seatHasNonZero) {
        bySeatId[seatId] = clean
        hasAny = true
      }
    }
  }
  const eliminationOrder = Array.isArray(raw.eliminationOrder)
    ? raw.eliminationOrder
      .filter((wave) => Array.isArray(wave))
      .map((wave) => [...new Set(wave.filter((id) => Number.isSafeInteger(id)))])
      .filter((wave) => wave.length > 0)
    : []
  if (eliminationOrder.length > 0) hasAny = true
  if (!hasAny) return null
  return { bySeatId, eliminationOrder }
}

export function hydratePlayerGameStats(turnState, savedStats, seats = null) {
  if (!turnState || !Object.isExtensible(turnState) || !savedStats || typeof savedStats !== 'object') return
  const validSeatIds = Array.isArray(seats) && seats.length > 0
    ? new Set(seats.map((s) => s?.id).filter(Number.isSafeInteger))
    : null
  const isValidSeat = (id) => Number.isSafeInteger(id) && (!validSeatIds || validSeatIds.has(id))

  const bySeatId = {}
  let hasAny = false
  if (savedStats.bySeatId && typeof savedStats.bySeatId === 'object' && !Array.isArray(savedStats.bySeatId)) {
    for (const [seatIdKey, rawSeat] of Object.entries(savedStats.bySeatId)) {
      const seatId = Number(seatIdKey)
      if (!isValidSeat(seatId) || !rawSeat || typeof rawSeat !== 'object') continue
      const hydrated = createEmptySeatStats()
      for (const def of PLAYER_STAT_DEFINITIONS) {
        if (DERIVED_DAMAGE_STAT_KEYS.has(def.gameKey)) continue
        const val = rawSeat[def.gameKey]
        if (Number.isSafeInteger(val) && val > 0) {
          hydrated[def.gameKey] = Math.min(100_000_000, val)
          hasAny = true
        }
      }
      bySeatId[seatId] = hydrated
    }
  }

  const seenEliminated = new Set()
  const eliminationOrder = []
  if (Array.isArray(savedStats.eliminationOrder)) {
    for (const wave of savedStats.eliminationOrder.slice(0, 32)) {
      if (!Array.isArray(wave)) continue
      const cleanWave = []
      for (const id of wave) {
        if (isValidSeat(id) && !seenEliminated.has(id)) {
          seenEliminated.add(id)
          cleanWave.push(id)
        }
      }
      if (cleanWave.length > 0) {
        eliminationOrder.push(cleanWave)
        hasAny = true
      }
    }
  }

  if (hasAny) {
    turnState[PLAYER_GAME_STATS] = { bySeatId, eliminationOrder }
  }
}
