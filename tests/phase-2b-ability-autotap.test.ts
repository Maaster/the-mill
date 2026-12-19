import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Socket } from 'socket.io-client'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import type { BattlefieldCard, LandManaAbilityOption, SeatSnapshot, TurnState } from '../src/models.ts'
import { createAbilityActivationController } from '../src/features/ability-activation-controller.ts'
import {
  activateKeywordAbility,
  activateLandAbility,
  activateManaAbility,
  createRulesRuntimeState,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { planAutoTap, type AutoTapSource } from '../shared/auto-tap.ts'

const catalog = new Map<string, any>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  try {
    const names = [
      'Raging Ravine',
      'Gargoyle Castle',
      'Grizzly Bears',
      'Sword of Feast and Famine',
      'Sauroform Hybrid',
      'Mountain',
      'Forest',
    ]
    for (const name of names) {
      const row = database.exec(
        'SELECT name, type_line, mana_cost, cmc, oracle_text, colors, keywords, produced_mana, power, toughness FROM cards WHERE name = ? LIMIT 1',
        [name],
      )[0]?.values[0]
      if (!row) continue
      const parseJson = (val: unknown, fallback: any) => {
        if (typeof val !== 'string' || !val) return fallback
        try { return JSON.parse(val) } catch { return fallback }
      }
      catalog.set(name, {
        name: String(row[0]),
        type_line: String(row[1] ?? ''),
        mana_cost: String(row[2] ?? ''),
        cmc: Number(row[3] ?? 0),
        oracle_text: String(row[4] ?? ''),
        colors: parseJson(row[5], []),
        keywords: parseJson(row[6], []),
        produced_mana: parseJson(row[7], []),
        ...(row[8] !== null && row[8] !== undefined ? { power: String(row[8]) } : {}),
        ...(row[9] !== null && row[9] !== undefined ? { toughness: String(row[9]) } : {}),
        card_faces: [],
        keywordValues: {},
      })
    }
  } finally {
    database.close()
  }
})

function makeCard(name: string, id: string, extra: Record<string, unknown> = {}): any {
  const base = catalog.get(name)
  if (!base) throw new Error(`Missing catalog card: ${name}`)
  return {
    ...base,
    id,
    rotation: 0,
    enteredTurnNumber: 1,
    ownerSeatId: 1,
    ...extra,
  }
}

function createSeats(): any {
  return [{
    id: 1,
    isMine: true,
    occupied: true,
    playerName: 'Tester',
    resumeToken: 'one',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [] as any[],
    battlefieldCount: 0,
    graveyardCards: [] as any[],
    graveyardCount: 0,
    exileCards: [] as any[],
    exileCount: 0,
  }]
}

function createTurnState(): any {
  return {
    ...createRulesRuntimeState(),
    turnNumber: 2,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as any[],
  }
}

describe('Phase 2B-2: end-to-end auto-tap for activated & keyword abilities', () => {
  it('activateLandAbility returns neededManaCost when floating mana is insufficient', () => {
    const seats = createSeats()
    const turnState = createTurnState()
    const ravine = makeCard('Raging Ravine', 'ravine-1')
    seats[0].battlefieldCards.push(ravine)

    const result: any = activateLandAbility(seats, turnState, 1, ravine.id, 0)
    expect(result.ok).toBe(false)
    expect(result.neededManaCost).toEqual({ generic: 2, red: 1, green: 1 })
  })

  it('activateKeywordAbility returns neededManaCost for Equip, Adapt, and Exhaust with empty floating mana', () => {
    const seats = createSeats()
    const turnState = createTurnState()

    const bear = makeCard('Grizzly Bears', 'bear-1')
    const sword = makeCard('Sword of Feast and Famine', 'sword-1')
    const hybrid = makeCard('Sauroform Hybrid', 'hybrid-1', { keywordValues: { Adapt: 4 } })
    seats[0].battlefieldCards.push(bear, sword, hybrid)

    const equipResult: any = activateKeywordAbility(seats, turnState, 1, sword.id, 'equip', bear.id)
    expect(equipResult.ok).toBe(false)
    expect(equipResult.neededManaCost).toEqual({ generic: 2 })

    const adaptResult: any = activateKeywordAbility(seats, turnState, 1, hybrid.id, 'adapt')
    expect(adaptResult.ok).toBe(false)
    expect(adaptResult.neededManaCost).toEqual({ generic: 4, green: 2 })

    const exhaustFixture = {
      id: 'exhaust-1',
      name: 'Exhaust Fixture',
      type_line: 'Creature',
      keywords: ['Exhaust'],
      keywordCosts: { Exhaust: [{ generic: 1 }, { green: 1 }] },
      ownerSeatId: 1,
      rotation: 0,
      enteredTurnNumber: 1,
      plusOneCounters: 0,
    }
    seats[0].battlefieldCards.push(exhaustFixture)
    const exhaustResult: any = activateKeywordAbility(seats, turnState, 1, exhaustFixture.id, 'exhaust', undefined, [], [], 1)
    expect(exhaustResult.ok).toBe(false)
    expect(exhaustResult.neededManaCost).toEqual({ green: 1 })

    // Verify planner can solve the returned neededManaCost against untapped lands.
    const sources: AutoTapSource[] = Array.from({ length: 6 }, (_, idx) => ({
      cardId: `f${idx + 1}`,
      name: 'Forest',
      imageUrl: '',
      isBasicLand: true,
      isLand: true,
      options: [{ manaOptionIndex: 0, colors: ['green'], label: '{G}' }],
      signature: 'green',
    }))
    const plan = planAutoTap(seats[0].manaCounters, sources, adaptResult.neededManaCost)
    expect(plan.status).toBe('unambiguous')
  })

  it('auto-taps untapped lands and retries activate-land-ability end-to-end without tapping a tap-cost source', async () => {
    const seats = createSeats()
    const turnState = createTurnState()

    const castleBase = makeCard('Gargoyle Castle', 'castle-1')
    const castleDef = getCardLandRulesDefinition(castleBase)
    const castle = {
      ...castleBase,
      landActivatedAbilities: (castleDef?.activatedAbilities ?? []).map((ab: any) => ({
        ...ab,
        tapCost: ab.tapCost !== false,
      })),
    }
    const mountains = [
      makeCard('Mountain', 'm-1'),
      makeCard('Mountain', 'm-2'),
      makeCard('Mountain', 'm-3'),
      makeCard('Mountain', 'm-4'),
      makeCard('Mountain', 'm-5'),
    ]
    seats[0].battlefieldCards.push(castle, ...mountains)

    const emitted: { event: string; payload: any }[] = []
    const mockSocket = {
      connected: true,
      timeout: () => ({
        emit: (event: string, payload: any, ack: (err: Error | null, res: any) => void) => {
          emitted.push({ event, payload })
          if (event === 'tap-land-for-mana') {
            const res = activateManaAbility(seats, turnState, 1, payload.cardId, undefined, payload.manaOptionIndex)
            ack(null, res)
            return
          }
          if (event === 'activate-land-ability') {
            const res = activateLandAbility(seats, turnState, 1, payload.cardId, payload.abilityIndex)
            ack(null, res)
            return
          }
          ack(null, { ok: false, error: `Unexpected event: ${event}` })
        },
      }),
    } as unknown as Socket

    const notices: { message: string; state?: string }[] = []
    const controller = createAbilityActivationController({
      socket: mockSocket,
      activationDialog: { ask: vi.fn(), close: vi.fn() } as never,
      promptDialog: { confirm: vi.fn(), chooseOne: vi.fn(), promptText: vi.fn() } as never,
      autoTapDialog: { open: vi.fn(async () => null) } as never,
      getSeats: () => seats as unknown as SeatSnapshot[],
      getTurnState: () => turnState as unknown as TurnState,
      ownedSeat: () => seats[0] as unknown as SeatSnapshot,
      getSeatDisplayName: (seat) => seat.playerName ?? `Player ${seat.id}`,
      showTableNotice: (message, state) => { notices.push({ message, state }) },
      getLandManaAbilityChoices: (card): LandManaAbilityOption[] => {
        if (card.name === 'Mountain') return [{ colors: ['red'] }]
        if (card.name === 'Gargoyle Castle') return [{ colors: ['colorless'] }]
        return []
      },
      isLandManaOptionAvailable: () => true,
      resetCastContext: vi.fn(),
      closeCardContextMenu: vi.fn(),
    })

    await controller.runLandActivation(castle.id)
    await new Promise((resolve) => setTimeout(resolve, 0))

    // Should have: 1st activate-land-ability (fails with neededManaCost: { generic: 5 }),
    // 5 tap-land-for-mana calls (only on the 5 Mountains, never Gargoyle Castle itself),
    // and 2nd activate-land-ability (succeeds!).
    const tapCalls = emitted.filter((entry) => entry.event === 'tap-land-for-mana')
    const activateCalls = emitted.filter((entry) => entry.event === 'activate-land-ability')
    expect(tapCalls).toHaveLength(5)
    expect(tapCalls.every((entry) => entry.payload.cardId !== castle.id)).toBe(true)
    expect(activateCalls).toHaveLength(2)
    expect(turnState.stack).toHaveLength(1)
    expect(notices.at(-1)?.state).toBe('success')
  })

  it('auto-taps untapped lands and retries activate-keyword-ability (Equip) end-to-end', async () => {
    const seats = createSeats()
    const turnState = createTurnState()

    const bear = makeCard('Grizzly Bears', 'bear-1')
    const sword = makeCard('Sword of Feast and Famine', 'sword-1')
    const forests = [
      makeCard('Forest', 'f-1'),
      makeCard('Forest', 'f-2'),
    ]
    seats[0].battlefieldCards.push(bear, sword, ...forests)

    const emitted: { event: string; payload: any }[] = []
    const mockSocket = {
      connected: true,
      timeout: () => ({
        emit: (event: string, payload: any, ack: (err: Error | null, res: any) => void) => {
          emitted.push({ event, payload })
          if (event === 'tap-land-for-mana') {
            const res = activateManaAbility(seats, turnState, 1, payload.cardId, undefined, payload.manaOptionIndex)
            ack(null, res)
            return
          }
          if (event === 'activate-keyword-ability') {
            const res = activateKeywordAbility(seats, turnState, 1, payload.cardId, payload.abilityName, payload.targetCardId)
            ack(null, res)
            return
          }
          ack(null, { ok: false, error: `Unexpected event: ${event}` })
        },
      }),
    } as unknown as Socket

    const notices: { message: string; state?: string }[] = []
    const controller = createAbilityActivationController({
      socket: mockSocket,
      activationDialog: { ask: vi.fn(), close: vi.fn() } as never,
      promptDialog: { confirm: vi.fn(), chooseOne: vi.fn(), promptText: vi.fn() } as never,
      autoTapDialog: { open: vi.fn(async () => null) } as never,
      getSeats: () => seats as unknown as SeatSnapshot[],
      getTurnState: () => turnState as unknown as TurnState,
      ownedSeat: () => seats[0] as unknown as SeatSnapshot,
      getSeatDisplayName: (seat) => seat.playerName ?? `Player ${seat.id}`,
      showTableNotice: (message, state) => { notices.push({ message, state }) },
      getLandManaAbilityChoices: (card): LandManaAbilityOption[] =>
        card.name === 'Forest' ? [{ colors: ['green'] }] : [],
      isLandManaOptionAvailable: () => true,
      resetCastContext: vi.fn(),
      closeCardContextMenu: vi.fn(),
    })

    controller.activateKeywordAbility(sword.id, 'equip', bear.id)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const tapCalls = emitted.filter((entry) => entry.event === 'tap-land-for-mana')
    const keywordCalls = emitted.filter((entry) => entry.event === 'activate-keyword-ability')
    expect(tapCalls).toHaveLength(2)
    expect(keywordCalls).toHaveLength(2)
    expect(turnState.stack).toHaveLength(1)
    expect(notices.at(-1)?.state).toBe('success')
  })
})
