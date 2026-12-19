import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import '../server/engine/index.mjs'
import { probeJudgeAction } from '../server/judge/action-probe.mjs'
import { buildJudgeBoardSnapshot } from '../server/judge/board-snapshot.mjs'
import { createJudgeService } from '../server/judge/judge-service.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const NAMES = [
  'Grizzly Bears',
  'Forest',
  'Divination',
]

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Remediation D — Judge fixes (#416)', () => {
  it('1. detects mana shortfall (!solved.canPay) and hydrates battlefield lands for the mana solver', () => {
    const game = familyTable(cards) as any
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    game.put(1, 'Forest', 'forest-1')
    game.put(1, 'Grizzly Bears', 'bears-hand', 'handCards') // {1}{G}

    // Only 1 untapped Forest -> cannot pay {1}{G}; solver reports estimatedAvailableMana: 1
    const shortRes = probeJudgeAction({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
      cardId: 'bears-hand',
      actionType: 'cast',
    })
    const manaBlocker = shortRes.blockers.find((b: any) => b.code === 'insufficient_mana')
    expect(manaBlocker).toBeDefined()
    expect(manaBlocker?.details?.estimatedAvailableMana).toBe(1)
    expect(manaBlocker?.crHint).toBe('601.2h')

    // Add a second untapped Forest -> hydrated lands can pay {1}{G}, so no insufficient_mana blocker
    game.put(1, 'Forest', 'forest-2')
    const enoughRes = probeJudgeAction({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
      cardId: 'bears-hand',
      actionType: 'cast',
    })
    expect(enoughRes.blockers.some((b: any) => b.code === 'insufficient_mana')).toBe(false)
  })

  it('2. probes castSpell with getBattlefieldTriggeredAbilities without throwing TypeError', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears-hand', 'handCards')
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 0 }

    const res = probeJudgeAction({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
      cardId: 'bears-hand',
      actionType: 'cast',
    })
    expect(res.ok).toBe(true)
    expect(res.blockers.some((b: any) => b.code === 'cast_probe_error')).toBe(false)
    expect(res.legalActions.some((a: any) => a.action === 'cast')).toBe(true)
  })

  it('3. reads turnState.landPlaysThisTurn in both action-probe and board-snapshot', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Forest', 'forest-hand', 'handCards')
    game.state.landPlaysThisTurn = 0

    const firstLandProbe = probeJudgeAction({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
      cardId: 'forest-hand',
      actionType: 'play_land',
    })
    expect(firstLandProbe.legalActions.some((a: any) => a.action === 'play_land')).toBe(true)
    expect(firstLandProbe.blockers.some((b: any) => b.code === 'land_play_limit')).toBe(false)

    game.state.landPlaysThisTurn = 1
    const secondLandProbe = probeJudgeAction({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
      cardId: 'forest-hand',
      actionType: 'play_land',
    })
    const limitBlocker = secondLandProbe.blockers.find((b: any) => b.code === 'land_play_limit')
    expect(limitBlocker).toBeDefined()
    expect(limitBlocker?.crHint).toBe('305.2')
    expect(limitBlocker?.details?.landPlaysThisTurn).toBe(1)

    const snapshot = buildJudgeBoardSnapshot({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
    })
    expect(snapshot.turn.landsPlayedThisTurn).toBe(1)
  })

  it('4. summarizes floating mana from seat.manaCounters and seat.restrictedManaCounters', () => {
    const game = familyTable(cards) as any
    game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 1, green: 0, colorless: 0 }
    game.seats[0].restrictedManaCounters = {
      creature: { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 0 },
      artifact: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }

    const snapshot = buildJudgeBoardSnapshot({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
    })
    expect(snapshot.seats[0].manaPool).toEqual({
      blue: 2,
      red: 1,
      restricted: {
        creature: { green: 2 },
      },
    })
  })

  it('5. formats string seat.pendingInspection directly (and supports object fallback) with scope redaction', () => {
    const game = familyTable(cards) as any
    game.seats[0].pendingInspection = 'scry'

    const privSnapshot = buildJudgeBoardSnapshot({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
    })
    expect(privSnapshot.turn.pendingChoices?.some((line: string) => line.includes('(scry)'))).toBe(true)

    const pubSnapshot = buildJudgeBoardSnapshot({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: null,
    })
    expect(pubSnapshot.turn.pendingChoices?.some((line: string) => line.includes('is inspecting cards'))).toBe(true)
    expect(pubSnapshot.turn.pendingChoices?.some((line: string) => line.includes('(scry)'))).toBe(false)

    // Object form fallback remains supported
    game.seats[0].pendingInspection = { label: 'Surveil 2' }
    const objSnapshot = buildJudgeBoardSnapshot({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
    })
    expect(objSnapshot.turn.pendingChoices?.some((line: string) => line.includes('(Surveil 2)'))).toBe(true)
  })

  it('6. checks turnState.cardsEnteredOrChangedControlThisTurn for summoning sickness', () => {
    const game = familyTable(cards) as any
    game.state.turnNumber = 3
    game.state.step = 'declareAttackers'
    const bears = game.put(1, 'Grizzly Bears', 'stolen-bears')
    bears.enteredTurnNumber = 1
    game.state.controlContinuityTurnNumber = 3
    game.state.cardsEnteredOrChangedControlThisTurn = ['stolen-bears']

    const sickRes = probeJudgeAction({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
      cardId: 'stolen-bears',
      actionType: 'attack',
    })
    expect(sickRes.blockers.some((b: any) => b.code === 'summoning_sickness' && b.crHint === '302.6')).toBe(true)

    // Stale controlContinuityTurnNumber from a previous turn should not trigger summoning sickness
    game.state.controlContinuityTurnNumber = 2
    const staleRes = probeJudgeAction({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
      cardId: 'stolen-bears',
      actionType: 'attack',
    })
    expect(staleRes.blockers.some((b: any) => b.code === 'summoning_sickness')).toBe(false)
  })

  it('7. bounds rateBuckets by pruning expired entries and capping max size', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-18T00:00:00Z'))

    const game = familyTable(cards) as any
    const service = createJudgeService({
      getSeats: () => game.seats,
      getTurnState: () => game.state,
      rateLimitWindowMs: 1000,
      rateLimitMax: 1,
      maxRateBuckets: 3,
    })

    // Fill bucket k1 and verify rate limit triggers
    const r1 = await service.ask({ callerKey: 'k1', scope: 'public', question: 'Q1?' })
    expect(r1.ok).toBe(true)
    const r1Blocked = await service.ask({ callerKey: 'k1', scope: 'public', question: 'Q1 again?' })
    expect(r1Blocked.ok).toBe(false)
    expect(r1Blocked.error).toMatch(/rate limit/i)

    // Insert 3 new distinct keys (k2, k3, k4) -> cap of 3 evicts oldest key k1
    expect((await service.ask({ callerKey: 'k2', scope: 'public', question: 'Q2?' })).ok).toBe(true)
    expect((await service.ask({ callerKey: 'k3', scope: 'public', question: 'Q3?' })).ok).toBe(true)
    expect((await service.ask({ callerKey: 'k4', scope: 'public', question: 'Q4?' })).ok).toBe(true)

    // k1 was evicted by maxRateBuckets cap, so it is allowed again
    expect((await service.ask({ callerKey: 'k1', scope: 'public', question: 'Q1 after evict?' })).ok).toBe(true)

    // Advance past rateLimitWindowMs -> expired buckets are pruned so k4 is allowed again
    vi.advanceTimersByTime(1500)
    expect((await service.ask({ callerKey: 'k4', scope: 'public', question: 'Q4 after expiry?' })).ok).toBe(true)
  })
})
