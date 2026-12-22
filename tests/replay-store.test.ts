import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createReplayRecorder,
  getReplaySummary,
  loadReplayGzipped,
  reconstructReplayFrame,
} from '../server/table/replay-store.mjs'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeSeats() {
  const makeCard = (id: string, name: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id,
    name,
    type_line: 'Creature — Elf',
    oracle_text: 'A long static oracle text description that should only be stored once in cardsById.',
    mana_cost: '{G}',
    ...extra,
  })
  return [
    {
      id: 1,
      occupied: true,
      resumeToken: 'tok-1',
      playerName: 'Alice',
      lifeTotal: 40,
      isEliminated: false,
      commanderDamage: {},
      manaCounters: {},
      commandCounters: { commander: 0, partner: 0 },
      mainDeck: [makeCard('c1', 'Llanowar Elves'), makeCard('c2', 'Forest')],
      sideboard: [],
      handCards: [makeCard('c3', 'Elvish Mystic')],
      battlefieldCards: [] as Record<string, unknown>[],
      graveyardCards: [] as Record<string, unknown>[],
      exileCards: [] as Record<string, unknown>[],
      commanderCard: makeCard('cmd1', 'Lathril, Blade of the Elves'),
      companionCard: null,
    },
    {
      id: 2,
      occupied: true,
      resumeToken: 'tok-2',
      playerName: 'Bob',
      lifeTotal: 40,
      isEliminated: false,
      commanderDamage: {},
      manaCounters: {},
      commandCounters: { commander: 0, partner: 0 },
      mainDeck: [makeCard('c4', 'Mountain')],
      sideboard: [],
      handCards: [makeCard('c5', 'Lightning Bolt')],
      battlefieldCards: [] as Record<string, unknown>[],
      graveyardCards: [] as Record<string, unknown>[],
      exileCards: [] as Record<string, unknown>[],
      commanderCard: null,
      companionCard: null,
    },
  ]
}

describe('replay-store', () => {
  it('deduplicates static card definitions, tracks dynamic overrides, and deduplicates turn keys', () => {
    const recorder = createReplayRecorder({ tableId: 'tbl-1' })
    const seats = makeSeats()

    expect(recorder.recordFrame({
      seats,
      turnState: { turnNumber: 1, activeSeatId: 1, step: 'precombatMain', gameStarted: true, gameOver: false },
      gameLog: [{ id: '1', message: 'Turn 1' }],
    })).toBe(true)

    // Same turnNumber + activeSeatId is deduplicated.
    expect(recorder.recordFrame({
      seats,
      turnState: { turnNumber: 1, activeSeatId: 1, step: 'postcombatMain', gameStarted: true, gameOver: false },
      gameLog: [{ id: '1', message: 'Turn 1' }],
    })).toBe(false)

    // Move card to battlefield with dynamic state on turn 2.
    const moved = seats[0].handCards.pop()!
    moved.tapped = true
    moved.plusOneCounters = 2
    seats[0].battlefieldCards.push(moved)
    seats[1].lifeTotal = 37

    expect(recorder.recordFrame({
      seats,
      turnState: { turnNumber: 2, activeSeatId: 2, step: 'upkeep', gameStarted: true, gameOver: false },
      gameLog: [{ id: '1', message: 'Turn 1' }, { id: '2', message: 'Turn 2' }],
    })).toBe(true)

    // Final gameOver frame is always recorded separately.
    expect(recorder.recordFrame({
      seats,
      turnState: { turnNumber: 2, activeSeatId: 2, step: null, gameStarted: true, gameOver: true, winnerSeatId: 1 },
      gameLog: [{ id: '1', message: 'Turn 1' }, { id: '2', message: 'Turn 2' }, { id: '3', message: 'Won' }],
    })).toBe(true)

    expect(recorder.frameCount).toBe(3)
    expect(recorder.cardCount).toBe(6) // 5 deck/hand cards + 1 commander, stored once each.

    const replay = recorder.toJSON()
    const summary = getReplaySummary(replay)!
    expect(summary.frameCount).toBe(3)
    expect(summary.frames[2].label).toContain('Alice won')

    const f0 = reconstructReplayFrame(replay, 0)!
    expect(f0.seats[0].handCards.map((c: { id: string }) => c.id)).toEqual(['c3'])
    expect(f0.seats[0].battlefieldCards).toEqual([])
    expect(f0.seats[1].lifeTotal).toBe(40)

    const f1 = reconstructReplayFrame(replay, 1)!
    expect(f1.seats[0].handCards).toEqual([])
    expect(f1.seats[0].battlefieldCards[0]).toMatchObject({
      id: 'c3',
      name: 'Elvish Mystic',
      tapped: true,
      plusOneCounters: 2,
    })
    expect(f1.seats[1].lifeTotal).toBe(37)

    expect(reconstructReplayFrame(replay, -1)).toBeNull()
    expect(reconstructReplayFrame(replay, 3)).toBeNull()
  })

  it('persists and loads gzipped replay.json.gz faithfully', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mill-replay-'))
    tempDirs.push(dir)
    const filePath = join(dir, 'replay.json.gz')

    const recorder = createReplayRecorder({ tableId: 'tbl-gz' })
    const seats = makeSeats()
    for (let turn = 1; turn <= 12; turn += 1) {
      seats[0].lifeTotal = 40 - turn
      recorder.recordFrame({
        seats,
        turnState: { turnNumber: turn, activeSeatId: (turn % 2) + 1, step: 'precombatMain', gameStarted: true, gameOver: false },
        gameLog: Array.from({ length: turn }, (_, i) => ({ id: `l${i}`, message: `T${i}` })),
      })
    }

    const stats = recorder.saveGzippedSync(filePath)!
    expect(stats.frameCount).toBe(12)
    expect(stats.gzipBytes).toBeLessThan(stats.rawBytes)

    const loaded = loadReplayGzipped(filePath)!
    expect(loaded.tableId).toBe('tbl-gz')
    expect(loaded.frames).toHaveLength(12)

    const last = reconstructReplayFrame(loaded, 11)!
    expect(last.seats[0].lifeTotal).toBe(28)
    expect(last.turnNumber).toBe(12)
  })
})
