import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTableServer } from '../server.mjs'
import { createReadOnlyCardCatalog } from '../server/card-catalog.mjs'
import {
  chooseAction,
  createRng,
  normalizeAiPolicy,
  resolveAiDifficulty,
  resolveAiSeatConfig,
} from '../server/ai/bot-core.mjs'
import { getBuiltinFallbackDecks } from '../server/ai/deck-loader.mjs'
import { computeLatencyStats, runHeadlessGame } from '../server/ai/headless-runner.mjs'
import { connectBotSocket, emitAck } from '../server/ai/socket-bot-driver.mjs'
import { hydrateSavedSeats, serializeSeatsForSave } from '../server/table/seat-persistence.mjs'
import { createReplayRecorder, reconstructReplayFrame } from '../server/table/replay-store.mjs'
import { createUndoStack } from '../server/table/undo-stack.mjs'
import { serializeSeats } from '../server/table-view.mjs'
import {
  buildBalancedGamePlan,
  formatBenchmarkMarkdown,
  parseBenchmarkArgs,
  summarizeBenchmarkResults,
} from '../scripts/ai-benchmark.mjs'
import { renderSeatAndInspectDialogsTemplate } from '../src/ui/shell-dialogs-template.ts'
import {
  formatAiBadgeLabel,
  formatAiDifficultyShort,
  resolveVisibleSeats,
} from '../src/ui/table-view-model.ts'

function makeSeat(id: number, overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    id,
    occupied: true,
    resumeToken: `tok-${id}`,
    ownerSocketId: `sock-${id}`,
    playerName: `Player ${id}`,
    isMine: id === 1,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [],
    sideboard: [],
    sideboardCards: [],
    fetchableBasicLands: [],
    handCount: 0,
    handCards: [],
    battlefieldCards: [],
    graveyardCount: 0,
    graveyardCards: [],
    exileCount: 0,
    exileCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    commanderCount: 0,
    partnerCount: 0,
    commanderDamage: {},
    openingHandLockedIn: true,
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, unknown> = {}) {
  return {
    rulesEnabled: true,
    gameStarted: true,
    mulliganWindowOpen: false,
    gameOver: false,
    turnNumber: 3,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    stack: [],
    attackers: [],
    blockers: [],
    landPlaysThisTurn: 0,
    additionalLandPlaysThisTurn: 0,
    ...overrides,
  }
}

describe('AI Wave 1: Policy & Difficulty Normalization', () => {
  it('normalizes difficulty tiers and preserves legacy v0/v1 policy IDs', () => {
    expect(normalizeAiPolicy('easy')).toBe('easy')
    expect(normalizeAiPolicy('MEDIUM')).toBe('medium')
    expect(normalizeAiPolicy(' hard ')).toBe('hard')
    expect(normalizeAiPolicy('v0')).toBe('v0')
    expect(normalizeAiPolicy('v1')).toBe('v1')
    expect(normalizeAiPolicy('unknown', 'medium')).toBe('medium')

    expect(resolveAiDifficulty('easy')).toBe('easy')
    expect(resolveAiDifficulty('medium')).toBe('medium')
    expect(resolveAiDifficulty('hard')).toBe('hard')
    expect(resolveAiDifficulty('v1')).toBeNull()
    expect(resolveAiDifficulty({ difficulty: 'hard', policy: 'v1' })).toBe('hard')
    expect(resolveAiDifficulty({ policy: 'easy' })).toBe('easy')

    expect(resolveAiSeatConfig({})).toEqual({ difficulty: 'medium', policy: 'medium' })
    expect(resolveAiSeatConfig({ difficulty: 'easy' })).toEqual({ difficulty: 'easy', policy: 'easy' })
    expect(resolveAiSeatConfig({ difficulty: 'hard', policy: 'hard' })).toEqual({ difficulty: 'hard', policy: 'hard' })
    expect(resolveAiSeatConfig({ policy: 'v0' })).toEqual({ difficulty: null, policy: 'v0' })
    expect(resolveAiSeatConfig({ policy: 'v1' })).toEqual({ difficulty: null, policy: 'v1' })
  })

  it('formats UI difficulty labels and includes #ai-difficulty-select in dialog markup', () => {
    expect(formatAiDifficultyShort('easy')).toBe('Easy')
    expect(formatAiDifficultyShort('medium')).toBe('Med')
    expect(formatAiDifficultyShort('hard')).toBe('Hard')
    expect(formatAiDifficultyShort(null)).toBeNull()

    expect(formatAiBadgeLabel('easy')).toBe('AI · Easy')
    expect(formatAiBadgeLabel('medium')).toBe('AI · Med')
    expect(formatAiBadgeLabel('hard')).toBe('AI · Hard')
    expect(formatAiBadgeLabel(null)).toBe('AI')

    const template = renderSeatAndInspectDialogsTemplate()
    expect(template).toContain('id="ai-difficulty-select"')
    expect(template).toContain('data-testid="ai-difficulty-select"')
    expect(template).toContain('value="easy"')
    expect(template).toContain('value="medium" selected')
    expect(template).toContain('value="hard"')

    const resolved = resolveVisibleSeats(
      [
        makeSeat(1, { isMine: true, isAi: false }) as never,
        makeSeat(2, { isMine: false, isAi: true, aiDifficulty: 'hard', playerName: 'AI (Krenko)' }) as never,
      ],
      [
        { id: 1, name: 'Player 1', seat: 'Seat 1', color: 'mint' },
        { id: 2, name: 'Player 2', seat: 'Seat 2', color: 'coral' },
      ] as never,
      makeTurnState() as never,
      2,
    )
    const seat2Vm = resolved.switcherSeats.find((s) => s.seatId === 2)
    expect(seat2Vm?.isAi).toBe(true)
    expect(seat2Vm?.aiDifficulty).toBe('hard')
    expect(seat2Vm?.aiBadgeLabel).toBe('AI · Hard')
  })
})

describe('AI Wave 1: Calibrated Easy Policy (server/ai/easy-policy.mjs)', () => {
  it('never targets own creatures with hostile removal and never counters own spells', () => {
    const seat1 = makeSeat(1, {
      handCards: [
        {
          id: 'murder-1',
          name: 'Murder',
          type_line: 'Instant',
          cmc: 3,
          oracle_text: 'Destroy target creature.',
          rulesSpell: { speed: 'instant' },
        },
        {
          id: 'counter-1',
          name: 'Cancel',
          type_line: 'Instant',
          cmc: 3,
          oracle_text: 'Counter target spell.',
          rulesSpell: { speed: 'instant' },
        },
      ],
      battlefieldCards: [
        { id: 'my-bear', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', rotation: 0 },
      ],
    })
    const seat2 = makeSeat(2)
    const turnState = makeTurnState({
      stack: [
        {
          id: 'my-stack-spell',
          kind: 'spell',
          controllerSeatId: 1,
          sourceCardId: 'sol-1',
          label: 'Sol Ring',
          targets: [],
          instructions: [],
        },
      ],
    })

    const candidates = [
      {
        kind: 'cast-spell',
        event: 'cast-rule-spell',
        cardId: 'murder-1',
        label: 'Cast Murder on own Grizzly Bears',
        payload: { cardId: 'murder-1', targetCardId: 'my-bear' },
      },
      {
        kind: 'cast-spell',
        event: 'cast-rule-spell',
        cardId: 'counter-1',
        label: 'Cast Cancel on own Sol Ring',
        payload: { cardId: 'counter-1', stackObjectId: 'my-stack-spell' },
      },
      {
        kind: 'pass-priority',
        event: 'pass-priority',
        label: 'Pass priority',
      },
    ]

    for (let seed = 1; seed <= 30; seed += 1) {
      const chosen = chooseAction([seat1, seat2], turnState, 1, {
        policy: 'easy',
        seed,
        candidates,
      })
      expect(chosen?.kind).toBe('pass-priority')
    }
  })

  it('taps out proactively in precombatMain instead of holding up instant-speed removal mana', () => {
    const murder = {
      id: 'murder-1',
      name: 'Murder',
      type_line: 'Instant',
      cmc: 3,
      oracle_text: 'Destroy target creature.',
      rulesSpell: { speed: 'instant' },
    }
    const seat1 = makeSeat(1, { handCards: [murder] })
    const seat2 = makeSeat(2, {
      battlefieldCards: [
        { id: 'opp-bear', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', rotation: 0 },
      ],
    })
    const turnState = makeTurnState({ step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, stack: [] })
    const candidates = [
      {
        kind: 'cast-spell',
        event: 'cast-rule-spell',
        cardId: 'murder-1',
        label: 'Cast Murder on Grizzly Bears',
        payload: { cardId: 'murder-1', targetCardId: 'opp-bear' },
      },
      {
        kind: 'pass-priority',
        event: 'pass-priority',
        label: 'Pass priority',
      },
    ]

    // v1 baseline holds up instant interaction in precombatMain against low-threat boards
    const v1Choice = chooseAction([seat1, seat2], turnState, 1, {
      policy: 'v1',
      seed: 1,
      candidates,
    })
    expect(v1Choice?.kind).toBe('pass-priority')

    // Easy proactively taps out and casts the removal spell in precombatMain
    const easyChoice = chooseAction([seat1, seat2], turnState, 1, {
      policy: 'easy',
      seed: 1,
      candidates,
    })
    expect(easyChoice?.kind).toBe('cast-spell')
    expect(easyChoice?.cardId).toBe('murder-1')
  })

  it('exhibits softmax variety across seeds when two positive spells compete, while deterministic per seed', () => {
    const seat1 = makeSeat(1, {
      handCards: [
        {
          id: 'bear-a',
          name: 'Grizzly Bears',
          type_line: 'Creature — Bear',
          cmc: 2,
          power: '2',
          toughness: '2',
          oracle_text: '',
          rulesSpell: { speed: 'sorcery' },
        },
        {
          id: 'courser-b',
          name: 'Centaur Courser',
          type_line: 'Creature — Centaur Warrior',
          cmc: 3,
          power: '3',
          toughness: '3',
          oracle_text: '',
          rulesSpell: { speed: 'sorcery' },
        },
      ],
    })
    const seats = [seat1, makeSeat(2)]
    const turnState = makeTurnState()
    const candidates = [
      {
        kind: 'cast-spell',
        event: 'cast-rule-spell',
        cardId: 'bear-a',
        label: 'Cast Grizzly Bears',
        payload: { cardId: 'bear-a' },
      },
      {
        kind: 'cast-spell',
        event: 'cast-rule-spell',
        cardId: 'courser-b',
        label: 'Cast Centaur Courser',
        payload: { cardId: 'courser-b' },
      },
      {
        kind: 'pass-priority',
        event: 'pass-priority',
        label: 'Pass priority',
      },
    ]

    // Deterministic for a fixed seed
    const fixedA = chooseAction(seats, turnState, 1, { policy: 'easy', seed: 42, candidates })
    const fixedB = chooseAction(seats, turnState, 1, { policy: 'easy', seed: 42, candidates })
    expect(fixedA?.cardId).toBe(fixedB?.cardId)

    // Softmax samples both positive candidates across seeds (never passing)
    const pickedIds = new Set<string>()
    for (let seed = 1; seed <= 40; seed += 1) {
      const picked = chooseAction(seats, turnState, 1, {
        policy: 'easy',
        rng: createRng(seed),
        candidates,
      })
      expect(picked?.kind).toBe('cast-spell')
      if (picked?.cardId) pickedIds.add(picked.cardId)
    }
    expect(pickedIds.has('bear-a')).toBe(true)
    expect(pickedIds.has('courser-b')).toBe(true)
  })

  it('uses 1v1 P/T combat heuristic and respects forced/goaded attackers', () => {
    const seat1 = makeSeat(1, {
      battlefieldCards: [
        {
          id: 'ogre',
          name: 'Hill Giant',
          type_line: 'Creature — Giant',
          power: '3',
          toughness: '3',
          rotation: 0,
        },
        {
          id: 'goaded-imp',
          name: 'Festering Goblin',
          type_line: 'Creature — Zombie Goblin',
          power: '1',
          toughness: '1',
          rotation: 0,
          goadedBySeatIds: [2],
        },
      ],
    })
    // Seat 2 has two 2/2s (would kill a 3/3 via double-block, which v1/medium sees, while Easy only checks 1v1!)
    const seat2 = makeSeat(2, {
      battlefieldCards: [
        { id: 'b1', name: 'Bear 1', type_line: 'Creature — Bear', power: '2', toughness: '2', rotation: 0 },
        { id: 'b2', name: 'Bear 2', type_line: 'Creature — Bear', power: '2', toughness: '2', rotation: 0 },
      ],
    })
    const seat3 = makeSeat(3)
    const turnState = makeTurnState({ step: 'declareAttackers' })

    // Forced goaded attacker avoids attacking goader Seat 2 when Seat 3 is open
    const forcedChoice = chooseAction(
      [seat1, seat2, seat3],
      turnState,
      1,
      {
        policy: 'easy',
        seed: 1,
        candidates: [
          {
            kind: 'declare-attacker',
            event: 'declare-attacker',
            cardId: 'goaded-imp',
            isForcedAttacker: true,
            payload: { cardId: 'goaded-imp', defenderSeatId: 2 },
          },
          {
            kind: 'declare-attacker',
            event: 'declare-attacker',
            cardId: 'goaded-imp',
            isForcedAttacker: true,
            payload: { cardId: 'goaded-imp', defenderSeatId: 3 },
          },
        ],
      },
    )
    expect(forcedChoice?.payload?.defenderSeatId).toBe(3)

    // Voluntary 3/3 attacks into two 2/2s because Easy evaluates 1v1 P/T (3/3 beats any single 2/2)
    const easyVoluntary = chooseAction(
      [seat1, seat2],
      turnState,
      1,
      {
        policy: 'easy',
        seed: 1,
        candidates: [
          {
            kind: 'declare-attacker',
            event: 'declare-attacker',
            cardId: 'ogre',
            payload: { cardId: 'ogre', defenderSeatId: 2 },
          },
          { kind: 'pass-priority', event: 'pass-priority', label: 'Pass' },
        ],
      },
    )
    expect(easyVoluntary?.kind).toBe('declare-attacker')
  })
})

describe('AI Wave 1: Persistence, Undo, Replay & Benchmark Pure Helpers', () => {
  it('persists aiConfig.difficulty across seat save/hydrate, undo stack, replay frames, and seat views', () => {
    const defaultSeats = [
      makeSeat(1, { occupied: false, resumeToken: null, ownerSocketId: null, playerName: null }),
      makeSeat(2, { occupied: false, resumeToken: null, ownerSocketId: null, playerName: null }),
    ]
    const liveSeats = [
      makeSeat(1, { isAi: false }),
      makeSeat(2, {
        isAi: true,
        aiConfig: { policy: 'easy', difficulty: 'easy', stepDelayMs: 250, deckName: 'Mono-Green Baseline' },
      }),
    ]
    const turnState = makeTurnState()

    // 1. Seat view serialization exposes aiDifficulty only on AI seats
    const serializedView = serializeSeats(liveSeats, turnState, 'sock-1')
    expect(serializedView[0].aiDifficulty).toBeNull()
    expect(serializedView[1].isAi).toBe(true)
    expect(serializedView[1].aiDifficulty).toBe('easy')

    // 2. Save & hydrate round-trip
    const saved = serializeSeatsForSave(liveSeats)
    const hydrated = hydrateSavedSeats(saved, defaultSeats)
    expect(hydrated[1].isAi).toBe(true)
    expect(hydrated[1].aiConfig).toMatchObject({
      policy: 'easy',
      difficulty: 'easy',
      stepDelayMs: 250,
      deckName: 'Mono-Green Baseline',
    })

    // 3. Undo stack preserves live aiConfig
    const undo = createUndoStack()
    const snap = undo.capture(1, 'Play land', { seats: liveSeats, turnState, gameLog: [] })
    undo.push(snap)
    liveSeats[1].aiConfig = { policy: 'hard', difficulty: 'hard', stepDelayMs: 250, deckName: 'Mono-Red Baseline' }
    const popped = undo.popForSeat(1)
    expect(popped.ok).toBe(true)
    undo.restoreSeatsInPlace(liveSeats, popped.snapshot.seats)
    expect(liveSeats[1].aiConfig.difficulty).toBe('hard')

    // 4. Replay recorder preserves aiDifficulty on reconstructed frames
    const recorder = createReplayRecorder({ tableId: 'test' })
    recorder.recordFrame({ seats: hydrated, turnState, gameLog: [] })
    const frame = reconstructReplayFrame(recorder.toJSON(), 0)
    expect(frame?.seats[1].isAi).toBe(true)
    expect(frame?.seats[1].aiDifficulty).toBe('easy')
  })

  it('parses benchmark CLI args, builds balanced seat-swapped plans, and summarizes win rates & latency', () => {
    const parsed = parseBenchmarkArgs([
      '--tier-a', 'hard',
      '--tier-b', 'easy',
      '--games', '6',
      '--players', '2',
      '--seed', '99',
      '--max-turns', '25',
    ])
    expect(parsed.tierA).toBe('hard')
    expect(parsed.tierB).toBe('easy')
    expect(parsed.games).toBe(6)
    expect(parsed.players).toBe(2)
    expect(parsed.seed).toBe(99)
    expect(parsed.maxTurns).toBe(25)
    expect(parsed.matchups).toEqual([{ tierA: 'hard', tierB: 'easy' }])

    const multi = parseBenchmarkArgs(['--tiers', 'easy,medium,hard'])
    expect(multi.matchups).toEqual([
      { tierA: 'medium', tierB: 'easy' },
      { tierA: 'hard', tierB: 'easy' },
      { tierA: 'hard', tierB: 'medium' },
    ])

    const fallbackDecks = getBuiltinFallbackDecks(null)
    const plan = buildBalancedGamePlan({
      tierA: 'medium',
      tierB: 'easy',
      decks: fallbackDecks,
      games: 4,
      players: 2,
      seed: 7,
    })
    expect(plan).toHaveLength(4)
    expect(plan[0].policies).toEqual(['medium', 'easy'])
    expect(plan[1].policies).toEqual(['easy', 'medium'])
    expect(plan[0].decks.map((d) => d.deckName)).toEqual(plan[1].decks.map((d) => d.deckName))
    expect(plan[0].seed).toBe(plan[1].seed)

    const summary = summarizeBenchmarkResults(
      [
        {
          ok: true,
          outcome: 'completed',
          policies: ['medium', 'easy'],
          winnerSeatId: 1,
          turnNumber: 9,
          durationMs: 200,
          decisionTimesMsBySeat: { 1: [1.2, 2.4, 3.0], 2: [0.5, 0.8, 1.1] },
        },
        {
          ok: true,
          outcome: 'completed',
          policies: ['easy', 'medium'],
          winnerSeatId: 2,
          turnNumber: 11,
          durationMs: 220,
          decisionTimesMsBySeat: { 1: [0.6, 0.9], 2: [1.5, 2.1] },
        },
        {
          ok: true,
          outcome: 'turn-limit-draw',
          policies: ['medium', 'easy'],
          winnerSeatId: null,
          turnNumber: 25,
          durationMs: 300,
          decisionTimesMsBySeat: { 1: [1.8], 2: [0.7] },
        },
      ],
      { tierA: 'medium', tierB: 'easy' },
    )

    expect(summary.games).toBe(3)
    expect(summary.completed).toBe(2)
    expect(summary.draws).toBe(1)
    expect(summary.errors).toBe(0)
    expect(summary.avgTurns).toBe(15)
    expect(summary.byTier.medium.wins).toBe(2)
    expect(summary.byTier.medium.losses).toBe(0)
    expect(summary.byTier.medium.draws).toBe(1)
    expect(summary.byTier.medium.winRate).toBe(66.7)
    expect(summary.byTier.easy.wins).toBe(0)
    expect(summary.byTier.easy.losses).toBe(2)
    expect(summary.byTier.medium.latency.count).toBe(6)
    expect(summary.byTier.easy.latency.count).toBe(6)

    const md = formatBenchmarkMarkdown(summary, { title: 'Medium vs Easy' })
    expect(md).toContain('### Medium vs Easy')
    expect(md).toContain('| `medium` | 3 | 2 | 66.7% |')
    expect(md).toContain('| `easy` | 3 | 0 | 0.0% |')

    expect(computeLatencyStats([1, 2, 3, 4, 10])).toMatchObject({
      count: 5,
      p50Ms: 3,
      p95Ms: 10,
      maxMs: 10,
    })
  })
})

describe('AI Wave 1: Live Socket Round-Trip & Mixed-Policy Headless Self-Play', () => {
  let tempDir = ''
  let catalog: Awaited<ReturnType<typeof createReadOnlyCardCatalog>> | null = null
  let server: Awaited<ReturnType<typeof createTableServer>> | null = null
  let serverUrl = ''

  beforeAll(async () => {
    tempDir = join(tmpdir(), `the-mill-ai-wave1-test-${process.pid}-${randomUUID().slice(0, 8)}`)
    mkdirSync(tempDir, { recursive: true })
    const dbPath = resolve('data/cards.sqlite')
    catalog = await createReadOnlyCardCatalog(dbPath)
    server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      savedDecksPath: join(tempDir, 'saved-decks.json'),
      tableStatePath: join(tempDir, 'table-state.json'),
      aiDecksDir: join(tempDir, 'empty-ai-decks'),
      cardDatabasePath: dbPath,
      cardCatalog: catalog,
    })
    const port = await server.listen(0, '127.0.0.1')
    serverUrl = `http://127.0.0.1:${port}`
  }, 30_000)

  afterAll(async () => {
    if (server) await server.close()
    if (catalog) catalog.close()
    if (tempDir) {
      try {
        rmSync(tempDir, { recursive: true, force: true })
      } catch {
        // Ignore Windows cleanup race
      }
    }
  })

  it('adds Easy and Hard AI seats over Socket.IO and serializes aiDifficulty in table-state & tableMeta', async () => {
    const resetRes = await fetch(`${serverUrl}/api/test/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preserveClaims: false }),
    })
    expect(resetRes.ok).toBe(true)

    const human = await connectBotSocket(serverUrl, { timeoutMs: 5000 })
    try {
      const claim = await emitAck(human.socket, 'claim-seat', { seatId: 1, playerName: 'Human' }, 5000)
      expect(claim.ok).toBe(true)

      const addEasy = await emitAck(
        human.socket,
        'add-ai-seat',
        { seatId: 2, deckSource: 'random', difficulty: 'easy', policy: 'easy' },
        15_000,
      )
      expect(addEasy.ok).toBe(true)
      expect(addEasy.difficulty).toBe('easy')
      expect(addEasy.policy).toBe('easy')

      const prevSeatsVer = human.state.seatsVersion
      const prevTurnVer = human.state.turnVersion
      const addHard = await emitAck(
        human.socket,
        'add-ai-seat',
        { seatId: 3, deckSource: 'random', difficulty: 'hard' },
        15_000,
      )
      expect(addHard.ok).toBe(true)
      expect(addHard.difficulty).toBe('hard')
      expect(addHard.policy).toBe('hard')

      await human.state.waitForUpdate(prevSeatsVer, prevTurnVer, 2000)

      const seat1 = human.state.seats?.find((s: { id: number }) => s.id === 1)
      const seat2 = human.state.seats?.find((s: { id: number }) => s.id === 2)
      const seat3 = human.state.seats?.find((s: { id: number }) => s.id === 3)
      expect(seat1?.aiDifficulty).toBeNull()
      expect(seat2?.isAi).toBe(true)
      expect(seat2?.aiDifficulty).toBe('easy')
      expect(seat3?.isAi).toBe(true)
      expect(seat3?.aiDifficulty).toBe('hard')

      const tablesRes = await emitAck(human.socket, 'list-tables', undefined, 5000)
      expect(tablesRes.ok).toBe(true)
      const defaultTable = tablesRes.tables?.find((t: { id: string }) => t.id === 'default')
      expect(defaultTable?.seats?.find((s: { id: number }) => s.id === 2)?.aiDifficulty).toBe('easy')
      expect(defaultTable?.seats?.find((s: { id: number }) => s.id === 3)?.aiDifficulty).toBe('hard')

      const rmEasy = await emitAck(human.socket, 'remove-ai-seat', { seatId: 2 }, 5000)
      const rmHard = await emitAck(human.socket, 'remove-ai-seat', { seatId: 3 }, 5000)
      expect(rmEasy.ok).toBe(true)
      expect(rmHard.ok).toBe(true)
    } finally {
      human.socket.disconnect()
    }
  }, 30_000)

  it('runs a mixed-policy headless game (policies: ["v1", "easy"]) and records per-seat decision latency', async () => {
    const decks = getBuiltinFallbackDecks(catalog)
    const result = await runHeadlessGame({
      serverUrl,
      serverRef: server,
      decks: [decks[0], decks[1]],
      policies: ['v1', 'easy'],
      seed: 17,
      maxTurns: 4,
    })

    expect(result.ok).toBe(true)
    expect(result.policies).toEqual(['v1', 'easy'])
    expect(result.decisionLatencyBySeat[1].count).toBeGreaterThan(0)
    expect(result.decisionLatencyBySeat[2].count).toBeGreaterThan(0)
    expect(result.decisionLatencyBySeat[1].maxMs).toBeGreaterThanOrEqual(result.decisionLatencyBySeat[1].p50Ms)
    expect(result.decisionLatencyBySeat[2].maxMs).toBeGreaterThanOrEqual(result.decisionLatencyBySeat[2].p50Ms)

    const benchSummary = summarizeBenchmarkResults([result], { tierA: 'v1', tierB: 'easy' })
    expect(benchSummary.games).toBe(1)
    expect(benchSummary.errors).toBe(0)
    expect(benchSummary.byTier.v1.latency.count).toBe(result.decisionLatencyBySeat[1].count)
    expect(benchSummary.byTier.easy.latency.count).toBe(result.decisionLatencyBySeat[2].count)
  }, 30_000)
})
