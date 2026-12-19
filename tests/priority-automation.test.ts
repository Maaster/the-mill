import { describe, expect, it } from 'vitest'
import {
  evaluateSeatAutoPass,
  hasPossiblePlayerActions,
  mapStepToPhaseId,
  shouldClearPassTarget,
  validatePriorityPassTarget,
} from '../server/table/priority-automation.mjs'

function makeSeat(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    occupied: true,
    resumeToken: 'tok-1',
    ownerSocketId: 'sock-1',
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
    autoPassEnabled: false,
    priorityPassTarget: null,
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, unknown> = {}) {
  return {
    turnNumber: 3,
    activeSeatId: 1,
    prioritySeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    stack: [],
    attackers: [],
    blockers: [],
    attackersFinalized: false,
    blockersFinalized: false,
    damageResolved: false,
    landPlaysThisTurn: 0,
    gameOver: false,
    ...overrides,
  }
}

describe('priority-automation (#362 phase skipping & #363 auto-pass)', () => {
  it('validates phase skip targets and clears them once reached or on turn change', () => {
    const main1Turn = makeTurnState({ step: 'precombatMain' })
    expect(mapStepToPhaseId('declareAttackers')).toBe('combat')

    // Can skip forward to combat, main2, end, or endOfTurn
    expect(validatePriorityPassTarget('combat', main1Turn).ok).toBe(true)
    expect(validatePriorityPassTarget('endOfTurn', main1Turn).ok).toBe(true)

    // Cannot skip backwards or to the current phase
    expect(validatePriorityPassTarget('main1', main1Turn).ok).toBe(false)
    expect(validatePriorityPassTarget('upkeep', main1Turn).ok).toBe(false)

    // Reaching combat clears a 'combat' target
    const target = { targetPhase: 'combat', turnNumber: 3, activeSeatId: 1 }
    expect(shouldClearPassTarget(target, makeTurnState({ step: 'precombatMain' }))).toBe(false)
    expect(shouldClearPassTarget(target, makeTurnState({ step: 'beginningOfCombat' }))).toBe(true)
    expect(shouldClearPassTarget(target, makeTurnState({ turnNumber: 4, activeSeatId: 2, step: 'untap' }))).toBe(true)
  })

  it('detects playable lands, castable instants/sorceries, and empty-stack counterspells accurately', () => {
    const mountainUntapped = {
      id: 'm1',
      name: 'Mountain',
      type_line: 'Basic Land — Mountain',
      rotation: 0,
      basicLandManaColor: 'red',
      landManaOptions: ['red'],
    }
    const mountainTapped = { ...mountainUntapped, id: 'm2', rotation: 90 }
    const bolt = {
      id: 'bolt',
      name: 'Lightning Bolt',
      type_line: 'Instant',
      mana_cost: '{R}',
      rulesSpell: { speed: 'instant', targetKind: 'creatureOrPlayer' },
    }
    const bears = {
      id: 'bears',
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      mana_cost: '{1}{G}',
      rulesSpell: { speed: 'sorcery' },
    }
    const counterspell = {
      id: 'cs',
      name: 'Counterspell',
      type_line: 'Instant',
      mana_cost: '{U}{U}',
      rulesSpell: { speed: 'instant', targetKind: 'spell' },
    }
    const island1 = {
      id: 'u1',
      name: 'Island',
      type_line: 'Basic Land — Island',
      rotation: 0,
      basicLandManaColor: 'blue',
      landManaOptions: ['blue'],
    }
    const island2 = { ...island1, id: 'u2' }

    const opp = makeSeat({ id: 2 })

    // 1. Empty hand, tapped out -> no actions
    const emptySeat = makeSeat({ battlefieldCards: [mountainTapped] })
    expect(hasPossiblePlayerActions([emptySeat, opp], makeTurnState(), 1)).toBe(false)

    // 2. Land in hand on own Main 1 with land drop left -> has action; after land drop -> no action
    const landInHand = makeSeat({ handCards: [mountainUntapped] })
    expect(hasPossiblePlayerActions([landInHand, opp], makeTurnState({ landPlaysThisTurn: 0 }), 1)).toBe(true)
    expect(hasPossiblePlayerActions([landInHand, opp], makeTurnState({ landPlaysThisTurn: 1 }), 1)).toBe(false)

    // 3. Instant + untapped Mountain -> has action even on opponent's turn
    const boltReady = makeSeat({ handCards: [bolt], battlefieldCards: [mountainUntapped] })
    expect(hasPossiblePlayerActions([boltReady, opp], makeTurnState({ activeSeatId: 2, prioritySeatId: 1 }), 1)).toBe(true)

    // 4. Instant + tapped Mountain -> no mana -> no action
    const boltTappedOut = makeSeat({ handCards: [bolt], battlefieldCards: [mountainTapped] })
    expect(hasPossiblePlayerActions([boltTappedOut, opp], makeTurnState({ activeSeatId: 2, prioritySeatId: 1 }), 1)).toBe(false)

    // 5. Sorcery-speed creature on opponent's turn with plenty of mana -> no action
    const sorceryOnOppTurn = makeSeat({
      handCards: [bears],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 3, colorless: 0 },
    })
    expect(hasPossiblePlayerActions([sorceryOnOppTurn, opp], makeTurnState({ activeSeatId: 2, prioritySeatId: 1 }), 1)).toBe(false)

    // 6. Counterspell with UU up: empty stack -> no action; spell on stack -> HAS action!
    const counterReady = makeSeat({ handCards: [counterspell], battlefieldCards: [island1, island2] })
    expect(hasPossiblePlayerActions([counterReady, opp], makeTurnState({ stack: [] }), 1)).toBe(false)
    expect(hasPossiblePlayerActions(
      [counterReady, opp],
      makeTurnState({ stack: [{ id: 's1', kind: 'spell', controllerSeatId: 2, label: 'Shock' }] }),
      1,
    )).toBe(true)
  })

  it('detects activatable battlefield abilities and excludes self-tapping mana sources from paying their own tap ability', () => {
    const fetchlandUntapped = {
      id: 'f1',
      name: 'Evolving Wilds',
      type_line: 'Land',
      rotation: 0,
      landActivatedAbilities: [{ kind: 'searchBasicLandTapped', tapCost: true, sacrificeSource: true, manaCost: { generic: 0 } }],
    }
    const fetchlandTapped = { ...fetchlandUntapped, rotation: 90 }
    const selfTaxedLand = {
      id: 'c1',
      name: 'Castle Draw',
      type_line: 'Land',
      rotation: 0,
      landManaOptions: ['colorless'],
      landActivatedAbilities: [{ kind: 'drawCard', tapCost: true, manaCost: { generic: 1 } }],
    }
    const opp = makeSeat({ id: 2 })

    // Untapped fetchland can be cracked at instant speed
    expect(hasPossiblePlayerActions(
      [makeSeat({ battlefieldCards: [fetchlandUntapped] }), opp],
      makeTurnState({ activeSeatId: 2, prioritySeatId: 1, step: 'endStep' }),
      1,
    )).toBe(true)

    // Tapped fetchland cannot
    expect(hasPossiblePlayerActions(
      [makeSeat({ battlefieldCards: [fetchlandTapped] }), opp],
      makeTurnState({ activeSeatId: 2, prioritySeatId: 1, step: 'endStep' }),
      1,
    )).toBe(false)

    // Land with {T}: Add {C} and {1}, {T}: Draw cannot pay its own {1} when it is the only mana source
    expect(hasPossiblePlayerActions(
      [makeSeat({ battlefieldCards: [selfTaxedLand] }), opp],
      makeTurnState({ activeSeatId: 2, prioritySeatId: 1, step: 'endStep' }),
      1,
    )).toBe(false)
  })

  it('respects combat attackers, blockers, stack safety stops, and untap safeguards in evaluateSeatAutoPass', () => {
    const attacker = {
      id: 'c1',
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '2',
      rotation: 0,
      enteredTurnNumber: 1,
      keywords: [],
    }
    const flyer = { ...attacker, id: 'c2', name: 'Wind Drake', keywords: ['Flying'] }
    const groundBlocker = { ...attacker, id: 'b1' }

    const s1 = makeSeat({ id: 1, battlefieldCards: [attacker], autoPassEnabled: true })
    const s2 = makeSeat({ id: 2, battlefieldCards: [groundBlocker], autoPassEnabled: true })

    // Declare attackers with an eligible creature -> auto-pass does NOT pass
    expect(evaluateSeatAutoPass([s1, s2], makeTurnState({ step: 'declareAttackers', prioritySeatId: 1 }), s1).shouldPass).toBe(false)

    // Explicit phase skip to main2 from declareAttackers -> DOES pass (skipping combat intentionally)
    const s1SkipToMain2 = makeSeat({
      ...s1,
      priorityPassTarget: { targetPhase: 'main2', turnNumber: 3, activeSeatId: 1 },
    })
    expect(evaluateSeatAutoPass([s1SkipToMain2, s2], makeTurnState({ step: 'declareAttackers', prioritySeatId: 1 }), s1SkipToMain2)).toMatchObject({
      shouldPass: true,
      reason: 'phase-skip',
    })

    // Defender with pass-until 'end' pauses if opponent attacks them and they have a legal blocker
    const s2SkipToEnd = makeSeat({
      ...s2,
      priorityPassTarget: { targetPhase: 'end', turnNumber: 3, activeSeatId: 1 },
    })
    const blockedTurn = makeTurnState({
      step: 'declareBlockers',
      prioritySeatId: 2,
      attackers: [{ cardId: 'c1', defenderSeatId: 2 }],
    })
    expect(evaluateSeatAutoPass([s1, s2SkipToEnd], blockedTurn, s2SkipToEnd).shouldPass).toBe(false)

    // Defender with only ground blocker vs Flying attacker has no legal blockers -> auto-pass proceeds!
    const s1Flyer = makeSeat({ id: 1, battlefieldCards: [flyer] })
    const flyingTurn = makeTurnState({
      step: 'declareBlockers',
      prioritySeatId: 2,
      attackers: [{ cardId: 'c2', defenderSeatId: 2 }],
    })
    expect(evaluateSeatAutoPass([s1Flyer, s2SkipToEnd], flyingTurn, s2SkipToEnd).shouldPass).toBe(true)

    // Untap does NOT auto-advance on plain autoPassEnabled (prevents runaway turns)
    const untapTurn = makeTurnState({ step: 'untap', prioritySeatId: null, activeSeatId: 1 })
    expect(evaluateSeatAutoPass([makeSeat({ id: 1, autoPassEnabled: true }), s2], untapTurn, makeSeat({ id: 1, autoPassEnabled: true })).shouldPass).toBe(false)

    // Untap DOES advance when an explicit phase-skip target is set
    const untapSkipSeat = makeSeat({
      id: 1,
      priorityPassTarget: { targetPhase: 'main1', turnNumber: 3, activeSeatId: 1 },
    })
    expect(evaluateSeatAutoPass([untapSkipSeat, s2], untapTurn, untapSkipSeat)).toMatchObject({
      shouldPass: true,
      viaUntap: true,
      reason: 'phase-skip',
    })
  })
})
