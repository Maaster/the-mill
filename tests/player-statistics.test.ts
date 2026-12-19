import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { recordDamageEvent } from '../server/engine/damage-history.mjs'
import {
  getPlayerGameStats,
  recordEliminationWave,
  recordPlayerStatEvents,
  recordStackResolutionStats,
} from '../server/engine/player-stats.mjs'
import { recordTurnHistory } from '../server/engine/turn-history.mjs'
import {
  computeSeatPlacements,
  loadPlayerProfiles,
  recordGameResultForPlayers,
  upsertPlayerProfile,
} from '../server/table/player-profiles.mjs'
import { createDefaultSeat } from '../server/table/seat-session.mjs'
import { createTableContext } from '../server/app/table-context.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'

describe('player statistics tracking (#1)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'mtg-player-stats-'))
    tempDirs.push(dir)
    return dir
  }

  it('tracks damage dealt & received, life gained & lost, mill (self vs opponents), counters (active vs passive), creatures destroyed, and boardwipes', () => {
    const seats = [
      { ...createDefaultSeat(1), resumeToken: 'tok-1', playerName: 'Alice' },
      { ...createDefaultSeat(2), resumeToken: 'tok-2', playerName: 'Bob' },
      { ...createDefaultSeat(3), resumeToken: 'tok-3', playerName: 'Cara' },
    ]
    const ts: Record<string, any> = {
      ...createRulesRuntimeState(),
      turnNumber: 1,
      activeSeatId: 1,
      gameStarted: true,
      rulesEnabled: true,
    }

    // 1. Damage dealt & received (player + creature)
    recordDamageEvent(ts, { sourceControllerSeatId: 1, targetSeatId: 2, amount: 5, combatDamage: true })
    recordDamageEvent(ts, { sourceControllerSeatId: 1, targetCardId: 'c-bob-1', targetControllerSeatId: 2, amount: 3, combatDamage: false })
    recordDamageEvent(ts, { sourceControllerSeatId: 2, targetSeatId: 1, amount: 4, combatDamage: true })

    // 2. Life gained & lost
    recordTurnHistory(seats, ts, [
      { type: 'life-changed', seatId: 1, delta: 7 },
      { type: 'life-changed', seatId: 2, delta: -5 },
      { type: 'life-changed', seatId: 1, delta: -4 },
    ])

    // 3. Creature destroyed by lethal damage from seat 1
    recordTurnHistory(seats, ts, [
      { type: 'creature-died', cardId: 'c-bob-1', seatId: 2, ownerSeatId: 2 },
    ])

    // 4. Single-target removal spell by seat 2 (NOT a boardwipe, +1 creature destroyed)
    const murderEvent: Record<string, any> = { type: 'creature-died', cardId: 'c-alice-1', seatId: 1, ownerSeatId: 1 }
    Object.defineProperty(murderEvent, 'causeControllerSeatId', { value: 2, enumerable: false, configurable: true })
    recordStackResolutionStats(
      seats,
      ts,
      { kind: 'spell', controllerSeatId: 2, targets: [{ cardId: 'c-alice-1' }] },
      [murderEvent],
    )

    // 5. Boardwipe (Wrath of God — untargeted spell removing 3 creatures) by seat 1
    const wrathEvents = [
      { type: 'creature-died', cardId: 'w-1', seatId: 1, ownerSeatId: 1 },
      { type: 'creature-died', cardId: 'w-2', seatId: 2, ownerSeatId: 2 },
      { type: 'creature-died', cardId: 'w-3', seatId: 3, ownerSeatId: 3 },
    ]
    for (const ev of wrathEvents) {
      Object.defineProperty(ev, 'causeControllerSeatId', { value: 1, enumerable: false, configurable: true })
    }
    recordStackResolutionStats(
      seats,
      ts,
      { kind: 'spell', controllerSeatId: 1, targets: [] },
      wrathEvents,
    )
    // Calling recordTurnHistory on the same events must NOT double-count
    recordTurnHistory(seats, ts, wrathEvents)

    // 6. Cards milled (self vs opponent)
    const selfMillEvent: Record<string, any> = { type: 'cards-milled', seatId: 1, cardIds: ['m1', 'm2', 'm3'] }
    Object.defineProperty(selfMillEvent, 'milledBySeatId', { value: 1, enumerable: false, configurable: true })
    const oppMillEvent: Record<string, any> = { type: 'cards-milled', seatId: 2, cardIds: ['m4', 'm5', 'm6', 'm7'] }
    Object.defineProperty(oppMillEvent, 'milledBySeatId', { value: 1, enumerable: false, configurable: true })
    recordTurnHistory(seats, ts, [selfMillEvent, oppMillEvent])

    // 7. Spells countered (active vs passive)
    const counterEvent: Record<string, any> = { type: 'spell-countered', seatId: 2, cardName: 'Cultivate' }
    Object.defineProperty(counterEvent, 'controllerSeatId', { value: 2, enumerable: false, configurable: true })
    Object.defineProperty(counterEvent, 'counteredBySeatId', { value: 3, enumerable: false, configurable: true })
    recordTurnHistory(seats, ts, [counterEvent])

    const stats = getPlayerGameStats(ts)
    expect(stats.bySeatId[1]).toMatchObject({
      damageDealt: 8, // 5 to player + 3 to creature
      combatDamageDealt: 5,
      damageReceived: 4,
      creaturesDestroyed: 4, // 1 lethal damage + 3 from Wrath
      boardwipesPlayed: 1,
      lifeGained: 7,
      lifeLost: 4,
      cardsMilledSelf: 3,
      cardsMilledOpponents: 4,
      spellsCountered: 0,
      spellsHadCountered: 0,
    })
    expect(stats.bySeatId[2]).toMatchObject({
      damageDealt: 4,
      combatDamageDealt: 4,
      damageReceived: 5,
      creaturesDestroyed: 1, // Murder
      boardwipesPlayed: 0,
      lifeGained: 0,
      lifeLost: 5,
      cardsMilledSelf: 0,
      cardsMilledOpponents: 0,
      spellsCountered: 0,
      spellsHadCountered: 1,
    })
    expect(stats.bySeatId[3]).toMatchObject({
      damageDealt: 0,
      combatDamageDealt: 0,
      damageReceived: 0,
      creaturesDestroyed: 0,
      boardwipesPlayed: 0,
      lifeGained: 0,
      lifeLost: 0,
      cardsMilledSelf: 0,
      cardsMilledOpponents: 0,
      spellsCountered: 1,
      spellsHadCountered: 0,
    })
  })

  it('computes multiplayer placements accurately for sequential eliminations, simultaneous ties, and draws', () => {
    const seats = [1, 2, 3, 4].map((id) => ({ id, resumeToken: `tok-${id}` }))

    // 4-player sequential: seat 3 out first (4th), seat 2 next (3rd), seat 4 last (2nd), seat 1 wins (1st)
    const seq = computeSeatPlacements({
      seats,
      winnerSeatId: 1,
      eliminationOrder: [[3], [2], [4]],
    })
    expect(Object.fromEntries(seq.placementBySeatId)).toEqual({ 1: 1, 4: 2, 2: 3, 3: 4 })
    expect([...seq.drawSeatIds]).toEqual([])

    // 4-player simultaneous tie: seat 3 out first (4th), seats 2 & 4 out together (tied 2nd), seat 1 wins (1st)
    const tied = computeSeatPlacements({
      seats,
      winnerSeatId: 1,
      eliminationOrder: [[3], [2, 4]],
    })
    expect(Object.fromEntries(tied.placementBySeatId)).toEqual({ 1: 1, 2: 2, 4: 2, 3: 4 })

    // 4-player draw: seat 3 out first (4th), seat 4 out second (3rd), seats 1 & 2 die simultaneously (draw)
    const draw = computeSeatPlacements({
      seats,
      winnerSeatId: null,
      eliminationOrder: [[3], [4], [1, 2]],
    })
    expect(Object.fromEntries(draw.placementBySeatId)).toEqual({ 4: 3, 3: 4 })
    expect([...draw.drawSeatIds].sort()).toEqual([1, 2])
  })

  it('persists full stats across turns via table-context and stays backward-compatible with legacy players.json', () => {
    const dir = makeTempDir()
    const playersPath = join(dir, 'players.json')

    // Write a legacy v0.30.8 players.json with only the 3 original stat fields
    writeFileSync(playersPath, JSON.stringify({
      players: [
        {
          id: 'p1',
          name: 'Alice',
          createdAt: '2026-12-01T00:00:00.000Z',
          lastSeenAt: '2026-12-01T00:00:00.000Z',
          stats: { gamesPlayed: 2, gamesWon: 1, totalDamageDealt: 30 },
        },
      ],
    }))

    const profiles = loadPlayerProfiles(playersPath)
    expect(profiles).toHaveLength(1)
    expect(profiles[0].stats.totalDamageDealt).toBe(30)
    expect(profiles[0].stats.totalDamageReceived).toBe(0)
    expect(profiles[0].stats.placements).toEqual({})

    const bob = upsertPlayerProfile(playersPath, profiles, 'Bob')!

    const ctx = createTableContext({
      backendVersion: '0.31.0-test',
      testMode: true,
      tableStatePath: join(dir, 'table-state.json'),
      savedDecksPath: join(dir, 'saved-decks.json'),
      playersPath,
      staticDir: dir,
      crPath: undefined,
      persistState: false,
      loadSavedTableState: false,
      persistSavedDecks: false,
      persistPlayers: true,
      defaultAutoPassEnabled: false,
      autoPassDelayMs: 10,
      cardCatalog: { findPlayableCardByName: () => null, getCreatureTypes: () => [] },
      cardImageStore: { resolveCardImagesInValue: (v: unknown) => v },
      savedDecks: [],
      playerProfiles: profiles,
      zoneViewers: { clear: () => {}, list: () => [] },
    })

    ctx.seats[0].resumeToken = 'tok-1'
    ctx.seats[0].playerId = 'p1'
    ctx.seats[0].playerName = 'Alice'
    ctx.seats[1].resumeToken = 'tok-2'
    ctx.seats[1].playerId = bob.id
    ctx.seats[1].playerName = 'Bob'
    ctx.seats[2].resumeToken = 'tok-3'
    ctx.seats[2].isAi = true
    ctx.seats[2].playerName = 'AI Bot'

    let ts: Record<string, any> = {
      ...createRulesRuntimeState(),
      turnNumber: 1,
      activeSeatId: 1,
      gameStarted: true,
      rulesEnabled: true,
      step: 'main1',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      gameOver: false,
      winnerSeatId: null,
    }

    recordDamageEvent(ts, { sourceControllerSeatId: 1, targetSeatId: 2, amount: 9, combatDamage: true })
    recordPlayerStatEvents(ctx.seats, ts, [
      { type: 'life-changed', seatId: 1, delta: 4 },
      { type: 'life-changed', seatId: 2, delta: -9 },
    ])

    // Advance turn — all per-game stats must survive across turns
    ts = advanceTurnWithCombat(ctx.seats, ts)

    // AI seat 3 eliminated first (3rd place), Bob eliminated second (2nd place), Alice wins (1st place)
    recordEliminationWave(ts, [3])
    recordEliminationWave(ts, [2])
    ts.gameOver = true
    ts.winnerSeatId = 1
    ctx.setTurnState(ts)
    ctx.broadcastTable()

    const reloaded = loadPlayerProfiles(playersPath)
    const savedAlice = reloaded.find((p) => p.id === 'p1')!
    const savedBob = reloaded.find((p) => p.id === bob.id)!

    expect(savedAlice.stats).toMatchObject({
      gamesPlayed: 3,
      gamesWon: 2,
      placements: { '1': 1 },
      totalDamageDealt: 39,
      totalDamageReceived: 0,
      totalLifeGained: 4,
      totalLifeLost: 0,
    })
    expect(savedBob.stats).toMatchObject({
      gamesPlayed: 1,
      gamesWon: 0,
      placements: { '2': 1 },
      totalDamageDealt: 0,
      totalDamageReceived: 9,
      totalLifeGained: 0,
      totalLifeLost: 9,
    })
  })

  it('does not count sacrificed creatures as creatures destroyed, and records them under permanentsSacrificed', () => {
    const seats = [createDefaultSeat(1), createDefaultSeat(2)]
    const ts: Record<string, any> = { ...createRulesRuntimeState(), turnNumber: 1 }
    const sacEvent: Record<string, any> = {
      type: 'creature-died',
      cardId: 'sac-1',
      seatId: 1,
      ownerSeatId: 1,
      wasSacrificed: true,
    }
    Object.defineProperty(sacEvent, 'causeControllerSeatId', { value: 1, enumerable: false, configurable: true })
    recordTurnHistory(seats, ts, [sacEvent])
    const stats = getPlayerGameStats(ts)
    expect(stats.bySeatId[1]?.creaturesDestroyed ?? 0).toBe(0)
    expect(stats.bySeatId[1]?.permanentsSacrificed ?? 0).toBe(1)
  })

  it('tracks registry-driven simple stats (spells cast, commander casts, lands played, draws, discards, searches, attacks, tokens)', () => {
    const seats = [createDefaultSeat(1), createDefaultSeat(2)]
    seats[0].battlefieldCards.push({ id: 'tok-1', name: 'Soldier', type_line: 'Token Creature — Soldier', isToken: true } as any)
    const ts: Record<string, any> = { ...createRulesRuntimeState(), turnNumber: 1 }

    recordTurnHistory(seats, ts, [
      { type: 'spell-cast', seatId: 1, cardId: 's1', sourceZone: 'hand' },
      { type: 'spell-cast', seatId: 1, cardId: 'cmd1', castOriginZone: 'command' },
      { type: 'land-played', seatId: 1, cardId: 'l1' },
      { type: 'card-drawn', seatId: 1, cardId: 'd1' },
      { type: 'card-drawn', seatId: 1, cardId: 'd2' },
      { type: 'card-discarded', seatId: 1, cardId: 'x1' },
      { type: 'library-searched', seatId: 1 },
      { type: 'creature-attacks', seatId: 1, cardId: 'tok-1' },
      { type: 'permanent-entered', seatId: 1, cardId: 'tok-1', isToken: true },
    ])

    const stats = getPlayerGameStats(ts)
    expect(stats.bySeatId[1]).toMatchObject({
      spellsCast: 2,
      commanderCasts: 1,
      landsPlayed: 1,
      cardsDrawn: 2,
      cardsDiscarded: 1,
      librariesSearched: 1,
      attacksDeclared: 1,
      tokensCreated: 1,
    })
  })
})
