import { describe, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { Server as SocketIOServer } from 'socket.io'
import { buildReplayableSeedSnapshot } from '../server/ai/headless-runner.mjs'
import {
  chooseAction,
  evaluatePermanentThreat,
  getCandidateActions,
  simulateCombatExchange,
} from '../server/ai/bot-core.mjs'
import { buildStateFingerprint } from '../server/ai/socket-bot-driver.mjs'
import { createAiSeatManager } from '../server/ai/ai-seat-manager.mjs'
import {
  evaluateSeatAutoPass,
  hasPossiblePlayerActions,
} from '../server/table/priority-automation.mjs'

function makeSeat(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    occupied: true,
    resumeToken: `tok-${id}`,
    ownerSocketId: `sock-${id}`,
    isAi: false,
    isEliminated: false,
    lifeTotal: 40,
    energyCounters: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    sideboardCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    commanderCount: 0,
    partnerCount: 0,
    openingHandLockedIn: true,
    autoPassEnabled: false,
    priorityPassTarget: null,
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, unknown> = {}) {
  return {
    rulesEnabled: true,
    gameStarted: true,
    mulliganWindowOpen: false,
    gameOver: false,
    turnNumber: 4,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    stack: [],
    attackers: [],
    blockers: [],
    attackersFinalized: false,
    blockersFinalized: false,
    damageResolved: false,
    landPlaysThisTurn: 0,
    additionalLandPlaysThisTurn: 0,
    ...overrides,
  }
}

describe('Remediation D (#416): AI & Priority-Automation bug fixes', () => {
  it('1. headless-runner preserves raw server seats with resumeToken (without occupied flag) in failure snapshots', () => {
    const rawServerSeats = [
      { id: 1, resumeToken: 'tok-1', playerName: 'AI 1', lifeTotal: 35, handCards: [{ name: 'Forest' }], battlefieldCards: [] },
      { id: 2, resumeToken: 'tok-2', playerName: 'AI 2', lifeTotal: 40, handCards: [], battlefieldCards: [] },
      { id: 3, resumeToken: null, playerName: null, lifeTotal: 40, handCards: [], battlefieldCards: [] },
      { id: 4, resumeToken: null, playerName: null, lifeTotal: 40, handCards: [], battlefieldCards: [] },
    ]
    const serverRef = { seats: rawServerSeats, getTurnState: () => ({ turnNumber: 3, step: 'precombatMain' }) }
    const snapshot = buildReplayableSeedSnapshot(serverRef, [], {})

    expect(snapshot.seats).toHaveLength(2)
    expect(snapshot.seats.map((s: any) => s.id)).toEqual([1, 2])
    expect(snapshot.seats[0].handCards).toEqual(['Forest'])

    // Also works with client-serialized fallback seats that have `occupied: true` and no `resumeToken`
    const clientSeats = [
      { id: 1, occupied: true, playerName: 'Seat 1', lifeTotal: 20, handCards: [], battlefieldCards: [] },
      { id: 2, occupied: false, playerName: null, lifeTotal: 40, handCards: [], battlefieldCards: [] },
    ]
    const fallbackSnapshot = buildReplayableSeedSnapshot(null, clientSeats, { turnNumber: 1 })
    expect(fallbackSnapshot.seats).toHaveLength(1)
    expect(fallbackSnapshot.seats[0].id).toBe(1)
  })

  it('2a. AI attacks with and evaluates 0/0 counter-based and */* creatures using derivedPower/derivedToughness', () => {
    const ballista = {
      id: 'wb-1',
      name: 'Walking Ballista',
      type_line: 'Artifact Creature — Construct',
      power: '0',
      toughness: '0',
      derivedPower: 3,
      derivedToughness: 3,
      counters: { '+1/+1': 3 },
      rotation: 0,
      enteredTurnNumber: 1,
      keywords: [],
    }
    const goyf = {
      id: 'goyf-1',
      name: 'Tarmogoyf',
      type_line: 'Creature — Lhurgoyf',
      power: '*',
      toughness: '1+*',
      derivedPower: 4,
      derivedToughness: 5,
      rotation: 0,
      enteredTurnNumber: 1,
      keywords: [],
    }
    const bear = {
      id: 'bear-1',
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '2',
      rotation: 0,
      enteredTurnNumber: 1,
      keywords: [],
    }

    // Combat simulation & threat evaluation respect derivedPower/derivedToughness
    expect(simulateCombatExchange(ballista, bear)).toEqual({
      attackerDies: false,
      blockerDies: true,
      trampleDamage: 0,
    })
    expect(evaluatePermanentThreat(ballista)).toBeGreaterThan(evaluatePermanentThreat(bear))
    expect(evaluatePermanentThreat(goyf)).toBeGreaterThan(evaluatePermanentThreat(ballista))

    // Candidate actions & v1 policy declare 0/0 Walking Ballista and */* Tarmogoyf as attackers
    const me = makeSeat(1, { battlefieldCards: [ballista, goyf] })
    const opp = makeSeat(2, { battlefieldCards: [] })
    const ts = makeTurnState({ step: 'declareAttackers', attackersFinalized: false })

    const candidates = getCandidateActions([me, opp], ts, 1)
    const attackIds = candidates.filter((a: any) => a.kind === 'declare-attacker').map((a: any) => a.cardId)
    expect(attackIds).toContain('wb-1')
    expect(attackIds).toContain('goyf-1')

    const choice = chooseAction([me, opp], ts, 1, { policy: 'v1' })
    expect(choice?.kind).toBe('declare-attacker')
    expect(choice?.cardId).toBe('goyf-1')
  })

  it('2b. AI populates roomDoorIndex when casting Room cards (selecting the affordable door)', () => {
    const island1 = { id: 'u1', name: 'Island', type_line: 'Basic Land — Island', rotation: 0, basicLandManaColor: 'blue', landManaOptions: ['blue'] }
    const island2 = { ...island1, id: 'u2' }
    const roomCard = {
      id: 'room-1',
      name: 'Bottomless Pool // Locker Room',
      type_line: 'Enchantment — Room // Enchantment — Room',
      mana_cost: '{5}{U} // {1}{U}',
      card_faces: [
        { name: 'Bottomless Pool', type_line: 'Enchantment — Room', mana_cost: '{5}{U}' },
        { name: 'Locker Room', type_line: 'Enchantment — Room', mana_cost: '{1}{U}' },
      ],
      rulesSpell: { speed: 'sorcery' },
    }
    const me = makeSeat(1, {
      battlefieldCards: [island1, island2],
      handCards: [roomCard],
    })
    const opp = makeSeat(2)
    const ts = makeTurnState({ step: 'precombatMain', landPlaysThisTurn: 1 })

    const candidates = getCandidateActions([me, opp], ts, 1)
    const castRoom = candidates.find((a: any) => a.kind === 'cast-spell' && a.cardId === 'room-1')
    expect(castRoom).toBeDefined()
    expect(castRoom.payload.roomDoorIndex).toBe(1)
    expect(castRoom.manaPlan).toHaveLength(2)
  })

  it('2c. AI acts on controlled seat under Mindslaver (controlledPlayerTurn) and silences the controlled seat', () => {
    const mountainInHand = { id: 'm-hand', name: 'Mountain', type_line: 'Basic Land — Mountain' }
    const seat1 = makeSeat(1, { handCards: [] })
    const seat2 = makeSeat(2, { handCards: [mountainInHand] })
    const ts = makeTurnState({
      activeSeatId: 2,
      prioritySeatId: 2,
      step: 'precombatMain',
      landPlaysThisTurn: 0,
      controlledPlayerTurn: { controllerSeatId: 1, targetSeatId: 2 },
    })

    // Controlled target seat (Seat 2) must NOT produce actions
    expect(getCandidateActions([seat1, seat2], ts, 2)).toEqual([])
    expect(chooseAction([seat1, seat2], ts, 2, { policy: 'v1' })).toBeNull()

    // Controller seat (Seat 1) enumerates and chooses Seat 2's land play
    const controllerCandidates = getCandidateActions([seat1, seat2], ts, 1)
    expect(controllerCandidates.some((a: any) => a.kind === 'play-land' && a.cardId === 'm-hand')).toBe(true)
    const chosen = chooseAction([seat1, seat2], ts, 1, { policy: 'v1' })
    expect(chosen?.kind).toBe('play-land')
    expect(chosen?.cardId).toBe('m-hand')
  })

  it('3. socket-bot-driver state fingerprint detects permanent rotation, counter changes, and attachment changes', () => {
    const basePerm = {
      id: 'p1',
      name: 'Sol Ring',
      rotation: 0,
      counters: {},
      attachedToCardId: null,
    }
    const ts = makeTurnState()

    const fpBase = buildStateFingerprint([makeSeat(1, { battlefieldCards: [basePerm] })], ts, 1)
    const fpTapped = buildStateFingerprint([makeSeat(1, { battlefieldCards: [{ ...basePerm, rotation: 90 }] })], ts, 1)
    const fpCounters = buildStateFingerprint([makeSeat(1, { battlefieldCards: [{ ...basePerm, counters: { '+1/+1': 2 } }] })], ts, 1)
    const fpCountersMore = buildStateFingerprint([makeSeat(1, { battlefieldCards: [{ ...basePerm, counters: { '+1/+1': 3 } }] })], ts, 1)
    const fpAttached = buildStateFingerprint([makeSeat(1, { battlefieldCards: [{ ...basePerm, attachedToCardId: 'creature-1' }] })], ts, 1)
    const fpAttachedOther = buildStateFingerprint([makeSeat(1, { battlefieldCards: [{ ...basePerm, attachedToCardId: 'creature-2' }] })], ts, 1)

    expect(fpTapped).not.toBe(fpBase)
    expect(fpCounters).not.toBe(fpBase)
    expect(fpCountersMore).not.toBe(fpCounters)
    expect(fpAttached).not.toBe(fpBase)
    expect(fpAttachedOther).not.toBe(fpAttached)
  })

  it('4. ai-seat-manager guards addAiSeat against concurrent duplicate-seat races', async () => {
    const httpServer = createServer()
    const io = new SocketIOServer(httpServer)
    const seats = [
      { id: 1, resumeToken: 'human-1', isAi: false, playerName: 'Human' },
      { id: 2, resumeToken: null, isAi: false, playerName: null },
    ]
    let claimCount = 0

    io.on('connection', (socket) => {
      socket.on('claim-seat', (seatId, ack) => {
        claimCount += 1
        setTimeout(() => {
          const target = seats.find((s) => s.id === seatId)
          if (!target || target.resumeToken) {
            ack({ ok: false, error: 'Already claimed' })
            return
          }
          target.resumeToken = `ai-tok-${seatId}`
          ack({ ok: true })
        }, 40)
      })
      socket.on('import-deck', (_payload, ack) => {
        setTimeout(() => ack({ ok: true }), 20)
      })
      socket.on('leave-seat', (ack) => {
        if (typeof ack === 'function') ack({ ok: true })
      })
    })

    await new Promise<void>((res) => httpServer.listen(0, '127.0.0.1', () => res()))
    const address = httpServer.address()
    const port = typeof address === 'object' && address ? address.port : 0
    const serverUrl = `http://127.0.0.1:${port}`

    const savedDecks = [{
      id: 'test-deck',
      name: 'Test Deck',
      commanderCards: [{ name: 'Krenko, Mob Boss' }],
      mainDeck: Array.from({ length: 99 }, () => ({ name: 'Mountain' })),
      sideboard: [],
    }]

    const manager = createAiSeatManager({
      getServerUrl: () => serverUrl,
      seats,
      getTurnState: () => ({ gameStarted: false, rulesEnabled: false, turnNumber: 0 }),
      savedDecks,
      cardCatalog: null,
      aiDecksDir: null,
    })

    try {
      const [first, second] = await Promise.all([
        manager.addAiSeat({ seatId: 2, deckSource: 'saved', deckId: 'saved:test-deck' }),
        manager.addAiSeat({ seatId: 2, deckSource: 'saved', deckId: 'saved:test-deck' }),
      ])

      const successes = [first, second].filter((r) => r.ok)
      const failures = [first, second].filter((r) => !r.ok)
      expect(successes).toHaveLength(1)
      expect(failures).toHaveLength(1)
      expect(failures[0].error).toContain('already occupied')
      expect(claimCount).toBe(1)
    } finally {
      manager.removeAllAiSeats()
      io.close()
      await new Promise<void>((res) => httpServer.close(() => res()))
    }
  })

  it('5a. priority-automation does NOT auto-pass human players at 2-3 life holding untapped painlands', () => {
    const painland = {
      id: 'pl-1',
      name: 'Adarkar Wastes',
      type_line: 'Land',
      rotation: 0,
      landManaAbilityOptions: [
        { colors: ['colorless'] },
        { colors: ['white'], damage: 1 },
        { colors: ['blue'], damage: 1 },
      ],
    }
    const lifePayLand = {
      id: 'pl-2',
      name: 'Mana Confluence',
      type_line: 'Land',
      rotation: 0,
      landManaAbilityOptions: [
        { colors: ['white'], lifeCost: 1 },
      ],
    }
    const swords = {
      id: 'stp-1',
      name: 'Swords to Plowshares',
      type_line: 'Instant',
      mana_cost: '{W}',
      rulesSpell: { speed: 'instant', targetKind: 'creature' },
    }
    const opp = makeSeat(2, {
      battlefieldCards: [{ id: 'opp-c1', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2' }],
    })
    const ts = makeTurnState({ activeSeatId: 2, prioritySeatId: 1, step: 'declareAttackers' })

    for (const lifeTotal of [2, 3]) {
      const seatDamageLand = makeSeat(1, {
        lifeTotal,
        autoPassEnabled: true,
        battlefieldCards: [painland],
        handCards: [swords],
      })
      expect(hasPossiblePlayerActions([seatDamageLand, opp], ts, 1)).toBe(true)
      expect(evaluateSeatAutoPass([seatDamageLand, opp], ts, seatDamageLand).shouldPass).toBe(false)

      const seatLifeCostLand = makeSeat(1, {
        lifeTotal,
        autoPassEnabled: true,
        battlefieldCards: [lifePayLand],
        handCards: [swords],
      })
      expect(hasPossiblePlayerActions([seatLifeCostLand, opp], ts, 1)).toBe(true)
      expect(evaluateSeatAutoPass([seatLifeCostLand, opp], ts, seatLifeCostLand).shouldPass).toBe(false)
    }
  })

  it('5b. priority-automation does NOT auto-pass human players with {3} mana and a Morph/Disguise card in hand', () => {
    const makeIsland = (id: string) => ({
      id,
      name: 'Island',
      type_line: 'Basic Land — Island',
      rotation: 0,
      basicLandManaColor: 'blue',
      landManaOptions: ['blue'],
    })
    const morphCard = {
      id: 'morph-1',
      name: 'Chromeshell Crab',
      type_line: 'Creature — Crab Beast',
      mana_cost: '{4}{U}',
      keywords: ['Morph'],
      rulesSpell: { speed: 'sorcery', morphCost: { generic: 4, blue: 1 } },
    }
    const disguiseCard = {
      id: 'disg-1',
      name: 'Aurelia\'s Vindicator',
      type_line: 'Creature — Angel',
      mana_cost: '{2}{W}{W}',
      keywords: ['Disguise'],
      rulesSpell: { speed: 'sorcery', disguiseCost: { generic: 3, white: 1 } },
    }
    const opp = makeSeat(2)
    const ts = makeTurnState({ step: 'precombatMain', landPlaysThisTurn: 1 })

    // With 3 mana available: can cast Morph or Disguise face-down -> do NOT auto-pass
    const seatWith3Morph = makeSeat(1, {
      autoPassEnabled: true,
      battlefieldCards: [makeIsland('u1'), makeIsland('u2'), makeIsland('u3')],
      handCards: [morphCard],
    })
    expect(hasPossiblePlayerActions([seatWith3Morph, opp], ts, 1)).toBe(true)
    expect(evaluateSeatAutoPass([seatWith3Morph, opp], ts, seatWith3Morph).shouldPass).toBe(false)

    const seatWith3Disguise = makeSeat(1, {
      autoPassEnabled: true,
      battlefieldCards: [makeIsland('u1'), makeIsland('u2'), makeIsland('u3')],
      handCards: [disguiseCard],
    })
    expect(hasPossiblePlayerActions([seatWith3Disguise, opp], ts, 1)).toBe(true)
    expect(evaluateSeatAutoPass([seatWith3Disguise, opp], ts, seatWith3Disguise).shouldPass).toBe(false)

    // With only 2 mana available: cannot pay {3} -> auto-pass proceeds
    const seatWith2 = makeSeat(1, {
      autoPassEnabled: true,
      battlefieldCards: [makeIsland('u1'), makeIsland('u2')],
      handCards: [morphCard],
    })
    expect(hasPossiblePlayerActions([seatWith2, opp], ts, 1)).toBe(false)
    expect(evaluateSeatAutoPass([seatWith2, opp], ts, seatWith2).shouldPass).toBe(true)
  })

  it('5c. priority-automation does NOT auto-pass when a free {0} Planechase planar die roll is available', () => {
    const seat1 = makeSeat(1, { autoPassEnabled: true })
    const seat2 = makeSeat(2)

    // Planechase enabled, active player, main phase, empty stack, 0 rolls this turn -> do NOT auto-pass
    const pcReady = makeTurnState({
      planechaseEnabled: true,
      planarDieRollsThisTurn: 0,
      step: 'precombatMain',
      stack: [],
    })
    expect(hasPossiblePlayerActions([seat1, seat2], pcReady, 1)).toBe(true)
    expect(evaluateSeatAutoPass([seat1, seat2], pcReady, seat1).shouldPass).toBe(false)

    // After taking the free roll (planarDieRollsThisTurn: 1) -> auto-pass proceeds
    const pcRolled = makeTurnState({
      planechaseEnabled: true,
      planarDieRollsThisTurn: 1,
      step: 'precombatMain',
      stack: [],
    })
    expect(hasPossiblePlayerActions([seat1, seat2], pcRolled, 1)).toBe(false)
    expect(evaluateSeatAutoPass([seat1, seat2], pcRolled, seat1).shouldPass).toBe(true)

    // Non-main phase or Planechase disabled -> auto-pass proceeds
    const pcCombat = makeTurnState({
      planechaseEnabled: true,
      planarDieRollsThisTurn: 0,
      step: 'beginningOfCombat',
      stack: [],
    })
    expect(hasPossiblePlayerActions([seat1, seat2], pcCombat, 1)).toBe(false)
  })

  it('5d. priority-automation does NOT auto-pass when castable Flashback cards are in graveyard', () => {
    const island1 = { id: 'u1', name: 'Island', type_line: 'Basic Land — Island', rotation: 0, basicLandManaColor: 'blue', landManaOptions: ['blue'] }
    const island2 = { ...island1, id: 'u2' }
    const opp = makeSeat(2)

    // 1. Deep Analysis ({3}{U}, Flashback—{1}{U}, Pay 3 life.) with only {1}{U} available
    const deepAnalysis = {
      id: 'da-1',
      name: 'Deep Analysis',
      type_line: 'Sorcery',
      mana_cost: '{3}{U}',
      oracle_text: 'Target player draws two cards.\nFlashback—{1}{U}, Pay 3 life.',
      keywords: ['Flashback'],
      rulesSpell: { speed: 'sorcery', targetKind: 'player', flashback: true },
    }
    const seatDeep = makeSeat(1, {
      autoPassEnabled: true,
      battlefieldCards: [island1, island2],
      graveyardCards: [deepAnalysis],
    })
    const mainTs = makeTurnState({ step: 'precombatMain', landPlaysThisTurn: 1 })
    expect(hasPossiblePlayerActions([seatDeep, opp], mainTs, 1)).toBe(true)
    expect(evaluateSeatAutoPass([seatDeep, opp], mainTs, seatDeep).shouldPass).toBe(false)

    // 2. Lava Dart ({R}, Flashback—Sacrifice a Mountain.) while tapped out (0 mana)
    const lavaDart = {
      id: 'ld-1',
      name: 'Lava Dart',
      type_line: 'Instant',
      mana_cost: '{R}',
      oracle_text: 'Lava Dart deals 1 damage to any target.\nFlashback—Sacrifice a Mountain.',
      keywords: ['Flashback'],
      rulesSpell: { speed: 'instant', targetKind: 'creatureOrPlayer', flashback: true },
    }
    const seatLava = makeSeat(1, {
      autoPassEnabled: true,
      battlefieldCards: [],
      graveyardCards: [lavaDart],
    })
    const oppTurnTs = makeTurnState({ activeSeatId: 2, prioritySeatId: 1, step: 'endStep' })
    expect(hasPossiblePlayerActions([seatLava, opp], oppTurnTs, 1)).toBe(true)
    expect(evaluateSeatAutoPass([seatLava, opp], oppTurnTs, seatLava).shouldPass).toBe(false)

    // 3. Capitalized keywordCosts.Flashback respected
    const thinkTwice = {
      id: 'tt-1',
      name: 'Think Twice',
      type_line: 'Instant',
      mana_cost: '{1}{U}',
      keywordCosts: { Flashback: { generic: 1, blue: 1 } },
      rulesSpell: { speed: 'instant', flashback: true },
    }
    const seatThink = makeSeat(1, {
      autoPassEnabled: true,
      battlefieldCards: [island1, island2],
      graveyardCards: [thinkTwice],
    })
    expect(hasPossiblePlayerActions([seatThink, opp], oppTurnTs, 1)).toBe(true)
  })

  it('5e. priority-automation respects the controlling player auto-pass settings during Mindslaver turns', () => {
    const ts = makeTurnState({
      activeSeatId: 2,
      prioritySeatId: 2,
      step: 'precombatMain',
      landPlaysThisTurn: 1,
      controlledPlayerTurn: { controllerSeatId: 1, targetSeatId: 2 },
    })

    // Case 1: Victim has autoPassEnabled=true, human controller has autoPassEnabled=false -> do NOT auto-pass
    const humanControllerOff = makeSeat(1, { autoPassEnabled: false })
    const victimOn = makeSeat(2, { autoPassEnabled: true })
    expect(evaluateSeatAutoPass([humanControllerOff, victimOn], ts, victimOn).shouldPass).toBe(false)

    // Case 2: Victim has autoPassEnabled=false, human controller has autoPassEnabled=true -> DO auto-pass
    const humanControllerOn = makeSeat(1, { autoPassEnabled: true })
    const victimOff = makeSeat(2, { autoPassEnabled: false })
    expect(evaluateSeatAutoPass([humanControllerOn, victimOff], ts, victimOff)).toMatchObject({
      shouldPass: true,
      reason: 'auto-pass',
    })

    // Case 3: AI controller controls human victim with autoPassEnabled=true -> do NOT auto-pass
    const aiController = makeSeat(1, { isAi: true, autoPassEnabled: true })
    expect(evaluateSeatAutoPass([aiController, victimOn], ts, victimOn).shouldPass).toBe(false)
  })
})
