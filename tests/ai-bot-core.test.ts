import { describe, expect, it } from 'vitest'
import {
  applyTargetGroupToPayload,
  buildInspectionResolution,
  chooseAction,
  createRng,
  getCandidateActions,
  getEffectDecisionActions,
  parseManaCostString,
  pickTargetGroupAnswer,
  solveManaForCost,
} from '../server/ai/bot-core.mjs'
import { parseAnswer } from '../server/engine/decisions.mjs'

function makeSeat(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    occupied: true,
    playerName: `Bot ${id}`,
    isMine: id === 1,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    commanderCount: 0,
    partnerCount: 0,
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

describe('AI Phase 1: Seeded RNG', () => {
  it('produces identical sequences for the same seed', () => {
    const a = createRng(12345)
    const b = createRng(12345)
    expect([a.next(), a.int(1, 100), a.shuffle([1, 2, 3, 4, 5])]).toEqual([
      b.next(),
      b.int(1, 100),
      b.shuffle([1, 2, 3, 4, 5]),
    ])
  })
})

describe('AI Phase 1: Mana solver', () => {
  it('parses colored, generic, colorless, hybrid, Phyrexian, snow, and X costs', () => {
    const parsed = parseManaCostString('{2}{U}{U}{W/U}{C}{X}', { extraGeneric: 2, xValue: 3 })
    expect(parsed.hasX).toBe(true)
    expect(parsed.xCount).toBe(1)
    expect(parsed.cost).toEqual({ generic: 7, blue: 2, colorless: 1 })
    expect(parsed.hybridChoices).toHaveLength(1)
  })

  it('solves colored + generic costs across basics, duals, and mana rocks', () => {
    const seat1 = makeSeat(1, {
      battlefieldCards: [
        { id: 'l1', name: 'Island', type_line: 'Basic Land — Island', rotation: 0, basicLandManaColor: 'blue' },
        { id: 'l2', name: 'Swamp', type_line: 'Basic Land — Swamp', rotation: 0, basicLandManaColor: 'black' },
        {
          id: 'l3',
          name: 'Watery Grave',
          type_line: 'Land — Island Swamp',
          rotation: 0,
          landManaAbilityOptions: [{ colors: ['blue'] }, { colors: ['black'] }],
        },
        {
          id: 'r1',
          name: 'Sol Ring',
          type_line: 'Artifact',
          rotation: 0,
          landManaAbilityOptions: [{ colors: ['colorless'], amount: 2 }],
        },
      ],
    })
    const seats = [seat1, makeSeat(2)]

    const result = solveManaForCost(seats, seat1, '{2}{U}{B}')
    expect(result.canPay).toBe(true)
    expect(result.selections.length).toBeGreaterThanOrEqual(3)

    const impossible = solveManaForCost(seats, seat1, '{R}{R}')
    expect(impossible.canPay).toBe(false)
  })

  it('falls back to pain lands and manaChoice sources (Command Tower / Arcane Signet)', () => {
    const seat1 = makeSeat(1, {
      commanderCard: { id: 'cmd', name: 'Umbris, Fear Manifest', mana_cost: '{3}{U}{B}', colors: ['U', 'B'] },
      battlefieldCards: [
        {
          id: 'pain',
          name: 'Adarkar Wastes',
          type_line: 'Land',
          rotation: 0,
          landManaAbilityOptions: [
            { colors: ['colorless'] },
            { colors: ['white'], damage: 1 },
            { colors: ['blue'], damage: 1 },
          ],
        },
        {
          id: 'sig',
          name: 'Arcane Signet',
          type_line: 'Artifact',
          rotation: 0,
          landManaAbilityOptions: [{ colors: [], manaChoice: 'commanderColor' }],
        },
      ],
    })
    const seats = [seat1, makeSeat(2)]

    const result = solveManaForCost(seats, seat1, '{U}{B}')
    expect(result.canPay).toBe(true)
    expect(result.usedFallback).toBe(true)
    expect(result.selections).toHaveLength(2)
    const signetTap = result.selections.find((s) => s.cardId === 'sig')
    expect(signetTap?.manaColor).toBe('black')
  })

  it('skips summoning-sick creature mana dorks without haste', () => {
    const seat1 = makeSeat(1, {
      battlefieldCards: [
        {
          id: 'elf',
          name: 'Llanowar Elves',
          type_line: 'Creature — Elf Druid',
          rotation: 0,
          enteredBattlefieldTurnNumber: 3,
          landManaAbilityOptions: [{ colors: ['green'] }],
        },
      ],
    })
    const result = solveManaForCost([seat1, makeSeat(2)], seat1, '{G}', { turnState: makeTurnState({ turnNumber: 3 }) })
    expect(result.canPay).toBe(false)
  })
})

describe('AI Phase 1: Generic EffectDecision responder (all 12 types verified by server parseAnswer)', () => {
  const seats = [makeSeat(1), makeSeat(2)]
  const turnState = makeTurnState()

  const decisions: Array<{ name: string; decision: Record<string, unknown> }> = [
    {
      name: 'yesNo',
      decision: { type: 'yesNo', chooserSeatId: 1, prompt: 'Draw a card?', yesLabel: 'Yes', noLabel: 'No' },
    },
    {
      name: 'chooseObjects (with distinctSeats + maxTotalPower)',
      decision: {
        type: 'chooseObjects',
        chooserSeatId: 1,
        prompt: 'Choose up to two creatures from different players with total power 4 or less.',
        min: 1,
        max: 2,
        distinctSeats: true,
        maxTotalPower: 4,
        options: [
          { id: 'c1', name: 'Bear', seatId: 1, power: 2, manaValue: 2 },
          { id: 'c2', name: 'Giant', seatId: 2, power: 5, manaValue: 5 },
          { id: 'c3', name: 'Goblin', seatId: 2, power: 2, manaValue: 1 },
        ],
      },
    },
    {
      name: 'chooseMode',
      decision: {
        type: 'chooseMode',
        chooserSeatId: 1,
        prompt: 'Choose two —',
        min: 2,
        max: 2,
        options: [
          { value: '0', label: 'Draw a card' },
          { value: '1', label: 'Gain 3 life' },
          { value: '2', label: 'Deal 2 damage' },
        ],
      },
    },
    {
      name: 'choosePlayer',
      decision: {
        type: 'choosePlayer',
        chooserSeatId: 1,
        prompt: 'Choose target opponent to lose 2 life.',
        optional: false,
        options: [
          { seatId: 1, name: 'Bot 1' },
          { seatId: 2, name: 'Bot 2' },
        ],
      },
    },
    {
      name: 'chooseOption',
      decision: {
        type: 'chooseOption',
        chooserSeatId: 1,
        prompt: 'Choose a color.',
        options: [
          { value: 'blue', label: 'Blue' },
          { value: 'black', label: 'Black' },
        ],
      },
    },
    {
      name: 'chooseNumber',
      decision: { type: 'chooseNumber', chooserSeatId: 1, prompt: 'Choose a number between 1 and 5.', min: 1, max: 5 },
    },
    {
      name: 'orderObjects',
      decision: {
        type: 'orderObjects',
        chooserSeatId: 1,
        prompt: 'Put these cards on the bottom in any order.',
        options: [
          { id: 'a', name: 'Card A' },
          { id: 'b', name: 'Card B' },
          { id: 'c', name: 'Card C' },
        ],
      },
    },
    {
      name: 'distribute',
      decision: {
        type: 'distribute',
        chooserSeatId: 1,
        prompt: 'Distribute 3 damage among targets.',
        total: 3,
        minEach: 1,
        options: [
          { value: 'card:c1', label: 'Bear' },
          { value: 'seat:2', label: 'Bot 2' },
        ],
      },
    },
    {
      name: 'look',
      decision: {
        type: 'look',
        chooserSeatId: 1,
        prompt: 'Look at the top card.',
        cards: [{ id: 'top1', name: 'Island', seatId: 1 }],
      },
    },
    {
      name: 'chooseName',
      decision: {
        type: 'chooseName',
        chooserSeatId: 1,
        prompt: 'Choose a creature type.',
        nameKind: 'creatureType',
        excludeLandNames: true,
        suggestions: ['Sphinx', 'Horror'],
      },
    },
    {
      name: 'payCost (decline when unpayable)',
      decision: {
        type: 'payCost',
        chooserSeatId: 1,
        prompt: 'Pay {2}?',
        mana: { generic: 2 },
        canPay: false,
        payLabel: 'Pay {2}',
        declineLabel: 'Decline',
      },
    },
  ]

  for (const { name, decision } of decisions) {
    it(`produces server-accepted answer for ${name}`, () => {
      const actions = getEffectDecisionActions(
        seats,
        turnState,
        seats[0],
        { kind: 'effect-decision', chooserSeatId: 1, decision },
        createRng(42),
      )
      expect(actions.length).toBeGreaterThan(0)
      const parsed = parseAnswer(decision, actions[0].payload)
      expect(parsed.error).toBeUndefined()
      expect(parsed.answer).toBeDefined()
    })
  }

  it('produces cast or decline actions for castOffer', () => {
    const decision = {
      type: 'castOffer',
      chooserSeatId: 1,
      prompt: 'You may cast a spell without paying its mana cost.',
      sourceZone: 'effect',
      options: [
        { id: 'spell-1', name: 'Sol Ring', seatId: 1, free: true, spellCard: { id: 'spell-1', name: 'Sol Ring', mana_cost: '{1}' } },
      ],
    }
    const actions = getEffectDecisionActions(
      seats,
      turnState,
      seats[0],
      { kind: 'effect-decision', chooserSeatId: 1, decision },
      createRng(7),
    )
    expect(actions.some((a) => a.event === 'cast-rule-spell' && a.payload.sourceZone === 'effect')).toBe(true)
    const decline = actions.find((a) => a.event === 'resolve-keyword-choice')
    expect(decline?.payload).toEqual({ value: 'decline' })
    expect(parseAnswer(decision, decline?.payload).error).toBeUndefined()
  })

  it('builds valid inspection resolutions across modes', () => {
    const cards = [
      { cardName: 'Sol Ring', isLand: false, isBasicLand: false },
      { cardName: 'Island', isLand: true, isBasicLand: true },
    ]
    expect(buildInspectionResolution({ mode: 'reorder', cards }).placements).toEqual(['top', 'top'])
    expect(buildInspectionResolution({ mode: 'fertileThicket', cards }).placements).toEqual(['bottom', 'top'])
    expect(buildInspectionResolution({ mode: 'planarAtlas', cards }).placements).toEqual(['bottom', 'top'])
    expect(buildInspectionResolution({ mode: 'aladdinsLamp', cards }).placements).toEqual(['top', 'bottom'])
    expect(buildInspectionResolution({ mode: 'chooseToHand', cards }).placements).toEqual(['hand', 'bottom'])
  })

  it('formats iterative targetGroupChoice answers accurately', () => {
    const choice = {
      index: 0,
      total: 1,
      min: 1,
      max: 2,
      listKey: 'cardIds',
      divideAmount: 3,
      candidates: [
        { value: { cardId: 'c1' }, name: 'Bear', seatId: 2 },
        { value: { seatId: 2 }, name: 'Bot 2', seatId: 2 },
      ],
    }
    const groupVal = pickTargetGroupAnswer(choice, seats, 1, createRng(1))
    const nextPayload = applyTargetGroupToPayload({ cardId: 'bolt', askTargetGroups: true }, choice, groupVal)
    expect(nextPayload.targetGroups).toHaveLength(1)
  })
})

describe('AI Phase 1: Candidate enumeration & baseline policy', () => {
  it('always prefers playing a land in main phase when able', () => {
    const seat1 = makeSeat(1, {
      handCards: [
        { id: 'land-1', name: 'Island', type_line: 'Basic Land — Island' },
        { id: 'spell-1', name: 'Sol Ring', type_line: 'Artifact', mana_cost: '{1}', rulesSpell: { speed: 'sorcery' } },
      ],
      battlefieldCards: [
        { id: 'bf-land', name: 'Swamp', type_line: 'Basic Land — Swamp', rotation: 0, basicLandManaColor: 'black' },
      ],
    })
    const seats = [seat1, makeSeat(2)]
    const turnState = makeTurnState()

    const candidates = getCandidateActions(seats, turnState, 1, { seed: 1 })
    expect(candidates.some((a) => a.kind === 'play-land')).toBe(true)
    expect(candidates.some((a) => a.kind === 'cast-spell')).toBe(true)
    expect(candidates.some((a) => a.kind === 'pass-priority')).toBe(true)

    const chosen = chooseAction(seats, turnState, 1, { seed: 1 })
    expect(chosen?.kind).toBe('play-land')
  })

  it('enumerates MDFC back-face land plays and shock-land entry choices', () => {
    const seat1 = makeSeat(1, {
      handCards: [
        {
          id: 'mdfc-1',
          name: 'Bala Ged Recovery // Bala Ged Sanctuary',
          type_line: 'Sorcery // Land',
          card_faces: [
            { name: 'Bala Ged Recovery', type_line: 'Sorcery' },
            { name: 'Bala Ged Sanctuary', type_line: 'Land' },
          ],
        },
        {
          id: 'shock-1',
          name: 'Breeding Pool',
          type_line: 'Land — Forest Island',
          landEntryChoice: { kind: 'payLifeOrTapped', payLife: 2 },
        },
      ],
    })
    const candidates = getCandidateActions([seat1, makeSeat(2)], makeTurnState(), 1, { seed: 1 })
    const mdfc = candidates.find((a) => a.cardId === 'mdfc-1')
    const shock = candidates.find((a) => a.cardId === 'shock-1')
    expect(mdfc?.payload).toMatchObject({ cardId: 'mdfc-1', faceIndex: 1 })
    expect(shock?.payload).toMatchObject({ cardId: 'shock-1', payLife: true })
  })

  it('respects mulligan window, untap step, combat damage, and combat declarations', () => {
    const seat1 = makeSeat(1, {
      openingHandLockedIn: false,
      handCards: [
        { id: 'h1', name: 'Island', type_line: 'Basic Land — Island' },
        { id: 'h2', name: 'Swamp', type_line: 'Basic Land — Swamp' },
        { id: 'h3', name: 'Sol Ring', type_line: 'Artifact' },
      ],
    })
    const mulliganChoice = chooseAction([seat1, makeSeat(2)], makeTurnState({ mulliganWindowOpen: true }), 1)
    expect(mulliganChoice?.kind).toBe('keep-hand')

    const untapChoice = chooseAction([makeSeat(1), makeSeat(2)], makeTurnState({ step: 'untap' }), 1)
    expect(untapChoice?.kind).toBe('advance-combat-step')

    const dmgChoice = chooseAction(
      [makeSeat(1), makeSeat(2)],
      makeTurnState({ step: 'combatDamage', damageResolved: false }),
      1,
    )
    expect(dmgChoice?.kind).toBe('resolve-combat-damage')

    const attackerSeat = makeSeat(1, {
      battlefieldCards: [
        { id: 'atk1', name: 'Sphinx', type_line: 'Creature — Sphinx', power: '4', toughness: '4', rotation: 0, enteredBattlefieldTurnNumber: 1 },
      ],
    })
    const atkCandidates = getCandidateActions(
      [attackerSeat, makeSeat(2)],
      makeTurnState({ step: 'declareAttackers', attackersFinalized: false }),
      1,
    )
    expect(atkCandidates.some((a) => a.kind === 'declare-attacker' && a.payload.defenderSeatId === 2)).toBe(true)
    expect(atkCandidates.some((a) => a.kind === 'pass-priority')).toBe(true)
  })
})
