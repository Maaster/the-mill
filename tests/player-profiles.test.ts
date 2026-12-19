import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  isDefaultSeatName,
  listPlayerProfiles,
  loadPlayerProfiles,
  normalizePlayerName,
  recordGameResultForPlayers,
  upsertPlayerProfile,
} from '../server/table/player-profiles.mjs'

describe('player-profiles (#364 persistent player names)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  function makePlayersPath() {
    const dir = mkdtempSync(join(tmpdir(), 'mtg-players-'))
    tempDirs.push(dir)
    return join(dir, 'players.json')
  }

  it('normalizes whitespace, caps length, and identifies default seat names', () => {
    expect(normalizePlayerName('   Tim   ')).toBe('Tim')
    expect(normalizePlayerName('  Tim   the  Enchanter ')).toBe('Tim the Enchanter')
    expect(normalizePlayerName('   ')).toBeNull()
    expect(normalizePlayerName('A'.repeat(60))).toHaveLength(40)

    expect(isDefaultSeatName('Player 1', 1)).toBe(true)
    expect(isDefaultSeatName('player 3', 3)).toBe(true)
    expect(isDefaultSeatName('', 1)).toBe(true)
    expect(isDefaultSeatName('Tim', 1)).toBe(false)
  })

  it('persists profiles to disk and deduplicates case-insensitively with stable IDs', () => {
    const filePath = makePlayersPath()
    const profiles = loadPlayerProfiles(filePath)
    expect(profiles).toEqual([])

    const tim = upsertPlayerProfile(filePath, profiles, 'Tim', { now: '2026-12-15T10:00:00.000Z' })
    expect(tim).not.toBeNull()
    expect(tim!.name).toBe('Tim')
    expect(tim!.stats).toMatchObject({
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
    })

    const timAgain = upsertPlayerProfile(filePath, profiles, '  tim  ', { now: '2026-12-15T11:00:00.000Z' })
    expect(timAgain!.id).toBe(tim!.id)
    expect(timAgain!.lastSeenAt).toBe('2026-12-15T11:00:00.000Z')
    expect(profiles).toHaveLength(1)

    const reloaded = loadPlayerProfiles(filePath)
    expect(reloaded).toHaveLength(1)
    expect(reloaded[0].id).toBe(tim!.id)
  })

  it('records game wins, games played, and damage stats per human player profile', () => {
    const filePath = makePlayersPath()
    const profiles: ReturnType<typeof loadPlayerProfiles> = []
    const tim = upsertPlayerProfile(filePath, profiles, 'Tim')!
    const alice = upsertPlayerProfile(filePath, profiles, 'Alice')!

    const mutated = recordGameResultForPlayers(filePath, profiles, {
      seats: [
        { id: 1, resumeToken: 'tok-1', playerName: 'Tim', playerId: tim.id, isAi: false },
        { id: 2, resumeToken: 'tok-2', playerName: 'Alice', playerId: alice.id, isAi: false },
        { id: 3, resumeToken: 'tok-3', playerName: 'Bot', playerId: null, isAi: true },
        { id: 4, resumeToken: 'tok-4', playerName: 'Player 4', playerId: null, isAi: false },
      ],
      winnerSeatId: 1,
      damageDealtBySeatId: { 1: 42, 2: 19 },
    })

    expect(mutated).toBe(true)
    const reloaded = loadPlayerProfiles(filePath)
    const savedTim = reloaded.find((p) => p.id === tim.id)!
    const savedAlice = reloaded.find((p) => p.id === alice.id)!
    expect(savedTim.stats).toMatchObject({ gamesPlayed: 1, gamesWon: 1, placements: { '1': 1 }, totalDamageDealt: 42 })
    expect(savedAlice.stats).toMatchObject({ gamesPlayed: 1, gamesWon: 0, placements: { '2': 1 }, totalDamageDealt: 19 })
  })

  it('lists profiles sorted by lastSeenAt and appends unique saved-deck player names', () => {
    const filePath = makePlayersPath()
    const profiles: ReturnType<typeof loadPlayerProfiles> = []
    upsertPlayerProfile(filePath, profiles, 'Alice', { now: '2026-12-15T09:00:00.000Z' })
    upsertPlayerProfile(filePath, profiles, 'Tim', { now: '2026-12-15T12:00:00.000Z' })

    const listed = listPlayerProfiles(profiles, [
      { assignedPlayerNames: ['tim', 'Charlie'] },
    ])
    expect(listed.map((p) => p.name)).toEqual(['Tim', 'Alice', 'Charlie'])
    expect(listed[2].id).toBeNull()
  })
})
