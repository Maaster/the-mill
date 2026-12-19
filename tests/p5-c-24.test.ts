// Consolidated test suite (6 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat, declareAttacker, declareBlocker, passPriority } from '../server/combat-rules.mjs'
import { temptPlayerWithRing } from '../server/rules-state/ring-tempts.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { activateManaAbility } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { performStateBasedActions, sacrificePermanentForRules } from '../server/rules-state.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { table as makeTable, table } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c33b-authored-enchantments", () => {
  // C33B: authored enchantments (face form) with triggers: draw payments, colored-permanent upkeeps, attack and cast triggers, an Aura upkeep payment.
  let cards: Map<string, any>
  const NAMES = ['Smothering Tithe', 'Necra Sanctuary', 'Ceta Sanctuary', "Knights' Charge", 'Poetic Ingenuity', 'Mind Whip', 'Uncover the Moon-Letters',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Mountain', 'Plains', 'Swamp', 'Sol Ring', 'Lightning Bolt', 'Ripjaw Raptor',
    'Knight of the White Orchid', 'Llanowar Elves', 'Char']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        const fallback = options.includes('yes') || options.length === 0 ? 'yes' : options[0]
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: fallback })
      }
      else game.resolve()
    }
  }
  // Moves the game one real step on (for example untap to upkeep, upkeep to draw): the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
    return next
  }
  const attack = (game: any, ids: string[], defender = 2) => {
    game.state.step = 'declareAttackers'
    game.state.attackers = []
    game.state.blockers = []
    delete game.state.attackersFinalized
    refreshBattlefieldRuleEffects(game.seats, game.state)
    for (const id of ids) {
      const result: any = declareAttacker(game.seats, game.state, game.state.activeSeatId, id, defender)
      expect(result.ok, result.error).toBe(true)
    }
    game.state.passedPrioritySeatIds = []
    for (const seatId of [game.state.activeSeatId, defender]) {
      const next: any = passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      if (next.turnState) { for (const key of Object.keys(game.state)) delete game.state[key]; Object.assign(game.state, next.turnState) }
    }
  }
  const lifeOf = (game: any, seatId: number) => game.seats[seatId - 1].lifeTotal
  const treasures = (game: any, seatId: number) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === 'Treasure')

  describe('C33B casting', () => {
    it('casts each enchantment for its mana cost', () => {
      const costs: Record<string, any> = { 'Smothering Tithe': { white: 1, colorless: 3 }, 'Necra Sanctuary': { black: 1, colorless: 2 },
        'Ceta Sanctuary': { blue: 1, colorless: 2 }, "Knights' Charge": { white: 1, black: 1, colorless: 1 }, 'Poetic Ingenuity': { red: 1, colorless: 2 },
        'Uncover the Moon-Letters': { blue: 1, colorless: 3 } }
      for (const [name, cost] of Object.entries(costs)) {
        const game = table()
        const before = structuredClone(game.seats[0].manaCounters)
        const result = game.cast(1, name, 'card')
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
        game.resolve()
        expect(find(game, 'card'), name).toBeTruthy()
      }
    })
  })

  describe('C33B Smothering Tithe', () => {
    it("gives you a Treasure when an opponent's draw is not paid for, and none when they pay {2} or when you draw", () => {
      const game = table()
      game.put(1, 'Smothering Tithe', 'tithe')
      // The opponent's draw step: they decline to pay.
      nextStep(game, 'upkeep', 2)
      expect(game.state.stack.length + (game.state.pendingKeywordChoice ? 1 : 0)).toBeGreaterThan(0)
      drain(game, [{ value: 'decline' }, { value: 'decline' }, { value: 'decline' }])
      expect(treasures(game, 1)).toHaveLength(1)
      // Paying {2} gives nothing.
      nextStep(game, 'upkeep', 2)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      const before = game.seats[1].manaCounters.colorless
      drain(game, [{ value: 'pay' }, { value: 'pay' }, { value: 'pay' }])
      expect(treasures(game, 1)).toHaveLength(1)
      expect(game.seats[1].manaCounters.colorless).toBe(before - 2)
      // Your own draw does not trigger it.
      nextStep(game, 'upkeep', 1)
      drain(game)
      expect(treasures(game, 1)).toHaveLength(1)
    })
  })

  describe('C33B Necra Sanctuary', () => {
    const upkeep = (colors: string[]) => {
      const game = table()
      game.put(1, 'Necra Sanctuary', 'sanctuary')
      if (colors.includes('G')) game.put(1, 'Grizzly Bears', 'green')
      if (colors.includes('W')) game.put(1, 'Serra Angel', 'white')
      game.put(2, 'Grizzly Bears', 'theirs')
      nextStep(game, 'untap', 1)
      return game
    }
    it('drains the target player for 1, or 3 with a green and a white permanent, and does nothing without either', () => {
      let game = upkeep([])
      expect(game.state.stack).toHaveLength(0)
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      for (const [colors, loss] of [[['G'], 1], [['W'], 1], [['G', 'W'], 3]] as const) {
        game = upkeep([...colors])
        drain(game, [{ value: '2' }])
        expect(lifeOf(game, 2), colors.join()).toBe(20 - loss)
        expect(lifeOf(game, 1)).toBe(20)
      }
    })
    it("does not trigger at an opponent's upkeep", () => {
      const game = table()
      game.put(1, 'Necra Sanctuary', 'sanctuary')
      game.put(1, 'Grizzly Bears', 'green')
      nextStep(game, 'untap', 2)
      expect(game.state.stack).toHaveLength(0)
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    })
  })

  describe('C33B Ceta Sanctuary', () => {
    const upkeep = (colors: string[]) => {
      const game = table()
      game.put(1, 'Ceta Sanctuary', 'sanctuary')
      if (colors.includes('R')) game.put(1, 'Hill Giant', 'red')
      if (colors.includes('G')) game.put(1, 'Grizzly Bears', 'green')
      for (let index = 0; index < 3; index += 1) game.put(1, 'Mountain', `hand-${index}`, 'handCards')
      nextStep(game, 'untap', 1)
      return game
    }
    it('draws then discards one card, or draws two then discards one with a red and a green permanent, and does nothing without either', () => {
      let game = upkeep([])
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[0].handCards).toHaveLength(3)
      for (const [colors, hand, library] of [[['R'], 3, 3], [['G'], 3, 3], [['R', 'G'], 4, 2]] as const) {
        game = upkeep([...colors])
        drain(game)
        expect(game.seats[0].handCards, colors.join()).toHaveLength(hand)
        expect(game.seats[0].mainDeck, colors.join()).toHaveLength(library)
        expect(game.seats[0].graveyardCards, colors.join()).toHaveLength(1)
      }
    })
  })

  describe("C33B Knights' Charge", () => {
    it("drains each opponent when a Knight you control attacks, not for another creature or an opponent's Knight", () => {
      const setup = () => {
        const game = table()
        game.put(1, "Knights' Charge", 'charge')
        game.put(1, 'Knight of the White Orchid', 'knight')
        game.put(1, 'Hill Giant', 'giant')
        game.put(2, 'Knight of the White Orchid', 'theirs')
        return game
      }
      const other = setup()
      attack(other, ['giant'])
      expect(other.state.stack).toHaveLength(0)
      const theirs = setup()
      theirs.state.activeSeatId = 2
      theirs.state.prioritySeatId = 2
      attack(theirs, ['theirs'], 1)
      expect(theirs.state.stack).toHaveLength(0)
      const game = setup()
      attack(game, ['knight'])
      drain(game)
      expect(lifeOf(game, 2)).toBe(19)
      expect(lifeOf(game, 1)).toBe(21)
    })
    it('sacrifices itself for {6}{W}{B} to return every Knight card from your graveyard to the battlefield', () => {
      const game = table()
      game.put(1, "Knights' Charge", 'charge')
      game.put(1, 'Knight of the White Orchid', 'dead-knight', 'graveyardCards')
      game.put(1, 'Hill Giant', 'dead-giant', 'graveyardCards')
      game.put(2, 'Knight of the White Orchid', 'their-dead-knight', 'graveyardCards')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 1, red: 0, green: 0, colorless: 5 }
      const short = game.activate('charge')
      expect(short.ok).toBe(false)
      expect(find(game, 'charge')).toBeTruthy()
      game.seats[0].manaCounters.colorless = 6
      const result = game.activate('charge')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(find(game, 'charge')).toBeUndefined()
      expect(find(game, 'dead-knight')).toBeTruthy()
      expect(find(game, 'dead-giant')).toBeUndefined()
      expect(find(game, 'their-dead-knight')).toBeUndefined()
    })
  })

  describe('C33B Poetic Ingenuity', () => {
    it('creates a Treasure for each attacking Dinosaur you control, and none for other creatures', () => {
      const game = table()
      game.put(1, 'Poetic Ingenuity', 'ingenuity')
      game.put(1, 'Ripjaw Raptor', 'raptor')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, ['bears'])
      expect(game.state.stack).toHaveLength(0)
      game.seats.forEach((seat: any) => seat.battlefieldCards.forEach((card: any) => { card.rotation = 0 }))
      attack(game, ['raptor', 'bears'])
      drain(game)
      expect(treasures(game, 1)).toHaveLength(1)
    })
    it('creates a 3/1 Dinosaur token the first time each turn you cast an artifact spell, not for other spells or opponents', () => {
      const game = table()
      game.put(1, 'Poetic Ingenuity', 'ingenuity')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      expect(game.state.stack.filter((item: any) => item.kind === 'triggeredAbility')).toHaveLength(0)
      drain(game)
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      drain(game)
      const dinosaurs = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Dinosaur')
      expect(dinosaurs()).toHaveLength(1)
      expect(game.view(dinosaurs()[0]).power).toBe(3)
      expect(game.view(dinosaurs()[0]).toughness).toBe(1)
      expect(game.cast(1, 'Sol Ring', 'ring2').ok).toBe(true)
      drain(game)
      expect(dinosaurs()).toHaveLength(1)
    })
  })

  describe('C33B Mind Whip', () => {
    const upkeepOf = (seatId: number, answers: any[]) => {
      const game = table()
      game.put(2, 'Hill Giant', 'host')
      game.put(1, 'Grizzly Bears', 'mine')
      const aura = game.put(1, 'Mind Whip', 'whip')
      aura.attachedToCardId = 'host'
      nextStep(game, 'untap', seatId)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      drain(game, answers)
      return game
    }
    it("deals 2 damage to the creature's controller and taps the creature at their upkeep unless they pay {3}", () => {
      const declined = upkeepOf(2, [{ value: 'decline' }])
      expect(lifeOf(declined, 2)).toBe(18)
      expect(find(declined, 'host').rotation).toBe(90)
      const paid = upkeepOf(2, [{ value: 'pay' }])
      expect(lifeOf(paid, 2)).toBe(20)
      expect(find(paid, 'host').rotation).toBe(0)
      expect(paid.seats[1].manaCounters.colorless).toBe(0)
    })
    it("does nothing at the Aura controller's own upkeep", () => {
      const game = upkeepOf(1, [])
      expect(lifeOf(game, 2)).toBe(20)
      expect(find(game, 'host').rotation).toBe(0)
    })
  })

  describe('C33B Uncover the Moon-Letters', () => {
    const play = (spell: string, name: string, accept: boolean, targets: any = {}) => {
      const game = table()
      game.put(1, 'Uncover the Moon-Letters', 'moon')
      for (let index = 0; index < 4; index += 1) game.put(1, 'Island', `hand-${index}`, 'handCards')
      expect(game.cast(1, spell, name, targets).ok).toBe(true)
      drain(game, accept ? [] : [{ value: 'no' }])
      return game
    }
    it('draws cards equal to the mana spent on a noncreature spell, then discards two', () => {
      // Char costs {2}{R}: three mana spent, so three cards are drawn (4 + 3) and two discarded.
      const game = play('Char', 'char', true, { targetSeatId: 2 })
      expect(game.seats[0].handCards).toHaveLength(5)
      expect(game.seats[0].graveyardCards.map((card: any) => card.name).sort()).toEqual(['Char', 'Island', 'Island'])
      // One mana spent (Lightning Bolt): one card drawn and two discarded.
      const bolt = play('Lightning Bolt', 'bolt', true, { targetSeatId: 2 })
      expect(bolt.seats[0].handCards).toHaveLength(3)
    })
    it('does nothing when you decline, and does not trigger for a creature spell', () => {
      const declined = play('Lightning Bolt', 'bolt', false, { targetSeatId: 2 })
      expect(declined.seats[0].handCards).toHaveLength(4)
      expect(declined.seats[0].graveyardCards.map((card: any) => card.name)).toEqual(['Lightning Bolt'])
      const game = table()
      game.put(1, 'Uncover the Moon-Letters', 'moon')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      expect(game.state.stack.filter((item: any) => item.kind === 'triggeredAbility')).toHaveLength(0)
    })
  })
})

describe("c33c-authored-static-auras", () => {
  // C33C: authored Auras (face form): granted activated abilities with a condition, red-only effects, a sacrifice cost, control until end of turn, a dies trigger with a payment.
  let cards: Map<string, any>
  const NAMES = ["Lavamancer's Skill", 'Ray of Frost', 'Bloodfire Infusion', 'Wellspring', 'Puppet Master', 'Grizzly Bears', 'Hill Giant', 'Serra Angel',
    'Snapcaster Mage', 'Island', 'Forest', 'Lightning Bolt', 'Gift of Immortality', 'Bounty of the Luxa']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const keywords = (game: any, id: string) => game.view(find(game, id)).keywords
  const aura = (game: any, seatId: number, name: string, host: string, id = `aura-${name}-${host}`) => {
    const card = game.put(seatId, name, id)
    card.attachedToCardId = host
    return card
  }
  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value ?? option.id)
        const fallback = options.includes('yes') || options.length === 0 ? 'yes' : options[0]
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: fallback })
      } else game.resolve()
    }
  }
  const grave = (game: any, seatId: number) => game.seats[seatId - 1].graveyardCards.map((card: any) => card.id)
  const hand = (game: any, seatId: number) => game.seats[seatId - 1].handCards.map((card: any) => card.id)

  describe('C33C casting', () => {
    it('casts each Aura on a legal permanent for its mana cost and refuses an illegal one', () => {
      const costs: Record<string, any> = { "Lavamancer's Skill": { red: 1, colorless: 1 }, 'Ray of Frost': { blue: 1, colorless: 1 },
        'Bloodfire Infusion': { red: 1, colorless: 2 }, 'Wellspring': { green: 1, white: 1, colorless: 1 }, 'Puppet Master': { blue: 3 } }
      for (const [name, cost] of Object.entries(costs)) {
        const game = table()
        const onLand = name === 'Wellspring'
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Island', 'island')
        expect(game.cast(1, name, 'bad', { targetCardId: onLand ? 'bears' : 'island' }).ok, name).toBe(false)
        const before = structuredClone(game.seats[0].manaCounters)
        const result = game.cast(1, name, 'aura', { targetCardId: onLand ? 'island' : 'bears' })
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
        game.resolve()
        drain(game)
        expect(find(game, 'aura')?.attachedToCardId, name).toBe(onLand ? 'island' : 'bears')
      }
    })
  })

  describe("C33C Lavamancer's Skill", () => {
    const damageTo = (game: any, host: string, target: string, index = 0) => {
      const result = game.activate(host, { index, targetCardId: target })
      expect(result.ok, result.error).toBe(true)
      drain(game)
    }
    it('lets the enchanted creature tap to deal 1 damage to a target creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'host')
      game.put(2, 'Hill Giant', 'victim')
      aura(game, 1, "Lavamancer's Skill", 'host')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      damageTo(game, 'host', 'victim')
      expect(find(game, 'victim').damageMarked).toBe(1)
      expect(find(game, 'host').rotation).toBe(90)
      // Tapped: it can't be activated again.
      expect(game.activate('host', { index: 0, targetCardId: 'victim' }).ok).toBe(false)
    })
    it('gives a Wizard an additional ability that deals 2 damage', () => {
      const game = table()
      game.put(1, 'Snapcaster Mage', 'host')
      game.put(2, 'Hill Giant', 'victim')
      aura(game, 1, "Lavamancer's Skill", 'host')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      damageTo(game, 'host', 'victim', 1)
      expect(find(game, 'victim').damageMarked).toBe(2)
      const other = table()
      other.put(1, 'Grizzly Bears', 'host')
      aura(other, 1, "Lavamancer's Skill", 'host')
      refreshBattlefieldRuleEffects(other.seats, other.state)
      expect(other.activate('host', { index: 1, targetCardId: 'host' }).ok).toBe(false)
    })
  })

  describe('C33C Ray of Frost', () => {
    const untapStepOf = (game: any, activeSeatId: number) => {
      game.state.activeSeatId = activeSeatId === 1 ? 2 : 1
      game.state.prioritySeatId = game.state.activeSeatId
      game.state.step = 'end'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((advanceTurnWithCombat(game.seats, game.state) as any).activeSeatId).toBe(activeSeatId)
    }
    it('taps a red creature as it enters and takes its abilities, but only taps nothing and keeps the abilities of a non-red one', () => {
      const red = table()
      red.put(2, 'Hill Giant', 'giant')
      expect(red.cast(1, 'Ray of Frost', 'frost', { targetCardId: 'giant' }).ok).toBe(true)
      red.resolve()
      drain(red)
      expect(find(red, 'giant').rotation).toBe(90)
      const white = table()
      white.put(2, 'Serra Angel', 'angel')
      expect(white.cast(1, 'Ray of Frost', 'frost', { targetCardId: 'angel' }).ok).toBe(true)
      white.resolve()
      drain(white)
      expect(find(white, 'angel').rotation).toBe(0)
      expect(keywords(white, 'angel')).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
    })
    it('removes all abilities only while the enchanted creature is red, and keeps it tapped through its untap step', () => {
      const game = table()
      const angel = game.put(2, 'Serra Angel', 'angel')
      aura(game, 1, 'Ray of Frost', 'angel', 'frost')
      expect(keywords(game, 'angel')).toContain('Flying')
      angel.colors = ['R']
      expect(keywords(game, 'angel')).not.toContain('Flying')
      angel.colors = ['W']
      const other = game.put(2, 'Grizzly Bears', 'other')
      angel.rotation = 90
      other.rotation = 90
      untapStepOf(game, 2)
      expect(find(game, 'angel').rotation).toBe(90)
      expect(find(game, 'other').rotation).toBe(0)
    })
  })

  describe('C33C Bloodfire Infusion', () => {
    it("sacrifices the enchanted creature for {R} and deals damage equal to its power to each creature", () => {
      const game = table()
      game.put(1, 'Hill Giant', 'host')
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Bloodfire Infusion', 'host', 'infusion')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const result = game.activate('infusion', { costPayments: [{ cardIds: ['host'] }] })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(find(game, 'host')).toBeUndefined()
      expect(find(game, 'infusion')).toBeUndefined()
      expect(find(game, 'bears')).toBeUndefined()
      expect(find(game, 'angel').damageMarked).toBe(3)
      expect(game.seats[0].manaCounters.red).toBe(8)
    })
    it("can't sacrifice a creature other than the enchanted one", () => {
      const game = table()
      game.put(1, 'Hill Giant', 'host')
      game.put(1, 'Serra Angel', 'angel')
      aura(game, 1, 'Bloodfire Infusion', 'host', 'infusion')
      expect(game.activate('infusion', { costPayments: [{ cardIds: ['angel'] }] }).ok).toBe(false)
      expect(find(game, 'angel')).toBeTruthy()
      expect(find(game, 'host')).toBeTruthy()
    })
    it("can't be activated without {R}", () => {
      const game = table()
      game.put(1, 'Hill Giant', 'host')
      aura(game, 1, 'Bloodfire Infusion', 'host', 'infusion')
      game.seats[0].manaCounters.red = 0
      expect(game.activate('infusion').ok).toBe(false)
      expect(find(game, 'host')).toBeTruthy()
    })
  })

  describe('C33C Wellspring', () => {
    it('gains control of the enchanted land until end of turn as it enters and at each of your upkeeps, untapping it', () => {
      const game = table()
      const land = game.put(2, 'Island', 'island')
      expect(game.cast(1, 'Wellspring', 'spring', { targetCardId: 'island' }).ok).toBe(true)
      game.resolve()
      drain(game)
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('island')
      expect(land.rotation).toBe(0)
    })
    it('untaps the enchanted land and takes control of it at your upkeep, not at an opponent\'s upkeep', () => {
      const game = table()
      const land = game.put(2, 'Island', 'island')
      aura(game, 1, 'Wellspring', 'island', 'spring')
      land.rotation = 90
      game.state.step = 'untap'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      let next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).not.toContain('island')
      land.rotation = 90
      game.state.step = 'untap'
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      next = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, next.turnState)
      drain(game)
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('island')
      expect(find(game, 'island').rotation).toBe(0)
    })
  })

  describe('C33C Puppet Master', () => {
    const kill = (pay: boolean) => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Puppet Master', 'bears', 'master')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      game.seats[0].manaCounters = { white: 0, blue: 3, black: 0, red: 0, green: 0, colorless: 0 }
      drain(game, pay ? [{ value: 'pay' }] : [{ value: 'decline' }])
      return game
    }
    it('returns the creature to its owner\'s hand and, if you pay {U}{U}{U}, the Aura too', () => {
      const paid = kill(true)
      expect(hand(paid, 2)).toContain('bears')
      expect(hand(paid, 1)).toContain('master')
      expect(paid.seats[0].manaCounters.blue).toBe(0)
      const declined = kill(false)
      expect(hand(declined, 2)).toContain('bears')
      expect(grave(declined, 1)).toContain('master')
      expect(hand(declined, 1)).not.toContain('master')
    })
  })

  describe('C33C Bounty of the Luxa', () => {
    const mainPhase = (game: any) => {
      game.state.step = 'draw'
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, next.turnState)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      drain(game)
    }
    it('alternates: a flood counter and a card, then {C}{G}{U} and no counters', () => {
      const game = table()
      const bounty = game.put(1, 'Bounty of the Luxa', 'bounty')
      mainPhase(game)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(getCounterAmount(bounty, 'flood')).toBe(1)
      expect(game.seats[0].manaCounters).toMatchObject({ colorless: 0, green: 0, blue: 0 })
      mainPhase(game)
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(getCounterAmount(bounty, 'flood')).toBe(0)
      expect(game.seats[0].manaCounters).toMatchObject({ colorless: 1, green: 1, blue: 1 })
      mainPhase(game)
      expect(game.seats[0].handCards).toHaveLength(2)
    })
    it("doesn't trigger at an opponent's first main phase", () => {
      const game = table()
      game.put(1, 'Bounty of the Luxa', 'bounty')
      game.state.step = 'draw'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      expect(next.turnState.stack).toHaveLength(0)
    })
  })

  describe('C33C Gift of Immortality', () => {
    it('returns the creature when it dies and the Aura attached to it at the next end step', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Gift of Immortality', 'bears', 'gift')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      drain(game)
      expect(find(game, 'bears')).toBeTruthy()
      expect(find(game, 'gift')).toBeUndefined()
      expect(grave(game, 1)).toContain('gift')
      expect(game.state.delayedTriggers).toHaveLength(1)
      game.state.step = 'postcombatMain'
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, next.turnState)
      drain(game)
      expect(find(game, 'gift')?.attachedToCardId).toBe('bears')
      expect(grave(game, 1)).not.toContain('gift')
    })
  })
})

describe("c33d-authored-sagas", () => {
  // C33D: authored Sagas (face form, `chapter` abilities): chapters are reached by the game's own lore counter after the draw step.
  let cards: Map<string, any>
  const NAMES = ['Triumph of Gerrard', 'Fall of the Impostor', 'Arni Slays the Troll', 'Tymaret Calls the Dead', "Elspeth's Nightmare",
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Mountain', 'Swamp', 'Plains', 'Llanowar Elves', 'Phyrexian Rager', 'Lightning Bolt', 'Origin of Thor', 'Showdown of the Skalds', 'Sol Ring']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  // Resolves the top of the stack once, as the server does (the table helper queues the resolution's events a second time, which would double a delayed trigger).
  const table = () => {
    const game = makeTable(cards)
    game.resolve = () => {
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      return resolved
    }
    return game
  }
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const plus = (game: any, id: string) => getCounterAmount(find(game, id), '+1/+1')
  // Answers each pending choice with the first of the preferred values that is offered (else the first option, else yes).
  const drain = (game: any, prefer: string[] = []) => {
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.value ?? option.id)
        const value = prefer.find((entry) => options.includes(entry)) ?? (options.includes('yes') || options.length === 0 ? 'yes' : options[0])
        game.answer(choice.chooserSeatId, { value })
      } else game.resolve()
    }
  }
  // The Saga's next chapter, as the game adds it: the lore counter comes with the turn's step change (714.3b: as the precombat main phase begins).
  const advance = (game: any) => {
    game.state.step = 'draw'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
    // The chapter triggers wait on the stack; the rest of the turn is played in the main phase.
    game.state.step = 'precombatMain'
    game.seats.forEach((seat: any) => { seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } })
  }
  const cast = (game: any, name: string) => {
    const result = game.cast(1, name, 'saga')
    expect(result.ok, `${name}: ${result.error}`).toBe(true)
    game.resolve()
  }

  describe('C33D casting', () => {
    it('casts each Saga for its mana cost with a lore counter on it', () => {
      const costs: Record<string, any> = { 'Triumph of Gerrard': { white: 1, colorless: 1 }, 'Fall of the Impostor': { green: 1, white: 1, colorless: 1 },
        'Arni Slays the Troll': { red: 1, green: 1 }, 'Tymaret Calls the Dead': { black: 1, colorless: 2 }, "Elspeth's Nightmare": { black: 1, colorless: 2 } }
      for (const [name, cost] of Object.entries(costs)) {
        const game = table()
        game.put(1, 'Hill Giant', 'giant')
        game.put(2, 'Grizzly Bears', 'bears')
        const before = structuredClone(game.seats[0].manaCounters)
        const result = game.cast(1, name, 'saga')
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
        game.resolve()
        expect(find(game, 'saga'), name).toBeTruthy()
        expect(find(game, 'saga').loreCounters, name).toBe(1)
      }
    })
  })

  describe('C33D Triumph of Gerrard', () => {
    it('puts +1/+1 counters on, then grants flying, first strike and lifelink to, the creature you control with the greatest power', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'theirs')
      cast(game, 'Triumph of Gerrard')
      // Chapter I: only the greatest-power creature you control is a legal target.
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value ?? option.id)
      expect(options).toEqual(['angel'])
      drain(game)
      expect(plus(game, 'angel')).toBe(1)
      expect(plus(game, 'bears')).toBe(0)
      advance(game)
      drain(game)
      expect(plus(game, 'angel')).toBe(2)
      // After the counters Hill Giant (power 3) is still below the Angel (power 6); a bigger Bear moves the target.
      find(game, 'bears').plusOneCounters = 5
      advance(game)
      drain(game)
      expect(game.view(find(game, 'bears')).keywords).toEqual(expect.arrayContaining(['Flying', 'First Strike', 'Lifelink']))
      expect(game.view(find(game, 'angel')).keywords).not.toContain('Lifelink')
      performStateBasedActions(game.seats, game.state)
      expect(find(game, 'saga')).toBeUndefined()
    })
  })

  describe('C33D Fall of the Impostor', () => {
    it('puts +1/+1 counters on up to one creature, then exiles a creature with the greatest power among the opponent\'s creatures', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'small')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 'Fall of the Impostor')
      drain(game, ['mine'])
      expect(plus(game, 'mine')).toBe(1)
      advance(game)
      drain(game, [])
      // Up to one target: any creature may be chosen (or none).
      expect(['mine', 'small', 'angel', 'giant'].reduce((total, id) => total + plus(game, id), 0)).toBe(2)
      advance(game)
      // Chapter III targets an opponent; the creature with the greatest power among their creatures is exiled.
      drain(game, ['2'])
      expect(find(game, 'angel')).toBeUndefined()
      expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['angel'])
      expect(find(game, 'giant')).toBeTruthy()
      expect(find(game, 'mine')).toBeTruthy()
    })
  })

  describe('C33D Arni Slays the Troll', () => {
    it('fights, adds {R} with two counters, then gains life equal to the greatest power among your creatures', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'theirs')
      cast(game, 'Arni Slays the Troll')
      drain(game, ['giant', 'theirs'])
      expect(find(game, 'theirs')).toBeUndefined()
      expect(find(game, 'giant').damageMarked).toBe(2)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      advance(game)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      drain(game, ['bears'])
      expect(plus(game, 'bears')).toBe(2)
      expect(game.seats[0].manaCounters.red).toBe(1)
      advance(game)
      drain(game)
      // Hill Giant is 3/3, the Bears 4/4 with two counters: gain 4.
      expect(game.seats[0].lifeTotal).toBe(24)
      performStateBasedActions(game.seats, game.state)
      expect(find(game, 'saga')).toBeUndefined()
    })
  })

  describe('C33D Tymaret Calls the Dead', () => {
    it('mills three and may exile a creature or enchantment card for a Zombie, then gains X life and scries X', () => {
      const game = table()
      game.seats[0].mainDeck = ['Phyrexian Rager', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island'].map((name, index) =>
        ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
      game.put(1, 'Grizzly Bears', 'dead-bears', 'graveyardCards')
      game.put(1, 'Island', 'dead-island', 'graveyardCards')
      cast(game, 'Tymaret Calls the Dead')
      game.resolve()
      // Only a creature or enchantment card can be exiled: not the Island.
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value ?? option.id)
      expect(options).toContain('dead-bears')
      expect(options).not.toContain('dead-island')
      drain(game, ['dead-bears'])
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).not.toContain('dead-bears')
      expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('dead-bears')
      const zombies = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')
      expect(zombies()).toHaveLength(1)
      expect(game.seats[0].mainDeck).toHaveLength(5)
      // Chapter II: declining creates no token.
      advance(game)
      drain(game, ['decline'])
      expect(zombies()).toHaveLength(1)
      // Chapter III: one Zombie, so gain 1 life and scry 1 (the library choice is pending for X cards).
      advance(game)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.state.pendingInspectionSeatId).toBe(1)
      expect(game.seats[0].pendingInspectionCount).toBe(1)
      delete game.state.pendingInspectionSeatId
    })
  })

  describe("C33D Elspeth's Nightmare", () => {
    it("destroys a small creature an opponent controls, makes them discard a noncreature nonland card you choose, then exiles their graveyard", () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'small')
      game.put(2, 'Hill Giant', 'big')
      game.put(2, 'Island', 'hand-land', 'handCards')
      game.put(2, 'Grizzly Bears', 'hand-creature', 'handCards')
      game.put(2, 'Lightning Bolt', 'hand-bolt', 'handCards')
      game.put(2, 'Island', 'their-grave', 'graveyardCards')
      cast(game, "Elspeth's Nightmare")
      // Power 2 or less: only the Bears are legal.
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value ?? option.id)
      expect(options).toEqual(['small'])
      drain(game)
      expect(find(game, 'small')).toBeUndefined()
      expect(find(game, 'big')).toBeTruthy()
      advance(game)
      drain(game, ['2'])
      expect(game.seats[1].handCards.map((card: any) => card.id).sort()).toEqual(['hand-creature', 'hand-land'])
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('hand-bolt')
      advance(game)
      drain(game, ['2'])
      expect(game.seats[1].graveyardCards).toHaveLength(0)
      expect(game.seats[1].exileCards.map((card: any) => card.id)).toContain('their-grave')
    })
  })

  describe('C33D Origin of Thor', () => {
    it('may discard a card to draw two; counters on a creature for each spell cast that turn; then deals damage equal to a creature\'s power to each opponent', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Island', 'hand-card', 'handCards')
      cast(game, 'Origin of Thor')
      game.resolve()
      drain(game, ['hand-card'])
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('hand-card')
      advance(game)
      drain(game)
      // Chapter II: each spell you cast puts a +1/+1 counter on a creature you control; an opponent's spell does not.
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      drain(game, [{ value: 'giant' }] as any)
      expect(plus(game, 'giant')).toBe(1)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game, [{ value: 'giant' }] as any)
      expect(plus(game, 'giant')).toBe(2)
      expect(game.cast(2, 'Lightning Bolt', 'their-bolt', { targetSeatId: 1 }).ok).toBe(true)
      expect(game.state.stack.filter((item: any) => item.kind === 'triggeredAbility')).toHaveLength(0)
      game.state.stack.length = 0
      advance(game)
      drain(game, ['giant'])
      // Chapter III: the Giant is 5/5 with two counters.
      expect(game.seats[1].lifeTotal).toBe(20 - 3 - 5)
    })
    it('does not draw when you decline to discard', () => {
      const game = table()
      game.put(1, 'Island', 'hand-card', 'handCards')
      cast(game, 'Origin of Thor')
      game.resolve()
      drain(game, ['decline'])
      expect(game.seats[0].handCards).toHaveLength(1)
    })
  })

  describe('C33D Showdown of the Skalds', () => {
    it('exiles the top four cards to play until the end of your next turn, then puts a counter on a creature for each spell cast', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 'Showdown of the Skalds')
      game.resolve()
      expect(game.seats[0].exileCards).toHaveLength(4)
      expect(game.seats[0].exileCards.every((card: any) => card.landImpulsePermission?.duration === 'endOfNextTurn')).toBe(true)
      expect(game.seats[0].mainDeck).toHaveLength(0)
      advance(game)
      drain(game)
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      drain(game, [{ value: 'bears' }] as any)
      expect(plus(game, 'bears')).toBe(1)
    })
  })
})

describe("c34a-authored-creatures-enter-die", () => {
  // C34A: authored creatures that trigger when they enter, leave or die, played through the rules engine.
  const NAMES = ['Shepherd of the Clouds', 'Court Hussar', 'Plaxmanta', 'Vesperlark', 'Reveillark', 'Meadowboon', 'Overgrowth Elemental',
    'Skeletal Vampire', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Bridled Bighorn', 'Aethersnipe', 'Sol Ring',
    'Serra Angel', 'Llanowar Elves', 'Air Elemental', 'Entomber Exarch', 'Magus of the Bridge', 'Marauding Raptor', 'Ancient Brontodon', 'Lightning Bolt', 'Eastfarthing Farmer', 'Diregraf Horde']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = choice.decision?.type === 'chooseObjects'
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  // Resolve the stack until a library inspection is pending, then take the choices (`hand` or `bottom` per card, in order).
  const inspect = (game: any, choices: string[], order: number[]) => {
    for (let guard = 0; guard < 10 && !game.seats[0].pendingInspection; guard += 1) game.resolve()
    expect(game.seats[0].pendingInspection).toBe('chooseToHand')
    const done: any = resolveInspection(game.seats[0], choices, order); expect(done.ok, done.error).toBe(true); game.state.pendingInspectionSeatId = null
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const base = (name: string) => Number(cards.get(name).power)
  const names = (game: any, seat = 0) => game.seats[seat].battlefieldCards.map((card: any) => card.name)

  describe('C34A enter, leave and die triggers', () => {
    it('Shepherd of the Clouds returns a permanent card with mana value 3 or less to hand, or to the battlefield with a Mount', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      castAndResolve(game, 'Shepherd of the Clouds', 'shepherd'); drain(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['angel'])
      const mount = table(cards)
      mount.put(1, 'Bridled Bighorn', 'bighorn'); mount.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      castAndResolve(mount, 'Shepherd of the Clouds', 'shepherd'); drain(mount)
      expect(mount.onBattlefield(1, 'ring')).toBeTruthy()
      expect(mount.seats[0].handCards.length).toBe(0)
      // Only a card with mana value 4 or more in the graveyard: nothing happens.
      const none = table(cards)
      none.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      castAndResolve(none, 'Shepherd of the Clouds', 'shepherd'); drain(none)
      expect(none.seats[0].handCards.length).toBe(0)
      // An opponent's graveyard is not a target.
      const theirs = table(cards)
      theirs.put(2, 'Grizzly Bears', 'bears', 'graveyardCards')
      castAndResolve(theirs, 'Shepherd of the Clouds', 'shepherd'); drain(theirs)
      expect(theirs.ids(theirs.seats[1].graveyardCards)).toEqual(['bears'])
    })

    it('Court Hussar puts one of the top three cards into hand, and is sacrificed unless white mana was spent', () => {
      const game = table(cards)
      const deckTop = game.ids(game.seats[0].mainDeck).slice(0, 3)
      castAndResolve(game, 'Court Hussar', 'hussar')
      inspect(game, ['bottom', 'hand', 'bottom'], [2, 1, 0])
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.ids(game.seats[0].mainDeck)).not.toContain(game.seats[0].handCards[0].id)
      expect(deckTop).toContain(game.seats[0].handCards[0].id)
      expect(game.seats[0].mainDeck.length).toBe(3)
      expect(game.onBattlefield(1, 'hussar')).toBeUndefined()
      const white = table(cards)
      white.seats[0].manaCounters = { white: 1, blue: 1, black: 0, red: 0, green: 0, colorless: 1 }
      castAndResolve(white, 'Court Hussar', 'hussar')
      inspect(white, ['hand', 'bottom', 'bottom'], [0, 2, 1])
      drain(white)
      expect(white.onBattlefield(1, 'hussar')).toBeTruthy()
      expect(white.seats[0].handCards.length).toBe(1)
    })

    it('Plaxmanta gives your creatures shroud until end of turn and is sacrificed unless green mana was spent', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears'); const giant = game.put(2, 'Hill Giant', 'giant')
      castAndResolve(game, 'Plaxmanta', 'plaxmanta'); drain(game)
      expect(game.view(bears).keywords ?? []).toContain('Shroud')
      expect(game.view(giant).keywords ?? []).not.toContain('Shroud')
      expect(game.onBattlefield(1, 'plaxmanta')).toBeUndefined()
      const green = table(cards)
      green.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 1, colorless: 0 }
      castAndResolve(green, 'Plaxmanta', 'plaxmanta'); drain(green)
      expect(green.onBattlefield(1, 'plaxmanta')).toBeTruthy()
    })

    it('Vesperlark returns a creature card with power 1 or less when it leaves the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Llanowar Elves', 'elves', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Vesperlark', 'lark')
      kill(game, 'lark'); drain(game)
      expect(game.onBattlefield(1, 'elves')).toBeTruthy()
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['bears', 'lark'])
      // With no creature card of power 1 or less in the graveyard nothing is returned.
      const none = table(cards)
      none.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); none.put(1, 'Vesperlark', 'lark')
      kill(none, 'lark'); drain(none)
      expect(none.onBattlefield(1, 'bears')).toBeUndefined()
    })

    it('Reveillark returns up to two creature cards with power 2 or less', () => {
      const game = table(cards)
      for (const [name, id] of [['Llanowar Elves', 'elves'], ['Grizzly Bears', 'bears'], ['Air Elemental', 'air'], ['Hill Giant', 'giant']] as const) game.put(1, name, id, 'graveyardCards')
      game.put(1, 'Reveillark', 'lark')
      kill(game, 'lark'); drain(game, ['elves,bears'])
      expect(game.ids(game.seats[0].battlefieldCards).sort()).toEqual(['bears', 'elves'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['air', 'giant', 'lark'])
    })

    it('Meadowboon puts a +1/+1 counter on each creature target player controls', () => {
      const game = table(cards)
      const mine = game.put(1, 'Grizzly Bears', 'mine'); const theirs = game.put(2, 'Hill Giant', 'theirs'); const theirs2 = game.put(2, 'Grizzly Bears', 'theirs2')
      game.put(1, 'Meadowboon', 'boon')
      kill(game, 'boon'); drain(game, ['2'])
      expect(game.view(mine).power).toBe(base('Grizzly Bears') + 0)
      expect(game.view(theirs).power).toBe(base('Hill Giant') + 1)
      expect(game.view(theirs2).power).toBe(base('Grizzly Bears') + 1)
    })

    it('Overgrowth Elemental counters another Elemental on entering, gains life for each creature that dies and grows for an Elemental', () => {
      const game = table(cards)
      const air = game.put(1, 'Air Elemental', 'air'); game.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(game, 'Overgrowth Elemental', 'overgrowth'); drain(game)
      expect(game.view(air).power).toBe(base('Air Elemental') + 1)
      const growth = game.onBattlefield(1, 'overgrowth')
      expect(game.view(growth).power).toBe(base('Overgrowth Elemental'))
      kill(game, 'bears'); drain(game)
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.view(growth).power).toBe(base('Overgrowth Elemental'))
      kill(game, 'air'); drain(game)
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.view(growth).power).toBe(base('Overgrowth Elemental') + 1)
      // Creatures an opponent controls don't count.
      game.put(2, 'Hill Giant', 'giant'); kill(game, 'giant'); drain(game)
      expect(game.seats[0].lifeTotal).toBe(22)
      // A token Elemental that dies counts as an Elemental as it last existed.
      const token = game.put(1, 'Air Elemental', 'token-air'); token.isToken = true
      kill(game, 'token-air'); drain(game)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.view(growth).power).toBe(base('Overgrowth Elemental') + 2)
    })

    it('Skeletal Vampire makes two Bats, sacrifices a Bat to make more or to regenerate', () => {
      const game = table(cards)
      castAndResolve(game, 'Skeletal Vampire', 'vampire'); drain(game)
      expect(names(game).filter((name: string) => name === 'Bat').length).toBe(2)
      const bats = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Bat').map((card: any) => card.id)
      const make = game.activate('vampire', { index: 0, costPayments: [{ cardIds: [bats[0]] }] })
      expect(make.ok, make.error).toBe(true); drain(game)
      expect(names(game).filter((name: string) => name === 'Bat').length).toBe(3)
      const regen = game.activate('vampire', { index: 1, costPayments: [{ cardIds: [bats[1]] }] })
      expect(regen.ok, regen.error).toBe(true); drain(game)
      expect(names(game).filter((name: string) => name === 'Bat').length).toBe(2)
      expect(game.onBattlefield(1, 'vampire').regenerationShield ?? game.onBattlefield(1, 'vampire').regenerationShields).toBeTruthy()
      // Without a Bat it can't be paid.
      const bare = table(cards)
      bare.put(1, 'Skeletal Vampire', 'vampire')
      expect(bare.activate('vampire', { index: 1 }).ok).toBe(false)
    })

    it('Entomber Exarch returns a creature card or makes an opponent discard a noncreature card of your choice', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      castAndResolve(game, 'Entomber Exarch', 'exarch'); drain(game, ['0', 'bears'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
      const discard = table(cards)
      for (const [name, id] of [['Hill Giant', 'giant'], ['Lightning Bolt', 'bolt'], ['Island', 'island']] as const) discard.put(2, name, id, 'handCards')
      castAndResolve(discard, 'Entomber Exarch', 'exarch')
      // Only the second mode has a legal target (no creature card in a graveyard), so no mode is asked.
      drain(discard, ['2', 'bolt'])
      expect(discard.ids(discard.seats[1].graveyardCards)).toEqual(['bolt'])
      expect(discard.ids(discard.seats[1].handCards).sort()).toEqual(['giant', 'island'])
    })

    it('Magus of the Bridge makes a Zombie for your nontoken creatures that die and exiles itself when an opponent\'s creature dies', () => {
      const game = table(cards)
      game.put(1, 'Magus of the Bridge', 'magus'); game.put(1, 'Grizzly Bears', 'bears')
      kill(game, 'bears'); drain(game)
      expect(names(game).filter((name: string) => name === 'Zombie').length).toBe(1)
      expect(game.onBattlefield(1, 'magus')).toBeTruthy()
      const zombie = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Zombie')
      kill(game, zombie.id); drain(game)
      expect(names(game).filter((name: string) => name === 'Zombie').length).toBe(0)
      game.put(2, 'Hill Giant', 'giant'); kill(game, 'giant'); drain(game)
      expect(game.onBattlefield(1, 'magus')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toEqual(['magus'])
    })

    it('Marauding Raptor makes creature spells cheaper and damages creatures that enter, growing for a Dinosaur', () => {
      const game = table(cards)
      game.put(1, 'Marauding Raptor', 'raptor')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
      const cast = game.cast(1, 'Grizzly Bears', 'bears')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(); drain(game)
      // The Bears entered, were dealt 2 damage and died.
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears')
      const raptor = game.onBattlefield(1, 'raptor')
      expect(game.view(raptor).power).toBe(base('Marauding Raptor'))
      const dino = game.put(1, 'Ancient Brontodon', 'dino')
      game.trigger([{ type: 'permanent-entered', cardId: 'dino', seatId: 1 }]); drain(game)
      expect(dino.damageMarked).toBe(2)
      expect(game.view(raptor).power).toBe(base('Marauding Raptor') + 2)
      // An opponent's creature entering is not damaged.
      const other = game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'permanent-entered', cardId: 'giant', seatId: 2 }]); drain(game)
      expect(other.damageMarked).toBe(0)
    })

    it('Eastfarthing Farmer makes a Food and pumps a creature you control for each Food you control', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Hill Giant', 'giant')
      const food = game.put(1, 'Sol Ring', 'food'); food.name = 'Food'; food.type_line = 'Token Artifact — Food'
      castAndResolve(game, 'Eastfarthing Farmer', 'farmer'); drain(game, ['bears'])
      expect(names(game).filter((name: string) => name === 'Food').length).toBe(2)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(base('Grizzly Bears') + 2)
      expect(game.view(game.onBattlefield(2, 'giant')).power).toBe(base('Hill Giant'))
      // The pump ends with the turn's effects, and an opponent's creature is not a legal target.
      expect(game.view(game.onBattlefield(1, 'farmer')).power).toBe(base('Eastfarthing Farmer'))
    })

    it('Diregraf Horde makes two decayed Zombies, then exiles up to two target cards from graveyards', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards'); game.put(2, 'Hill Giant', 'theirs', 'graveyardCards'); game.put(2, 'Island', 'island', 'graveyardCards')
      castAndResolve(game, 'Diregraf Horde', 'horde'); drain(game, ['mine,theirs'])
      const zombies = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')
      expect(zombies.length).toBe(2)
      expect(game.view(zombies[0]).keywords ?? []).toContain('Decayed')
      expect(game.ids(game.seats[0].exileCards).concat(game.ids(game.seats[1].exileCards)).sort()).toEqual(['mine', 'theirs'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['island'])
      // With every graveyard empty nothing is exiled and the Zombies still arrive.
      const empty = table(cards)
      castAndResolve(empty, 'Diregraf Horde', 'horde'); drain(empty)
      expect(empty.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie').length).toBe(2)
    })
  })
})

describe("c34b-authored-creatures-enter-die", () => {
  // C34B: authored creatures that trigger when they enter, played through the rules engine (combat triggers through a real step).
  const NAMES = ["Wick's Patrol", 'Kemba, Kha Enduring', 'Sokka and Suki', 'Flensing Raptor', 'Frost Fair Lure Fish', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Bonesplitter', 'Savannah Lions',
    'Kazandu Blademaster', 'Bilious Skulldweller', 'Serra Angel', 'Ancient Brontodon', 'Sol Ring', 'Reptilian Recruiter', 'Heirloom Auntie', 'Specter of Mortality', 'Krang, Master Mind', 'Ringwraiths']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = choice.decision?.type === 'chooseObjects'
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const named = (game: any, name: string, seat = 0) => game.seats[seat].battlefieldCards.filter((card: any) => card.name === name)
  const applyTurn = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) {
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, result.turnState)
    }
    return result
  }
  const pass = (game: any, seatId: number) => applyTurn(game, passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities))

  describe("C34B enter and combat triggers", () => {
    it("Wick's Patrol mills three, then gives a creature an opponent controls -X/-X for the greatest mana value in your graveyard", () => {
      const game = table(cards)
      game.seats[0].mainDeck = ['a', 'b', 'c', 'd'].map((id) => ({ ...structuredClone(cards.get('Serra Angel')), id: `angel-${id}`, ownerSeatId: 1 }))
      const dino = game.put(2, 'Ancient Brontodon', 'dino'); game.put(1, 'Hill Giant', 'mine')
      castAndResolve(game, "Wick's Patrol", 'patrol'); drain(game)
      expect(game.seats[0].graveyardCards.length).toBe(3)
      expect(game.view(dino).power).toBe(base('Ancient Brontodon') - 5)
      expect(game.view(game.onBattlefield(1, 'mine')).power).toBe(base('Hill Giant'))
      // An empty library mills nothing, so there is no "when you do".
      const empty = table(cards)
      empty.seats[0].mainDeck = []
      const other = empty.put(2, 'Ancient Brontodon', 'dino')
      castAndResolve(empty, "Wick's Patrol", 'patrol'); drain(empty)
      expect(empty.view(other).power).toBe(base('Ancient Brontodon'))
      // With no opposing creature the trigger has no target and does nothing.
      const alone = table(cards)
      alone.seats[0].mainDeck = ['a', 'b', 'c'].map((id) => ({ ...structuredClone(cards.get('Serra Angel')), id: `angel-${id}`, ownerSeatId: 1 }))
      alone.put(1, 'Hill Giant', 'mine')
      castAndResolve(alone, "Wick's Patrol", 'patrol'); drain(alone)
      expect(alone.view(alone.onBattlefield(1, 'mine')).power).toBe(base('Hill Giant'))
    })

    it('Kemba attaches up to one Equipment to a Cat that enters, gives equipped creatures +1/+1 and makes Cats', () => {
      const game = table(cards)
      game.put(1, 'Kemba, Kha Enduring', 'kemba')
      const sword = game.put(1, 'Bonesplitter', 'sword')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      castAndResolve(game, 'Savannah Lions', 'lions'); drain(game)
      const lions = game.onBattlefield(1, 'lions')
      expect(sword.attachedToCardId).toBe('lions')
      expect(game.view(lions).power).toBe(base('Savannah Lions') + 2 + 1)
      expect(game.view(lions).toughness).toBe(base('Savannah Lions', 'toughness') + 1)
      // A creature that isn't a Cat doesn't trigger it; an opponent's Cat doesn't either.
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
      game.put(2, 'Savannah Lions', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      // Kemba itself entering is a Cat entering.
      const own = table(cards)
      const sword2 = own.put(1, 'Bonesplitter', 'sword')
      own.seats[0].manaCounters = { white: 1, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      castAndResolve(own, 'Kemba, Kha Enduring', 'kemba'); drain(own)
      expect(sword2.attachedToCardId).toBe('kemba')
      // {3}{W}{W}: a 2/2 white Cat token.
      own.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      const made = own.activate('kemba', { index: 0 })
      expect(made.ok, made.error).toBe(true); drain(own)
      const cat = named(own, 'Cat')[0]
      expect(cat).toBeTruthy()
      // Up to one: with no Equipment the trigger still resolves and nothing is attached.
      const none = table(cards)
      none.put(1, 'Kemba, Kha Enduring', 'kemba')
      none.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      castAndResolve(none, 'Savannah Lions', 'lions'); drain(none)
      expect(none.onBattlefield(1, 'lions')).toBeTruthy()
    })

    it('Sokka and Suki attach Equipment to an Ally that enters and make an Ally token when an Equipment enters', () => {
      const game = table(cards)
      game.put(1, 'Sokka and Suki', 'sokka')
      const sword = game.put(1, 'Bonesplitter', 'sword')
      game.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      castAndResolve(game, 'Kazandu Blademaster', 'blademaster'); drain(game)
      expect(sword.attachedToCardId).toBe('blademaster')
      // An Equipment entering makes a 1/1 white Ally token.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      castAndResolve(game, 'Bonesplitter', 'second'); drain(game)
      expect(named(game, 'Ally').length).toBe(1)
      // A creature that isn't an Ally, or an opponent's Equipment, does nothing.
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1 }])
      game.put(2, 'Bonesplitter', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      expect(named(game, 'Ally').length).toBe(1)
    })

    it('Flensing Raptor gives another creature you control with toxic +1/+1 and flying until end of turn', () => {
      const game = table(cards)
      const toxic = game.put(1, 'Bilious Skulldweller', 'toxic'); game.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(game, 'Flensing Raptor', 'raptor'); drain(game)
      expect(game.view(toxic).power).toBe(base('Bilious Skulldweller') + 1)
      expect(game.view(toxic).keywords ?? []).toContain('Flying')
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(base('Grizzly Bears'))
      // The Raptor can't target itself, and an opponent's toxic creature isn't a target: no target, no effect.
      const alone = table(cards)
      const theirs = alone.put(2, 'Bilious Skulldweller', 'theirs')
      castAndResolve(alone, 'Flensing Raptor', 'raptor'); drain(alone)
      expect(alone.view(theirs).power).toBe(base('Bilious Skulldweller'))
      expect(alone.view(alone.onBattlefield(1, 'raptor')).power).toBe(base('Flensing Raptor'))
    })

    it("Frost Fair Lure Fish makes two Fish and two tapped Treasures; Fish have haste and can't be blocked by Humans", () => {
      const game = table(cards)
      castAndResolve(game, 'Frost Fair Lure Fish', 'lure'); drain(game)
      const fish = named(game, 'Fish')
      expect(fish.length).toBe(2)
      const treasures = named(game, 'Treasure')
      expect(treasures.length).toBe(2)
      expect(treasures.every((card: any) => card.rotation === 90)).toBe(true)
      expect(game.view(fish[0]).keywords ?? []).toContain('Haste')
      // A Human can't block a Fish, another creature can.
      const human = game.put(2, 'Kazandu Blademaster', 'human'); const bears = game.put(2, 'Grizzly Bears', 'bears')
      game.state.step = 'beginningOfCombat'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      applyTurn(game, { ok: true, turnState: next.turnState })
      game.state.attackers = []; game.state.blockers = []
      applyTurn(game, declareAttacker(game.seats, game.state, 1, fish[0].id, 2))
      pass(game, 1); pass(game, 2)
      expect(game.state.step).toBe('declareBlockers')
      const refused: any = declareBlocker(game.seats, game.state, 2, 'human', fish[0].id)
      expect(refused.ok).toBe(false)
      const allowed: any = declareBlocker(game.seats, game.state, 2, 'bears', fish[0].id)
      expect(allowed.ok, allowed.error).toBe(true)
      expect(human).toBeTruthy(); expect(bears).toBeTruthy()
      // An opponent's Fish doesn't get the bonus.
      const theirs = table(cards)
      const foe = theirs.put(2, 'Grizzly Bears', 'foe'); foe.type_line = 'Creature — Fish'
      theirs.put(1, 'Frost Fair Lure Fish', 'lure')
      expect(theirs.view(foe).keywords ?? []).not.toContain('Haste')
    })

    it('Reptilian Recruiter steals a creature with power 2 or less, or any creature when you control another Lizard', () => {
      const game = table(cards)
      const giant = game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      giant.rotation = 90
      castAndResolve(game, 'Reptilian Recruiter', 'recruiter'); drain(game, ['giant'])
      // The Giant has power 3 and you control no other Lizard: it stays with its owner.
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      const small = table(cards)
      const bears = small.put(2, 'Grizzly Bears', 'bears'); bears.rotation = 90
      castAndResolve(small, 'Reptilian Recruiter', 'recruiter'); drain(small, ['bears'])
      expect(small.onBattlefield(1, 'bears')).toBeTruthy()
      expect(small.onBattlefield(1, 'bears').rotation).toBe(0)
      expect(small.view(small.onBattlefield(1, 'bears')).keywords ?? []).toContain('Haste')
      // Another Lizard lifts the limit.
      const lizard = table(cards)
      const other = lizard.put(1, 'Grizzly Bears', 'lizard'); other.type_line = 'Creature — Lizard'
      lizard.put(2, 'Hill Giant', 'giant')
      castAndResolve(lizard, 'Reptilian Recruiter', 'recruiter'); drain(lizard, ['giant'])
      expect(lizard.onBattlefield(1, 'giant')).toBeTruthy()
      expect(lizard.view(lizard.onBattlefield(1, 'giant')).keywords ?? []).toContain('Haste')
    })

    it('Heirloom Auntie enters with two -1/-1 counters and surveils and loses one when another creature you control dies', () => {
      const game = table(cards)
      castAndResolve(game, 'Heirloom Auntie', 'auntie'); drain(game)
      const auntie = game.onBattlefield(1, 'auntie')
      expect(game.view(auntie).power).toBe(base('Heirloom Auntie') - 2)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      game.trigger([{ type: 'creature-died', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'bears'), {}, events)
      game.trigger(events)
      for (let guard = 0; guard < 10 && !game.seats[0].pendingInspection; guard += 1) game.resolve()
      expect(game.seats[0].pendingInspection).toBe('surveil')
      const done: any = resolveInspection(game.seats[0], ['graveyard'], [0])
      expect(done.ok, done.error).toBe(true); game.state.pendingInspectionSeatId = null
      drain(game)
      expect(game.view(auntie).power).toBe(base('Heirloom Auntie') - 1)
      expect(game.seats[0].graveyardCards.length).toBe(2)
    })

    it('Specter of Mortality exiles any number of creature cards from your graveyard for -X/-X on each other creature', () => {
      const game = table(cards)
      for (const [name, id] of [['Hill Giant', 'g1'], ['Grizzly Bears', 'g2'], ['Island', 'g3']] as const) game.put(1, name, id, 'graveyardCards')
      const dino = game.put(2, 'Ancient Brontodon', 'dino'); const mine = game.put(1, 'Ancient Brontodon', 'mine')
      castAndResolve(game, 'Specter of Mortality', 'specter'); drain(game, ['g1,g2'])
      expect(game.ids(game.seats[0].exileCards).sort()).toEqual(['g1', 'g2'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['g3'])
      expect(game.view(dino).power).toBe(base('Ancient Brontodon') - 2)
      expect(game.view(mine).power).toBe(base('Ancient Brontodon') - 2)
      expect(game.view(game.onBattlefield(1, 'specter')).power).toBe(base('Specter of Mortality'))
      // Choosing none exiles nothing and gives no -X/-X.
      const none = table(cards)
      none.put(1, 'Hill Giant', 'g1', 'graveyardCards')
      const big = none.put(2, 'Ancient Brontodon', 'dino')
      castAndResolve(none, 'Specter of Mortality', 'specter'); drain(none, [''])
      expect(none.ids(none.seats[0].graveyardCards)).toEqual(['g1'])
      expect(none.view(big).power).toBe(base('Ancient Brontodon'))
    })

    it('Krang draws up to four cards in hand when it enters, and gets +1/+0 for each other artifact you control', () => {
      const game = table(cards)
      game.put(1, 'Sol Ring', 'ring-a'); game.put(1, 'Sol Ring', 'ring-b')
      game.put(1, 'Grizzly Bears', 'hand-a', 'handCards')
      castAndResolve(game, 'Krang, Master Mind', 'krang'); drain(game)
      expect(game.seats[0].handCards.length).toBe(4)
      expect(game.view(game.onBattlefield(1, 'krang')).power).toBe(base('Krang, Master Mind') + 2)
      // Four or more cards in hand: nothing is drawn.
      const full = table(cards)
      for (const id of ['a', 'b', 'c', 'd']) full.put(1, 'Grizzly Bears', `hand-${id}`, 'handCards')
      castAndResolve(full, 'Krang, Master Mind', 'krang'); drain(full)
      expect(full.seats[0].handCards.length).toBe(4)
      expect(full.state.stack.length).toBe(0)
    })

    it('Ringwraiths shrinks a creature an opponent controls, costs its controller 3 life if it is legendary, and returns when the Ring tempts you', () => {
      const game = table(cards)
      game.put(2, 'Kemba, Kha Enduring', 'kemba'); game.put(1, 'Grizzly Bears', 'mine')
      castAndResolve(game, 'Ringwraiths', 'wraith'); drain(game, ['kemba'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
      const plain = table(cards)
      plain.put(2, 'Grizzly Bears', 'bears')
      castAndResolve(plain, 'Ringwraiths', 'wraith'); drain(plain)
      expect(plain.seats[1].lifeTotal).toBe(20)
      // From the graveyard, the Ring tempting you returns it to your hand; the Ring tempting an opponent doesn't.
      const grave = table(cards)
      grave.put(1, 'Ringwraiths', 'wraith', 'graveyardCards')
      const other: any[] = []
      temptPlayerWithRing(grave.state, 2, null, other); grave.trigger(other)
      expect(grave.state.stack.length).toBe(0)
      const events: any[] = []
      temptPlayerWithRing(grave.state, 1, null, events); grave.trigger(events); drain(grave)
      expect(grave.ids(grave.seats[0].handCards)).toEqual(['wraith'])
      expect(grave.seats[0].graveyardCards.length).toBe(0)
    })
  })
})

describe("c34d-authored-creatures-enter-die", () => {
  // C34D: authored creatures that trigger when they enter, die or at the end step, played through the rules engine.
  const NAMES = ['Glorious Protector', 'Skyfisher Spider', 'Obzedat, Ghost Council', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Sol Ring', 'Pacifism', 'Putrid Cyclops', 'Prowling Geistcatcher', 'Slithermuse', 'Lim-Dûl the Necromancer', 'Swamp', 'Skirk Drill Sergeant', 'Goblin Bully', 'Galazeth Prismari', 'Bonesplitter', 'Lightning Bolt', 'Heavenly Blademaster']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = choice.decision?.type === 'chooseObjects'
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  // Advances one real turn step from `step` (the triggers of the step it reaches go on the stack).
  const advance = (game: any, step: string) => {
    game.state.step = step; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }

  const fillHand = (game: any, seatId: number, count: number) => {
    for (let index = 0; index < count; index += 1) game.put(seatId, 'Island', `hand-${seatId}-${index}`, 'handCards')
  }

  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  describe('C34D enter, die and end step triggers', () => {
    it('Glorious Protector exiles any number of non-Angel creatures you control until it leaves the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'theirs')
      castAndResolve(game, 'Glorious Protector', 'protector'); drain(game, ['bears,giant'])
      expect(game.ids(game.seats[0].exileCards).sort()).toEqual(['bears', 'giant'])
      expect(game.onBattlefield(1, 'angel')).toBeTruthy()
      expect(game.onBattlefield(2, 'theirs')).toBeTruthy()
      // When it leaves the battlefield the creatures return.
      kill(game, 'protector'); drain(game)
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.seats[0].exileCards.length).toBe(0)
      // Choosing none exiles nothing.
      const none = table(cards)
      none.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(none, 'Glorious Protector', 'protector'); drain(none, [''])
      expect(none.onBattlefield(1, 'bears')).toBeTruthy()
      expect(none.seats[0].exileCards.length).toBe(0)
    })

    it('Skyfisher Spider destroys a nonland permanent when you sacrifice another creature, and gains life then exiles itself when it dies', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Island', 'island')
      castAndResolve(game, 'Skyfisher Spider', 'spider'); drain(game, ['bears', 'ring'])
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      expect(game.onBattlefield(2, 'island')).toBeTruthy()
      // Declining the sacrifice destroys nothing.
      const declined = table(cards)
      declined.put(1, 'Grizzly Bears', 'bears'); declined.put(2, 'Sol Ring', 'ring')
      castAndResolve(declined, 'Skyfisher Spider', 'spider'); drain(declined, [''])
      expect(declined.onBattlefield(1, 'bears')).toBeTruthy()
      expect(declined.onBattlefield(2, 'ring')).toBeTruthy()
      // Dying: 1 life per creature card in your graveyard (itself included), then it is exiled.
      const dies = table(cards)
      dies.put(1, 'Hill Giant', 'dead', 'graveyardCards'); dies.put(1, 'Pacifism', 'aura', 'graveyardCards')
      dies.put(1, 'Skyfisher Spider', 'spider')
      kill(dies, 'spider'); drain(dies, ['yes'])
      expect(dies.seats[0].lifeTotal).toBe(22)
      expect(dies.ids(dies.seats[0].exileCards)).toEqual(['spider'])
      const keep = table(cards)
      keep.put(1, 'Skyfisher Spider', 'spider')
      kill(keep, 'spider'); drain(keep, ['no'])
      expect(keep.seats[0].lifeTotal).toBe(20)
      expect(keep.ids(keep.seats[0].graveyardCards)).toEqual(['spider'])
    })

    it('Obzedat drains an opponent when it enters, and may exile itself at your end step to return with haste at your next upkeep', () => {
      const game = table(cards)
      castAndResolve(game, 'Obzedat, Ghost Council', 'obzedat'); drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(22)
      // Declining at the end step keeps it on the battlefield.
      advance(game, 'postcombatMain'); drain(game, ['no'])
      expect(game.onBattlefield(1, 'obzedat')).toBeTruthy()
      // Accepting exiles it; it comes back at the next upkeep with haste.
      advance(game, 'postcombatMain'); drain(game, ['yes'])
      expect(game.onBattlefield(1, 'obzedat')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toEqual(['obzedat'])
      advance(game, 'untap'); drain(game)
      const back = game.onBattlefield(1, 'obzedat')
      expect(back).toBeTruthy()
      expect(game.view(back).keywords ?? []).toContain('Haste')
      // An opponent's end step doesn't offer it.
      const other = table(cards)
      other.put(2, 'Obzedat, Ghost Council', 'theirs')
      other.state.activeSeatId = 2
      advance(other, 'postcombatMain')
      expect(other.state.pendingKeywordChoice).toBeFalsy()
    })

    it("Putrid Cyclops scries, reveals the top card and gets -X/-X for its mana value", () => {
      const game = table(cards)
      game.seats[0].mainDeck = [{ ...structuredClone(cards.get('Island')), id: 'deep', ownerSeatId: 1 },
        { ...structuredClone(cards.get('Serra Angel')), id: 'angel', ownerSeatId: 1 }]
      castAndResolve(game, 'Putrid Cyclops', 'cyclops')
      for (let guard = 0; guard < 10 && !game.seats[0].pendingInspection; guard += 1) game.resolve()
      expect(game.seats[0].pendingInspection).toBe('scry')
      // Keep the Angel on top: it is revealed and its mana value 5 shrinks the Cyclops.
      const done: any = resolveInspection(game.seats[0], ['top'], [0]); expect(done.ok, done.error).toBe(true)
      game.state.pendingInspectionSeatId = null
      drain(game)
      expect(game.onBattlefield(1, 'cyclops')).toBeUndefined()
      // Put the Angel on the bottom: the Island is revealed (mana value 0) and nothing changes.
      const bottom = table(cards)
      bottom.seats[0].mainDeck = [{ ...structuredClone(cards.get('Island')), id: 'deep', ownerSeatId: 1 },
        { ...structuredClone(cards.get('Serra Angel')), id: 'angel', ownerSeatId: 1 }]
      castAndResolve(bottom, 'Putrid Cyclops', 'cyclops')
      for (let guard = 0; guard < 10 && !bottom.seats[0].pendingInspection; guard += 1) bottom.resolve()
      const moved: any = resolveInspection(bottom.seats[0], ['bottom'], [0]); expect(moved.ok, moved.error).toBe(true)
      bottom.state.pendingInspectionSeatId = null
      drain(bottom)
      expect(bottom.view(bottom.onBattlefield(1, 'cyclops')).power).toBe(Number(cards.get('Putrid Cyclops').power))
    })

    it('Prowling Geistcatcher exiles a creature you sacrifice, grows for a token, and returns the exiled cards when it leaves', () => {
      const sacrifice = (game: any, id: string) => {
        const sacrificed: any = sacrificePermanentForRules(game.seats, game.state, id)
        game.trigger([sacrificed.event])
      }
      const game = table(cards)
      game.put(1, 'Prowling Geistcatcher', 'catcher'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      const token = game.put(1, 'Grizzly Bears', 'token'); token.isToken = true
      sacrifice(game, 'bears'); drain(game)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['bears'])
      expect(game.onBattlefield(1, 'catcher').plusOneCounters ?? 0).toBe(0)
      sacrifice(game, 'token'); drain(game)
      expect(game.onBattlefield(1, 'catcher').plusOneCounters).toBe(1)
      // A creature that dies without being sacrificed, or an opponent's sacrifice, does nothing.
      game.put(2, 'Hill Giant', 'theirs'); sacrifice(game, 'theirs')
      expect(game.state.stack.length).toBe(0)
      kill(game, 'giant'); drain(game)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['bears'])
      // When it leaves the battlefield the exiled card returns under your control.
      kill(game, 'catcher'); drain(game)
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.seats[0].exileCards.length).toBe(0)
    })

    it('Slithermuse draws cards equal to the difference when the chosen opponent has more cards in hand than you', () => {
      const game = table(cards)
      game.put(1, 'Slithermuse', 'muse'); fillHand(game, 1, 1); fillHand(game, 2, 4)
      kill(game, 'muse'); drain(game, ['2'])
      expect(game.seats[0].handCards.length).toBe(4)
      // Equal or fewer cards in the opponent's hand: nothing is drawn.
      const level = table(cards)
      level.put(1, 'Slithermuse', 'muse'); fillHand(level, 1, 3); fillHand(level, 2, 3)
      kill(level, 'muse'); drain(level, ['2'])
      expect(level.seats[0].handCards.length).toBe(3)
      const fewer = table(cards)
      fewer.put(1, 'Slithermuse', 'muse'); fillHand(fewer, 1, 3); fillHand(fewer, 2, 1)
      kill(fewer, 'muse'); drain(fewer, ['2'])
      expect(fewer.seats[0].handCards.length).toBe(3)
    })

    it("Lim-Dûl returns an opponent's dead creature under your control as a Zombie if you pay, and regenerates a Zombie", async () => {
      const game = table(cards)
      game.put(1, 'Lim-Dûl the Necromancer', 'limdul'); game.put(2, 'Hill Giant', 'giant')
      kill(game, 'giant'); drain(game, ['pay'])
      const returned = game.onBattlefield(1, 'giant')
      expect(returned).toBeTruthy()
      expect(game.view(returned).typeLine ?? returned.type_line).toMatch(/Zombie/)
      // {1}{B}: regenerate target Zombie (the returned Giant); a non-Zombie isn't a legal target.
      const regen = game.activate('limdul', { targetCardId: 'giant' })
      expect(regen.ok, regen.error).toBe(true); drain(game)
      expect(returned.regenerationShield ?? returned.regenerationShields).toBeTruthy()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('limdul', { targetCardId: 'bears' }).ok).toBe(false)
      // Declining leaves the card in the graveyard; your own creature dying does not trigger it.
      const declined = table(cards)
      declined.put(1, 'Lim-Dûl the Necromancer', 'limdul'); declined.put(2, 'Hill Giant', 'giant')
      kill(declined, 'giant'); drain(declined, ['decline'])
      expect(declined.ids(declined.seats[1].graveyardCards)).toEqual(['giant'])
      declined.put(1, 'Grizzly Bears', 'bears'); kill(declined, 'bears')
      expect(declined.state.stack.length).toBe(0)
      // Without the mana the payment can't be made.
      const broke = table(cards)
      broke.put(1, 'Lim-Dûl the Necromancer', 'limdul'); broke.put(2, 'Hill Giant', 'giant')
      broke.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      kill(broke, 'giant'); broke.resolve()
      expect(broke.state.pendingKeywordChoice.decision.canPay).toBe(false)
      const refused: any = broke.state.pendingKeywordChoice && (await import('../server/rules-engine.mjs')).resolvePendingKeywordChoice(broke.seats, broke.state, 1, { value: 'pay' })
      expect(refused.ok).toBe(false)
      drain(broke, ['decline'])
      expect(broke.onBattlefield(1, 'giant')).toBeUndefined()
    })

    it('Skirk Drill Sergeant reveals the top card when a Goblin dies and puts a Goblin permanent onto the battlefield, any other card into the graveyard', () => {
      const top = (game: any, name: string) => { game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id: 'top', ownerSeatId: 1 }) }
      const game = table(cards)
      game.put(1, 'Skirk Drill Sergeant', 'sergeant'); game.put(2, 'Goblin Bully', 'bully'); top(game, 'Goblin Bully')
      // Another Goblin dies, whoever controls it: pay {2}{R}.
      kill(game, 'bully'); drain(game, ['pay'])
      expect(game.onBattlefield(1, 'top')).toBeTruthy()
      const other = table(cards)
      other.put(1, 'Skirk Drill Sergeant', 'sergeant'); other.put(2, 'Goblin Bully', 'bully'); top(other, 'Island')
      kill(other, 'bully'); drain(other, ['pay'])
      expect(other.ids(other.seats[0].graveyardCards)).toEqual(['top'])
      expect(other.onBattlefield(1, 'top')).toBeUndefined()
      // Declining reveals nothing; a non-Goblin dying doesn't trigger it; the Sergeant dying itself does.
      const declined = table(cards)
      declined.put(1, 'Skirk Drill Sergeant', 'sergeant'); top(declined, 'Goblin Bully'); declined.put(2, 'Hill Giant', 'giant')
      kill(declined, 'giant')
      expect(declined.state.stack.length).toBe(0)
      kill(declined, 'sergeant'); drain(declined, ['decline'])
      expect(declined.onBattlefield(1, 'top')).toBeUndefined()
      expect(declined.seats[0].mainDeck.some((card: any) => card.id === 'top')).toBe(true)
      const own = table(cards)
      own.put(1, 'Skirk Drill Sergeant', 'sergeant'); top(own, 'Goblin Bully')
      kill(own, 'sergeant'); drain(own, ['pay'])
      expect(own.onBattlefield(1, 'top')).toBeTruthy()
    })

    it('Galazeth Prismari makes a Treasure and gives your artifacts a mana ability only for instant and sorcery spells', () => {
      const game = table(cards)
      castAndResolve(game, 'Galazeth Prismari', 'galazeth'); drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(1)
      const sword = game.put(1, 'Bonesplitter', 'sword'); const theirs = game.put(2, 'Bonesplitter', 'theirs')
      game.view(sword)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const tapped: any = game.activate('sword', { color: 'red' })
      expect(tapped.ok, tapped.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(sword.rotation).toBe(90)
      // The mana is only for instant or sorcery spells: a creature spell can't use it, a Lightning Bolt can.
      const creature = game.cast(1, 'Grizzly Bears', 'bears')
      expect(creature.ok).toBe(false)
      const bolt = game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(bolt.ok, bolt.error).toBe(true)
      // An opponent's artifact has no such ability.
      game.state.prioritySeatId = 2
      const foreign: any = activateManaAbility(game.seats, game.state, 2, 'theirs')
      expect(foreign.ok).toBe(false)
      expect(theirs.rotation).toBe(0)
    })

    it('Heavenly Blademaster attaches any number of Auras and Equipment to itself, and other creatures get +1/+1 for each one attached to it', () => {
      const game = table(cards)
      const sword = game.put(1, 'Bonesplitter', 'sword'); const aura = game.put(1, 'Pacifism', 'aura')
      const bears = game.put(1, 'Grizzly Bears', 'bears'); const giant = game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Bonesplitter', 'theirs')
      expect(game.view(bears).power).toBe(base('Grizzly Bears'))
      castAndResolve(game, 'Heavenly Blademaster', 'blademaster'); drain(game, ['sword,aura'])
      expect(sword.attachedToCardId).toBe('blademaster')
      expect(aura.attachedToCardId).toBe('blademaster')
      // Two attachments: other creatures you control get +2/+2, the Blademaster itself and an opponent's creature don't.
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 2)
      expect(game.view(bears).toughness).toBe(base('Grizzly Bears', 'toughness') + 2)
      expect(game.view(giant).power).toBe(base('Hill Giant'))
      const blademaster = game.onBattlefield(1, 'blademaster')
      expect(game.view(blademaster).power).toBe(base('Heavenly Blademaster') + 2)
      // Choosing none attaches nothing.
      const none = table(cards)
      const loose = none.put(1, 'Bonesplitter', 'sword'); const friend = none.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(none, 'Heavenly Blademaster', 'blademaster'); drain(none, [''])
      expect(loose.attachedToCardId ?? null).toBeNull()
      expect(none.view(friend).power).toBe(base('Grizzly Bears'))
    })
  })
})
