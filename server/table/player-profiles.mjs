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

function sanitizeStats(rawStats) {
  const gamesPlayed = Number.isSafeInteger(rawStats?.gamesPlayed) && rawStats.gamesPlayed >= 0
    ? rawStats.gamesPlayed
    : 0
  const gamesWon = Number.isSafeInteger(rawStats?.gamesWon) && rawStats.gamesWon >= 0
    ? Math.min(rawStats.gamesWon, Math.max(gamesPlayed, rawStats.gamesWon))
    : 0
  const totalDamageDealt = Number.isSafeInteger(rawStats?.totalDamageDealt) && rawStats.totalDamageDealt >= 0
    ? rawStats.totalDamageDealt
    : 0
  return { gamesPlayed, gamesWon, totalDamageDealt }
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
    if (persist && filePath) savePlayerProfiles(filePath, profiles)
    return existing
  }

  const created = {
    id: randomUUID(),
    name,
    createdAt: now,
    lastSeenAt: now,
    stats: {
      gamesPlayed: 0,
      gamesWon: 0,
      totalDamageDealt: 0,
    },
  }
  profiles.push(created)
  if (persist && filePath) savePlayerProfiles(filePath, profiles)
  return created
}

export function recordGameResultForPlayers(
  filePath,
  profiles,
  { seats = [], winnerSeatId = null, damageDealtBySeatId = {} } = {},
  options = {},
) {
  const persist = options.persist !== false
  const now = options.now ?? new Date().toISOString()
  let mutated = false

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

    profile.stats.gamesPlayed += 1
    if (Number.isSafeInteger(winnerSeatId) && seat.id === winnerSeatId) {
      profile.stats.gamesWon += 1
    }
    const dealt = Number(damageDealtBySeatId?.[seat.id] ?? 0)
    if (Number.isSafeInteger(dealt) && dealt > 0) {
      profile.stats.totalDamageDealt += dealt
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
  const result = sorted.map((profile) => ({
    id: profile.id,
    name: profile.name,
    lastSeenAt: profile.lastSeenAt,
    stats: { ...profile.stats },
  }))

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
        stats: { gamesPlayed: 0, gamesWon: 0, totalDamageDealt: 0 },
      })
    }
  }

  return result
}
