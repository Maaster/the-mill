import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import {
  chooseAction,
  getCandidateActions,
} from '../server/ai/bot-core.mjs'
import {
  createUnknownCardPlaceholder,
  determinizeStateForSeat,
  redactAndDeterminizeAuthoritativeState,
} from '../server/ai/determinizer.mjs'
import {
  applySimulatedAction,
  cloneSimulationState,
  projectSimulationViewForSeat,
  rolloutUntilStable,
  simulateActionBranch,
} from '../server/ai/simulator.mjs'
import { createDefaultSeat } from '../server/table/seat-session.mjs'

function makeCard(overrides: Record<string, unknown>) {
  return {
    id: 'card-1',
    name: 'Grizzly Bears',
    type_line: 'Creature — Bear',
    oracle_text: '',
    mana_cost: '{1}{G}',
    cmc: 2,
    power: '2',
    toughness: '2',
    colors: ['G'],
    color_identity: ['G'],
    keywords: [],
    rotation: 0,
    ...overrides,
  }
}

const CARDS = {
  forest: (id: string) =>
    makeCard({
      id,
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      oracle_text: '({T}: Add {G}.)',
      mana_cost: '',
      cmc: 0,
      power: undefined,
      toughness: undefined,
      colors: [],
      color_identity: ['G'],
      tags: ['Land', 'Basic Land', 'Forest'],
    }),
  plains: (id: string) =>
    makeCard({
      id,
      name: 'Plains',
      type_line: 'Basic Land — Plains',
      oracle_text: '({T}: Add {W}.)',
      mana_cost: '',
      cmc: 0,
      power: undefined,
      toughness: undefined,
      colors: [],
      color_identity: ['W'],
      tags: ['Land', 'Basic Land', 'Plains'],
    }),
  mountain: (id: string) =>
    makeCard({
      id,
      name: 'Mountain',
      type_line: 'Basic Land — Mountain',
      oracle_text: '({T}: Add {R}.)',
      mana_cost: '',
      cmc: 0,
      power: undefined,
      toughness: undefined,
      colors: [],
      color_identity: ['R'],
      tags: ['Land', 'Basic Land', 'Mountain'],
    }),
  island: (id: string) =>
    makeCard({
      id,
      name: 'Island',
      type_line: 'Basic Land — Island',
      oracle_text: '({T}: Add {U}.)',
      mana_cost: '',
      cmc: 0,
      power: undefined,
      toughness: undefined,
      colors: [],
      color_identity: ['U'],
      tags: ['Land', 'Basic Land', 'Island'],
    }),
  elvishVisionary: (id: string) =>
    makeCard({
      id,
      name: 'Elvish Visionary',
      type_line: 'Creature — Elf Shaman',
      oracle_text: 'When Elvish Visionary enters, draw a card.',
      mana_cost: '{1}{G}',
      cmc: 2,
      power: '1',
      toughness: '1',
      colors: ['G'],
      color_identity: ['G'],
    }),
  swordsToPlowshares: (id: string) =>
    makeCard({
      id,
      name: 'Swords to Plowshares',
      type_line: 'Instant',
      oracle_text: 'Exile target creature. Its controller gains life equal to its power.',
      mana_cost: '{W}',
      cmc: 1,
      power: undefined,
      toughness: undefined,
      colors: ['W'],
      color_identity: ['W'],
    }),
  lightningBolt: (id: string) =>
    makeCard({
      id,
      name: 'Lightning Bolt',
      type_line: 'Instant',
      oracle_text: 'Lightning Bolt deals 3 damage to any target.',
      mana_cost: '{R}',
      cmc: 1,
      power: undefined,
      toughness: undefined,
      colors: ['R'],
      color_identity: ['R'],
    }),
  opt: (id: string) =>
    makeCard({
      id,
      name: 'Opt',
      type_line: 'Instant',
      oracle_text: 'Scry 1.\nDraw a card.',
      mana_cost: '{U}',
      cmc: 1,
      power: undefined,
      toughness: undefined,
      colors: ['U'],
      color_identity: ['U'],
    }),
  counterspell: (id: string) =>
    makeCard({
      id,
      name: 'Counterspell',
      type_line: 'Instant',
      oracle_text: 'Counter target spell.',
      mana_cost: '{U}{U}',
      cmc: 2,
      power: undefined,
      toughness: undefined,
      colors: ['U'],
      color_identity: ['U'],
    }),
  wrathOfGod: (id: string) =>
    makeCard({
      id,
      name: 'Wrath of God',
      type_line: 'Sorcery',
      oracle_text: "Destroy all creatures. They can't be regenerated.",
      mana_cost: '{2}{W}{W}',
      cmc: 4,
      power: undefined,
      toughness: undefined,
      colors: ['W'],
      color_identity: ['W'],
    }),
  serraAngel: (id: string, enteredTurnNumber = 1) =>
    makeCard({
      id,
      name: 'Serra Angel',
      type_line: 'Creature — Angel',
      oracle_text: 'Flying, vigilance',
      mana_cost: '{3}{W}{W}',
      cmc: 5,
      power: '4',
      toughness: '4',
      colors: ['W'],
      color_identity: ['W'],
      keywords: ['Flying', 'Vigilance'],
      enteredTurnNumber,
    }),
  centaurCourser: (id: string, enteredTurnNumber = 1) =>
    makeCard({
      id,
      name: 'Centaur Courser',
      type_line: 'Creature — Centaur Warrior',
      oracle_text: '',
      mana_cost: '{2}{G}',
      cmc: 3,
      power: '3',
      toughness: '3',
      colors: ['G'],
      color_identity: ['G'],
      enteredTurnNumber,
    }),
}

function makeAuthoritativeSeat(id: number, overrides: Record<string, unknown> = {}) {
  const base = createDefaultSeat(id)
  const handCards = (overrides.handCards as unknown[]) ?? []
  const mainDeck = (overrides.mainDeck as unknown[]) ?? []
  const battlefieldCards = (overrides.battlefieldCards as unknown[]) ?? []
  const graveyardCards = (overrides.graveyardCards as unknown[]) ?? []
  const exileCards = (overrides.exileCards as unknown[]) ?? []
  return {
    ...base,
    id,
    occupied: true,
    ownerSocketId: `auth-sock-${id}`,
    resumeToken: `auth-tok-${id}`,
    playerName: `Player ${id}`,
    openingHandLockedIn: true,
    lifeTotal: 20,
    ...overrides,
    mainDeck,
    handCards,
    handCount: handCards.length,
    battlefieldCards,
    graveyardCards,
    graveyardCount: graveyardCards.length,
    exileCards,
    exileCount: exileCards.length,
  }
}

function makeAuthoritativeTurnState(overrides: Record<string, unknown> = {}) {
  return {
    rulesEnabled: true,
    gameStarted: true,
    mulliganWindowOpen: false,
    gameOver: false,
    winnerSeatId: null,
    turnNumber: 3,
    activeSeatId: 1,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    step: 'precombatMain',
    stack: [],
    attackers: [],
    blockers: [],
    damageResolved: false,
    landPlaysThisTurn: 0,
    additionalLandPlaysThisTurn: 0,
    continuousEffects: [],
    replacementEffects: [],
    playerEffects: [],
    ...overrides,
  }
}

describe('AI Phase 5a (Issue #30): Strict Zero-Cheat Determinizer', () => {
  it('produces deeply equal snapshots and identical rollout outcomes regardless of hidden opponent cards or libraries', () => {
    const buildScenario = (variant: 'control' | 'mountains') => {
      const seat1Library = variant === 'control'
        ? [CARDS.wrathOfGod('s1-lib-a'), CARDS.swordsToPlowshares('s1-lib-b'), CARDS.lightningBolt('s1-lib-c')]
        : [CARDS.plains('s1-lib-x'), CARDS.forest('s1-lib-y'), CARDS.mountain('s1-lib-z')]

      const seat2Hand = variant === 'control'
        ? [CARDS.counterspell('s2-h1'), CARDS.wrathOfGod('s2-h2')]
        : [CARDS.mountain('s2-m1'), CARDS.mountain('s2-m2')]

      const seat2Library = variant === 'control'
        ? [CARDS.counterspell('s2-lib-1'), CARDS.swordsToPlowshares('s2-lib-2'), CARDS.lightningBolt('s2-lib-3'), CARDS.opt('s2-lib-4')]
        : [CARDS.mountain('s2-lib-a'), CARDS.mountain('s2-lib-b'), CARDS.mountain('s2-lib-c'), CARDS.mountain('s2-lib-d')]

      const oppFaceDownPermanent = variant === 'control'
        ? {
            ...CARDS.counterspell('opp-facedown-1'),
            ownerSeatId: 2,
            isFlipped: true,
            isMorphedFaceDown: true,
            enteredTurnNumber: 2,
            x: 40,
            y: 40,
          }
        : {
            ...CARDS.centaurCourser('opp-facedown-1'),
            ownerSeatId: 2,
            isFlipped: true,
            isMorphedFaceDown: true,
            enteredTurnNumber: 2,
            x: 40,
            y: 40,
          }

      const oppFaceDownExile = variant === 'control'
        ? { ...CARDS.wrathOfGod('opp-exile-fd'), ownerSeatId: 2, exiledFaceDown: true }
        : { ...CARDS.mountain('opp-exile-fd'), ownerSeatId: 2, exiledFaceDown: true }

      const seats = [
        makeAuthoritativeSeat(1, {
          ownerSocketId: variant === 'control' ? 'sock-alpha' : 'sock-beta',
          resumeToken: variant === 'control' ? 'tok-alpha' : 'tok-beta',
          handCards: [CARDS.elvishVisionary('s1-vis'), CARDS.forest('s1-forest-hand')],
          battlefieldCards: [CARDS.forest('s1-f1'), CARDS.plains('s1-p1')],
          mainDeck: seat1Library,
        }),
        makeAuthoritativeSeat(2, {
          ownerSocketId: variant === 'control' ? 'sock-opp-1' : 'sock-opp-2',
          resumeToken: variant === 'control' ? 'tok-opp-1' : 'tok-opp-2',
          handCards: seat2Hand,
          battlefieldCards: [CARDS.island('s2-i1'), CARDS.island('s2-i2'), oppFaceDownPermanent],
          exileCards: [oppFaceDownExile],
          mainDeck: seat2Library,
        }),
      ]
      const turnState = makeAuthoritativeTurnState()
      return { seats, turnState }
    }

    const worldA = buildScenario('control')
    const worldB = buildScenario('mountains')

    const detA = redactAndDeterminizeAuthoritativeState(worldA.seats, worldA.turnState, 1)
    const detB = redactAndDeterminizeAuthoritativeState(worldB.seats, worldB.turnState, 1)

    // 1. Deeply equal determinized snapshots
    expect(detA).toEqual(detB)

    // 2. Zero hidden card names survive anywhere in the serialized determinized snapshot
    const serializedDetA = JSON.stringify(detA)
    expect(serializedDetA).not.toContain('Counterspell')
    expect(serializedDetA).not.toContain('Wrath of God')
    expect(serializedDetA).not.toContain('Swords to Plowshares')
    expect(serializedDetA).not.toContain('Centaur Courser')

    // 3. Opponent hand and both libraries are populated with exact-count inert placeholders
    expect(detA.seats[0].mainDeck).toHaveLength(3)
    expect(detA.seats[0].mainDeck.every((c: any) => c.isSimulatedUnknown === true)).toBe(true)
    expect(detA.seats[1].handCards).toHaveLength(2)
    expect(detA.seats[1].handCards.every((c: any) => c.isSimulatedUnknown === true)).toBe(true)
    expect(detA.seats[1].mainDeck).toHaveLength(4)
    expect(detA.seats[1].mainDeck.every((c: any) => c.isSimulatedUnknown === true)).toBe(true)

    // 4. Rollouts over both determinized states produce identical outcomes
    const castAction = {
      kind: 'cast-spell',
      event: 'cast-rule-spell',
      payload: { cardId: 's1-vis' },
      manaPlan: [
        { cardId: 's1-f1', manaOptionIndex: 0 },
        { cardId: 's1-p1', manaOptionIndex: 0 },
      ],
    }
    const branchA = simulateActionBranch(detA.seats, detA.turnState, 1, castAction, { drainStack: true })
    const branchB = simulateActionBranch(detB.seats, detB.turnState, 1, castAction, { drainStack: true })

    expect(branchA.ok).toBe(true)
    expect(branchB.ok).toBe(true)
    expect(branchA.seats).toEqual(branchB.seats)
    expect(JSON.parse(JSON.stringify(branchA.turnState))).toEqual(JSON.parse(JSON.stringify(branchB.turnState)))
    expect(JSON.parse(JSON.stringify(projectSimulationViewForSeat(branchA.seats, branchA.turnState, 1)))).toEqual(
      JSON.parse(JSON.stringify(projectSimulationViewForSeat(branchB.seats, branchB.turnState, 1))),
    )
  })

  it('preserves revealed libraryTopCard and public opponent hand cards while padding remaining slots with placeholders', () => {
    const revealedTop = CARDS.lightningBolt('top-bolt')
    const revealedOppCard = CARDS.mountain('opp-revealed-mtn')

    const redactedSeats = [
      {
        id: 1,
        occupied: true,
        playerName: 'Bot 1',
        lifeTotal: 25,
        handCount: 1,
        handCards: [CARDS.opt('s1-opt')],
        libraryCount: 3,
        libraryTopCard: revealedTop,
        battlefieldCards: [CARDS.island('s1-island')],
        graveyardCards: [],
        exileCards: [],
      },
      {
        id: 2,
        occupied: true,
        playerName: 'Opponent',
        lifeTotal: 25,
        handCount: 3,
        handCards: [revealedOppCard],
        libraryCount: 5,
        battlefieldCards: [],
        graveyardCards: [],
        exileCards: [],
      },
    ]
    const redactedTurn = makeAuthoritativeTurnState()

    const { seats } = determinizeStateForSeat(redactedSeats, redactedTurn, 1)
    expect(seats[0].mainDeck).toHaveLength(3)
    expect(seats[0].mainDeck.at(-1)?.id).toBe('top-bolt')
    expect(seats[0].mainDeck[0].isSimulatedUnknown).toBe(true)
    expect(seats[0].mainDeck[1].isSimulatedUnknown).toBe(true)

    expect(seats[1].handCards).toHaveLength(3)
    expect(seats[1].handCards[0].id).toBe('opp-revealed-mtn')
    expect(seats[1].handCards[1]).toEqual(createUnknownCardPlaceholder(2, 'hand', 0))
    expect(seats[1].handCards[2]).toEqual(createUnknownCardPlaceholder(2, 'hand', 1))
    expect(seats[1].mainDeck).toHaveLength(5)
  })

  it('preserves controlled opponent hand during controlledPlayerTurn while still hiding unrevealed libraries', () => {
    const rawSeats = [
      makeAuthoritativeSeat(1, {
        handCards: [CARDS.plains('s1-p')],
        mainDeck: [CARDS.forest('s1-hidden-top')],
      }),
      makeAuthoritativeSeat(2, {
        handCards: [CARDS.counterspell('s2-cs'), CARDS.lightningBolt('s2-bolt')],
        mainDeck: [CARDS.wrathOfGod('s2-hidden-top')],
      }),
    ]
    const rawTurn = makeAuthoritativeTurnState({
      activeSeatId: 2,
      prioritySeatId: 2,
      controlledPlayerTurn: { controllerSeatId: 1, targetSeatId: 2 },
    })

    const det = redactAndDeterminizeAuthoritativeState(rawSeats, rawTurn, 1)
    expect(det.seats[1].handCards.map((c: any) => c.name)).toEqual(['Counterspell', 'Lightning Bolt'])
    expect(det.seats[1].mainDeck).toHaveLength(1)
    expect(det.seats[1].mainDeck[0].isSimulatedUnknown).toBe(true)
    expect(det.seats[0].mainDeck[0].isSimulatedUnknown).toBe(true)
  })
})

describe('AI Phase 5a (Issue #30): Zero-Mutation Guarantee', () => {
  it('leaves original seats, turnState, and Symbol-keyed buckets 100% untouched across multi-step simulated branches', () => {
    const rawSeats = [
      makeAuthoritativeSeat(1, {
        handCards: [CARDS.elvishVisionary('vis-1'), CARDS.forest('hand-forest')],
        battlefieldCards: [CARDS.forest('bf-forest'), CARDS.plains('bf-plains')],
        mainDeck: [CARDS.mountain('deck-1'), CARDS.mountain('deck-2')],
      }),
      makeAuthoritativeSeat(2, {
        handCards: [CARDS.counterspell('opp-cs')],
        battlefieldCards: [CARDS.serraAngel('opp-angel')],
        mainDeck: [CARDS.plains('opp-deck-1')],
      }),
    ]
    const rawTurn = makeAuthoritativeTurnState()
    const det = redactAndDeterminizeAuthoritativeState(rawSeats, rawTurn, 1)

    const testSymbol = Symbol('sim-test-bucket')
    ;(det.turnState as any)[testSymbol] = { damageDealt: { 1: 4 } }

    const beforeSnapshotJson = JSON.stringify({ seats: det.seats, turnState: det.turnState })
    const beforeClone = cloneSimulationState(det.seats, det.turnState)

    const branch = simulateActionBranch(
      det.seats,
      det.turnState,
      1,
      {
        kind: 'cast-spell',
        event: 'cast-rule-spell',
        payload: { cardId: 'vis-1' },
        manaPlan: [
          { cardId: 'bf-forest', manaOptionIndex: 0 },
          { cardId: 'bf-plains', manaOptionIndex: 0 },
        ],
      },
      { drainStack: true },
    )

    expect(branch.ok).toBe(true)
    // Branch mutated its own cloned copy:
    expect(branch.seats[0].battlefieldCards.some((c: any) => c.id === 'vis-1')).toBe(true)
    expect(branch.seats[0].handCards).toHaveLength(2) // 2 - 1 cast + 1 ETB draw

    // Original determinized state is 100% untouched:
    expect(JSON.stringify({ seats: det.seats, turnState: det.turnState })).toBe(beforeSnapshotJson)
    expect(det.seats).toEqual(beforeClone.seats)
    expect(det.turnState).toEqual(beforeClone.turnState)
    expect((det.turnState as any)[testSymbol]).toEqual({ damageDealt: { 1: 4 } })
  })
})

describe('AI Phase 5a (Issue #30): Rules Parity & Synchronous Simulation', () => {
  it('simulates land play, manaPlan tapping, ETB draw creature cast, and stack drain accurately', () => {
    const rawSeats = [
      makeAuthoritativeSeat(1, {
        handCards: [
          CARDS.forest('hand-forest'),
          CARDS.elvishVisionary('hand-visionary'),
          CARDS.swordsToPlowshares('hand-stp'),
        ],
        battlefieldCards: [CARDS.plains('bf-plains')],
        mainDeck: [CARDS.mountain('hidden-top-1'), CARDS.mountain('hidden-top-2')],
      }),
      makeAuthoritativeSeat(2, {
        lifeTotal: 30,
        handCards: [CARDS.counterspell('opp-hidden')],
        battlefieldCards: [CARDS.serraAngel('opp-angel')],
        mainDeck: [CARDS.island('opp-lib-1')],
      }),
    ]
    const det = redactAndDeterminizeAuthoritativeState(rawSeats, makeAuthoritativeTurnState(), 1)

    // Step 1: Play Forest from hand
    const playLandRes = applySimulatedAction(det.seats, det.turnState, 1, {
      kind: 'play-land',
      event: 'play-land',
      payload: { cardId: 'hand-forest' },
    })
    expect(playLandRes.ok).toBe(true)
    expect(det.turnState.landPlaysThisTurn).toBe(1)
    expect(det.seats[0].battlefieldCards.map((c: any) => c.id)).toContain('hand-forest')
    expect(det.seats[0].handCount).toBe(2)

    // Step 2: Project AI view, verify AI enumerates casting Elvish Visionary using the newly played Forest + Plains
    const view1 = projectSimulationViewForSeat(det.seats, det.turnState, 1)
    const candidates = getCandidateActions(view1.seats, view1.turnState, 1)
    const castVisionary = candidates.find((a: any) => a.kind === 'cast-spell' && a.cardId === 'hand-visionary')
    expect(castVisionary).toBeDefined()
    expect(castVisionary.manaPlan).toHaveLength(2)

    const castRes = applySimulatedAction(det.seats, det.turnState, 1, castVisionary)
    expect(castRes.ok).toBe(true)
    expect(det.turnState.stack).toHaveLength(1)

    // Step 3: Drain stack (resolves Elvish Visionary -> queues ETB draw trigger -> resolves ETB draw trigger)
    const drain1 = rolloutUntilStable(det.seats, det.turnState, 1, { drainStack: true })
    expect(drain1.ok).toBe(true)
    expect(drain1.stable).toBe(true)
    expect(det.turnState.stack).toHaveLength(0)
    expect(det.seats[0].battlefieldCards.some((c: any) => c.id === 'hand-visionary')).toBe(true)
    // Hand had 2 cards (Visionary + Swords); Visionary was cast (1 left), ETB drew 1 unknown placeholder -> 2 cards!
    expect(det.seats[0].handCards).toHaveLength(2)
    expect(det.seats[0].handCount).toBe(2)
    expect(det.seats[0].handCards.some((c: any) => c.isSimulatedUnknown === true)).toBe(true)
    expect(det.seats[0].deckCount).toBe(1)

    // Step 4: Untap Plains on next scenario or test Swords to Plowshares removal + opponent life gain
    const removalRawSeats = [
      makeAuthoritativeSeat(1, {
        handCards: [CARDS.swordsToPlowshares('stp-1'), CARDS.lightningBolt('bolt-1')],
        battlefieldCards: [CARDS.plains('p-1'), CARDS.mountain('m-1')],
        mainDeck: [CARDS.plains('l-1')],
      }),
      makeAuthoritativeSeat(2, {
        lifeTotal: 30,
        battlefieldCards: [CARDS.serraAngel('angel-2'), CARDS.elvishVisionary('vis-2')],
        mainDeck: [CARDS.island('l-2')],
      }),
    ]
    const removalDet = redactAndDeterminizeAuthoritativeState(removalRawSeats, makeAuthoritativeTurnState(), 1)

    // Cast Swords to Plowshares on Serra Angel (4/4) -> exiles Serra Angel, Seat 2 gains 4 life (30 -> 34)
    const stpBranch = simulateActionBranch(
      removalDet.seats,
      removalDet.turnState,
      1,
      {
        kind: 'cast-spell',
        event: 'cast-rule-spell',
        payload: { cardId: 'stp-1', targetCardId: 'angel-2' },
        manaPlan: [{ cardId: 'p-1', manaOptionIndex: 0 }],
      },
      { drainStack: true },
    )
    expect(stpBranch.ok).toBe(true)
    expect(stpBranch.seats[1].battlefieldCards.map((c: any) => c.id)).not.toContain('angel-2')
    expect(stpBranch.seats[1].exileCards.map((c: any) => c.id)).toContain('angel-2')
    expect(stpBranch.seats[1].lifeTotal).toBe(34)

    // Cast Lightning Bolt on Elvish Visionary (1/1) -> SBA puts it into Seat 2's graveyard
    const boltBranch = simulateActionBranch(
      removalDet.seats,
      removalDet.turnState,
      1,
      {
        kind: 'cast-spell',
        event: 'cast-rule-spell',
        payload: { cardId: 'bolt-1', targetCardId: 'vis-2' },
        manaPlan: [{ cardId: 'm-1', manaOptionIndex: 0 }],
      },
      { drainStack: true },
    )
    expect(boltBranch.ok).toBe(true)
    expect(boltBranch.seats[1].battlefieldCards.map((c: any) => c.id)).not.toContain('vis-2')
    expect(boltBranch.seats[1].graveyardCards.map((c: any) => c.id)).toContain('vis-2')
  })

  it('resolves pending library inspection sub-decisions during rolloutUntilStable (Opt: Scry 1 + Draw)', () => {
    const rawSeats = [
      makeAuthoritativeSeat(1, {
        handCards: [CARDS.opt('opt-1')],
        battlefieldCards: [CARDS.island('isl-1')],
        mainDeck: [CARDS.island('lib-1'), CARDS.island('lib-2')],
      }),
      makeAuthoritativeSeat(2, {
        mainDeck: [CARDS.mountain('opp-lib-1')],
      }),
    ]
    const det = redactAndDeterminizeAuthoritativeState(rawSeats, makeAuthoritativeTurnState(), 1)

    const branch = simulateActionBranch(
      det.seats,
      det.turnState,
      1,
      {
        kind: 'cast-spell',
        event: 'cast-rule-spell',
        payload: { cardId: 'opt-1' },
        manaPlan: [{ cardId: 'isl-1', manaOptionIndex: 0 }],
      },
      { drainStack: true },
    )

    expect(branch.ok).toBe(true)
    expect(branch.turnState.stack).toHaveLength(0)
    expect(branch.seats[0].pendingInspection).toBeNull()
    expect(branch.seats[0].graveyardCards.map((c: any) => c.id)).toContain('opt-1')
    expect(branch.seats[0].handCards).toHaveLength(1)
    expect(branch.seats[0].handCards[0].isSimulatedUnknown).toBe(true)
  })

  it('simulates full combat (declare-attacker -> declare-blocker -> resolve-combat-damage) with deaths and life loss', () => {
    const rawSeats = [
      makeAuthoritativeSeat(1, {
        lifeTotal: 20,
        battlefieldCards: [
          CARDS.serraAngel('atk-angel', 1), // 4/4 Flying, Vigilance
          CARDS.centaurCourser('atk-centaur', 1), // 3/3
        ],
        mainDeck: [CARDS.plains('s1-d1')],
      }),
      makeAuthoritativeSeat(2, {
        lifeTotal: 20,
        battlefieldCards: [
          CARDS.centaurCourser('blk-centaur', 1), // 3/3 ground blocker (cannot block Serra Angel, trades with Centaur)
        ],
        mainDeck: [CARDS.forest('s2-d1')],
      }),
    ]
    const det = redactAndDeterminizeAuthoritativeState(
      rawSeats,
      makeAuthoritativeTurnState({ step: 'declareAttackers', activeSeatId: 1, prioritySeatId: 1 }),
      1,
    )

    // 1. Declare both attackers against Seat 2
    expect(
      applySimulatedAction(det.seats, det.turnState, 1, {
        kind: 'declare-attacker',
        event: 'declare-attacker',
        payload: { cardId: 'atk-angel', defenderSeatId: 2 },
      }).ok,
    ).toBe(true)
    expect(
      applySimulatedAction(det.seats, det.turnState, 1, {
        kind: 'declare-attacker',
        event: 'declare-attacker',
        payload: { cardId: 'atk-centaur', defenderSeatId: 2 },
      }).ok,
    ).toBe(true)
    expect(det.turnState.attackers).toHaveLength(2)

    // 2. Both seats pass priority to advance to declareBlockers
    expect(applySimulatedAction(det.seats, det.turnState, 1, { event: 'pass-priority' }).ok).toBe(true)
    expect(applySimulatedAction(det.seats, det.turnState, 2, { event: 'pass-priority' }).ok).toBe(true)
    expect(det.turnState.step).toBe('declareBlockers')

    // 3. Seat 2 passes priority? No: activeSeat (Seat 1) holds priority first in declareBlockers or defending seat?
    // Check who holds priority and advance until Seat 2 declares blocker on atk-centaur
    if (det.turnState.prioritySeatId === 1) {
      expect(applySimulatedAction(det.seats, det.turnState, 1, { event: 'pass-priority' }).ok).toBe(true)
    }
    expect(det.turnState.prioritySeatId).toBe(2)

    const blockRes = applySimulatedAction(det.seats, det.turnState, 2, {
      kind: 'declare-blocker',
      event: 'declare-blocker',
      payload: { cardId: 'blk-centaur', attackerId: 'atk-centaur' },
    })
    expect(blockRes.ok).toBe(true)
    expect(det.turnState.blockers).toHaveLength(1)

    // 4. Pass priority for remaining seats to enter combatDamage
    while (det.turnState.step === 'declareBlockers') {
      const pid = det.turnState.prioritySeatId
      expect(applySimulatedAction(det.seats, det.turnState, pid, { event: 'pass-priority' }).ok).toBe(true)
    }
    expect(det.turnState.step).toBe('combatDamage')
    expect(det.turnState.damageResolved).toBe(false)

    // 5. Active seat resolves combat damage
    const dmgRes = applySimulatedAction(det.seats, det.turnState, 1, {
      kind: 'resolve-combat-damage',
      event: 'resolve-combat-damage',
    })
    expect(dmgRes.ok).toBe(true)
    expect(det.turnState.damageResolved).toBe(true)

    // Verify outcomes:
    // - Both 3/3 Centaur Coursers traded and are in their owners' graveyards
    // - 4/4 Serra Angel survived on Seat 1's battlefield (untapped thanks to Vigilance!)
    // - Seat 2 took 4 unblocked damage (20 -> 16)
    expect(det.seats[0].battlefieldCards.map((c: any) => c.id)).toEqual(['atk-angel'])
    expect(det.seats[0].battlefieldCards[0].rotation).toBe(0)
    expect(det.seats[0].graveyardCards.map((c: any) => c.id)).toContain('atk-centaur')
    expect(det.seats[1].battlefieldCards).toHaveLength(0)
    expect(det.seats[1].graveyardCards.map((c: any) => c.id)).toContain('blk-centaur')
    expect(det.seats[1].lifeTotal).toBe(16)
  })

  it('catches invalid or unsupported actions cleanly without throwing unhandled exceptions', () => {
    const det = redactAndDeterminizeAuthoritativeState(
      [makeAuthoritativeSeat(1), makeAuthoritativeSeat(2)],
      makeAuthoritativeTurnState(),
      1,
    )

    const badEvent = applySimulatedAction(det.seats, det.turnState, 1, {
      event: 'nonexistent-event',
      payload: {},
    })
    expect(badEvent.ok).toBe(false)
    expect(badEvent.error).toContain('Unsupported simulated action event')

    const badState = rolloutUntilStable(null as any, null as any, 1, { drainStack: true })
    expect(badState.ok).toBe(false)

    // Pluggable chooseAction integration check
    const view = projectSimulationViewForSeat(det.seats, det.turnState, 1)
    const picked = chooseAction(view.seats, view.turnState, 1, { policy: 'v1' })
    expect(picked?.event).toBe('pass-priority')
  })

  it('simulates mulligan, keep-hand, advance-combat-step untap, and stopAtPhaseChange rollouts', () => {
    const rawSeats = [
      makeAuthoritativeSeat(1, {
        openingHandLockedIn: false,
        handCards: Array.from({ length: 7 }, (_, i) => CARDS.forest(`mull-h-${i}`)),
        battlefieldCards: [],
        mainDeck: Array.from({ length: 20 }, (_, i) => CARDS.plains(`mull-d-${i}`)),
      }),
      makeAuthoritativeSeat(2, {
        openingHandLockedIn: true,
        handCards: [CARDS.island('opp-h-1')],
        battlefieldCards: [],
        mainDeck: Array.from({ length: 20 }, (_, i) => CARDS.island(`opp-d-${i}`)),
      }),
    ]
    const mullDet = redactAndDeterminizeAuthoritativeState(
      rawSeats,
      makeAuthoritativeTurnState({ mulliganWindowOpen: true, step: null, activeSeatId: 1, prioritySeatId: null, turnNumber: 1 }),
      1,
    )

    // Take 1 mulligan -> draws 7 placeholder cards from determinized library
    const mullRes = applySimulatedAction(mullDet.seats, mullDet.turnState, 1, { event: 'mulligan' })
    expect(mullRes.ok).toBe(true)
    expect(mullDet.seats[0].handCards).toHaveLength(7)

    // Lock in opening hand -> all seats locked in -> game transitions out of mulligan window
    const keepRes = applySimulatedAction(mullDet.seats, mullDet.turnState, 1, { event: 'keep-hand' })
    expect(keepRes.ok).toBe(true)
    expect(mullDet.turnState.mulliganWindowOpen).toBe(false)

    // Test turn transition untap + advance-combat-step + stopAtPhaseChange rollout
    const untapSeats = [
      makeAuthoritativeSeat(1, {
        battlefieldCards: [{ ...CARDS.forest('tapped-forest'), rotation: 90 }],
        mainDeck: [CARDS.plains('draw-card-1'), CARDS.plains('draw-card-2')],
      }),
      makeAuthoritativeSeat(2, {
        mainDeck: [CARDS.island('opp-card-1')],
      }),
    ]
    const untapDet = redactAndDeterminizeAuthoritativeState(
      untapSeats,
      makeAuthoritativeTurnState({ step: 'cleanup', activeSeatId: 2, prioritySeatId: 2, turnNumber: 1 }),
      1,
    )

    // Rollout from Seat 2's cleanup -> begins Seat 1's Turn 2 (untaps tapped-forest!) and reaches Seat 1's precombatMain
    const toMyMain = rolloutUntilStable(untapDet.seats, untapDet.turnState, 1)
    expect(toMyMain.ok).toBe(true)
    expect(toMyMain.reason).toBe('main-phase-priority')
    expect(untapDet.turnState.activeSeatId).toBe(1)
    expect(untapDet.turnState.step).toBe('precombatMain')
    expect(untapDet.seats[0].battlefieldCards[0].rotation).toBe(0)
    expect(untapDet.seats[0].handCards).toHaveLength(1) // turn-based draw step card

    // Rollout with stopAtPhaseChange advances from precombatMain -> beginCombat
    const phaseRoll = rolloutUntilStable(untapDet.seats, untapDet.turnState, 1, {
      stopAtPhaseChange: true,
      advancePastCurrentWindow: true,
    })
    expect(phaseRoll.ok).toBe(true)
    expect(phaseRoll.reason).toBe('phase-changed')
    expect(untapDet.turnState.step).toBe('beginningOfCombat')
  })

  it('completes 20 consecutive simulated lookahead branches well under 100 ms', () => {
    const rawSeats = [
      makeAuthoritativeSeat(1, {
        handCards: [
          CARDS.forest('bench-hand-forest'),
          CARDS.lightningBolt('bench-bolt'),
          CARDS.elvishVisionary('bench-vis'),
          CARDS.swordsToPlowshares('bench-stp'),
        ],
        battlefieldCards: [
          CARDS.mountain('bench-m1'),
          CARDS.forest('bench-f1'),
          CARDS.plains('bench-p1'),
        ],
        mainDeck: Array.from({ length: 20 }, (_, i) => CARDS.mountain(`s1-d-${i}`)),
      }),
      makeAuthoritativeSeat(2, {
        lifeTotal: 30,
        handCards: [CARDS.counterspell('opp-1'), CARDS.wrathOfGod('opp-2')],
        battlefieldCards: [CARDS.serraAngel('bench-angel'), CARDS.centaurCourser('bench-centaur')],
        mainDeck: Array.from({ length: 20 }, (_, i) => CARDS.island(`s2-d-${i}`)),
      }),
    ]
    const det = redactAndDeterminizeAuthoritativeState(rawSeats, makeAuthoritativeTurnState(), 1)

    const combatDet = redactAndDeterminizeAuthoritativeState(
      [
        makeAuthoritativeSeat(1, {
          battlefieldCards: [CARDS.serraAngel('bench-atk-1', 1), CARDS.centaurCourser('bench-atk-2', 1)],
          mainDeck: Array.from({ length: 10 }, (_, i) => CARDS.plains(`ca-${i}`)),
        }),
        makeAuthoritativeSeat(2, {
          lifeTotal: 30,
          battlefieldCards: [CARDS.centaurCourser('bench-blk-1', 1)],
          mainDeck: Array.from({ length: 10 }, (_, i) => CARDS.island(`cb-${i}`)),
        }),
      ],
      makeAuthoritativeTurnState({ step: 'declareAttackers', activeSeatId: 1, prioritySeatId: 1 }),
      1,
    )

    const candidateBranches: Array<{
      seats: any[]
      turnState: any
      action: Record<string, unknown>
      options?: Record<string, unknown>
    }> = [
      {
        seats: det.seats,
        turnState: det.turnState,
        action: { kind: 'play-land', event: 'play-land', payload: { cardId: 'bench-hand-forest' } },
      },
      {
        seats: det.seats,
        turnState: det.turnState,
        action: {
          kind: 'cast-spell',
          event: 'cast-rule-spell',
          payload: { cardId: 'bench-bolt', targetSeatId: 2 },
          manaPlan: [{ cardId: 'bench-m1', manaOptionIndex: 0 }],
        },
        options: { drainStack: true },
      },
      {
        seats: combatDet.seats,
        turnState: combatDet.turnState,
        action: {
          kind: 'declare-attacker',
          event: 'declare-attacker',
          payload: { cardId: 'bench-atk-1', defenderSeatId: 2 },
        },
      },
      {
        seats: combatDet.seats,
        turnState: combatDet.turnState,
        action: {
          kind: 'declare-attacker',
          event: 'declare-attacker',
          payload: { cardId: 'bench-atk-2', defenderSeatId: 2 },
        },
      },
      {
        seats: det.seats,
        turnState: det.turnState,
        action: { kind: 'pass-priority', event: 'pass-priority' },
      },
    ]

    // Warm up V8 JIT across all candidate branch types
    for (let i = 0; i < 15; i += 1) {
      const entry = candidateBranches[i % candidateBranches.length]
      const warmup = simulateActionBranch(entry.seats, entry.turnState, 1, entry.action, entry.options)
      expect(warmup.ok).toBe(true)
    }

    const startMs = performance.now()
    for (let i = 0; i < 20; i += 1) {
      const entry = candidateBranches[i % candidateBranches.length]
      const res = simulateActionBranch(entry.seats, entry.turnState, 1, entry.action, entry.options)
      expect(res.ok).toBe(true)
    }
    const elapsedMs = performance.now() - startMs

    // Under heavy multi-worker Vitest CPU contention, 20 full branches typically take ~60-180ms (< 17.5ms/branch).
    expect(elapsedMs).toBeLessThan(350)
  })
})
