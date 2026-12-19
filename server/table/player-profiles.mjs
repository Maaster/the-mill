import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { writeFileAtomicSync } from '../util/atomic-file.mjs'

export const MAX_PLAYER_NAME_LENGTH = 40

export function normalizePlayerName(value) {
  if (typeof value !== 'string') return null
  const collapsed = value.trim().replace(/\s+/g, ' ')
  if (!collapsed) return null
  return collapsed.slice(0, MAX_PLAYER_NAME_LENGTH)
}

export function isDefaultSeatName(name, seatId = null) {
  if (typeof name !== 'string') return true
  const trimmed = name.trim()
  if (!trimmed) return true
  if (Number.isSafeInteger(seatId) && trimmed.toLowerCase() === `player ${seatId}`) return true
  return /^player\s+\d+$/i.test(trimmed)
}

function nonNegativeInt(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function sanitizePlacements(rawPlacements) {
  const out = {}
  if (!rawPlacements || typeof rawPlacements !== 'object' || Array.isArray(rawPlacements)) {
    return out
  }
  for (const [placeKey, count] of Object.entries(rawPlacements)) {
    const place = Number(placeKey)
    if (!Number.isSafeInteger(place) || place < 1 || place > 32) continue
    if (!Number.isSafeInteger(count) || count <= 0) continue
    out[String(place)] = count
  }
  return out
}

export function createEmptyPlayerStats() {
  return {
    gamesPlayed: 0,
    gamesWon: 0,
    draws: 0,
    placements: {},
    totalDamageDealt: 0,
    totalDamageReceived: 0,
    creaturesDestroyed: 0,
    boardwipesPlayed: 0,
    totalLifeGained: 0,
    totalLifeLost: 0,
    cardsMilledSelf: 0,
    cardsMilledOpponents: 0,
    spellsCountered: 0,
    spellsHadCountered: 0,
  }
}

export function sanitizeStats(rawStats) {
  const gamesPlayed = nonNegativeInt(rawStats?.gamesPlayed)
  const gamesWonRaw = nonNegativeInt(rawStats?.gamesWon)
  const gamesWon = Math.min(gamesWonRaw, Math.max(gamesPlayed, gamesWonRaw))
  return {
    gamesPlayed,
    gamesWon,
    draws: nonNegativeInt(rawStats?.draws),
    placements: sanitizePlacements(rawStats?.placements),
    totalDamageDealt: nonNegativeInt(rawStats?.totalDamageDealt),
    totalDamageReceived: nonNegativeInt(rawStats?.totalDamageReceived),
    creaturesDestroyed: nonNegativeInt(rawStats?.creaturesDestroyed),
    boardwipesPlayed: nonNegativeInt(rawStats?.boardwipesPlayed),
    totalLifeGained: nonNegativeInt(rawStats?.totalLifeGained),
    totalLifeLost: nonNegativeInt(rawStats?.totalLifeLost),
    cardsMilledSelf: nonNegativeInt(rawStats?.cardsMilledSelf),
    cardsMilledOpponents: nonNegativeInt(rawStats?.cardsMilledOpponents),
    spellsCountered: nonNegativeInt(rawStats?.spellsCountered),
    spellsHadCountered: nonNegativeInt(rawStats?.spellsHadCountered),
  }
}

function sanitizeProfile(raw) {
  if (!raw || typeof raw !== 'object') return null
  const name = normalizePlayerName(raw.name)
  if (!name) return null
  const id = typeof raw.id === 'string' && raw.id.length > 0 && raw.id.length <= 64
    ? raw.id
    : randomUUID()
  const now = new Date().toISOString()
  const createdAt = typeof raw.createdAt === 'string' && raw.createdAt.length > 0 ? raw.createdAt : now
  const lastSeenAt = typeof raw.lastSeenAt === 'string' && raw.lastSeenAt.length > 0 ? raw.lastSeenAt : createdAt
  return {
    id,
    name,
    createdAt,
    lastSeenAt,
    stats: sanitizeStats(raw.stats),
  }
}

export function loadPlayerProfiles(filePath) {
  if (!filePath) return []
  try {
    if (!existsSync(filePath)) return []
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.players)
        ? parsed.players
        : []
    const seenKeys = new Set()
    const profiles = []
    for (const entry of rawList) {
      const clean = sanitizeProfile(entry)
      if (!clean) continue
      const key = clean.name.toLowerCase()
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      profiles.push(clean)
    }
    return profiles
  } catch {
    return []
  }
}

export function savePlayerProfiles(filePath, profiles) {
  if (!filePath) return
  writeFileAtomicSync(filePath, JSON.stringify({ players: profiles }, null, 2))
}

export function upsertPlayerProfile(filePath, profiles, rawName, options = {}) {
  const name = normalizePlayerName(rawName)
  if (!name) return null
  const persist = options.persist !== false
  const now = options.now ?? new Date().toISOString()
  const key = name.toLowerCase()

  const existing = profiles.find((profile) => profile.name.toLowerCase() === key)
  if (existing) {
    existing.name = name
    existing.lastSeenAt = now
    existing.stats = sanitizeStats(existing.stats)
    if (persist && filePath) savePlayerProfiles(filePath, profiles)
    return existing
  }

  const created = {
    id: randomUUID(),
    name,
    createdAt: now,
    lastSeenAt: now,
    stats: createEmptyPlayerStats(),
  }
  profiles.push(created)
  if (persist && filePath) savePlayerProfiles(filePath, profiles)
  return created
}

export function computeSeatPlacements({ seats = [], winnerSeatId = null, eliminationOrder = [] } = {}) {
  const participatingSeatIds = seats
    .filter((seat) => seat && seat.resumeToken && Number.isSafeInteger(seat.id))
    .map((seat) => seat.id)
  const participatingSet = new Set(participatingSeatIds)
  const placementBySeatId = new Map()
  const drawSeatIds = new Set()

  const hasValidWinner = Number.isSafeInteger(winnerSeatId) && participatingSet.has(winnerSeatId)
  let playersAhead = 0

  if (hasValidWinner) {
    placementBySeatId.set(winnerSeatId, 1)
    playersAhead = 1
  }

  const waves = Array.isArray(eliminationOrder) ? eliminationOrder : []
  for (let i = waves.length - 1; i >= 0; i -= 1) {
    const wave = Array.isArray(waves[i]) ? waves[i] : []
    const waveSeats = [...new Set(wave.filter((id) => participatingSet.has(id) && !placementBySeatId.has(id)))]
    if (waveSeats.length === 0) continue
    if (!hasValidWinner && playersAhead === 0) {
      // The final remaining players were all eliminated simultaneously (draw).
      for (const seatId of waveSeats) drawSeatIds.add(seatId)
      playersAhead += waveSeats.length
    } else {
      const place = playersAhead + 1
      for (const seatId of waveSeats) placementBySeatId.set(seatId, place)
      playersAhead += waveSeats.length
    }
  }

  // Any remaining participating seats not in eliminationOrder (e.g. non-eliminated
  // draw or simplified test state without SBA elimination waves).
  const unassigned = participatingSeatIds.filter((id) => !placementBySeatId.has(id) && !drawSeatIds.has(id))
  if (unassigned.length > 0) {
    if (!hasValidWinner) {
      for (const seatId of unassigned) drawSeatIds.add(seatId)
    } else {
      const place = playersAhead + 1
      for (const seatId of unassigned) placementBySeatId.set(seatId, place)
    }
  }

  return { placementBySeatId, drawSeatIds }
}

export function recordGameResultForPlayers(
  filePath,
  profiles,
  { seats = [], winnerSeatId = null, damageDealtBySeatId = {}, gameStats = null } = {},
  options = {},
) {
  const persist = options.persist !== false
  const now = options.now ?? new Date().toISOString()
  let mutated = false

  const eliminationOrder = Array.isArray(gameStats?.eliminationOrder) ? gameStats.eliminationOrder : []
  const { placementBySeatId, drawSeatIds } = computeSeatPlacements({
    seats,
    winnerSeatId,
    eliminationOrder,
  })

  for (const seat of seats) {
    if (!seat || seat.isAi === true) continue
    if (!seat.resumeToken) continue
    let profile = typeof seat.playerId === 'string' && seat.playerId
      ? profiles.find((item) => item.id === seat.playerId)
      : null
    if (!profile && !isDefaultSeatName(seat.playerName, seat.id)) {
      profile = upsertPlayerProfile(filePath, profiles, seat.playerName, { persist: false, now })
      if (profile) seat.playerId = profile.id
    }
    if (!profile) continue

    profile.stats = sanitizeStats(profile.stats)
    profile.stats.gamesPlayed += 1
    if (Number.isSafeInteger(winnerSeatId) && seat.id === winnerSeatId) {
      profile.stats.gamesWon += 1
    }
    if (drawSeatIds.has(seat.id)) {
      profile.stats.draws += 1
    }
    const place = placementBySeatId.get(seat.id)
    if (Number.isSafeInteger(place) && place >= 1) {
      const key = String(place)
      profile.stats.placements[key] = (profile.stats.placements[key] ?? 0) + 1
    }

    const seatGameStats = gameStats?.bySeatId?.[seat.id] ?? null
    const dealt = seatGameStats
      ? nonNegativeInt(seatGameStats.damageDealt)
      : nonNegativeInt(Number(damageDealtBySeatId?.[seat.id] ?? 0))
    if (dealt > 0) profile.stats.totalDamageDealt += dealt

    if (seatGameStats) {
      profile.stats.totalDamageReceived += nonNegativeInt(seatGameStats.damageReceived)
      profile.stats.creaturesDestroyed += nonNegativeInt(seatGameStats.creaturesDestroyed)
      profile.stats.boardwipesPlayed += nonNegativeInt(seatGameStats.boardwipesPlayed)
      profile.stats.totalLifeGained += nonNegativeInt(seatGameStats.lifeGained)
      profile.stats.totalLifeLost += nonNegativeInt(seatGameStats.lifeLost)
      profile.stats.cardsMilledSelf += nonNegativeInt(seatGameStats.cardsMilledSelf)
      profile.stats.cardsMilledOpponents += nonNegativeInt(seatGameStats.cardsMilledOpponents)
      profile.stats.spellsCountered += nonNegativeInt(seatGameStats.spellsCountered)
      profile.stats.spellsHadCountered += nonNegativeInt(seatGameStats.spellsHadCountered)
    }

    profile.lastSeenAt = now
    mutated = true
  }

  if (mutated && persist && filePath) {
    savePlayerProfiles(filePath, profiles)
  }
  return mutated
}

export function listPlayerProfiles(profiles = [], savedDecks = []) {
  const sorted = [...profiles].sort((a, b) =>
    String(b.lastSeenAt ?? '').localeCompare(String(a.lastSeenAt ?? ''))
    || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
  const knownKeys = new Set(sorted.map((profile) => profile.name.toLowerCase()))
  const result = sorted.map((profile) => {
    const cleanStats = sanitizeStats(profile.stats)
    return {
      id: profile.id,
      name: profile.name,
      lastSeenAt: profile.lastSeenAt,
      stats: { ...cleanStats, placements: { ...cleanStats.placements } },
    }
  })

  // Include player names previously assigned to saved decks as convenience suggestions.
  for (const deck of savedDecks ?? []) {
    for (const rawName of deck?.assignedPlayerNames ?? []) {
      const clean = normalizePlayerName(rawName)
      if (!clean) continue
      const key = clean.toLowerCase()
      if (knownKeys.has(key)) continue
      knownKeys.add(key)
      result.push({
        id: null,
        name: clean,
        lastSeenAt: null,
        stats: createEmptyPlayerStats(),
      })
    }
  }

  return result
}
