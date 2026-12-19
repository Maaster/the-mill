import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  cardHasRule,
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
} from '../server/card-rules.mjs'
import {
  activateLandAbility,
  activateKeywordAbility,
  castSpell,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  advanceCombatStep,
  advanceTurnWithCombat,
  beginTurn,
  declareAttacker,
  declareBlocker,
} from '../server/combat-rules.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'

const assignedNames = [
  'Amber Prison',
  "Barl's Cage",
  "Briber's Purse",
  'Clock of Omens',
  "Collector's Case",
  'Crown of Empires',
  'Cyclopean Snare',
  'Deadlock Trap',
  "Deserter's Quarters",
  'Edifice of Authority',
  'Ensnaring Bridge',
  'Entrancing Lyre',
  'Evolution Vat',
  'Fifty Feet of Rope',
  'Icebind Pillar',
  'Icy Manipulator',
  'Immovable Rod',
  "Kefnet's Monument",
  "Norn's Annex",
  'Pacification Array',
  'Puppet Strings',
  'Relic Barrier',
  'Ring of Gix',
  'Scepter of Dominance',
  'Spinny Ride',
  "Tamiyo's Immobilizer",
  'Touchstone',
  'Trip Noose',
  'Tumble Magnet',
  "Tyrant's Machine",
]
const inScopeNames = assignedNames.filter((name) => name !== 'Spinny Ride')
let cards = new Map<string, any>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  try {
    const escaped = assignedNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(',')
    const rows = database.exec(`SELECT id,name,type_line,mana_cost,cmc,oracle_text,keywords,
      keyword_costs,keyword_values,colors FROM cards WHERE name IN (${escaped})`)[0]?.values ?? []
    cards = new Map()
    for (const row of rows as any[][]) {
      const name = String(row[1])
      if (cards.has(name)) continue
      cards.set(name, {
        id: String(row[0]),
        name,
        type_line: String(row[2] ?? ''),
        mana_cost: String(row[3] ?? ''),
        cmc: Number(row[4] ?? 0),
        oracle_text: String(row[5] ?? ''),
        keywords: JSON.parse(String(row[6] ?? '[]')),
        keywordCosts: JSON.parse(String(row[7] ?? '{}')),
        keywordValues: JSON.parse(String(row[8] ?? '{}')),
        colors: JSON.parse(String(row[9] ?? '[]')),
        rotation: 0,
        tokens: [],
      })
    }
  } finally {
    database.close()
  }
})

const game = (step = 'precombatMain'): any => ({
  turnNumber: 1,
  activeSeatId: 1,
  rulesEnabled: true,
  step,
  prioritySeatId: 1,
  passedPrioritySeatIds: [],
  stack: [] as Record<string, any>[],
  continuousEffects: [] as Record<string, any>[],
  replacementEffects: [] as Record<string, any>[],
  attackers: [] as Record<string, any>[],
  blockers: [] as Record<string, any>[],
})
const seat = (id = 1): any => ({
  id,
  resumeToken: `seat-${id}`,
  lifeTotal: 40,
  manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 40 },
  snowManaCounters: { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 1 },
  battlefieldCards: [] as Record<string, any>[],
  graveyardCards: [] as Record<string, any>[],
  handCards: [] as Record<string, any>[],
  exileCards: [] as Record<string, any>[],
  mainDeck: [] as Record<string, any>[],
})
const seats = (): any => [seat(1), seat(2)]
const artifact = (name: string): any => ({
  ...structuredClone(cards.get(name)!),
  ownerSeatId: 1,
  rotation: 0,
  tokens: [],
})
const permanent = (id: string, type_line: string, extra = {}): any => ({
  id,
  name: id,
  type_line,
  ownerSeatId: 2,
  mana_cost: '{0}',
  cmc: 0,
  power: 2,
  toughness: 2,
  rotation: 0,
  tokens: [],
  ...extra,
})
const activate = (
  playerSeats: any[],
  turn: any,
  source: any,
  abilityIndex = 0,
  target?: any,
  xValue?: number,
  additionalCostCardIds?: string[],
) => activateLandAbility(
  playerSeats, turn, 1, source.id, abilityIndex, target?.id, xValue,
  undefined, undefined, undefined, undefined, undefined, undefined,
  additionalCostCardIds, undefined,
)

const standardActivations: Array<{
  name: string
  targetType: string
  abilityIndex?: number
  targetTapped?: boolean
  xValue?: number
  expectUntapped?: boolean
  additionalCosts?: boolean
  counterCost?: string
}> = [
  { name: 'Amber Prison', targetType: 'Artifact' },
  { name: 'Clock of Omens', targetType: 'Artifact', targetTapped: true, expectUntapped: true,
    additionalCosts: true },
  { name: "Collector's Case", targetType: 'Creature' },
  { name: 'Cyclopean Snare', targetType: 'Creature' },
  { name: "Deserter's Quarters", targetType: 'Creature' },
  { name: 'Entrancing Lyre', targetType: 'Creature', xValue: 2 },
  { name: 'Icebind Pillar', targetType: 'Artifact' },
  { name: 'Icy Manipulator', targetType: 'Land' },
  { name: 'Pacification Array', targetType: 'Creature' },
  { name: 'Relic Barrier', targetType: 'Artifact' },
  { name: 'Ring of Gix', targetType: 'Artifact' },
  { name: 'Scepter of Dominance', targetType: 'Creature' },
  { name: "Tamiyo's Immobilizer", targetType: 'Artifact', counterCost: 'oil' },
  { name: 'Touchstone', targetType: 'Artifact' },
  { name: 'Trip Noose', targetType: 'Creature' },
  { name: 'Tumble Magnet', targetType: 'Creature', counterCost: 'charge' },
  { name: "Tyrant's Machine", targetType: 'Creature' },
]

describe('Artifact removal/control: tap, stun, and combat restriction', () => {
  it('audits every assigned local profile and leaves the Attraction unsupported', () => {
    expect(cards.size).toBe(assignedNames.length)
    for (const name of inScopeNames) {
      const card = cards.get(name)!
      const rule = getCardRuleDefinition(card)
      expect(rule, name).not.toBeNull()
      const abilities = [
        ...(rule?.activatedAbilities ?? []),
        ...(rule?.triggeredAbilities ?? []),
      ]
      const instructions = abilities.flatMap((ability: any) => ability.instructions ?? [])
      expect(instructions.every(isValidRuleInstruction), name).toBe(true)
      expect((getCardActivatedAbilityDefinition(card, [{ id: 1, battlefieldCards: [card] }])
        ?.activatedAbilities?.length ?? 0)
        + (rule?.triggeredAbilities?.length ?? 0)
        + (rule?.continuousEffects?.length ?? 0)
        + (rule?.combatRules ? 1 : 0), name).toBeGreaterThan(0)
    }
    const spinnyRide = cards.get('Spinny Ride')!
    expect(spinnyRide.type_line).toMatch(/\bAttraction\b/i)
    expect(getCardRuleDefinition(spinnyRide)).toBeTruthy()
    expect(getCardActivatedAbilityDefinition(spinnyRide)?.activatedAbilities ?? []).toHaveLength(0)
  })

  it.each(standardActivations)('resolves %s tap/untap ability', (testCase) => {
    const playerSeats = seats()
    const turn = game()
    const source = artifact(testCase.name)
    if (testCase.counterCost) source[`${testCase.counterCost}Counters`] = 1
    const target = permanent('target', testCase.targetType, {
      rotation: testCase.targetTapped ? 90 : 0,
      power: testCase.name === 'Entrancing Lyre' ? 2 : 1,
    })
    playerSeats[0].battlefieldCards.push(source)
    playerSeats[1].battlefieldCards.push(target)
    const additionalCosts = testCase.additionalCosts
      ? ['cost-artifact-a', 'cost-artifact-b'] : undefined
    if (additionalCosts) {
      playerSeats[0].battlefieldCards.push(
        permanent(additionalCosts[0], 'Artifact', { ownerSeatId: 1 }),
        permanent(additionalCosts[1], 'Artifact', { ownerSeatId: 1 }),
      )
    }
    const activation = activate(
      playerSeats, turn, source, testCase.abilityIndex ?? 0, target,
      testCase.xValue, additionalCosts,
    )
    expect(activation.ok, `${testCase.name}: ${activation.error}`).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(target.rotation === 0, testCase.name).toBe(testCase.expectUntapped === true)
    if (testCase.name === 'Amber Prison' || testCase.name === "Deserter's Quarters"
      || testCase.name === 'Entrancing Lyre') {
      expect(target.doesNotUntapWhileSourceTappedCardIds).toContain(source.id)
    }
    if (testCase.name === 'Cyclopean Snare') {
      expect(playerSeats[0].handCards).toContain(source)
    }
    if (testCase.additionalCosts && additionalCosts) {
      expect(playerSeats[0].battlefieldCards.find((card) => card.id === additionalCosts[0])?.rotation)
        .toBe(90)
      expect(playerSeats[0].battlefieldCards.find((card) => card.id === additionalCosts[1])?.rotation)
        .toBe(90)
    }
    if (testCase.counterCost) {
      expect(getCounterAmount(source, testCase.counterCost)).toBe(0)
    }
  })

  it('uses Barl’s Cage and Briber’s Purse to lock down and restrict a creature', () => {
    const playerSeats = seats()
    const turn = game()
    const cage = artifact("Barl's Cage")
    const purse = artifact("Briber's Purse")
    purse.gemCounters = 1
    const creature = permanent('creature', 'Creature', { rotation: 90 })
    playerSeats[0].battlefieldCards.push(cage, purse)
    playerSeats[1].battlefieldCards.push(creature)

    expect(activate(playerSeats, turn, cage, 0, creature).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(creature.doesNotUntapNextTurn).toBe(true)
    expect(activate(playerSeats, turn, purse, 0, creature).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(creature.cantAttackTurnNumber).toBe(turn.turnNumber)
    expect(creature.cantBlockTurnNumber).toBe(turn.turnNumber)
    turn.step = 'declareAttackers'
    turn.activeSeatId = 2
    turn.prioritySeatId = 2
    expect(declareAttacker(playerSeats, turn, 2, creature.id, 1).ok).toBe(false)
    const attacker = permanent('attacker', 'Creature', { ownerSeatId: 1 })
    playerSeats[0].battlefieldCards.push(attacker)
    turn.step = 'declareBlockers'
    turn.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
    expect(declareBlocker(playerSeats, turn, 2, creature.id, attacker.id).ok).toBe(false)

    turn.step = 'precombatMain'
    turn.activeSeatId = 1
    turn.prioritySeatId = 1
    const next = advanceTurnWithCombat(playerSeats, turn)
    expect(creature.rotation).toBe(90)
    expect(creature.doesNotUntapNextTurn).toBeUndefined()
    expect(next.activeSeatId).toBe(2)
  })

  it('taps and takes control with Crown of Empires only when the Empire set is complete', () => {
    const playerSeats = seats()
    const turn = game()
    const crown = artifact('Crown of Empires')
    const target = permanent('target', 'Creature')
    playerSeats[0].battlefieldCards.push(
      crown,
      permanent('scepter', 'Artifact', { name: 'Scepter of Empires', ownerSeatId: 1 }),
      permanent('throne', 'Artifact', { name: 'Throne of Empires', ownerSeatId: 1 }),
    )
    playerSeats[1].battlefieldCards.push(target)
    expect(activate(playerSeats, turn, crown, 0, target).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(playerSeats[0].battlefieldCards).toContain(target)
    expect(target.rotation).toBe(90)
  })

  it('unlocks Amber Prison’s target when Amber Prison untaps', () => {
    const playerSeats = seats()
    const turn = game()
    const prison = artifact('Amber Prison')
    const target = permanent('target-artifact', 'Artifact')
    playerSeats[0].battlefieldCards.push(prison)
    playerSeats[1].battlefieldCards.push(target)
    expect(activate(playerSeats, turn, prison, 0, target).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(advanceTurnWithCombat(playerSeats, turn).activeSeatId).toBe(2)
    expect(target.rotation).toBe(90)
    const prisonTurn = beginTurn(playerSeats, turn, 1)
    expect(prisonTurn.activeSeatId).toBe(1)
    expect(prison.rotation).toBe(0)
    const targetTurn = beginTurn(playerSeats, prisonTurn, 2)
    expect(targetTurn.activeSeatId).toBe(2)
    expect(target.rotation).toBe(0)
  })

  it.each([
    { choice: 'tap', initiallyTapped: false, finalRotation: 90 },
    { choice: 'untap', initiallyTapped: true, finalRotation: 0 },
  ])('lets Puppet Strings choose to $choice its target', ({ choice, initiallyTapped, finalRotation }) => {
    const playerSeats = seats()
    const turn = game()
    const strings = artifact('Puppet Strings')
    const creature = permanent('creature', 'Creature', { rotation: initiallyTapped ? 90 : 0 })
    playerSeats[0].battlefieldCards.push(strings)
    playerSeats[1].battlefieldCards.push(creature)
    const activation = activate(playerSeats, turn, strings, 0, creature)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice(playerSeats, turn, 1, { value: choice }).ok).toBe(true)
    expect(creature.rotation).toBe(finalRotation)
  })

  it('tracks Edifice of Authority counters and its next-turn combat/ability restriction', () => {
    const playerSeats = seats()
    const turn = game('declareAttackers')
    const edifice = artifact('Edifice of Authority')
    edifice.brickCounters = 2
    const creature = permanent('creature', 'Creature', { ownerSeatId: 1, power: 1 })
    playerSeats[0].battlefieldCards.push(edifice)
    playerSeats[0].battlefieldCards.push(creature)
    expect(activate(playerSeats, turn, edifice, 0, creature).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(getCounterAmount(edifice, 'brick')).toBe(3)
    expect(creature.rotation).toBe(90)
    expect(creature.cantAttackTurnNumber).toBe(turn.turnNumber)

    edifice.rotation = 0
    expect(activate(playerSeats, turn, edifice, 1, creature).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(creature.cantAttackBlockUntilNextTurn).toEqual({
      controllerSeatId: 1,
      turnNumber: turn.turnNumber,
    })
    expect(declareAttacker(playerSeats, turn, 1, creature.id, 2).ok).toBe(false)
    const opponentTurn = advanceTurnWithCombat(playerSeats, turn)
    expect(creature.cantAttackBlockUntilNextTurn).toBeDefined()
    const next = advanceTurnWithCombat(playerSeats, opponentTurn)
    expect(creature.cantAttackBlockUntilNextTurn).toBeUndefined()
  })

  it('enforces Bridge hand-size limits and Annex phyrexian attack payments', () => {
    const playerSeats = seats()
    const turn = game('declareAttackers')
    const bridge = artifact('Ensnaring Bridge')
    const annex = artifact("Norn's Annex")
    const creature = permanent('attacker', 'Creature', { ownerSeatId: 1, power: 2 })
    playerSeats[0].battlefieldCards.push(creature)
    playerSeats[1].battlefieldCards.push(bridge, annex)
    expect(declareAttacker(playerSeats, turn, 1, creature.id, 2).ok).toBe(false)
    playerSeats[1].handCards.push({ id: 'bridge-hand-card' }, { id: 'second-hand-card' })
    expect(declareAttacker(playerSeats, turn, 1, creature.id, 2, undefined, undefined, undefined,
      { [annex.id]: 'mana' }).ok).toBe(true)
    expect(playerSeats[0].manaCounters.white).toBe(19)

    const secondTurn = game('declareAttackers')
    secondTurn.turnNumber = 2
    const secondCreature = permanent('second-attacker', 'Creature', { ownerSeatId: 1, power: 1 })
    playerSeats[0].battlefieldCards.push(secondCreature)
    playerSeats[0].manaCounters.white = 0
    const lifeBefore = playerSeats[0].lifeTotal
    expect(declareAttacker(playerSeats, secondTurn, 1, secondCreature.id, 2, undefined, undefined,
      undefined, { [annex.id]: 'life' }).ok).toBe(true)
    expect(playerSeats[0].lifeTotal).toBe(lifeBefore - 2)

    const thirdTurn = game('declareAttackers')
    thirdTurn.turnNumber = 3
    const thirdCreature = permanent('third-attacker', 'Creature', { ownerSeatId: 1, power: 1 })
    playerSeats[0].battlefieldCards.push(thirdCreature)
    playerSeats[0].lifeTotal = 1
    expect(declareAttacker(playerSeats, thirdTurn, 1, thirdCreature.id, 2).ok).toBe(false)
  })

  it('applies Collector’s Case entry tapping and stun counters', () => {
    const playerSeats = seats()
    const turn = game()
    const source = artifact("Collector's Case")
    const creature = permanent('creature', 'Creature')
    playerSeats[0].battlefieldCards.push(source)
    playerSeats[1].battlefieldCards.push(creature)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1, name: source.name }
    const triggers = getBattlefieldTriggeredAbilities(playerSeats, [event], turn)
    expect(queueTriggeredAbilities(playerSeats, turn, [event], triggers)).toBe(1)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(playerSeats, turn, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(getCounterAmount(creature, 'stun')).toBe(2)
    beginTurn(playerSeats, turn, 2)
    expect(creature.rotation).toBe(90)
    expect(getCounterAmount(creature, 'stun')).toBe(1)
    beginTurn(playerSeats, turn, 2)
    expect(creature.rotation).toBe(90)
    expect(getCounterAmount(creature, 'stun')).toBe(0)
    beginTurn(playerSeats, turn, 2)
    expect(creature.rotation).toBe(0)
  })

  it('grants Deadlock Trap energy on entry and spends one to disable a target’s abilities', () => {
    const playerSeats = seats()
    const turn = game()
    const trap = artifact('Deadlock Trap')
    const creature = permanent('creature', 'Creature')
    playerSeats[0].battlefieldCards.push(trap)
    playerSeats[1].battlefieldCards.push(creature)
    playerSeats[0].energyCounters = 0
    expect(cardHasRule(trap, 'entersTapped')).toBe(true)
    const event = { type: 'permanent-entered', cardId: trap.id, seatId: 1, name: trap.name }
    const triggers = getBattlefieldTriggeredAbilities(playerSeats, [event], turn)
    expect(queueTriggeredAbilities(playerSeats, turn, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(playerSeats[0].energyCounters).toBe(2)
    // It entered tapped; it is used after a later untap step.
    expect(trap.rotation).toBe(90)
    trap.rotation = 0
    expect(activate(playerSeats, turn, trap, 0, creature).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(playerSeats[0].energyCounters).toBe(1)
    expect(creature.rotation).toBe(90)
    expect(creature.activatedAbilitiesDisabledTurnNumber).toBe(turn.turnNumber)
    turn.activeSeatId = 2
    turn.prioritySeatId = 2
    expect(activateLandAbility(playerSeats, turn, 2, creature.id, 0).error)
      .toMatch(/cannot activate abilities this turn/i)
  })

  it('gives Evolution Vat’s temporary ability and doubles the creature’s counters', () => {
    const playerSeats = seats()
    const turn = game()
    const vat = artifact('Evolution Vat')
    const creature = permanent('creature', 'Creature', { ownerSeatId: 1 })
    playerSeats[0].battlefieldCards.push(vat, creature)
    expect(activate(playerSeats, turn, vat, 0, creature).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(getCounterAmount(creature, '+1/+1')).toBe(1)
    expect(getCardActivatedAbilityDefinition(creature, playerSeats)?.activatedAbilities).toHaveLength(1)
    expect(activate(playerSeats, turn, creature).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(getCounterAmount(creature, '+1/+1')).toBe(2)
    advanceTurnWithCombat(playerSeats, turn)
    expect(getCardActivatedAbilityDefinition(creature, playerSeats)?.activatedAbilities ?? [])
      .toHaveLength(0)
  })

  it('implements Fifty Feet of Rope’s Wall restriction, stun-like lock, and dungeon venture', () => {
    const playerSeats = seats()
    const turn = game()
    const rope = artifact('Fifty Feet of Rope')
    const wall = permanent('wall', 'Creature — Wall')
    const dungeon = permanent('dungeon', 'Dungeon', {
      name: 'Lost Mine of Phandelver',
      oracle_text: 'Cave Entrance — Scry 1.\nGoblin Lair — Create a token.',
    })
    playerSeats[0].battlefieldCards.push(rope)
    playerSeats[0].battlefieldCards.push(dungeon)
    playerSeats[1].battlefieldCards.push(wall)
    expect(activate(playerSeats, turn, rope, 0, wall).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(wall.cantBlockTurnNumber).toBe(turn.turnNumber)
    const attacker = permanent('attacker', 'Creature', { ownerSeatId: 1 })
    playerSeats[0].battlefieldCards.push(attacker)
    turn.step = 'declareBlockers'
    turn.activeSeatId = 2
    turn.prioritySeatId = 2
    turn.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
    expect(declareBlocker(playerSeats, turn, 2, wall.id, attacker.id).ok).toBe(false)
    turn.step = 'precombatMain'
    turn.activeSeatId = 1
    turn.prioritySeatId = 1

    rope.rotation = 0
    wall.rotation = 90
    expect(activate(playerSeats, turn, rope, 1, wall).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(wall.doesNotUntapNextTurn).toBe(true)

    rope.rotation = 0
    const venture = activate(playerSeats, turn, rope, 2)
    expect(venture.ok, venture.error).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(dungeon.dungeonRoom).toBe(0)
  })

  it('keeps target abilities and combat restricted only while Immovable Rod remains tapped', () => {
    const playerSeats = seats()
    const turn = game()
    const rod = artifact('Immovable Rod')
    const target = { ...structuredClone(cards.get('Puppet Strings')!), ownerSeatId: 2, rotation: 0 }
    const creature = permanent('affected-creature', 'Creature', { ownerSeatId: 1 })
    playerSeats[0].battlefieldCards.push(rod)
    playerSeats[0].battlefieldCards.push(creature)
    playerSeats[1].battlefieldCards.push(target)
    expect(activate(playerSeats, turn, rod, 0, target).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(target.abilitiesSuppressedWhileSourceTappedCardIds).toContain(rod.id)
    expect(target.cantAttackBlockWhileSourceTappedCardIds).toContain(rod.id)

    turn.activeSeatId = 2
    turn.prioritySeatId = 2
    expect(activateLandAbility(playerSeats, turn, 2, target.id, 0, creature.id).ok).toBe(false)
    turn.step = 'declareAttackers'
    expect(declareAttacker(playerSeats, turn, 2, target.id, 1).ok).toBe(false)
    rod.rotation = 0
    turn.step = 'precombatMain'
    const activation = activateLandAbility(playerSeats, turn, 2, target.id, 0, creature.id)
    expect(activation.ok, activation.error).toBe(true)
  })

  it('lets Immovable Rod stay tapped or venture into a dungeon when it untaps', () => {
    const playerSeats = seats()
    const rod = artifact('Immovable Rod')
    const dungeon = permanent('dungeon', 'Dungeon', {
      name: 'Lost Mine of Phandelver',
      oracle_text: 'Cave Entrance — Scry 1.\nGoblin Lair — Create a token.',
    })
    rod.rotation = 90
    playerSeats[0].battlefieldCards.push(rod, dungeon)
    const optionalUntap = beginTurn(playerSeats, game('untap'), 1)
    expect(optionalUntap.optionalUntapCardIds).toContain(rod.id)
    const keptTapped = advanceCombatStep(playerSeats, optionalUntap, [], [rod.id])
    expect(keptTapped.ok).toBe(true)
    expect(keptTapped.queuedTriggerCount).toBe(0)
    expect(rod.rotation).toBe(90)

    const nextUntap = beginTurn(playerSeats, game('untap'), 1)
    const untapEvent = { type: 'permanent-became-untapped', cardId: rod.id,
      seatId: 1, ownerSeatId: 1, name: rod.name, typeLine: rod.type_line, keywords: [] }
    const triggers = getBattlefieldTriggeredAbilities(playerSeats, [untapEvent], nextUntap)
    const result = advanceCombatStep(playerSeats, nextUntap, triggers)
    expect(result.ok).toBe(true)
    expect(rod.rotation).toBe(0)
    expect(result.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(playerSeats, result.turnState).ok).toBe(true)
    expect(dungeon.dungeonRoom).toBe(0)
  })

  it('reduces blue creature spell costs and triggers Kefnet’s next-untap restriction', () => {
    const playerSeats = seats()
    const turn = game()
    const monument = artifact("Kefnet's Monument")
    playerSeats[0].battlefieldCards.push(monument)
    const creature = {
      id: 'blue-creature',
      name: 'Blue Creature',
      ownerSeatId: 1,
      type_line: 'Creature — Wizard',
      mana_cost: '{2}{U}',
      cmc: 3,
      colors: ['U'],
      keywords: [],
      keywordCosts: {},
      keywordValues: {},
      oracle_text: '',
    }
    playerSeats[0].handCards.push(creature)
    playerSeats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 }
    const definition = { speed: 'sorcery', permanentType: 'creature',
      manaCost: { generic: 2, blue: 1 }, instructions: [] }
    playerSeats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 }
    playerSeats[0].snowManaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const cast = castSpell(playerSeats, turn, 1, creature.id, definition, {}, [], {
      sourceZone: 'hand',
    })
    expect(cast.ok, cast.error).toBe(true)
    expect(playerSeats[0].manaCounters.colorless).toBe(0)
    expect(playerSeats[0].manaCounters.blue).toBe(0)

    const event = { type: 'spell-cast', cardId: creature.id, seatId: 1,
      cardType: 'Creature', typeLine: creature.type_line, cardSnapshot: creature }
    const target = permanent('opponent-creature', 'Creature', { ownerSeatId: 2, rotation: 90 })
    playerSeats[1].battlefieldCards.push(target)
    const triggers = getBattlefieldTriggeredAbilities(playerSeats, [event], turn)
    expect(queueTriggeredAbilities(playerSeats, turn, [event], triggers)).toBe(1)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(playerSeats, turn, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(playerSeats, turn).ok).toBe(true)
    expect(target.doesNotUntapNextTurn).toBe(true)
  })

  it('retains Ring of Gix’s Echo ability as well as its tap activation', () => {
    const playerSeats = seats()
    const turn = game('upkeep')
    const ring = artifact('Ring of Gix')
    playerSeats[0].battlefieldCards.push(ring)
    expect(ring.keywords).toContain('Echo')
    expect(ring.keywordCosts.Echo).toBeTruthy()
    const event = { type: 'upkeep-begins', cardId: ring.id, seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(playerSeats, [event], turn)
    expect(queueTriggeredAbilities(playerSeats, turn, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(playerSeats, turn)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'payCost' } })
  })
})
