import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, afterEach } from 'vitest'
import {
  buildPlanarDeck,
  canTakePlanarDieSpecialAction,
  checkPhenomenonSba,
  getPlanarDieSpecialActionCost,
  initializePlanechaseGame,
  performPlaneswalk,
  performRollPlanarDie,
  resetPlanarTurnState,
  triggerChaosEnsues,
} from '../server/engine/planechase.mjs'
import { startGame } from '../server/engine/pregame.mjs'
import { resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { getPublicTurnState } from '../server/table-view.mjs'
import { getBattlefieldTriggeredAbilities, getPlayerStatics, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import {
  deriveCardCharacteristics,
  performStateBasedActions,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { advanceCombatStep } from '../server/combat-rules/phase-transitions.mjs'
import { createReadOnlyCardCatalog } from '../server/card-catalog.mjs'
import { createGameLog } from '../server/app/game-log.mjs'
import { resolveInspection } from '../server/rules-library/library-inspection.mjs'
import { hydrateSavedTurnState, serializeTurnStateForSave } from '../server/table/turn-state-persistence.mjs'
import { AUTHORED_CARD_FILE_DEFINITIONS } from '../server/card-scripts/authored/cards/index.mjs'

function makeSeat(id, extra = {}): any {
  return {
    id,
    resumeToken: `tok-${id}`,
    playerName: `Player ${id}`,
    isEliminated: false,
    lifeTotal: 40,
    commanderCard: {
      id: `cmd-${id}`,
      name: 'Susan Foreman',
      type_line: 'Legendary Creature — Time Lord',
      oracle_text: '',
      colors: ['G'],
      keywords: [],
      cmc: 2,
    },
    mainDeck: Array.from({ length: 99 }, (_, i) => ({
      id: `deck-${id}-${i}`,
      name: `Forest`,
      type_line: 'Basic Land — Forest',
      oracle_text: '{T}: Add {G}.',
      colors: [],
      keywords: [],
      cmc: 0,
    })),
    deckCount: 99,
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    ...extra,
  }
}

afterEach(() => {
  resetRandomIntForTests()
})

describe('Planechase CR 901 Engine (#401)', () => {
  it('is opt-in (off by default) and initializes starting Plane skipping Phenomena when enabled (CR 901.5)', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const defaultStart = startGame(seats, { planechaseEnabled: false }, { startingSeatId: 1 })
    expect(defaultStart.ok).toBe(true)
    expect(defaultStart.turnState.planechaseEnabled).toBe(false)
    expect(defaultStart.turnState.activePlanes ?? []).toHaveLength(0)

    const seats2 = [makeSeat(1), makeSeat(2)]
    const customDeck = [
      { id: 'ph-1', name: 'Chaotic Aether', type_line: 'Phenomenon', oracle_text: 'When you encounter Chaotic Aether, each blank roll of the planar die is a chaos roll until a player planeswalks away from a plane.' },
      { id: 'pl-1', name: 'Krosa', type_line: 'Plane — Dominaria', oracle_text: 'All creatures get +2/+2.\nWhenever chaos ensues, you may add {W}{U}{B}{R}{G}.' },
      { id: 'pl-2', name: 'Gavony', type_line: 'Plane — Innistrad', oracle_text: 'All creatures have vigilance.\nWhenever chaos ensues, creatures you control are indestructible this turn.' },
    ]
    const turnState: any = {
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      activeSeatId: 1,
      planarDeck: [...customDeck],
    }
    initializePlanechaseGame(seats2, turnState)
    expect(turnState.activePlanes).toHaveLength(1)
    expect(turnState.activePlanes[0].name).toBe('Krosa')
    expect(turnState.planarDeck.map((c) => c.name)).toEqual(['Gavony', 'Chaotic Aether'])

    // Public turn state redacts hidden planarDeck into planarDeckCount
    const publicState = getPublicTurnState(turnState, 1)
    expect(publicState.planarDeck).toBeUndefined()
    expect(publicState.planarDeckCount).toBe(2)
    expect(publicState.activePlanes[0].name).toBe('Krosa')
  })

  it('supports per-player planar decks (CR 901.3) and shared planar deck (CR 901.15)', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const turnState: any = {
      planechaseEnabled: true,
      planechaseSharedDeck: false,
      activeSeatId: 1,
    }
    initializePlanechaseGame(seats, turnState)
    expect(seats[0].planarDeck.length).toBeGreaterThanOrEqual(9)
    expect(seats[1].planarDeck.length).toBeGreaterThanOrEqual(10)
    expect(turnState.activePlanes).toHaveLength(1)
    expect(turnState.planarControllerSeatId).toBe(1)

    const sharedDeck = buildPlanarDeck(null, { deckSize: 15, maxPhenomena: 2 })
    expect(sharedDeck.length).toBe(15)
  })

  it('enforces CR 901.9 planar die special action timing and escalating generic mana cost', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const turnState: any = {
      gameStarted: true,
      gameOver: false,
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      stack: [],
      planarDieRollsThisTurn: 0,
      activePlanes: [{ id: 'pl-1', name: 'Krosa', type_line: 'Plane — Dominaria', oracle_text: 'All creatures get +2/+2.\nWhenever chaos ensues, you may add {W}{U}{B}{R}{G}.' }],
      planarDeck: [{ id: 'pl-2', name: 'Gavony', type_line: 'Plane — Innistrad', oracle_text: 'All creatures have vigilance.' }],
    }

    // Wrong phase fails
    expect(canTakePlanarDieSpecialAction(seats, { ...turnState, step: 'declareAttackers' }, 1).ok).toBe(false)
    // Non-empty stack fails
    expect(canTakePlanarDieSpecialAction(seats, { ...turnState, stack: [{ id: 's1' }] }, 1).ok).toBe(false)
    // Non-active player fails
    expect(canTakePlanarDieSpecialAction(seats, turnState, 2).ok).toBe(false)

    // 1st roll is free (roll blank: index 2)
    setRandomIntForTests(() => 2)
    const events1: any[] = []
    const r1 = performRollPlanarDie(seats, turnState, 1, { isSpecialAction: true }, events1)
    expect(r1.ok).toBe(true)
    expect(r1.face).toBe('blank')
    expect(getPlanarDieSpecialActionCost(turnState)).toBe(1)
    expect(events1.some((e) => e.type === 'dice-rolled' && e.isPlanarDie === true)).toBe(true)

    // 2nd roll without mana fails
    const r2Fail = performRollPlanarDie(seats, turnState, 1, { isSpecialAction: true }, [])
    expect(r2Fail.ok).toBe(false)

    // Pay {1} for 2nd roll (roll chaos: index 1)
    seats[0].manaCounters.colorless = 1
    setRandomIntForTests(() => 1)
    const events2: any[] = []
    const r2 = performRollPlanarDie(seats, turnState, 1, { isSpecialAction: true }, events2)
    expect(r2.ok).toBe(true)
    expect(r2.face).toBe('chaos')
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(events2.some((e) => e.type === 'chaos-ensues')).toBe(true)

    // Reset on next turn
    resetPlanarTurnState(turnState, 2)
    expect(getPlanarDieSpecialActionCost(turnState)).toBe(0)
    expect(turnState.planarControllerSeatId).toBe(2)
  })

  it('queues planeswalking ability on stack when Planeswalk symbol is rolled and handles Phenomenon SBA (CR 312.7)', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const turnState: any = {
      gameStarted: true,
      gameOver: false,
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      stack: [],
      planarDieRollsThisTurn: 0,
      activePlanes: [{ id: 'pl-1', name: 'Krosa', type_line: 'Plane — Dominaria', oracle_text: '' }],
      planarDeck: [
        { id: 'ph-1', name: 'Interplanar Tunnel', type_line: 'Phenomenon', oracle_text: 'When you encounter Interplanar Tunnel, reveal cards from the top of your planar deck until you reveal five plane cards.' },
        { id: 'pl-2', name: 'Gavony', type_line: 'Plane — Innistrad', oracle_text: '' },
      ],
    }

    // Roll Planeswalk (index 0)
    setRandomIntForTests(() => 0)
    const events = []
    const roll = performRollPlanarDie(seats, turnState, 1, { isSpecialAction: true }, events)
    expect(roll.ok).toBe(true)
    expect(roll.face).toBe('planeswalk')
    expect(turnState.stack).toHaveLength(1)
    expect(turnState.stack[0].isPlaneswalkingAbility).toBe(true)

    // Planeswalk encounters the Phenomenon
    turnState.stack = []
    const pwEvents = []
    const pw = performPlaneswalk(seats, turnState, 1, {}, pwEvents)
    expect(pw.ok).toBe(true)
    expect(pw.arrived.name).toBe('Interplanar Tunnel')
    expect(pw.isPhenomenon).toBe(true)
    expect(turnState.phenomenonAwaitingPlaneswalk).toBe(true)

    // With encounter trigger on stack, SBA does NOT planeswalk yet
    turnState.stack = [{ id: 'trig-1', sourceCardId: 'ph-1', sourceName: 'Interplanar Tunnel' }]
    expect(checkPhenomenonSba(seats, turnState, [])).toBe(false)

    // Once encounter trigger leaves stack, SBA planeswalks to Gavony
    turnState.stack = []
    const sbaEvents: any[] = []
    expect(checkPhenomenonSba(seats, turnState, sbaEvents)).toBe(true)
    expect(turnState.activePlanes[0].name).toBe('Gavony')
    expect(sbaEvents.some((e) => e.type === 'planeswalked' && e.toPlane === 'Gavony')).toBe(true)
  })

  it('fires active Plane chaosEnsues triggers from the command zone', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const krosa = {
      id: 'plane-krosa',
      name: 'Krosa',
      type_line: 'Plane — Dominaria',
      oracle_text: 'All creatures get +2/+2.\nWhenever chaos ensues, you may add {W}{U}{B}{R}{G}.',
    }
    const turnState: any = {
      gameStarted: true,
      planechaseEnabled: true,
      planarControllerSeatId: 1,
      activeSeatId: 1,
      activePlanes: [krosa],
    }
    const events = []
    triggerChaosEnsues(seats, turnState, 1, events)
    const triggers = getBattlefieldTriggeredAbilities(seats, events, turnState)
    expect(triggers.some((t) => t.sourceCardId === 'plane-krosa' && t.event?.type === 'chaos-ensues')).toBe(true)
    queueTriggeredAbilities(seats, turnState, events, triggers)
    expect(turnState.stack).toHaveLength(1)
    expect(turnState.stack[0].sourceCardId).toBe('plane-krosa')
  })

  it('executes Temple of Atropos: Chaos reverses turn order + planeswalks, and postcombat main adds an extra beginning phase', async () => {
    const catalog = await createReadOnlyCardCatalog('data/cards.sqlite')
    try {
      const planes = catalog.findPlanarCards()
      const atropos = structuredClone(planes.find((p) => p.name === 'Temple of Atropos'))
      const krosa = structuredClone(planes.find((p) => p.name === 'Krosa'))
      expect(atropos).toBeTruthy()
      expect(krosa).toBeTruthy()

      const seats = [makeSeat(1), makeSeat(2), makeSeat(3)]
      const turnState: any = {
        rulesEnabled: true,
        gameStarted: true,
        mulliganWindowOpen: false,
        gameOver: false,
        turnNumber: 4,
        step: 'combatDamage',
        damageResolved: true,
        activeSeatId: 1,
        prioritySeatId: 1,
        passedPrioritySeatIds: [],
        turnOrderReversed: false,
        planechaseEnabled: true,
        planechaseSharedDeck: true,
        planarControllerSeatId: 1,
        planarDieRollsThisTurn: 0,
        activePlanes: [atropos],
        planarDeck: [krosa],
        stack: [],
      }

      // 1. Advance combatDamage -> endOfCombat -> postcombatMain: Temple of Atropos queues additional beginning phase
      const toEoc = advanceCombatStep(seats, turnState, getBattlefieldTriggeredAbilities)
      expect(toEoc.ok).toBe(true)
      const toMain2 = advanceCombatStep(seats, toEoc.turnState, getBattlefieldTriggeredAbilities)
      expect(toMain2.ok).toBe(true)
      expect(toMain2.turnState.step).toBe('postcombatMain')
      expect(toMain2.turnState.stack).toHaveLength(1)

      const resolvedPhaseTrig = resolveTopOfStack(seats, toMain2.turnState, getBattlefieldTriggeredAbilities)
      expect(resolvedPhaseTrig.ok).toBe(true)
      // Persisted extra steps survive save/load sanitization
      const savedTs = hydrateSavedTurnState(serializeTurnStateForSave(toMain2.turnState), seats)
      expect(savedTs.queuedExtraSteps?.pending?.length).toBeGreaterThan(0)

      // Advancing out of postcombatMain enters the added beginning phase (untap -> upkeep -> draw -> endStep)
      const stepUntap = advanceCombatStep(seats, toMain2.turnState, getBattlefieldTriggeredAbilities)
      expect(stepUntap.turnState.step).toBe('untap')
      const stepUpkeep = advanceCombatStep(seats, stepUntap.turnState, getBattlefieldTriggeredAbilities)
      expect(stepUpkeep.turnState.step).toBe('upkeep')
      const stepDraw = advanceCombatStep(seats, stepUpkeep.turnState, getBattlefieldTriggeredAbilities)
      expect(stepDraw.turnState.step).toBe('draw')
      const stepEnd = advanceCombatStep(seats, stepDraw.turnState, getBattlefieldTriggeredAbilities)
      expect(stepEnd.turnState.step).toBe('endStep')

      // 2. Rolling CHAOS on Temple of Atropos reverses turn order and planeswalks to Krosa
      const chaosTs: any = {
        ...turnState,
        step: 'precombatMain',
        stack: [],
        activePlanes: [structuredClone(atropos)],
        planarDeck: [structuredClone(krosa)],
      }
      setRandomIntForTests(() => 1) // chaos
      const rollEvents: any[] = []
      const rollRes = performRollPlanarDie(seats, chaosTs, 1, { isSpecialAction: true }, rollEvents)
      expect(rollRes.ok).toBe(true)
      expect(rollRes.face).toBe('chaos')
      queueTriggeredAbilities(seats, chaosTs, rollEvents, getBattlefieldTriggeredAbilities(seats, rollEvents, chaosTs))
      expect(chaosTs.stack).toHaveLength(1)

      const chaosResolved = resolveTopOfStack(seats, chaosTs, getBattlefieldTriggeredAbilities)
      expect(chaosResolved.ok).toBe(true)
      expect(chaosTs.turnOrderReversed).toBe(true)
      expect(chaosResolved.events.some((e: any) => e.type === 'turn-order-reversed' && e.reversed === true)).toBe(true)
      expect(chaosTs.activePlanes[0].name).toBe('Krosa')
    } finally {
      catalog.close()
    }
  })

  it('executes The Wilds on planeswalk and on each active player upkeep with catalog Food token art', async () => {
    const catalog = await createReadOnlyCardCatalog('data/cards.sqlite')
    try {
      const planes = catalog.findPlanarCards()
      const theWilds = structuredClone(planes.find((p) => p.name === 'The Wilds'))
      expect(theWilds).toBeTruthy()
      // Planar catalog cards hydrate their token references
      expect(Array.isArray(theWilds.tokens) && theWilds.tokens.length > 0).toBe(true)
      // Fallback catalog art lookup resolves earliest standard token printings
      for (const tokenName of ['Food', 'Treasure', 'Clue', 'Blood', 'Map', 'Powerstone', 'Gold']) {
        const url = catalog.findDefaultTokenImage({ name: tokenName })
        expect(url, `Expected token art for ${tokenName}`).toMatch(/^https:\/\/cards\.scryfall\.io\//)
      }

      const seats = [makeSeat(1), makeSeat(2)]
      const turnState: any = {
        rulesEnabled: true,
        gameStarted: true,
        mulliganWindowOpen: false,
        gameOver: false,
        turnNumber: 2,
        step: 'precombatMain',
        activeSeatId: 1,
        prioritySeatId: 1,
        passedPrioritySeatIds: [],
        planechaseEnabled: true,
        planechaseSharedDeck: true,
        planarControllerSeatId: 1,
        activePlanes: [{ id: 'p0', name: 'Gavony', type_line: 'Plane — Innistrad', oracle_text: '' }],
        planarDeck: [theWilds],
        stack: [],
      }

      // Planeswalk to The Wilds -> Seat 1 creates a Food token with real Scryfall art
      const pwEvents: any[] = []
      performPlaneswalk(seats, turnState, 1, {}, pwEvents)
      queueTriggeredAbilities(seats, turnState, pwEvents, getBattlefieldTriggeredAbilities(seats, pwEvents, turnState))
      expect(turnState.stack).toHaveLength(1)
      resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
      expect(seats[0].battlefieldCards).toHaveLength(1)
      expect(seats[0].battlefieldCards[0].name).toBe('Food')
      expect(seats[0].battlefieldCards[0].imageUrl).not.toBe('/card-back.webp')

      // Seat 2 becomes active player and enters upkeep -> Seat 2 (now planar controller) gets a Food token!
      turnState.activeSeatId = 2
      turnState.prioritySeatId = 2
      resetPlanarTurnState(turnState, 2)
      turnState.step = 'untap'
      const toUpkeep = advanceCombatStep(seats, turnState, getBattlefieldTriggeredAbilities)
      expect(toUpkeep.ok).toBe(true)
      expect(toUpkeep.turnState.step).toBe('upkeep')
      expect(toUpkeep.turnState.stack).toHaveLength(1)
      resolveTopOfStack(seats, toUpkeep.turnState, getBattlefieldTriggeredAbilities)
      expect(seats[1].battlefieldCards.some((c: any) => c.name === 'Food')).toBe(true)
    } finally {
      catalog.close()
    }
  })

  it('executes Two Streams Facility for every player, persists choices, and flips all choices on Chaos', async () => {
    const catalog = await createReadOnlyCardCatalog('data/cards.sqlite')
    try {
      const planes = catalog.findPlanarCards()
      const twoStreams = structuredClone(planes.find((p) => p.name === 'Two Streams Facility'))
      expect(twoStreams).toBeTruthy()

      const bear1 = { id: 'b1', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', colors: ['G'], keywords: [] }
      const bear2 = { id: 'b2', name: 'Runeclaw Bear', type_line: 'Creature — Bear', power: '2', toughness: '2', colors: ['G'], keywords: [] }
      const seats = [
        makeSeat(1, { battlefieldCards: [bear1] }),
        makeSeat(2, { battlefieldCards: [bear2] }),
      ]
      const turnState: any = {
        rulesEnabled: true,
        gameStarted: true,
        mulliganWindowOpen: false,
        gameOver: false,
        turnNumber: 3,
        step: 'precombatMain',
        activeSeatId: 1,
        prioritySeatId: 1,
        passedPrioritySeatIds: [],
        planechaseEnabled: true,
        planechaseSharedDeck: true,
        planarControllerSeatId: 1,
        activePlanes: [{ id: 'p0', name: 'Gavony', type_line: 'Plane — Innistrad', oracle_text: '' }],
        planarDeck: [twoStreams],
        stack: [],
      }

      // Planeswalk onto Two Streams Facility (even via a Phenomenon like Mutual Epiphany first!)
      const mutualEpiphany = structuredClone(planes.find((p) => p.name === 'Mutual Epiphany'))
      turnState.planarDeck = [mutualEpiphany, twoStreams]
      turnState.stack.push({
        id: 'pw-ability',
        kind: 'triggeredAbility',
        isPlaneswalkingAbility: true,
        controllerSeatId: 1,
        sourceCardId: 'planar-die',
        label: 'Planeswalk (CR 901.8)',
        instructions: [{ type: 'effectProgram', label: 'Planeswalk.', program: [{ op: 'planeswalk' }] }],
      })

      // Resolving Planeswalk lands on Mutual Epiphany AND queues Mutual Epiphany's trigger (does NOT prematurely SBA-skip it!)
      const rPw = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
      expect(rPw.ok).toBe(true)
      expect(turnState.activePlanes[0].name).toBe('Mutual Epiphany')
      expect(turnState.stack).toHaveLength(1)

      // Resolving Mutual Epiphany draws 4 for each player, THEN SBA planeswalks to Two Streams Facility AND queues Two Streams' trigger!
      const rPhenom = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
      expect(rPhenom.ok).toBe(true)
      expect(seats[0].handCards).toHaveLength(4)
      expect(seats[1].handCards).toHaveLength(4)
      expect(turnState.activePlanes[0].name).toBe('Two Streams Facility')
      expect(turnState.stack).toHaveLength(1)

      // Resolving Two Streams Facility prompts Player 1, then Player 2
      const rStreams = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
      expect(rStreams.ok).toBe(true)
      expect(turnState.pendingKeywordChoice?.chooserSeatId).toBe(1)

      const c1 = resolvePendingKeywordChoice(seats, turnState, 1, { value: 'greenAnchor' }, getBattlefieldTriggeredAbilities)
      expect(c1.ok).toBe(true)
      expect(turnState.pendingKeywordChoice?.chooserSeatId).toBe(2)

      const c2 = resolvePendingKeywordChoice(seats, turnState, 2, { value: 'redWaterfall' }, getBattlefieldTriggeredAbilities)
      expect(c2.ok).toBe(true)
      expect(turnState.planarPlayerChoices).toEqual({ 1: 'greenAnchor', 2: 'redWaterfall' })

      // Verify persistence and static effects for BOTH players
      const persisted = hydrateSavedTurnState(serializeTurnStateForSave(turnState), seats)
      expect(persisted.planarPlayerChoices).toEqual({ 1: 'greenAnchor', 2: 'redWaterfall' })
      refreshBattlefieldRuleEffects(seats, turnState)
      expect(getPlayerStatics(seats, turnState, 1).additionalLandPlays).toBe(1)
      const bear1Derived = deriveCardCharacteristics(bear1, turnState.continuousEffects, seats, turnState)
      const bear2Derived = deriveCardCharacteristics(bear2, turnState.continuousEffects, seats, turnState)
      expect(bear1Derived.power).toBe(2)
      expect(bear2Derived.power).toBe(4)
      expect(bear2Derived.keywords).toContain('Haste')

      // Rolling CHAOS inverts all players' choices
      const chaosEvents: any[] = []
      triggerChaosEnsues(seats, turnState, 1, chaosEvents)
      queueTriggeredAbilities(seats, turnState, chaosEvents, getBattlefieldTriggeredAbilities(seats, chaosEvents, turnState))
      expect(turnState.stack).toHaveLength(1)
      const chaosRes = resolveTopOfStack(seats, turnState, getBattlefieldTriggeredAbilities)
      expect(chaosRes.ok).toBe(true)
      expect(turnState.planarPlayerChoices).toEqual({ 1: 'redWaterfall', 2: 'greenAnchor' })
      expect(chaosRes.events.some((e: any) => e.type === 'planar-choices-flipped')).toBe(true)

      const bear1After = deriveCardCharacteristics(bear1, turnState.continuousEffects, seats, turnState)
      const bear2After = deriveCardCharacteristics(bear2, turnState.continuousEffects, seats, turnState)
      expect(bear1After.power).toBe(4)
      expect(bear1After.keywords).toContain('Haste')
      expect(bear2After.power).toBe(2)
      expect(getPlayerStatics(seats, turnState, 2).additionalLandPlays).toBe(1)
    } finally {
      catalog.close()
    }
  })

  it('logs and broadcasts Scry, Surveil, and planar choice results to History and table-notice', () => {
    const seats = [
      makeSeat(1, { playerName: 'Thariorn', pendingInspection: 'scry', pendingInspectionCount: 3 }),
      makeSeat(2, { playerName: 'Homer', pendingInspection: 'surveil', pendingInspectionCount: 2 }),
    ]
    const turnState: any = { turnNumber: 10 }
    const emitted: Array<{ event: string; payload: any }> = []
    const log = createGameLog({
      getIo: () => null,
      emitToTable: (event: string, payload: any) => emitted.push({ event, payload }),
      getSeats: () => seats,
      getTurnState: () => turnState,
    })

    const scryRes = resolveInspection(seats[0], ['top', 'bottom', 'bottom'], [0, 1, 2])
    expect(scryRes.ok).toBe(true)
    log.logRulesResolutionEvents({ events: scryRes.ruleEvents }, { includeEvents: true })

    const surveilRes = resolveInspection(seats[1], ['graveyard', 'top'], [0, 1])
    expect(surveilRes.ok).toBe(true)
    log.logRulesResolutionEvents({ events: surveilRes.ruleEvents }, { includeEvents: true })

    log.logRulesResolutionEvents({
      events: [
        { type: 'planar-choice-made', seatId: 1, choice: 'greenAnchor', planeName: 'Two Streams Facility' },
        { type: 'planar-choices-flipped', planeName: 'Two Streams Facility', choices: { 1: 'redWaterfall', 2: 'greenAnchor' } },
      ],
    }, { includeEvents: true })

    const logMessages = log.gameLog.map((e: any) => e.message)
    expect(logMessages).toContain('Thariorn scried 3: 1 on top, 2 on bottom.')
    expect(logMessages).toContain('Homer surveiled 2: 1 to graveyard, 1 on top.')
    expect(logMessages).toContain('Thariorn chose Green Anchor (+1 land/turn) (Two Streams Facility).')
    expect(logMessages).toContain('Chaos on Two Streams Facility inverted choices (Thariorn → Red Waterfall; Homer → Green Anchor)!')

    const notices = emitted.filter((e) => e.event === 'table-notice').map((e) => e.payload.message)
    expect(notices).toContain('Thariorn scried 3: 1 on top, 2 on bottom.')
    expect(notices).toContain('Homer surveiled 2: 1 to graveyard, 1 on top.')
  })

  it('covers all 11 Commander-legal Planechase cards and all 161 official Planes & Phenomena (excluding OUNK)', () => {
    const PLANECHASE_LEGAL_NAMES = [
      'Fractured Powerstone',
      'Ichor Elixir',
      'Missy',
      'Path of the Animist',
      'Path of the Enigma',
      'Path of the Ghosthunter',
      'Path of the Pyromancer',
      'Path of the Schemer',
      'Start the TARDIS',
      'Susan Foreman',
      'TARDIS',
    ]
    const authoredByName = new Map(AUTHORED_CARD_FILE_DEFINITIONS.map((entry) => [entry.name, entry]))
    const db = new DatabaseSync('data/cards.sqlite', { readOnly: true, timeout: 5000 })
    try {
      const lookup = db.prepare(`
        SELECT cards.oracle_text
        FROM card_names
        JOIN cards ON cards.id = card_names.card_id
        WHERE card_names.name_key = ?
        LIMIT 1
      `)
      for (const name of PLANECHASE_LEGAL_NAMES) {
        const entry: any = authoredByName.get(name)
        expect(entry, `Missing authored definition for ${name}`).toBeTruthy()
        const row = lookup.get(name.toLocaleLowerCase('en'))
        expect(row, `Missing catalog entry for ${name}`).toBeTruthy()
        expect((row as any).oracle_text).toBe(entry.oracleText)
      }
      const planeRows = db.prepare(`
        SELECT DISTINCT name
        FROM cards
        WHERE (type_line LIKE 'Plane —%' OR type_line = 'Plane' OR type_line LIKE 'Phenomenon%')
          AND LOWER(COALESCE(set_code, '')) NOT IN ('ounk', 'unk', 'cmb1', 'cmb2')
      `).all()
      expect(planeRows).toHaveLength(161)
      for (const { name } of planeRows) {
        expect(authoredByName.has(name), `Missing authored definition for Plane/Phenomenon ${name}`).toBe(true)
      }
    } finally {
      db.close()
    }
  })
})
