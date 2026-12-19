import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { startProcedure } from '../server/engine/index.mjs'
import {
  createRulesRuntimeState,
  performStateBasedActions,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap([
    'Rest in Peace',
    'Wheel of Sun and Moon',
    'Leyline of the Void',
    'Kalitas, Traitor of Ghet',
    'The Darkness Crystal',
    "Necromancer's Magemark",
    'Grizzly Bears',
    'Lightning Bolt',
    'Island',
    'Exquisite Archangel',
    "Lich's Mirror",
    'Stunning Reversal',
  ])
})

function makeTable() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({
    ...structuredClone(cards.get(name)),
    id,
    ownerSeatId,
    rotation: 0,
    damageMarked: 0,
    x: 0,
    y: 0,
    enteredTurnNumber: 0,
  })
  const seats: any[] = [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    startingLifeTotal: 20,
    occupied: true,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: Array.from({ length: 20 }, (_, idx) => copy('Island', `deck-${id}-${idx + 1}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
  }))
  const turnState: any = {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 2,
    step: 'precombatMain',
    activeSeatId: 1,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
  }
  const put = (seatId: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const card: any = { ...copy(name, id, seatId), ...extra }
    seats[seatId - 1].battlefieldCards.push(card)
    seats[seatId - 1].battlefieldCount = seats[seatId - 1].battlefieldCards.length
    refreshBattlefieldRuleEffects(seats, turnState)
    return card
  }
  const pushProgramSpell = (controllerSeatId: number, program: any[], label = 'Test Spell') => {
    turnState.stack.push({
      id: `spell-${turnState.stack.length + 1}`,
      kind: 'spell',
      controllerSeatId,
      ownerSeatId: controllerSeatId,
      sourceCardId: `src-${turnState.stack.length + 1}`,
      cardSnapshot: { id: `src-${turnState.stack.length + 1}`, name: label, type_line: 'Sorcery', ownerSeatId: controllerSeatId },
      label,
      spellCopy: true,
      targets: [],
      instructions: [{ type: 'effectProgram', program }],
    })
  }
  const ids = (list: any[]) => list.map((c) => c.id)
  return { seats, turnState, copy, put, pushProgramSpell, ids }
}

function chooseFirstOptionMatching(turnState: any, pattern: RegExp) {
  const options: { id: string; name: string }[] = turnState.pendingKeywordChoice?.decision?.options ?? []
  const first = options.find((opt) => pattern.test(opt.name))
  if (!first) throw new Error(`No option matching ${pattern} in ${JSON.stringify(options)}`)
  return [first.id, ...options.filter((opt) => opt.id !== first.id).map((opt) => opt.id)]
}

describe('CR 616.1 graveyard-entry & dies replacement ordering (#328)', () => {
  describe('Rest in Peace + Wheel of Sun and Moon', () => {
    it.each([
      ['Rest in Peace', /Rest in Peace/i, 'exile'],
      ['Wheel of Sun and Moon', /Wheel of Sun and Moon/i, 'libraryBottom'],
    ] as const)('destroy: prompts affected player and applies %s when chosen first', (_label, pattern, expected) => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(1, 'Wheel of Sun and Moon', 'wheel', { attachedToSeatId: 2 })
      game.put(2, 'Grizzly Bears', 'bears')
      game.pushProgramSpell(1, [{ op: 'destroy', objects: { card: 'bears' } }])

      const resolved: any = resolveTopOfStack(game.seats, game.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(Boolean(game.turnState.pendingKeywordChoice)).toBe(true)
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 2,
      })

      const order = chooseFirstOptionMatching(game.turnState, pattern)
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { values: order }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      if (expected === 'exile') {
        expect(game.ids(game.seats[1].exileCards)).toContain('bears')
        expect(game.ids(game.seats[1].mainDeck)).not.toContain('bears')
      } else {
        expect(game.seats[1].mainDeck[0]?.id).toBe('bears')
        expect(game.ids(game.seats[1].exileCards)).not.toContain('bears')
      }
      expect(game.ids(game.seats[1].graveyardCards)).not.toContain('bears')
    })

    it.each([
      ['Rest in Peace', /Rest in Peace/i, 'exile'],
      ['Wheel of Sun and Moon', /Wheel of Sun and Moon/i, 'libraryBottom'],
    ] as const)('sacrifice: prompts affected player and applies %s when chosen first', (_label, pattern, expected) => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(1, 'Wheel of Sun and Moon', 'wheel', { attachedToSeatId: 2 })
      game.put(2, 'Grizzly Bears', 'bears')
      game.pushProgramSpell(2, [{ op: 'sacrifice', objects: { card: 'bears' } }])

      const resolved: any = resolveTopOfStack(game.seats, game.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(Boolean(game.turnState.pendingKeywordChoice)).toBe(true)
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 2,
      })

      const order = chooseFirstOptionMatching(game.turnState, pattern)
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { values: order }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      if (expected === 'exile') {
        expect(game.ids(game.seats[1].exileCards)).toContain('bears')
      } else {
        expect(game.seats[1].mainDeck[0]?.id).toBe('bears')
      }
      expect(game.ids(game.seats[1].graveyardCards)).not.toContain('bears')
    })

    it.each([
      ['Rest in Peace', /Rest in Peace/i, 'exile'],
      ['Wheel of Sun and Moon', /Wheel of Sun and Moon/i, 'libraryBottom'],
    ] as const)('mill: prompts affected player and applies %s when chosen first', (_label, pattern, expected) => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(1, 'Wheel of Sun and Moon', 'wheel', { attachedToSeatId: 2 })
      const topCardId = game.seats[1].mainDeck.at(-1).id
      game.pushProgramSpell(1, [{ op: 'mill', players: { seat: 2 }, amount: 1 }])

      const resolved: any = resolveTopOfStack(game.seats, game.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(Boolean(game.turnState.pendingKeywordChoice)).toBe(true)
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 2,
      })

      const order = chooseFirstOptionMatching(game.turnState, pattern)
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { values: order }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      if (expected === 'exile') {
        expect(game.ids(game.seats[1].exileCards)).toContain(topCardId)
        expect(game.ids(game.seats[1].mainDeck)).not.toContain(topCardId)
      } else {
        expect(game.seats[1].mainDeck[0]?.id).toBe(topCardId)
        expect(game.ids(game.seats[1].exileCards)).not.toContain(topCardId)
      }
      expect(game.ids(game.seats[1].graveyardCards)).not.toContain(topCardId)
    })

    it.each([
      ['Rest in Peace', /Rest in Peace/i, 'exile'],
      ['Wheel of Sun and Moon', /Wheel of Sun and Moon/i, 'libraryBottom'],
    ] as const)('discard: prompts affected player and applies %s when chosen first', (_label, pattern, expected) => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(1, 'Wheel of Sun and Moon', 'wheel', { attachedToSeatId: 2 })
      const bolt = game.copy('Lightning Bolt', 'bolt-hand', 2)
      game.seats[1].handCards.push(bolt)
      game.pushProgramSpell(1, [{ op: 'discard', player: { seat: 2 }, count: 1 }])

      const resolved: any = resolveTopOfStack(game.seats, game.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(Boolean(game.turnState.pendingKeywordChoice)).toBe(true)
      expect(game.turnState.pendingKeywordChoice?.decision?.type).toBe('chooseOption')

      const picked: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { value: 'bolt-hand' }, getBattlefieldTriggeredAbilities)
      expect(picked.ok, picked.error).toBe(true)
      expect(Boolean(game.turnState.pendingKeywordChoice)).toBe(true)
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 2,
      })

      const order = chooseFirstOptionMatching(game.turnState, pattern)
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { values: order }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      if (expected === 'exile') {
        expect(game.ids(game.seats[1].exileCards)).toContain('bolt-hand')
      } else {
        expect(game.seats[1].mainDeck[0]?.id).toBe('bolt-hand')
      }
      expect(game.ids(game.seats[1].graveyardCards)).not.toContain('bolt-hand')
    })

    it.each([
      ['Rest in Peace', /Rest in Peace/i, 'exile'],
      ['Wheel of Sun and Moon', /Wheel of Sun and Moon/i, 'libraryBottom'],
    ] as const)('SBA lethal damage: pauses SBA, prompts affected player, and applies %s', (_label, pattern, expected) => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(1, 'Wheel of Sun and Moon', 'wheel', { attachedToSeatId: 2 })
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      bears.damageMarked = 2

      performStateBasedActions(game.seats, game.turnState)
      expect(game.turnState.pendingProcedure?.kind).toBe('sbaDiesReplacement')
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 2,
      })
      // Creature has not left the battlefield until the player chooses.
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('bears')

      const order = chooseFirstOptionMatching(game.turnState, pattern)
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { values: order }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('bears')
      if (expected === 'exile') {
        expect(game.ids(game.seats[1].exileCards)).toContain('bears')
      } else {
        expect(game.seats[1].mainDeck[0]?.id).toBe('bears')
      }
      expect(game.ids(game.seats[1].graveyardCards)).not.toContain('bears')
    })
  })

  describe('Commuting replacements (no prompt)', () => {
    it('Rest in Peace + Leyline of the Void commute with zero prompts on destroy, sacrifice, mill, discard, and SBA', () => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(1, 'Leyline of the Void', 'leyline')
      game.put(2, 'Grizzly Bears', 'bears-destroy')
      game.put(2, 'Grizzly Bears', 'bears-sac')
      const sbaBears = game.put(2, 'Grizzly Bears', 'bears-sba')
      sbaBears.damageMarked = 2
      game.seats[1].handCards.push(game.copy('Lightning Bolt', 'bolt-hand', 2))

      // SBA lethal damage: no prompt.
      performStateBasedActions(game.seats, game.turnState)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      expect(game.ids(game.seats[1].exileCards)).toContain('bears-sba')

      // destroy + sacrifice + mill + discardHand: zero replacement prompts.
      game.pushProgramSpell(1, [
        { op: 'destroy', objects: { card: 'bears-destroy' } },
        { op: 'sacrifice', objects: { card: 'bears-sac' } },
        { op: 'mill', players: { seat: 2 }, amount: 1 },
        { op: 'discardHand', player: { seat: 2 } },
      ])
      const resolved: any = resolveTopOfStack(game.seats, game.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      expect(game.ids(game.seats[1].exileCards)).toEqual(
        expect.arrayContaining(['bears-sba', 'bears-destroy', 'bears-sac', 'bolt-hand']),
      )
      expect(game.seats[1].graveyardCards).toHaveLength(0)
    })
  })

  describe('Rest in Peace + Kalitas, Traitor of Ghet', () => {
    it.each([
      ['Kalitas', /Kalitas/i, true],
      ['Rest in Peace', /Rest in Peace/i, false],
    ] as const)('destroy: prompts creature controller; choosing %s creates Zombie=%s', (_label, pattern, expectZombie) => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(1, 'Kalitas, Traitor of Ghet', 'kalitas')
      game.put(2, 'Grizzly Bears', 'bears')
      game.pushProgramSpell(1, [{ op: 'destroy', objects: { card: 'bears' } }])

      const resolved: any = resolveTopOfStack(game.seats, game.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(Boolean(game.turnState.pendingKeywordChoice)).toBe(true)
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 2,
      })

      const order = chooseFirstOptionMatching(game.turnState, pattern)
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { values: order }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.ids(game.seats[1].exileCards)).toContain('bears')
      const zombies = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Zombie' && c.isToken === true)
      expect(zombies).toHaveLength(expectZombie ? 1 : 0)
    })

    it.each([
      ['Kalitas', /Kalitas/i, true],
      ['Rest in Peace', /Rest in Peace/i, false],
    ] as const)('SBA lethal damage: prompts creature controller; choosing %s creates Zombie=%s', (_label, pattern, expectZombie) => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(1, 'Kalitas, Traitor of Ghet', 'kalitas')
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      bears.damageMarked = 2

      performStateBasedActions(game.seats, game.turnState)
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 2,
      })

      const order = chooseFirstOptionMatching(game.turnState, pattern)
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { values: order }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.ids(game.seats[1].exileCards)).toContain('bears')
      const zombies = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Zombie' && c.isToken === true)
      expect(zombies).toHaveLength(expectZombie ? 1 : 0)
    })
  })

  describe('Rest in Peace + The Darkness Crystal', () => {
    it.each([
      ['The Darkness Crystal', /The Darkness Crystal/i, true],
      ['Rest in Peace', /Rest in Peace/i, false],
    ] as const)('destroy: prompts creature controller; choosing %s gains 2 life & links exile=%s', (_label, pattern, expectCrystal) => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(1, 'The Darkness Crystal', 'crystal')
      game.put(2, 'Grizzly Bears', 'bears')
      game.pushProgramSpell(1, [{ op: 'destroy', objects: { card: 'bears' } }])

      const resolved: any = resolveTopOfStack(game.seats, game.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(Boolean(game.turnState.pendingKeywordChoice)).toBe(true)
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 2,
      })

      const order = chooseFirstOptionMatching(game.turnState, pattern)
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { values: order }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      const exiled = game.seats[1].exileCards.find((c: any) => c.id === 'bears')
      expect(exiled).toBeTruthy()
      expect(game.seats[0].lifeTotal).toBe(expectCrystal ? 22 : 20)
      expect(exiled.exiledWithCardId).toBe(expectCrystal ? 'crystal' : undefined)
    })

    it.each([
      ['The Darkness Crystal', /The Darkness Crystal/i, true],
      ['Rest in Peace', /Rest in Peace/i, false],
    ] as const)('sacrifice: prompts creature controller; choosing %s gains 2 life & links exile=%s', (_label, pattern, expectCrystal) => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(1, 'The Darkness Crystal', 'crystal')
      game.put(2, 'Grizzly Bears', 'bears')
      game.pushProgramSpell(2, [{ op: 'sacrifice', objects: { card: 'bears' } }])

      const resolved: any = resolveTopOfStack(game.seats, game.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(Boolean(game.turnState.pendingKeywordChoice)).toBe(true)

      const order = chooseFirstOptionMatching(game.turnState, pattern)
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { values: order }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      const exiled = game.seats[1].exileCards.find((c: any) => c.id === 'bears')
      expect(exiled).toBeTruthy()
      expect(game.seats[0].lifeTotal).toBe(expectCrystal ? 22 : 20)
      expect(exiled.exiledWithCardId).toBe(expectCrystal ? 'crystal' : undefined)
    })

    it.each([
      ['The Darkness Crystal', /The Darkness Crystal/i, true],
      ['Rest in Peace', /Rest in Peace/i, false],
    ] as const)('SBA lethal damage: prompts creature controller; choosing %s gains 2 life & links exile=%s', (_label, pattern, expectCrystal) => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(1, 'The Darkness Crystal', 'crystal')
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      bears.damageMarked = 2

      performStateBasedActions(game.seats, game.turnState)
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 2,
      })

      const order = chooseFirstOptionMatching(game.turnState, pattern)
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { values: order }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      const exiled = game.seats[1].exileCards.find((c: any) => c.id === 'bears')
      expect(exiled).toBeTruthy()
      expect(game.seats[0].lifeTotal).toBe(expectCrystal ? 22 : 20)
      expect(exiled.exiledWithCardId).toBe(expectCrystal ? 'crystal' : undefined)
    })
  })

  describe("Necromancer's Magemark + Rest in Peace", () => {
    it.each([
      ["Necromancer's Magemark", /Necromancer's Magemark/i, 'hand'],
      ['Rest in Peace', /Rest in Peace/i, 'exile'],
    ] as const)('prompts enchanted creature controller and sends creature to %s', (_label, pattern, dest) => {
      const game = makeTable()
      game.put(1, 'Rest in Peace', 'rip')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, "Necromancer's Magemark", 'magemark', { attachedToCardId: 'bears' })
      game.pushProgramSpell(1, [{ op: 'destroy', objects: { card: 'bears' } }])

      const resolved: any = resolveTopOfStack(game.seats, game.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(Boolean(game.turnState.pendingKeywordChoice)).toBe(true)
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 2,
      })

      const order = chooseFirstOptionMatching(game.turnState, pattern)
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 2, { values: order }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      if (dest === 'hand') {
        expect(game.ids(game.seats[1].handCards)).toContain('bears')
        expect(game.ids(game.seats[1].exileCards)).not.toContain('bears')
      } else {
        expect(game.ids(game.seats[1].exileCards)).toContain('bears')
        expect(game.ids(game.seats[1].handCards)).not.toContain('bears')
      }
    })
  })

  describe('SBA game-loss replacements & preventAndGainLife with non-commuting replacements', () => {
    const addPlusOneAndDouble = (sourceId: string) => [
      { id: 'add-1', eventType: 'life-gain', targetSeatId: 1, operation: { type: 'modifyAmount', amount: 1 }, sourceCardId: sourceId, timestamp: 1 },
      { id: 'double', eventType: 'life-gain', targetSeatId: 1, operation: { type: 'doubleLifeGain' }, sourceCardId: sourceId, timestamp: 2 },
    ]

    it.each([
      ['add first then double', ['add-1', 'double'], 42], // (20 + 1) * 2 = 42 from 0
      ['double first then add', ['double', 'add-1'], 41], // (20 * 2) + 1 = 41 from 0
    ] as const)('Exquisite Archangel pauses for life-gain replacement order (%s)', (_label, order, expectedLife) => {
      const game = makeTable()
      game.put(1, 'Exquisite Archangel', 'archangel')
      game.put(1, 'Grizzly Bears', 'helper')
      game.seats[0].lifeTotal = 0
      game.seats[0].startingLifeTotal = 20
      game.turnState.replacementEffects.push(...addPlusOneAndDouble('helper'))

      performStateBasedActions(game.seats, game.turnState)
      expect(game.seats[0].isEliminated).not.toBe(true)
      expect(game.turnState.pendingProcedure?.kind).toBe('sbaGameLossReplacement')
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 1,
      })

      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 1, { values: [...order] }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      expect(game.seats[0].isEliminated).not.toBe(true)
      expect(game.seats[0].lifeTotal).toBe(expectedLife)
    })

    it("Lich's Mirror pauses on life-gain replacement order and then draws 7 cards", () => {
      const game = makeTable()
      game.put(1, "Lich's Mirror", 'mirror')
      // Keep the replacement sources on opponent's battlefield so Lich's Mirror doesn't shuffle them away.
      game.put(2, 'Grizzly Bears', 'helper')
      game.seats[0].lifeTotal = 0
      game.turnState.replacementEffects.push(...addPlusOneAndDouble('helper'))

      performStateBasedActions(game.seats, game.turnState)
      expect(game.seats[0].isEliminated).not.toBe(true)
      expect(game.turnState.pendingProcedure?.kind).toBe('sbaGameLossReplacement')
      expect(game.seats[0].handCards).toHaveLength(0)

      // Add +1 first, then double: (20 + 1) * 2 = 42 life, then draw 7.
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 1, { values: ['add-1', 'double'] }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      expect(game.seats[0].isEliminated).not.toBe(true)
      expect(game.seats[0].lifeTotal).toBe(42)
      expect(game.seats[0].handCards).toHaveLength(7)
    })

    it('Stunning Reversal pauses on draw replacement order without losing at 0 life, then sets life to 1', () => {
      const game = makeTable()
      game.put(1, 'Grizzly Bears', 'helper')
      game.seats[0].lifeTotal = 0
      game.turnState.playerEffects = [{
        id: 'sr-1',
        kind: 'stunningReversalNextLoss',
        seatId: 1,
        sourceCardId: 'sr-card',
        expires: 'endOfTurn',
      }]
      // Two non-commuting draw replacements: doubleDrawExceptFirstDrawStep + ubaMaskDraw (exiles drawn cards instead).
      game.turnState.replacementEffects.push(
        { id: 'draw-double', eventType: 'draw', targetSeatId: 1, operation: { type: 'doubleDrawExceptFirstDrawStep' }, sourceCardId: 'helper', timestamp: 1 },
        { id: 'draw-uba', eventType: 'draw', targetSeatId: 1, operation: { type: 'ubaMaskDraw' }, sourceCardId: 'helper', timestamp: 2 },
      )

      performStateBasedActions(game.seats, game.turnState)
      expect(game.seats[0].isEliminated).not.toBe(true)
      expect(game.turnState.pendingProcedure?.kind).toBe('sbaGameLossReplacement')
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 1,
      })

      // Choose ubaMaskDraw first on the first draw (replaces 1 draw with exile, then remaining 6 draws each prompt or complete).
      // Remove draw-double after first decision? Wait: each of the 7 single draws will check draw replacements!
      // Answer each draw order prompt until procedure completes.
      let guard = 0
      while (game.turnState.pendingKeywordChoice && guard < 20) {
        guard += 1
        const res: any = resolvePendingKeywordChoice(
          game.seats, game.turnState, 1, { values: ['draw-uba', 'draw-double'] }, getBattlefieldTriggeredAbilities,
        )
        expect(res.ok, res.error).toBe(true)
      }
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      expect(game.seats[0].isEliminated).not.toBe(true)
      expect(game.seats[0].lifeTotal).toBe(1)
      expect(game.seats[0].exileCards.length).toBeGreaterThanOrEqual(7)
    })

    it('Stunning Reversal pauses on life-gain replacement order when drawing completes without conflict', () => {
      const game = makeTable()
      game.put(1, 'Grizzly Bears', 'helper')
      game.seats[0].lifeTotal = 0
      game.turnState.playerEffects = [{
        id: 'sr-2',
        kind: 'stunningReversalNextLoss',
        seatId: 1,
        sourceCardId: 'sr-card',
        expires: 'endOfTurn',
      }]
      game.turnState.replacementEffects.push(...addPlusOneAndDouble('helper'))

      performStateBasedActions(game.seats, game.turnState)
      expect(game.seats[0].isEliminated).not.toBe(true)
      expect(game.seats[0].handCards).toHaveLength(7)
      expect(game.turnState.pendingProcedure?.kind).toBe('sbaGameLossReplacement')
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 1,
      })

      // Add +1 first then double: (1 + 1) * 2 = 4 life from 0.
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 1, { values: ['add-1', 'double'] }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      expect(game.seats[0].isEliminated).not.toBe(true)
      expect(game.seats[0].lifeTotal).toBe(4)
    })

    it('preventAndGainLife prompts for life-gain replacement ordering when damage is prevented', () => {
      const game = makeTable()
      game.put(1, 'Grizzly Bears', 'helper')
      game.turnState.replacementEffects.push(
        { id: 'prev-gain', eventType: 'damage', targetSeatId: 1, operation: { type: 'preventAndGainLife', seatId: 1 }, sourceCardId: 'helper', timestamp: 1 },
        ...addPlusOneAndDouble('helper'),
      )
      game.pushProgramSpell(2, [{ op: 'dealDamage', targetSeatId: 1, amount: 3 }])

      const resolved: any = resolveTopOfStack(game.seats, game.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(game.turnState.pendingProcedure?.kind).toBe('lifeGainReplacement')
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 1,
      })

      // Add +1 first then double: (3 + 1) * 2 = 8 -> 20 + 8 = 28.
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 1, { values: ['add-1', 'double'] }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      expect(game.seats[0].lifeTotal).toBe(28)
    })

    it('The Darkness Crystal life gain prompts when its controller has non-commuting life-gain replacements', () => {
      const game = makeTable()
      game.put(1, 'The Darkness Crystal', 'crystal')
      game.put(2, 'Grizzly Bears', 'bears')
      game.turnState.replacementEffects.push(...addPlusOneAndDouble('crystal'))
      game.pushProgramSpell(2, [{ op: 'sacrifice', objects: { card: 'bears' } }])

      const resolved: any = resolveTopOfStack(game.seats, game.turnState, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(game.turnState.pendingProcedure?.kind).toBe('lifeGainReplacement')
      expect(game.turnState.pendingKeywordChoice?.decision).toMatchObject({
        type: 'orderObjects',
        chooserSeatId: 1,
      })

      // Add +1 first then double: (2 + 1) * 2 = 6 -> 20 + 6 = 26.
      const answered: any = resolvePendingKeywordChoice(game.seats, game.turnState, 1, { values: ['add-1', 'double'] }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.turnState.pendingKeywordChoice).toBeNull()
      expect(game.seats[0].lifeTotal).toBe(26)
      expect(game.seats[1].exileCards[0]?.exiledWithCardId).toBe('crystal')
    })
  })
})
