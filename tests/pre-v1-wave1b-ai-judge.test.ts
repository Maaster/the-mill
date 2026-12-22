import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, relative, resolve } from 'node:path'
import { Server as SocketIOServer } from 'socket.io'
import { describe, expect, it, vi } from 'vitest'
import {
  getLandManaAbilityChoices as sharedGetLandManaAbilityChoices,
  hasCardSubtype as sharedHasCardSubtype,
  isLandManaOptionAvailable as sharedIsLandManaOptionAvailable,
} from '../shared/auto-tap.ts'
import { createAiSeatManager } from '../server/ai/ai-seat-manager.mjs'
import {
  chooseAction,
  chooseActionV1,
  createRng,
  getCandidateActions,
  getEffectDecisionActions,
  solveManaForCost,
} from '../server/ai/bot-core.mjs'
import {
  BUILTIN_FALLBACK_CARDS,
  BUILTIN_FALLBACK_DECK_SPECS,
  getBuiltinFallbackDecks,
} from '../server/ai/deck-loader.mjs'
import { runHeadlessBatch } from '../server/ai/headless-runner.mjs'
import {
  getLandManaAbilityChoices,
  hasCardSubtype,
  isLandManaOptionAvailable,
} from '../server/ai/mana-solver.mjs'
import { manaPaymentWays } from '../server/engine/decisions.mjs'
import { cloneWithSymbols, probeJudgeAction } from '../server/judge/action-probe.mjs'
import { inspectCardForJudge } from '../server/judge/card-inspector.mjs'
import { createJudgeService } from '../server/judge/judge-service.mjs'
import { callJudgeLlm } from '../server/judge/llm-client.mjs'
import {
  canViewerSeeLocatedCard,
  findCardInGame,
  HIDDEN_OR_NOT_FOUND_REASON,
} from '../server/judge/visibility.mjs'

function makeSeat(id: number, overrides: Record<string, any> = {}) {
  return {
    id,
    occupied: true,
    resumeToken: `tok-${id}`,
    ownerSocketId: `sock-${id}`,
    playerName: `Player ${id}`,
    isAi: false,
    isEliminated: false,
    lifeTotal: 40,
    energyCounters: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    sideboard: [],
    sideboardCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    commanderCount: 0,
    partnerCount: 0,
    openingHandLockedIn: true,
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, any> = {}) {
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
    attackersFinalized: false,
    blockersFinalized: false,
    damageResolved: false,
    landPlaysThisTurn: 1,
    additionalLandPlaysThisTurn: 0,
    continuousEffects: [],
    playerEffects: [],
    ...overrides,
  }
}

function jsonResponse(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  }
}

describe('Wave 1B — 1. server/ai bug fixes & lifecycle protections', () => {
  it('1.1 cancels in-flight addAiSeat & reattachAiSeat when detachAllAiSeats/removeAllAiSeats increments lifecycleEpoch and cleans up dirty seat on import-deck failure', async () => {
    const httpServer = createServer()
    const io = new SocketIOServer(httpServer)
    let failImport = false
    let releaseClaim: (() => void) | null = null
    let releaseResume: (() => void) | null = null

    const seats: any[] = [
      { id: 1, resumeToken: null, isAi: false, aiConfig: null, playerName: 'Unclaimed 1' },
      { id: 2, resumeToken: null, isAi: false, aiConfig: null, playerName: 'Unclaimed 2' },
      { id: 3, resumeToken: 'persisted-tok-3', isAi: true, aiConfig: { policy: 'v1', stepDelayMs: 25 }, playerName: 'Persisted AI' },
    ]

    io.on('connection', (socket) => {
      socket.on('claim-seat', (seatId, ack) => {
        if (seatId === 1) {
          releaseClaim = () => ack({ ok: true })
          return
        }
        ack({ ok: true })
      })
      socket.on('import-deck', (_payload, ack) => {
        if (failImport) {
          ack({ ok: false, error: 'Deck validation failed' })
          return
        }
        ack({ ok: true })
      })
      socket.on('leave-seat', (ack) => {
        if (typeof ack === 'function') ack({ ok: true })
      })
      socket.on('resume-seat', (_tok, ack) => {
        releaseResume = () => ack({ ok: true })
      })
    })

    await new Promise<void>((res) => httpServer.listen(0, '127.0.0.1', () => res()))
    const port = (httpServer.address() as any).port
    const serverUrl = `http://127.0.0.1:${port}`

    const fallbackDecks = getBuiltinFallbackDecks(null)
    const savedDecks = [{
      id: 'd1',
      name: fallbackDecks[0].deckName,
      commanderCards: fallbackDecks[0].commanderCards,
      mainDeck: fallbackDecks[0].mainDeck,
      sideboard: [],
    }]

    const manager = createAiSeatManager({
      getServerUrl: () => serverUrl,
      seats,
      getTurnState: () => ({ gameStarted: false, rulesEnabled: false, turnNumber: 0 }),
      savedDecks,
      cardCatalog: null,
      aiDecksDir: null,
      defaultStepDelayMs: 20,
    })

    try {
      // A) Cancel addAiSeat mid-await via detachAllAiSeats()
      const pendingAdd = manager.addAiSeat({ seatId: 1, deckSource: 'saved', deckId: 'saved:d1' })
      const waitClaim = Date.now() + 2000
      while (!releaseClaim && Date.now() < waitClaim) {
        await new Promise((r) => setTimeout(r, 10))
      }
      expect(releaseClaim).toBeTypeOf('function')
      manager.detachAllAiSeats()
      releaseClaim!()

      const cancelledAdd = await pendingAdd
      expect(cancelledAdd.ok).toBe(false)
      expect(manager.isAiSeat(1)).toBe(false)
      expect(manager.getAiSeatIds()).toEqual([])
      expect(seats[0].isAi).toBe(false)
      expect(seats[0].aiConfig).toBeNull()

      // B) Cancel reattachAiSeat mid-await via detachAllAiSeats()
      const pendingReattach = manager.reattachAiSeat(seats[2])
      const waitResume = Date.now() + 2000
      while (!releaseResume && Date.now() < waitResume) {
        await new Promise((r) => setTimeout(r, 10))
      }
      expect(releaseResume).toBeTypeOf('function')
      manager.detachAllAiSeats()
      releaseResume!()

      const cancelledReattach = await pendingReattach
      expect(cancelledReattach.ok).toBe(false)
      expect(manager.isAiSeat(3)).toBe(false)

      // C) import-deck failure resets seat.isAi, seat.aiConfig, and restores seat.playerName
      failImport = true
      const failedImportRes = await manager.addAiSeat({
        seatId: 2,
        deckSource: 'saved',
        deckId: 'saved:d1',
        aiName: 'Dirty Bot Name',
      })
      expect(failedImportRes.ok).toBe(false)
      expect(seats[1].isAi).toBe(false)
      expect(seats[1].aiConfig).toBeNull()
      expect(seats[1].playerName).toBe('Unclaimed 2')
      expect(manager.isAiSeat(2)).toBe(false)
    } finally {
      manager.removeAllAiSeats()
      io.close()
      await new Promise<void>((res) => httpServer.close(() => res()))
    }
  })

  it('1.2 guards empty chooseOption, assigns deterministic actionKeys, and halts live retries until a new stateSeq / board state arrives', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const turnState = makeTurnState()

    // Empty chooseOption returns [] (chooseAction returns null) instead of { value: '' }
    const emptyOptionChoice = {
      kind: 'effect-decision',
      chooserSeatId: 1,
      procedureId: 'proc-empty',
      decision: {
        type: 'chooseOption',
        chooserSeatId: 1,
        prompt: 'Pick one',
        options: [],
      },
    }
    expect(getEffectDecisionActions(seats, turnState, seats[0], emptyOptionChoice, createRng(1))).toEqual([])
    const seatWithEmpty = makeSeat(1, { pendingRulesChoice: emptyOptionChoice })
    expect(getCandidateActions([seatWithEmpty, makeSeat(2)], turnState, 1)).toEqual([])
    expect(chooseAction([seatWithEmpty, makeSeat(2)], turnState, 1, { policy: 'v1' })).toBeNull()

    // Deterministic actionKeys prevent re-selecting rejected decision choices
    const singleOptionChoice = {
      kind: 'effect-decision',
      chooserSeatId: 1,
      procedureId: 'proc-opt-1',
      decision: {
        type: 'chooseOption',
        chooserSeatId: 1,
        prompt: 'Choose color',
        options: [{ value: 'blue', label: 'Blue' }],
      },
    }
    const firstActions = getEffectDecisionActions(seats, turnState, seats[0], singleOptionChoice, createRng(1))
    expect(firstActions).toHaveLength(1)
    expect(firstActions[0].actionKey).toBeTruthy()

    const failedActionKeys = new Set([firstActions[0].actionKey])
    const afterFailure = getEffectDecisionActions(
      seats,
      turnState,
      seats[0],
      singleOptionChoice,
      createRng(1),
      { failedActionKeys },
    )
    expect(afterFailure).toEqual([])
  })

  it('1.2b halts live bot socket retries when rejections exhaust untried actions on a fingerprint, and resumes on new stateSeq', async () => {
    const httpServer = createServer()
    const io = new SocketIOServer(httpServer)
    let keywordResolveAttempts = 0
    let acceptChoices = false
    let serverSocketRef: any = null

    const seats: any[] = [
      { id: 1, resumeToken: 'ai-resume-1', isAi: true, aiConfig: { policy: 'v1', stepDelayMs: 15 }, playerName: 'AI 1' },
    ]

    const makeBrokenChoiceView = (seq: number) => ({
      stateSeq: seq,
      seats: [
        makeSeat(1, {
          pendingRulesChoice: {
            kind: 'effect-decision',
            chooserSeatId: 1,
            procedureId: 'proc-stall-1',
            decision: {
              type: 'look',
              chooserSeatId: 1,
              prompt: 'Look at top card',
              cards: [{ id: 'c1', name: 'Forest', seatId: 1 }],
            },
          },
        }),
        makeSeat(2),
      ],
      turnState: makeTurnState({ prioritySeatId: null }),
    })

    io.on('connection', (socket) => {
      serverSocketRef = socket
      socket.on('resume-seat', (_tok, ack) => {
        ack({ ok: true })
        socket.emit('table-sync', makeBrokenChoiceView(1))
      })
      socket.on('resolve-keyword-choice', (_payload, ack) => {
        keywordResolveAttempts += 1
        if (!acceptChoices) {
          ack({ ok: false, error: 'Simulated server rejection' })
          return
        }
        ack({ ok: true })
      })
    })

    await new Promise<void>((res) => httpServer.listen(0, '127.0.0.1', () => res()))
    const port = (httpServer.address() as any).port
    const manager = createAiSeatManager({
      getServerUrl: () => `http://127.0.0.1:${port}`,
      seats,
      getTurnState: () => makeTurnState(),
      savedDecks: [],
      cardCatalog: null,
      aiDecksDir: null,
      defaultStepDelayMs: 15,
    })

    try {
      const res = await manager.reattachAiSeat(seats[0])
      expect(res.ok).toBe(true)

      // Wait 180ms (~12 step intervals): without stall protection this would spam 10+ retries;
      // with stall protection it tries once and stops completely!
      await new Promise((r) => setTimeout(r, 180))
      expect(keywordResolveAttempts).toBe(1)

      // Once server emits a new stateSeq, the bot wakes up and resolves cleanly
      acceptChoices = true
      serverSocketRef.emit('table-sync', makeBrokenChoiceView(2))
      const deadline = Date.now() + 1000
      while (keywordResolveAttempts < 2 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 15))
      }
      expect(keywordResolveAttempts).toBe(2)
    } finally {
      manager.detachAllAiSeats()
      io.close()
      await new Promise<void>((res) => httpServer.close(() => res()))
    }
  })

  it('1.3 handles hybrid, Phyrexian (life2), and {2/C} (generic2) in mana-solver & payCost decisions and falls back to decline after post-tap rejection', async () => {
    // A) Phyrexian 'life2': 0 mana when lifeTotal >= 3 and life payment allowed; rejected when lifeTotal < 3 or prohibited
    const healthySeat = makeSeat(1, { lifeTotal: 3 })
    const solvedPhyrexian = solveManaForCost([healthySeat, makeSeat(2)], healthySeat, {
      hybrid: [['white', 'life2']],
    })
    expect(solvedPhyrexian.canPay).toBe(true)
    expect(solvedPhyrexian.chosenWay).toBe('life2')
    expect(solvedPhyrexian.selections).toEqual([])

    const lowLifeSeat = makeSeat(1, { lifeTotal: 2 })
    expect(solveManaForCost([lowLifeSeat, makeSeat(2)], lowLifeSeat, { hybrid: [['white', 'life2']] }).canPay).toBe(false)

    const prohibitedSeat = makeSeat(1, { lifeTotal: 20, cantLoseLife: true })
    expect(solveManaForCost([prohibitedSeat, makeSeat(2)], prohibitedSeat, { hybrid: [['white', 'life2']] }).canPay).toBe(false)

    // B) 'generic2' ({2/C} / {2/W}): solved with 2 generic mana sources, never treated as a literal 'generic2' color key
    const twoMountainsSeat = makeSeat(1, {
      battlefieldCards: [
        { id: 'm1', name: 'Mountain', type_line: 'Basic Land — Mountain', rotation: 0, basicLandManaColor: 'red' },
        { id: 'm2', name: 'Mountain', type_line: 'Basic Land — Mountain', rotation: 0, basicLandManaColor: 'red' },
      ],
    })
    const solvedGeneric2 = solveManaForCost([twoMountainsSeat, makeSeat(2)], twoMountainsSeat, {
      hybrid: [['colorless', 'generic2']],
    })
    expect(solvedGeneric2.canPay).toBe(true)
    expect(solvedGeneric2.chosenWay).toBe('generic2')
    expect(solvedGeneric2.resolvedCost).toEqual({ generic: 2 })
    expect(solvedGeneric2.selections).toHaveLength(2)

    // C) decision-responder payCost with empty mana pool & lands on board submits exact hybrid way matching manaPaymentWays
    const multiHybridCost = { hybrid: [['white', 'blue'], ['black', 'red']] }
    const validServerWays = manaPaymentWays(multiHybridCost).map((w: any) => w.value)
    const plainsAndSwampSeat = makeSeat(1, {
      battlefieldCards: [
        { id: 'p1', name: 'Plains', type_line: 'Basic Land — Plains', rotation: 0, basicLandManaColor: 'white' },
        { id: 's1', name: 'Swamp', type_line: 'Basic Land — Swamp', rotation: 0, basicLandManaColor: 'black' },
      ],
    })
    const payCostPending = {
      kind: 'effect-decision',
      chooserSeatId: 1,
      procedureId: 'proc-hybrid-pay',
      decision: {
        type: 'payCost',
        chooserSeatId: 1,
        prompt: 'Pay {W/U}{B/R}?',
        cost: multiHybridCost,
        canPay: false,
        ways: [],
        payLabel: 'Pay',
        declineLabel: 'Decline',
      },
    }
    const payActions = getEffectDecisionActions(
      [plainsAndSwampSeat, makeSeat(2)],
      makeTurnState({ prioritySeatId: null }),
      plainsAndSwampSeat,
      payCostPending,
      createRng(1),
    )
    expect(payActions).toHaveLength(1)
    expect(payActions[0].payload).toEqual({ value: 'white+black' })
    expect(validServerWays).toContain(payActions[0].payload.value)
    expect(payActions[0].manaPlan).toHaveLength(2)

    // D) Live mana-tap mutation followed by resolve-keyword-choice rejection falls back to 'decline' instead of looping
    const httpServer = createServer()
    const io = new SocketIOServer(httpServer)
    const submittedPayValues: string[] = []
    const liveSeats: any[] = [
      { id: 1, resumeToken: 'ai-pay-1', isAi: true, aiConfig: { policy: 'v1', stepDelayMs: 15 }, playerName: 'AI Pay' },
    ]
    let plainsTapped = false
    let decisionClosed = false

    const emitCurrentSync = (socket: any, seq: number) => {
      socket.emit('table-sync', {
        stateSeq: seq,
        seats: [
          makeSeat(1, {
            manaCounters: { white: plainsTapped ? 1 : 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
            battlefieldCards: [
              { id: 'p1', name: 'Plains', type_line: 'Basic Land — Plains', rotation: plainsTapped ? 90 : 0, basicLandManaColor: 'white' },
            ],
            pendingRulesChoice: decisionClosed
              ? null
              : {
                  kind: 'effect-decision',
                  chooserSeatId: 1,
                  procedureId: 'proc-pay-reject',
                  decision: {
                    type: 'payCost',
                    chooserSeatId: 1,
                    prompt: 'Pay {W/U}?',
                    mana: { hybrid: [['white', 'blue']] },
                    canPay: plainsTapped,
                    ways: plainsTapped ? [{ value: 'white', label: 'Pay {W}' }] : [],
                    payLabel: 'Pay',
                    declineLabel: 'Decline',
                  },
                },
          }),
          makeSeat(2),
        ],
        turnState: makeTurnState({ prioritySeatId: decisionClosed ? 2 : null }),
      })
    }

    io.on('connection', (socket) => {
      socket.on('resume-seat', (_tok, ack) => {
        ack({ ok: true })
        emitCurrentSync(socket, 1)
      })
      socket.on('tap-land-for-mana', (_payload, ack) => {
        plainsTapped = true
        emitCurrentSync(socket, 2)
        ack({ ok: true })
      })
      socket.on('resolve-keyword-choice', (payload, ack) => {
        submittedPayValues.push(payload?.value)
        if (payload?.value !== 'decline') {
          ack({ ok: false, error: 'Cannot pay restricted mana' })
          return
        }
        decisionClosed = true
        emitCurrentSync(socket, 3)
        ack({ ok: true })
      })
    })

    await new Promise<void>((res) => httpServer.listen(0, '127.0.0.1', () => res()))
    const port = (httpServer.address() as any).port
    const manager = createAiSeatManager({
      getServerUrl: () => `http://127.0.0.1:${port}`,
      seats: liveSeats,
      getTurnState: () => makeTurnState(),
      savedDecks: [],
      cardCatalog: null,
      aiDecksDir: null,
      defaultStepDelayMs: 15,
    })

    try {
      await manager.reattachAiSeat(liveSeats[0])
      const deadline = Date.now() + 1500
      while (!decisionClosed && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 15))
      }
      expect(decisionClosed).toBe(true)
      expect(submittedPayValues).toEqual(['white', 'decline'])
    } finally {
      manager.detachAllAiSeats()
      io.close()
      await new Promise<void>((res) => httpServer.close(() => res()))
    }
  })

  it('1.4 forwards planechase: true in runHeadlessBatch to runHeadlessGame', async () => {
    const fallbackDecks = getBuiltinFallbackDecks(null)
    let observedPlanechaseEnabled = false
    const stubCatalog = {
      findPlayableCardByName: (name: string) => BUILTIN_FALLBACK_CARDS[name.toLowerCase()] ?? null,
      findCardsByType: () => [],
      getCreatureTypes: () => ['Elf', 'Goblin'],
      getStatus: () => ({ ready: true }),
      isImporting: () => false,
      close: () => {},
    }

    const summary = await runHeadlessBatch({
      decks: fallbackDecks,
      games: 1,
      seed: 77,
      maxTurns: 1,
      maxTotalActions: 12,
      planechase: true,
      cardCatalog: stubCatalog,
      onGameComplete: () => {
        observedPlanechaseEnabled = true
      },
    })

    expect(observedPlanechaseEnabled).toBe(true)
    expect(summary.errors).toBe(0)
    expect(summary.games).toBe(1)
  }, 25000)

  it('1.5 selects forced / goaded 0-power and negative-EV attackers against the least-negative legal target instead of passing priority', () => {
    const goadedZeroPower = {
      id: 'dork-0',
      name: 'Ornithopter',
      type_line: 'Artifact Creature — Thopter',
      power: '0',
      toughness: '2',
      keywords: ['Flying'],
      rotation: 0,
      enteredTurnNumber: 1,
      goadedBySeatIds: [2],
    }
    const forcedSmall = {
      id: 'bear-forced',
      name: 'Goblin Brigand',
      type_line: 'Creature — Goblin',
      power: '2',
      toughness: '2',
      oracle_text: 'Goblin Brigand attacks each combat if able.',
      rotation: 0,
      enteredTurnNumber: 1,
    }

    const seat1 = makeSeat(1, { battlefieldCards: [goadedZeroPower, forcedSmall] })
    // Seat 2 goaded Ornithopter and has a giant flying dragon; Seat 3 has a 5/5 ground wall (so 0/2 flyer is safe vs Seat 3!)
    const seat2 = makeSeat(2, {
      battlefieldCards: [
        { id: 'dragon-2', name: 'Shivan Dragon', type_line: 'Creature — Dragon', power: '5', toughness: '5', keywords: ['Flying'], rotation: 0 },
      ],
    })
    const seat3 = makeSeat(3, {
      battlefieldCards: [
        { id: 'baloth-3', name: 'Baloth', type_line: 'Creature — Beast', power: '3', toughness: '3', rotation: 0 },
      ],
    })
    const ts = makeTurnState({ step: 'declareAttackers', attackersFinalized: false })

    // Step 1: goaded 0-power Ornithopter MUST attack (and attacks non-goader Seat 3 rather than Seat 2 or passing!)
    const candidates1 = getCandidateActions([seat1, seat2, seat3], ts, 1)
    const chosen1 = chooseActionV1([seat1, seat2, seat3], ts, 1, candidates1)
    expect(chosen1?.kind).toBe('declare-attacker')
    expect(chosen1?.isForcedAttacker).toBe(true)
    expect(chosen1?.cardId).toBe('dork-0')
    expect(chosen1?.payload.defenderSeatId).toBe(3)

    // Step 2: negative-EV 2/2 forced Goblin Brigand faces 5/5 Dragon (Seat 2) vs 3/3 Baloth (Seat 3) -> attacks least-negative Seat 3 instead of passing!
    const ts2 = makeTurnState({
      step: 'declareAttackers',
      attackersFinalized: false,
      attackers: [{ cardId: 'dork-0', defenderSeatId: 3 }],
    })
    const candidates2 = getCandidateActions([seat1, seat2, seat3], ts2, 1)
    const chosen2 = chooseActionV1([seat1, seat2, seat3], ts2, 1, candidates2)
    expect(chosen2?.kind).toBe('declare-attacker')
    expect(chosen2?.isForcedAttacker).toBe(true)
    expect(chosen2?.cardId).toBe('bear-forced')
    expect(chosen2?.payload.defenderSeatId).toBe(3)
  })

  it('1.6 deduplicates land mana helpers with shared/auto-tap.ts (checking both chargeCounters and counters.charge) and unifies spell target planning', () => {
    expect(hasCardSubtype).toBe(sharedHasCardSubtype)
    expect(getLandManaAbilityChoices).toBe(sharedGetLandManaAbilityChoices)
    expect(isLandManaOptionAvailable).toBe(sharedIsLandManaOptionAvailable)
    expect(BUILTIN_FALLBACK_DECK_SPECS).toHaveLength(2)

    const vividOption = { colors: ['blue'], activationCondition: { type: 'chargeCountersAtLeast', minimum: 1 } }
    const seatTopLevelCharge = makeSeat(1, {
      battlefieldCards: [{ id: 'v1', name: 'Vivid Creek', type_line: 'Land', chargeCounters: 1 }],
    })
    const seatNestedCharge = makeSeat(1, {
      battlefieldCards: [{ id: 'v2', name: 'Vivid Creek', type_line: 'Land', counters: { charge: 1 } }],
    })
    const seatZeroCharge = makeSeat(1, {
      battlefieldCards: [{ id: 'v3', name: 'Vivid Creek', type_line: 'Land', chargeCounters: 0 }],
    })
    expect(isLandManaOptionAvailable([seatTopLevelCharge], 'v1', vividOption)).toBe(true)
    expect(isLandManaOptionAvailable([seatNestedCharge], 'v2', vividOption)).toBe(true)
    expect(isLandManaOptionAvailable([seatZeroCharge], 'v3', vividOption)).toBe(false)

    // Normal hand spell casting now supports pairedTargetRequirements & artifact/planeswalker target kinds via spell-casting-planner.mjs
    const me = makeSeat(1, {
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 3, colorless: 0 },
      battlefieldCards: [
        { id: 'my-bear', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', rotation: 0 },
      ],
      handCards: [
        {
          id: 'prey-upon',
          name: 'Prey Upon',
          type_line: 'Sorcery',
          mana_cost: '{G}',
          oracle_text: 'Target creature you control fights target creature you don\'t control.',
          rulesSpell: {
            speed: 'sorcery',
            pairedTargetRequirements: [
              { requireCreature: true, requireController: true },
              { requireCreature: true, requireOpponentControlled: true },
            ],
          },
        },
        {
          id: 'naturalize',
          name: 'Smelt',
          type_line: 'Instant',
          mana_cost: '{G}',
          oracle_text: 'Destroy target artifact.',
          rulesSpell: {
            speed: 'instant',
            targetKind: 'artifact',
          },
        },
      ],
    })
    const opp = makeSeat(2, {
      battlefieldCards: [
        { id: 'opp-elf', name: 'Llanowar Elves', type_line: 'Creature — Elf', power: '1', toughness: '1', rotation: 0 },
        { id: 'opp-ring', name: 'Sol Ring', type_line: 'Artifact', rotation: 0 },
      ],
    })
    const actions = getCandidateActions([me, opp], makeTurnState(), 1)
    const preyCast = actions.find((a: any) => a.cardId === 'prey-upon')
    expect(preyCast?.payload).toMatchObject({
      cardId: 'prey-upon',
      targetCardId: 'my-bear',
      secondTargetCardId: 'opp-elf',
    })
    const artifactCast = actions.find((a: any) => a.cardId === 'naturalize')
    expect(artifactCast?.payload).toMatchObject({
      cardId: 'naturalize',
      targetCardId: 'opp-ring',
    })
  })
})

describe('Wave 1B — 2. server/judge privacy, accuracy & LLM tool-loop fixes', () => {
  it('2.1 redacts face-down attacker names in probeCombat across Private opponent and Public scopes', () => {
    const secretMorph = {
      id: 'atk-morph-1',
      ownerSeatId: 2,
      name: 'Akroma, Angel of Fury',
      printedName: 'Akroma, Angel of Fury',
      type_line: 'Legendary Creature — Angel',
      power: '6',
      toughness: '6',
      rotation: 90,
      isFlipped: true,
      isMorphedFaceDown: true,
    }
    const tappedBlocker = {
      id: 'blk-tapped',
      ownerSeatId: 1,
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '2',
      rotation: 90,
    }
    const untappedBlocker = {
      id: 'blk-untapped',
      ownerSeatId: 1,
      name: 'Hill Giant',
      type_line: 'Creature — Giant',
      power: '3',
      toughness: '3',
      rotation: 0,
    }

    const seats = [
      makeSeat(1, { battlefieldCards: [tappedBlocker, untappedBlocker] }),
      makeSeat(2, { battlefieldCards: [secretMorph] }),
    ]
    const turnState = makeTurnState({
      activeSeatId: 2,
      prioritySeatId: 1,
      step: 'declareBlockers',
      attackers: [{ cardId: 'atk-morph-1', defenderSeatId: 1 }],
    })

    for (const viewerSeatId of [1, null]) {
      const illegalBlockProbe = probeJudgeAction({
        seats,
        turnState,
        viewerSeatId,
        cardId: 'blk-tapped',
        actionType: 'block',
        targetCardId: 'atk-morph-1',
      })
      expect(JSON.stringify(illegalBlockProbe)).not.toContain('Akroma')
      const blockBlocker = illegalBlockProbe.blockers.find((b: any) => b.code === 'block_illegal')
      expect(blockBlocker?.details?.attackerName).toBe('Face-down creature')

      const legalBlockProbe = probeJudgeAction({
        seats,
        turnState,
        viewerSeatId,
        cardId: 'blk-untapped',
        actionType: 'block',
        targetCardId: 'atk-morph-1',
      })
      expect(JSON.stringify(legalBlockProbe)).not.toContain('Akroma')
      expect(legalBlockProbe.legalActions).toContainEqual({
        action: 'block',
        label: 'Block Face-down creature',
      })
    }
  })

  it('2.2 closes cardId existence oracle in action-probe and resolves libraryTop + unexpanded sideboard in findCardInGame', () => {
    const topSecret = { id: 'top-secret-1', name: 'Time Walk', type_line: 'Sorcery' }
    const oppHandSecret = { id: 'opp-hand-1', name: 'Black Lotus', type_line: 'Artifact' }
    const seat1 = makeSeat(1, {
      mainDeck: [{ id: 'deep-1', name: 'Island', type_line: 'Basic Land — Island' }, topSecret],
      // Unexpanded legacy sideboard entry (sideboardCards is empty)
      sideboardCards: [],
      sideboard: [{ id: 'sb-legacy-1', name: 'Rest in Peace', type_line: 'Enchantment', quantity: 1 }],
    })
    const seat2 = makeSeat(2, {
      handCards: [oppHandSecret],
      sideboardCards: [],
      sideboard: [{ id: 'opp-sb-1', name: 'Force of Will', type_line: 'Instant', quantity: 1 }],
    })
    const ts = makeTurnState()

    // Existence oracle check: missing card, hidden opponent hand, hidden libraryTop, and hidden opponent sideboard all return identical error
    const missingProbe = probeJudgeAction({ seats: [seat1, seat2], turnState: ts, viewerSeatId: 1, cardId: 'nonexistent-id' })
    const handProbe = probeJudgeAction({ seats: [seat1, seat2], turnState: ts, viewerSeatId: 1, cardId: 'opp-hand-1' })
    const hiddenTopProbe = probeJudgeAction({ seats: [seat1, seat2], turnState: ts, viewerSeatId: 1, cardId: 'top-secret-1' })
    const oppSbProbe = probeJudgeAction({ seats: [seat1, seat2], turnState: ts, viewerSeatId: 1, cardId: 'opp-sb-1' })

    expect(missingProbe).toEqual({ ok: false, scope: 'private', error: HIDDEN_OR_NOT_FOUND_REASON })
    expect(handProbe).toEqual(missingProbe)
    expect(hiddenTopProbe).toEqual(missingProbe)
    expect(oppSbProbe).toEqual(missingProbe)

    // Card inspector also leaks zero existence oracle for unrevealed libraryTop
    const missingInspect = inspectCardForJudge({ seats: [seat1, seat2], turnState: ts, viewerSeatId: 1, cardId: 'nonexistent-id' })
    const hiddenTopInspect = inspectCardForJudge({ seats: [seat1, seat2], turnState: ts, viewerSeatId: 1, cardId: 'top-secret-1' })
    expect(hiddenTopInspect).toEqual(missingInspect)

    // Unexpanded legacy sideboard resolves for owner in Private scope, hidden in Public scope
    const sbLocated = findCardInGame([seat1, seat2], ts, 'sb-legacy-1')
    expect(sbLocated?.zone).toBe('sideboard')
    expect(canViewerSeeLocatedCard([seat1, seat2], ts, 1, sbLocated).visible).toBe(true)
    expect(canViewerSeeLocatedCard([seat1, seat2], ts, null, sbLocated)).toEqual({
      visible: false,
      reason: HIDDEN_OR_NOT_FOUND_REASON,
    })

    // libraryTop becomes visible when revealed (e.g. temporalAperturePermission)
    ;(seat1 as any).temporalAperturePermission = { turnNumber: 3, cardId: 'top-secret-1' }
    const topLocated = findCardInGame([seat1, seat2], ts, 'top-secret-1')
    expect(topLocated?.zone).toBe('libraryTop')
    expect(canViewerSeeLocatedCard([seat1, seat2], ts, 1, topLocated).visible).toBe(true)
    expect(canViewerSeeLocatedCard([seat1, seat2], ts, 2, topLocated).visible).toBe(true)
    expect(inspectCardForJudge({ seats: [seat1, seat2], turnState: ts, viewerSeatId: null, cardId: 'top-secret-1' }).visible).toBe(true)
  })

  it('2.3 preserves Symbol-keyed turnState trackers across cloneWithSymbols and probeJudgeAction without mutating live state', () => {
    const symTracker = Symbol('wave1b.damageTracker')
    const symMap = Symbol('wave1b.mapTracker')
    const sourceState: any = makeTurnState()
    sourceState[symTracker] = new Set(['card-a', 'card-b'])
    sourceState[symMap] = new Map([['seat-1', { damage: 7 }]])

    const cloned = cloneWithSymbols(sourceState)
    expect(Object.getOwnPropertySymbols(cloned)).toEqual(expect.arrayContaining([symTracker, symMap]))
    expect(cloned[symTracker]).toBeInstanceOf(Set)
    expect([...cloned[symTracker]]).toEqual(['card-a', 'card-b'])
    expect(cloned[symMap].get('seat-1')).toEqual({ damage: 7 })

    // Mutating the clone does NOT mutate sourceState
    cloned[symTracker].add('card-c')
    cloned[symMap].get('seat-1').damage = 99
    expect([...sourceState[symTracker]]).toEqual(['card-a', 'card-b'])
    expect(sourceState[symMap].get('seat-1')).toEqual({ damage: 7 })

    const seats = [
      makeSeat(1, {
        handCards: [{ id: 'f1', name: 'Forest', type_line: 'Basic Land — Forest' }],
      }),
      makeSeat(2),
    ]
    const res = probeJudgeAction({ seats, turnState: sourceState, viewerSeatId: 1, cardId: 'f1', actionType: 'play_land' })
    expect(res.ok).toBe(true)
    expect([...sourceState[symTracker]]).toEqual(['card-a', 'card-b'])
  })

  it('2.4 passes tools + tool_choice: "none" on MAX_TOOL_ROUNDS and retries transient HTTP 429/502/503/504 errors', async () => {
    // A) Transient 429 -> 502 -> 200 retry in callJudgeLlm
    const statuses = [429, 502, 200]
    let callIdx = 0
    const retryFetch = vi.fn(async () => {
      const status = statuses[callIdx++] ?? 200
      if (status !== 200) return jsonResponse({ error: { message: `Transient ${status}` } }, status)
      return jsonResponse({ choices: [{ message: { role: 'assistant', content: 'Recovered!' } }] }, 200)
    })

    const retryRes = await callJudgeLlm({
      messages: [{ role: 'user', content: 'Test' }],
      tools: [{ type: 'function', function: { name: 'noop' } }],
      toolChoice: 'none',
      config: { configured: true, apiKey: 'k', model: 'm', baseUrl: 'https://api.openai.com/v1/chat/completions', timeoutMs: 5000, retryBaseDelayMs: 5 },
      fetchImpl: retryFetch as any,
      maxRetries: 2,
    })
    expect(retryRes.ok).toBe(true)
    expect(retryRes.content).toBe('Recovered!')
    expect(retryFetch).toHaveBeenCalledTimes(3)
    const firstBody = JSON.parse((retryFetch.mock.calls[0] as any)[1].body)
    expect(firstBody.tool_choice).toBe('none')
    expect(firstBody.tools).toHaveLength(1)

    // Also verify 504 is retried
    let count504 = 0
    const fetch504 = vi.fn(async () => {
      count504 += 1
      if (count504 === 1) return jsonResponse({ error: 'Gateway Timeout' }, 504)
      return jsonResponse({ choices: [{ message: { role: 'assistant', content: 'After 504' } }] }, 200)
    })
    const res504 = await callJudgeLlm({
      messages: [{ role: 'user', content: 'Test 504' }],
      config: { configured: true, apiKey: 'k', model: 'm', baseUrl: 'https://api.openai.com/v1/chat/completions', timeoutMs: 5000, retryBaseDelayMs: 5 },
      fetchImpl: fetch504 as any,
    })
    expect(res504.ok).toBe(true)
    expect(fetch504).toHaveBeenCalledTimes(2)

    // B) MAX_TOOL_ROUNDS (round 4) in judge-service sends tools: JUDGE_TOOLS and tool_choice: 'none' (never HTTP 400!)
    const capturedRequests: any[] = []
    const maxRoundFetch = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body)
      capturedRequests.push(body)
      // Simulate OpenAI/Gemini rejecting missing `tools` when tool messages exist in transcript
      const hasToolRole = body.messages.some((m: any) => m.role === 'tool')
      if (hasToolRole && (!Array.isArray(body.tools) || body.tools.length === 0)) {
        return jsonResponse({ error: { message: 'tool messages present without tools definition' } }, 400)
      }
      if (body.tool_choice === 'none') {
        return jsonResponse({
          choices: [{ message: { role: 'assistant', content: 'Final synthesized ruling on MAX_TOOL_ROUNDS.' } }],
        })
      }
      return jsonResponse({
        choices: [{
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: `tc_${capturedRequests.length}`, type: 'function', function: { name: 'get_board_summary', arguments: '{}' } }],
          },
        }],
      })
    })

    const seats = [makeSeat(1), makeSeat(2)]
    const service = createJudgeService({
      getSeats: () => seats,
      getTurnState: () => makeTurnState(),
      fetchImpl: maxRoundFetch as any,
      config: { apiKey: 'test-key', model: 'gemini-3.5-flash-lite', retryBaseDelayMs: 5 },
    })

    const askRes = await service.ask({
      callerSeat: seats[0],
      scope: 'private',
      question: 'Loop tools to MAX_TOOL_ROUNDS',
    })
    expect(askRes.ok).toBe(true)
    expect(askRes.answer).toContain('Final synthesized ruling on MAX_TOOL_ROUNDS.')
    expect(capturedRequests).toHaveLength(5) // rounds 0, 1, 2, 3 ('auto') + round 4 ('none')
    expect(capturedRequests[3].tool_choice).toBe('auto')
    expect(capturedRequests[4].tool_choice).toBe('none')
    expect(capturedRequests[4].tools.length).toBeGreaterThan(0)
  })

  it('3. enforces zero circular imports and < 850 lines across all server/ai/** and server/judge/** modules', () => {
    const root = process.cwd()
    const collectMjs = (dir: string): string[] => {
      const out: string[] = []
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) out.push(...collectMjs(full))
        else if (entry.name.endsWith('.mjs')) out.push(full)
      }
      return out
    }
    const resolveImport = (fromFile: string, spec: string): string | null => {
      const base = resolve(dirname(fromFile), spec)
      for (const cand of [base, `${base}.mjs`, `${base}.ts`, join(base, 'index.mjs')]) {
        if (existsSync(cand)) return cand
      }
      return null
    }
    const findCycles = (files: string[]): string[] => {
      const set = new Set(files.map((f) => resolve(f)))
      const graph = new Map<string, string[]>()
      const re = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g
      for (const file of set) {
        const src = readFileSync(file, 'utf8')
        const deps: string[] = []
        let m: RegExpExecArray | null
        while ((m = re.exec(src)) !== null) {
          const target = resolveImport(file, m[1])
          if (target && set.has(target)) deps.push(target)
        }
        graph.set(file, deps)
      }
      const visited = new Set<string>()
      const inStack = new Set<string>()
      const cycles: string[] = []
      const dfs = (node: string, trail: string[]) => {
        visited.add(node)
        inStack.add(node)
        for (const dep of graph.get(node) ?? []) {
          if (inStack.has(dep)) {
            cycles.push([...trail.slice(trail.indexOf(dep)), dep].map((p) => relative(root, p)).join(' -> '))
          } else if (!visited.has(dep)) {
            dfs(dep, [...trail, dep])
          }
        }
        inStack.delete(node)
      }
      for (const f of set) if (!visited.has(f)) dfs(f, [f])
      return cycles
    }

    const aiFiles = collectMjs(join(root, 'server', 'ai'))
    const judgeFiles = collectMjs(join(root, 'server', 'judge'))
    expect(findCycles(aiFiles)).toEqual([])
    expect(findCycles(judgeFiles)).toEqual([])

    for (const file of [...aiFiles, ...judgeFiles]) {
      const lines = readFileSync(file, 'utf8').split(/\r?\n/).length
      expect(lines, `${relative(root, file)} (${lines} lines) must be < 850 lines`).toBeLessThan(850)
    }
  })
})
