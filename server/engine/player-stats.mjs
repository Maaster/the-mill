// Per-game player statistics accumulator stored under an enumerable Symbol on
// `turnState` so `{ ...turnState }` preserves it across turn/step transitions
// while serialized turnState snapshots remain untouched.

import {
  getDamageDealtBySeatThisGame,
  getDamageEventsThisTurn,
  getDamageReceivedBySeatThisGame,
} from './damage-history.mjs'

const PLAYER_GAME_STATS = Symbol.for('mtg.playerGameStats')
const RECORDED_STAT_EVENTS = new WeakSet()

function createEmptySeatStats() {
  return {
    damageDealt: 0,
    damageReceived: 0,
    creaturesDestroyed: 0,
    boardwipesPlayed: 0,
    lifeGained: 0,
    lifeLost: 0,
    cardsMilledSelf: 0,
    cardsMilledOpponents: 0,
    spellsCountered: 0,
    spellsHadCountered: 0,
  }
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

export function recordDamagePlayerStats(turnState, { sourceControllerSeatId, targetSeatId, amount } = {}) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return
  if (Number.isSafeInteger(sourceControllerSeatId)) {
    incrementPlayerGameStat(turnState, sourceControllerSeatId, 'damageDealt', amount)
  }
  if (Number.isSafeInteger(targetSeatId)) {
    incrementPlayerGameStat(turnState, targetSeatId, 'damageReceived', amount)
  }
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

    if ((event.type === 'creature-died' || event.type === 'creature-exiled' || (event.type === 'permanent-destroyed' && isCreatureEvent(event)))
      && event.wasSacrificed !== true) {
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
  const damageDealtBySeat = getDamageDealtBySeatThisGame(turnState)
  for (const [seatIdKey, amount] of Object.entries(damageDealtBySeat)) {
    const seatId = Number(seatIdKey)
    if (!Number.isSafeInteger(seatId) || amount <= 0) continue
    bySeatId[seatId] ??= createEmptySeatStats()
    bySeatId[seatId].damageDealt += amount
  }
  const damageReceivedBySeat = getDamageReceivedBySeatThisGame(turnState)
  for (const [seatIdKey, amount] of Object.entries(damageReceivedBySeat)) {
    const seatId = Number(seatIdKey)
    if (!Number.isSafeInteger(seatId) || amount <= 0) continue
    bySeatId[seatId] ??= createEmptySeatStats()
    bySeatId[seatId].damageReceived += amount
  }
  const eliminationOrder = Array.isArray(raw?.eliminationOrder)
    ? raw.eliminationOrder.map((wave) => [...wave])
    : []
  return { bySeatId, eliminationOrder }
}
