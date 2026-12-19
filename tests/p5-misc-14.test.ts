// Consolidated test suite (7 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { describeCostPart } from '../server/engine/cost-labels.mjs'
import { costPartError } from '../server/engine/costs.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { resolvePendingKeywordChoice as __imp_1_resolvePendingKeywordChoice, activateLandAbility as __imp_3_activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice as __imp_0_resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility as __imp_2_activateLandAbility } from '../server/rules-stack.mjs'
import { authoredByNames } from './support/authored-lookup'
import { table as c3Table, table } from './support/c3-table'
import { nextStep } from './support/combat-table'
import { attack, block, dealCombatDamage, drain, finishBlocks, toBlockers } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("cn1a-counters-you-put", () => {
  // CN1A: "whenever you put one or more counters on ..." (trigger family youPutCounters):
  // who put the counters, entering with counters, one trigger for one putting, "that many".
  const NAMES = ['Mikey & Leo, Chaos & Order', 'Nest of Scarabs', 'Terrasymbiosis', 'Knight of Wundagore', 'Invisible Woman, Sue Storm',
    'Stocking the Pantry', 'Exemplar of Light', 'Generous Patron', 'Obelisk Spider', 'Casey Jones, Back Alley Brute',
    'Hapatra, Vizier of Poisons', 'Earth Kingdom General', 'Kros, Defense Contractor', 'The Great Goblin', 'Ant-Man, Colony Commander',
    'Defiant Greatmaw',
    'Battlegrowth', 'Essence Infusion', 'Scar', 'Darkness Descends', 'Travel Preparations', 'Steady Progress', 'Adaptive Shimmerer',
    "Angel's Mercy", 'Shock', 'Grizzly Bears', 'Hill Giant', 'Raging Goblin', 'Agent of Atlas', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const cast = (game: any, seat: number, name: string, id: string, targets: any = {}, answers: string[] = [], choices?: any) => {
    const result = game.cast(seat, name, id, targets, choices)
    expect(result.ok, result.error).toBe(true)
    drain(game, answers)
  }
  // As drain, and the triggers of an answered choice's events are queued (as the server does).
  const settle = (game: any, answers: string[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
      game.trigger(game.answer(choice.chooserSeatId, { value: queue.shift() ?? options[0] ?? 'yes' }).events ?? [])
    }
  }
  const hand = (game: any, seat = 1) => game.seats[seat - 1].handCards.length

  describe('the counters-you-put trigger (engine piece)', () => {
    it('triggers for the player who put the counters, not for the permanent\'s controller, once each turn when Oracle says so', () => {
      const game = table(cards)
      game.put(1, 'Mikey & Leo, Chaos & Order', 'mikey')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      // A creature you don't control: no.
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'giant' })
      expect(hand(game)).toBe(0)
      // An opponent puts a counter on your creature: you didn't put it.
      cast(game, 2, 'Battlegrowth', 'g1', { targetCardId: 'bears' })
      expect(hand(game)).toBe(0)
      cast(game, 1, 'Battlegrowth', 'g2', { targetCardId: 'bears' })
      expect(hand(game)).toBe(1)
      // "This ability triggers only once each turn."
      cast(game, 1, 'Battlegrowth', 'g3', { targetCardId: 'bears' })
      expect(hand(game)).toBe(1)
      expect(game.state.stack.length).toBe(0)
      // The next turn it triggers again.
      game.state.turnNumber += 1
      cast(game, 1, 'Battlegrowth', 'g4', { targetCardId: 'bears' })
      expect(hand(game)).toBe(2)
    })

    it('counts a creature that enters with counters as you putting them (122.6), with that many', () => {
      const game = table(cards)
      game.put(1, 'Casey Jones, Back Alley Brute', 'casey')
      cast(game, 1, 'Adaptive Shimmerer', 'shimmerer')
      expect(game.onBattlefield(1, 'shimmerer').plusOneCounters).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(17)
      // Entering under an opponent's control: they put the counters.
      cast(game, 2, 'Adaptive Shimmerer', 'theirs')
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('triggers once for each creature counters are put on at once, each with its own amount', () => {
      const game = table(cards)
      game.put(1, 'Nest of Scarabs', 'nest')
      game.put(1, 'Hill Giant', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      cast(game, 1, 'Darkness Descends', 'descends')
      // Two -1/-1 counters on each of two creatures: two triggers, two Insects each.
      expect(named(game, 1, 'Insect').length).toBe(4)
      expect(named(game, 1, 'Insect').every((card: any) => card.ownerSeatId === 1 || card.ownerSeatId === undefined)).toBe(true)
    })

    it('a proliferate that adds two kinds of counters to one creature is one putting', () => {
      const game = table(cards)
      game.put(1, 'Generous Patron', 'patron')
      const giant = game.put(2, 'Hill Giant', 'giant')
      giant.plusOneCounters = 1
      giant.showPlusOneCounters = true
      giant.shieldCounters = 1
      const result = game.cast(1, 'Steady Progress', 'progress')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      // The server queues the triggers of the answered choice's events.
      game.trigger(game.answer(1, { values: ['giant'] }).events)
      // Steady Progress draws a card; the Patron one more, once for the putting.
      drain(game)
      expect(game.onBattlefield(2, 'giant').plusOneCounters).toBe(2)
      expect(hand(game)).toBe(2)
    })
  })

  describe('Nest of Scarabs', () => {
    it('creates that many Insects for -1/-1 counters you put, none for +1/+1 counters or an opponent\'s -1/-1 counters', () => {
      const game = table(cards)
      game.put(1, 'Nest of Scarabs', 'nest')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Battlegrowth', 'growth', { targetCardId: 'giant' })
      expect(named(game, 1, 'Insect').length).toBe(0)
      cast(game, 2, 'Scar', 'their-scar', { targetCardId: 'giant' }, [], { hybridManaPayments: ['black'] })
      expect(named(game, 1, 'Insect').length).toBe(0)
      cast(game, 1, 'Scar', 'scar', { targetCardId: 'giant' }, [], { hybridManaPayments: ['black'] })
      expect(named(game, 1, 'Insect').length).toBe(1)
      expect(game.view(named(game, 1, 'Insect')[0])).toMatchObject({ power: 1, toughness: 1 })
    })
  })

  describe('Terrasymbiosis', () => {
    it('may draw that many cards, only once each turn, and asks', () => {
      const game = table(cards)
      game.put(1, 'Terrasymbiosis', 'terra')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Essence Infusion', 'e0', { targetCardId: 'giant' })
      expect(hand(game)).toBe(0)
      // Declined: it may be done later this turn.
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'bears' }, ['no'])
      expect(hand(game)).toBe(0)
      cast(game, 1, 'Essence Infusion', 'e1', { targetCardId: 'bears' }, ['yes'])
      expect(hand(game)).toBe(2)
      cast(game, 1, 'Battlegrowth', 'g1', { targetCardId: 'bears' }, ['yes'])
      expect(hand(game)).toBe(2)
    })
  })

  describe('Knight of Wundagore', () => {
    it('gets a +1/+1 counter when you put one on another creature, once each turn, not for its own counter', () => {
      const game = table(cards)
      game.put(1, 'Knight of Wundagore', 'knight')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'knight' })
      expect(game.onBattlefield(1, 'knight').plusOneCounters).toBe(1)
      cast(game, 1, 'Battlegrowth', 'g1', { targetCardId: 'giant' })
      expect(game.onBattlefield(1, 'knight').plusOneCounters).toBe(2)
      cast(game, 1, 'Battlegrowth', 'g2', { targetCardId: 'giant' })
      expect(game.onBattlefield(1, 'knight').plusOneCounters).toBe(2)
    })
  })

  describe('Invisible Woman, Sue Storm', () => {
    it('may create one Wall for +1/+1 counters put on two other Heroes at once, none for a non-Hero', () => {
      const game = table(cards)
      game.put(1, 'Invisible Woman, Sue Storm', 'sue')
      game.put(1, 'Agent of Atlas', 'cap1')
      game.put(1, 'Agent of Atlas', 'cap2')
      game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'bears' })
      expect(named(game, 1, 'Wall').length).toBe(0)
      cast(game, 1, 'Battlegrowth', 'g1', { targetCardId: 'sue' })
      expect(named(game, 1, 'Wall').length).toBe(0)
      cast(game, 1, 'Travel Preparations', 'prep', { targetCardIds: ['cap1', 'cap2'] }, ['yes'])
      expect(named(game, 1, 'Wall').length).toBe(1)
      expect(game.view(named(game, 1, 'Wall')[0])).toMatchObject({ power: 0, toughness: 4 })
      expect(game.view(named(game, 1, 'Wall')[0]).keywords).toContain('Defender')
      cast(game, 1, 'Battlegrowth', 'g2', { targetCardId: 'cap1' }, ['no'])
      expect(named(game, 1, 'Wall').length).toBe(1)
    })
  })

  describe('Stocking the Pantry', () => {
    it('gets a supply counter for +1/+1 counters on your creature, and draws by removing one; not without a counter', () => {
      const game = table(cards)
      game.put(1, 'Stocking the Pantry', 'pantry')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('pantry').ok).toBe(false)
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'giant' })
      cast(game, 1, 'Essence Infusion', 'e0', { targetCardId: 'bears' })
      expect(getCounterAmount(game.onBattlefield(1, 'pantry'), 'supply')).toBe(1)
      const activated = game.activate('pantry')
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(hand(game)).toBe(1)
      expect(game.activate('pantry').ok).toBe(false)
    })
  })

  describe('Exemplar of Light', () => {
    it('grows when you gain life and draws once each turn for counters put on it, not for another creature', () => {
      const game = table(cards)
      game.put(1, 'Exemplar of Light', 'exemplar')
      game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'bears' })
      expect(hand(game)).toBe(0)
      cast(game, 1, "Angel's Mercy", 'mercy')
      expect(game.onBattlefield(1, 'exemplar').plusOneCounters).toBe(1)
      expect(hand(game)).toBe(1)
      cast(game, 1, 'Battlegrowth', 'g1', { targetCardId: 'exemplar' })
      expect(game.onBattlefield(1, 'exemplar').plusOneCounters).toBe(2)
      expect(hand(game)).toBe(1)
    })
  })

  describe('Generous Patron', () => {
    it('supports two other creatures as it enters and draws when you put counters on a creature you don\'t control', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Generous Patron', 'patron', {}, ['bears,giant'])
      expect(game.onBattlefield(1, 'bears').plusOneCounters).toBe(1)
      expect(game.onBattlefield(2, 'giant').plusOneCounters).toBe(1)
      expect(game.onBattlefield(1, 'patron').plusOneCounters ?? 0).toBe(0)
      expect(hand(game)).toBe(1)
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'bears' })
      expect(hand(game)).toBe(1)
    })
  })

  describe('Obelisk Spider', () => {
    it('drains each opponent for -1/-1 counters you put, and its combat damage to a creature puts one', () => {
      const game = table(cards)
      game.put(1, 'Obelisk Spider', 'spider')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'giant' })
      expect(game.seats[1].lifeTotal).toBe(20)
      cast(game, 1, 'Scar', 'scar', { targetCardId: 'giant' }, [], { hybridManaPayments: ['black'] })
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
    })
    it('puts a -1/-1 counter on a creature it deals combat damage to', () => {
      const game = table(cards)
      game.put(1, 'Obelisk Spider', 'spider')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'spider')
      drain(game)
      toBlockers(game)
      block(game, 'giant', 'spider')
      finishBlocks(game)
      dealCombatDamage(game)
      settle(game)
      expect(getCounterAmount(game.onBattlefield(2, 'giant'), '-1/-1')).toBe(1)
      // Its own counter: the drain trigger too.
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })

  describe('Casey Jones, Back Alley Brute', () => {
    it('puts a counter on an attacking creature as it attacks, and deals that much damage to target opponent', () => {
      const game = table(cards)
      game.put(1, 'Casey Jones, Back Alley Brute', 'casey')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'giant' })
      expect(game.seats[1].lifeTotal).toBe(20)
      cast(game, 1, 'Essence Infusion', 'e0', { targetCardId: 'casey' })
      expect(game.seats[1].lifeTotal).toBe(18)
      attack(game, 'casey')
      drain(game, ['casey'])
      expect(game.onBattlefield(1, 'casey').plusOneCounters).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('Hapatra, Vizier of Poisons', () => {
    it('may put a -1/-1 counter on target creature after combat damage, and makes a Snake for -1/-1 counters you put', () => {
      const game = table(cards)
      game.put(1, 'Hapatra, Vizier of Poisons', 'hapatra')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'bears' })
      expect(named(game, 1, 'Snake').length).toBe(0)
      attack(game, 'hapatra')
      drain(game)
      dealCombatDamage(game)
      settle(game, ['giant', 'yes'])
      expect(getCounterAmount(game.onBattlefield(2, 'giant'), '-1/-1')).toBe(1)
      expect(named(game, 1, 'Snake').length).toBe(1)
      expect(game.view(named(game, 1, 'Snake')[0]).keywords).toContain('Deathtouch')
    })
  })

  describe('Earth Kingdom General', () => {
    it('may gain that much life for +1/+1 counters you put on any creature, once each turn', () => {
      const game = table(cards)
      game.put(1, 'Forest', 'forest')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Earth Kingdom General', 'general', {}, ['forest', 'yes'])
      expect(game.onBattlefield(1, 'forest').plusOneCounters).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(22)
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'giant' }, ['yes'])
      expect(game.seats[0].lifeTotal).toBe(22)
      cast(game, 2, 'Battlegrowth', 'g1', { targetCardId: 'general' }, ['yes'])
      expect(game.seats[0].lifeTotal).toBe(22)
    })
  })

  describe('Kros, Defense Contractor', () => {
    it('taps, goads and grants trample to a creature you don\'t control when you put counters on it, not to your own', () => {
      const game = table(cards)
      game.put(1, 'Kros, Defense Contractor', 'kros')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'bears' })
      expect(game.onBattlefield(1, 'bears').rotation).toBe(0)
      cast(game, 1, 'Battlegrowth', 'g1', { targetCardId: 'giant' })
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
      expect(game.view(game.onBattlefield(2, 'giant')).keywords).toContain('Trample')
    })
    it('puts a shield counter on target creature an opponent controls at the beginning of your upkeep, not an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Kros, Defense Contractor', 'kros')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      nextStep(game, 'untap', 2)
      settle(game)
      expect(getCounterAmount(game.onBattlefield(2, 'giant'), 'shield')).toBe(0)
      nextStep(game, 'untap', 1)
      settle(game, ['giant'])
      expect(getCounterAmount(game.onBattlefield(2, 'giant'), 'shield')).toBe(1)
      expect(getCounterAmount(game.onBattlefield(1, 'bears'), 'shield')).toBe(0)
      // Putting it is putting a counter on a creature you don't control.
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
    })
  })

  describe('The Great Goblin', () => {
    it('deals 2 damage to target opponent for counters put on a Goblin you control, and exiles the top card when another Goblin dies', () => {
      const game = table(cards)
      game.put(1, 'The Great Goblin', 'great')
      game.put(1, 'Raging Goblin', 'raging')
      game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'bears' })
      expect(game.seats[1].lifeTotal).toBe(20)
      cast(game, 1, 'Battlegrowth', 'g1', { targetCardId: 'raging' })
      expect(game.seats[1].lifeTotal).toBe(18)
      const library = game.seats[0].mainDeck.length
      cast(game, 2, 'Shock', 'shock', { targetCardId: 'raging' })
      expect(game.seats[0].mainDeck.length).toBe(library - 1)
      expect(game.seats[0].exileCards.length).toBe(1)
    })
  })

  describe('Ant-Man, Colony Commander', () => {
    it('may pay {1} as it attacks to put a counter on target creature, and creates an Insect once each turn', () => {
      const game = table(cards)
      game.put(1, 'Ant-Man, Colony Commander', 'ant')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'ant')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      drain(game, ['pay', 'bears'])
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.onBattlefield(1, 'bears').plusOneCounters).toBe(1)
      expect(named(game, 1, 'Insect').length).toBe(1)
    })
    it('puts no counter when you decline to pay', () => {
      const game = table(cards)
      game.put(1, 'Ant-Man, Colony Commander', 'ant')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'ant')
      drain(game, ['decline'])
      expect(game.onBattlefield(1, 'bears').plusOneCounters ?? 0).toBe(0)
      expect(named(game, 1, 'Insect').length).toBe(0)
    })
  })

  describe('Defiant Greatmaw', () => {
    it('puts two -1/-1 counters on itself as it enters and then removes one from another target creature you control', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.minusOneCounters = 1
      cast(game, 1, 'Defiant Greatmaw', 'maw', {}, ['maw', 'bears'])
      expect(game.onBattlefield(1, 'maw').minusOneCounters).toBe(2)
      expect(game.onBattlefield(1, 'bears').minusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("cn1b-counters-you-put-kinds", () => {
  // CN1B: the kinds of counters a putting put ("the same number and kind", "one of each of those kinds"),
  // an X-cost creature that enters with X counters.
  const NAMES = ['Captain Marvel, Apex Avenger', 'Omarthis, Ghostfire Initiate',
    'Battlegrowth', 'Essence Infusion', 'Steady Progress', 'Adaptive Shimmerer', 'Murder',
    'Captain Mar-Vell, Space-Born', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const cast = (game: any, seat: number, name: string, id: string, targets: any = {}, answers: string[] = [], choices?: any) => {
    const result = game.cast(seat, name, id, targets, choices)
    expect(result.ok, result.error).toBe(true)
    settle(game, answers)
  }
  // Resolves the stack; the triggers of an answered choice's events are queued (as the server does).
  const settle = (game: any, answers: string[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
      const wanted = queue.shift()
      game.trigger(game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') }
        : { value: wanted ?? options[0] ?? 'yes' }).events ?? [])
    }
  }
  const counters = (game: any, seat: number, id: string, kind: string) => getCounterAmount(game.onBattlefield(seat, id), kind)

  describe('Captain Marvel, Apex Avenger', () => {
    it('may put the same number of +1/+1 counters on herself, and not for a Kree or an opponent\'s putting', () => {
      const game = table(cards)
      game.put(1, 'Captain Marvel, Apex Avenger', 'marvel')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Captain Mar-Vell, Space-Born', 'kree')
      cast(game, 1, 'Essence Infusion', 'e0', { targetCardId: 'bears' }, ['yes'])
      expect(counters(game, 1, 'marvel', '+1/+1')).toBe(2)
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'bears' }, ['no'])
      expect(counters(game, 1, 'marvel', '+1/+1')).toBe(2)
      cast(game, 1, 'Battlegrowth', 'g1', { targetCardId: 'kree' })
      expect(game.state.stack.length).toBe(0)
      expect(counters(game, 1, 'marvel', '+1/+1')).toBe(2)
      cast(game, 2, 'Battlegrowth', 'g2', { targetCardId: 'bears' })
      expect(counters(game, 1, 'marvel', '+1/+1')).toBe(2)
      // Counters on herself: "another creature".
      cast(game, 1, 'Battlegrowth', 'g3', { targetCardId: 'marvel' })
      expect(counters(game, 1, 'marvel', '+1/+1')).toBe(3)
    })
    it('copies each kind of a proliferate onto herself', () => {
      const game = table(cards)
      game.put(1, 'Captain Marvel, Apex Avenger', 'marvel')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.plusOneCounters = 1
      bears.shieldCounters = 1
      expect(game.cast(1, 'Steady Progress', 'progress').ok).toBe(true)
      game.resolve()
      game.trigger(game.answer(1, { values: ['bears'] }).events)
      settle(game, ['yes'])
      expect(counters(game, 1, 'marvel', '+1/+1')).toBe(1)
      expect(counters(game, 1, 'marvel', 'shield')).toBe(1)
    })
  })

  describe('Omarthis, Ghostfire Initiate', () => {
    it('enters with X counters, may grow for another colorless creature, and manifests one card per counter when it dies', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      cast(game, 1, 'Omarthis, Ghostfire Initiate', 'omarthis', {}, [], { xValue: 2 })
      expect(counters(game, 1, 'omarthis', '+1/+1')).toBe(2)
      cast(game, 1, 'Battlegrowth', 'g0', { targetCardId: 'bears' })
      expect(counters(game, 1, 'omarthis', '+1/+1')).toBe(2)
      cast(game, 1, 'Adaptive Shimmerer', 'shimmerer', {}, ['yes'])
      expect(counters(game, 1, 'omarthis', '+1/+1')).toBe(3)
      const library = game.seats[0].mainDeck.length
      cast(game, 2, 'Murder', 'murder', { targetCardId: 'omarthis' })
      expect(game.seats[0].mainDeck.length).toBe(library - 3)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isManifestedFaceDown).length).toBe(3)
    })
  })
})

describe("cs2-chosen-source-shields", () => {
  const resolvePendingKeywordChoice = __imp_0_resolvePendingKeywordChoice
  const activateLandAbility = __imp_2_activateLandAbility
  // CS2: shields from a source of your choice that do more than prevent: "prevent
  // that damage. You gain life equal to the damage prevented this way" (Reverse
  // Damage), "that damage is dealt to this creature instead" (Beacon of Destiny,
  // Oracle's Attendants) and "... to that source's controller instead" (Reflect Damage).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Reverse Damage', 'Reflect Damage', 'Beacon of Destiny', 'Oracle\'s Attendants',
      'Lightning Bolt', 'Grizzly Bears'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const permanent = (name: string, id: string, seat: number) => {
      const card = copy(name, id, seat)
      seats[seat - 1].battlefieldCards.push(card)
      return card
    }
    const cast = (name: string, id: string, seat: number, target: Record<string, unknown> = {}) => {
      const spell = copy(name, id, seat)
      seats[seat - 1].handCards.push(spell)
      state.prioritySeatId = seat
      const response: any = castSpell(seats, state, seat, spell.id, getCardSpellDefinition(spell), target, getBattlefieldTriggeredAbilities)
      expect(response.ok, response.error).toBe(true)
    }
    // Resolve the top object, choosing `choose` as the source.
    const resolve = (choose?: string) => {
      let result: any = resolveTopOfStack(seats, state)
      while (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision ?? state.pendingKeywordChoice
        result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { value: choose ?? decision.options[0].value })
        expect(result.ok, result.error).toBe(true)
      }
      expect(result.ok, result.error).toBe(true)
    }
    const activate = (cardId: string, targets: Record<string, unknown> = {}) => {
      state.prioritySeatId = 1
      const response: any = activateLandAbility(seats, state, 1, cardId, 0, targets.targetCardId as string)
      expect(response.ok, response.error).toBe(true)
    }
    const onBattlefield = (seat: number) => seats[seat - 1].battlefieldCards.map((card: any) => card.id)
    return { seats, state, permanent, cast, resolve, activate, onBattlefield }
  }

  describe('shields from a source of your choice (CS2)', () => {
    it('prevents the next damage from the chosen source and gains that much life, once (Reverse Damage)', () => {
      const game = table()
      game.cast('Lightning Bolt', 'bolt-1', 2, { targetSeatId: 1 })
      game.cast('Reverse Damage', 'reverse', 1)
      game.resolve('bolt-1')
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(23)
      // The shield is used up.
      game.cast('Lightning Bolt', 'bolt-2', 2, { targetSeatId: 1 })
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('deals the damage to that source\'s controller instead (Reflect Damage)', () => {
      const game = table()
      game.cast('Lightning Bolt', 'bolt-1', 2, { targetSeatId: 1 })
      game.cast('Reflect Damage', 'reflect', 1)
      game.resolve('bolt-1')
      game.resolve()
      expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 17])
    })

    it('deals the damage to this creature instead (Beacon of Destiny, Oracle\'s Attendants)', () => {
      const game = table()
      game.permanent('Beacon of Destiny', 'beacon', 1)
      game.cast('Lightning Bolt', 'bolt-1', 2, { targetSeatId: 1 })
      game.activate('beacon')
      game.resolve('bolt-1')
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.onBattlefield(1)).not.toContain('beacon')

      const second = table()
      second.permanent('Oracle\'s Attendants', 'attendants', 1)
      second.permanent('Grizzly Bears', 'bears', 1)
      second.cast('Lightning Bolt', 'bolt-1', 2, { targetCardId: 'bears' })
      second.activate('attendants', { targetCardId: 'bears' })
      second.resolve('bolt-1')
      second.resolve()
      // The 1/5 Attendants takes the 3 damage; the Bears take none.
      expect(second.seats[0].battlefieldCards.map((card: any) => [card.id, card.damageMarked]))
        .toEqual([['attendants', 3], ['bears', 0]])
      // Damage the chosen source deals to anything else isn't redirected.
      second.cast('Lightning Bolt', 'bolt-2', 2, { targetSeatId: 1 })
      second.resolve()
      expect(second.seats[0].lifeTotal).toBe(17)
    })
  })
})

describe("cv1-converted-names", () => {
  const resolvePendingKeywordChoice = __imp_1_resolvePendingKeywordChoice
  // CV1 (round 28): converted names that weren't `full`. Partner with as printed (a fact the
  // producers misread or never had), No Way Out (wrongly tagged Planechase), Opal Guardian's
  // protection from red as it animates, and imports that replace a wrong legacy definition.
  const NAMES = ['Jenny Flint', 'Madame Vastra', 'Owen Grady, Raptor Trainer', 'Blue, Loyal Raptor',
    'No Way Out', 'Opal Guardian', 'Grizzly Bears', 'Island', 'Cradle Clearcutter', 'Chrome Dome', 'Sol Ring', 'Ornithopter', 'Knights of Thorn', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function partnerTable() {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, occupied: true, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const cast = (name: string) => {
      const card = copy(name, name)
      seats[0].handCards.push(card)
      const result = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities) as any
      expect(result.ok, result.error).toBe(true)
      const resolved = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return { seats, state, copy, cast }
  }

  describe('CV1 Partner with as printed', () => {
    for (const [name, partner] of [['Jenny Flint', 'Madame Vastra'], ['Owen Grady, Raptor Trainer', 'Blue, Loyal Raptor']]) {
      it(`${name} searches once for ${partner}`, () => {
        const { seats, state, copy, cast } = partnerTable()
        seats[0].mainDeck.push(copy(partner, 'partner'))
        cast(name)
        expect(resolvePendingKeywordChoice(seats, state, 1, { value: '1' }).ok).toBe(true)
        expect(state.stack.filter((item: any) => item.sourceCardId === name)).toHaveLength(1)
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
        expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
        expect(seats[0].pendingLandcycling).toMatchObject({ searchKind: 'name', searchValue: partner })
      })
    }
  })

  describe('CV1 other converted names', () => {
    it('No Way Out: target opponent discards two cards; you create a 2/2 black Zombie with decayed', () => {
      const game = c3Table(cards)
      for (const id of ['h1', 'h2', 'h3']) game.put(2, 'Island', id, 'handCards')
      expect(game.cast(1, 'No Way Out', 'spell', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      for (let guard = 0; guard < 4 && game.state.pendingKeywordChoice; guard += 1) {
        const choice = game.state.pendingKeywordChoice
        game.answer(choice.chooserSeatId, { value: choice.decision?.options?.[0]?.value ?? choice.decision?.options?.[0]?.id })
      }
      expect(game.seats[1].handCards).toHaveLength(1)
      const zombie = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(zombie?.name).toBe('Zombie')
      expect(game.view(zombie).keywords.map((keyword: string) => keyword.toLowerCase())).toContain('decayed')
    })

    it("Opal Guardian becomes a 3/4 flying Gargoyle with protection from red when an opponent casts a creature spell", () => {
      const game = c3Table(cards)
      game.put(1, 'Opal Guardian', 'opal')
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Grizzly Bears', 'bears').ok).toBe(true)
      game.resolve()
      const view = game.view(game.onBattlefield(1, 'opal'))
      expect([view.power, view.toughness]).toEqual([3, 4])
      expect(view.keywords.map((keyword: string) => keyword.toLowerCase())).toEqual(expect.arrayContaining(['flying', 'protection from red']))
    })

    it('Chrome Dome gives only other artifact creatures you control +1/+0', () => {
      const game = c3Table(cards)
      game.put(1, 'Chrome Dome', 'dome')
      game.put(1, 'Ornithopter', 'thopter')
      game.put(2, 'Ornithopter', 'theirs')
      expect(game.view(game.onBattlefield(1, 'thopter')).power).toBe(1)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(0)
      expect(game.view(game.onBattlefield(1, 'dome')).power).toBe(1)
    })
    it('Knights of Thorn has protection from red and banding (both from its one keyword line)', () => {
      const game = c3Table(cards)
      game.put(1, 'Knights of Thorn', 'knights')
      const keywords = game.view(game.onBattlefield(1, 'knights')).keywords.map((keyword: string) => keyword.toLowerCase())
      expect(keywords).toEqual(expect.arrayContaining(['protection from red', 'banding']))
      expect(keywords.some((keyword: string) => keyword.includes(';'))).toBe(false)
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Shock', 'shock', { targetCardId: 'knights' }).ok).toBe(false)
    })
  })
})

describe("dw1-this-turn-triggers", () => {
  const family = authoredByNames(["Glimpse of Nature","Rite of Harmony","Theoretical Duplication","Benefactor's Draught","Song of Blood","Gnawing Crescendo","False Cure","Forth Eorlingas!","Arcbond","Rushed Rebirth","Fight for the Throne","Barreling Attack","Mountain Titan","Massacre Girl","Electric Seaweed","Infested Thrinax","Green Dragon","Saffi Eriksdotter","Cryptek","Together Forever","Kjeldoran Elite Guard","Heart Wolf","Duskmantle Guildmage","Azra Oddsmaker","Aphelia, Viper Whisperer","Mistway Spy","Thunder of Unity","The Revelations of Ezio","Harald Unites the Elves","Rediscover the Way","Origin of the Hidden Ones"])

  // DW1: "whenever <event> this turn" and "when that creature dies this turn", with a filter on the event.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Shock', 'Forest', 'Island', 'Mountain', 'Elite Vanguard', 'Craw Wurm', 'Walking Corpse', 'Divination', 'Pacifism', 'Healing Salve',
    'Llanowar Elves', 'Ornithopter', 'Dwarven Trader', 'Goblin Piker', 'Raging Goblin', 'Giant Growth', 'Dark Ritual', 'Glory Seeker', 'Dwarven Soldier', 'Prodigal Sorcerer', 'Cathartic Reunion', 'Ramosian Sergeant', 'Royal Assassin', 'Elvish Warrior', 'Murder', 'Ambush Viper']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })

  function table() {
    const game = familyTable(cards)
    const hit = (sourceCardId: string, to: { seat?: number, card?: string }, amount: number) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      expect(dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) },
        { sourceCardId, ...(to.card ? { targetCardId: to.card } : { targetSeatId: to.seat }) }, events, () => amount)).toBeUndefined()
      game.trigger(events)
    }
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const hand = (seatId = 1) => game.seats[seatId - 1].handCards.length
    const counters = (id: string) => game.find(id)?.counters?.['+1/+1'] ?? game.find(id)?.plusOneCounters ?? 0
    const power = (id: string) => game.view(game.find(id)).power
    const nextTurn = () => { game.state.turnNumber += 1 }
    // A Saga cast by seat 1 with its first chapter resolved; `chapter` goes to the next one.
    const chapter = (answers: any[] = []) => { game.step('draw'); game.state.step = 'precombatMain'; game.mana(); game.drain(answers) }
    return { ...game, hit, life, hand, counters, power, nextTurn, chapter }
  }

  describe('DW1 spells', () => {
    it('casts (Glimpse of Nature) and enters (Rite of Harmony, Theoretical Duplication), this turn only', () => {
      const glimpse = table()
      glimpse.run('Glimpse of Nature')
      glimpse.run('Grizzly Bears')
      glimpse.run('Sol Ring')
      expect(glimpse.hand()).toBe(1)
      glimpse.nextTurn()
      glimpse.run('Llanowar Elves')
      expect(glimpse.hand()).toBe(1)
      const rite = table()
      rite.run('Rite of Harmony')
      rite.enter('Grizzly Bears', 'bears')
      rite.enter('Sol Ring', 'ring')
      rite.enter('Hill Giant', 'theirs', 2)
      rite.drain()
      expect(rite.hand()).toBe(1)
      const duplication = table()
      duplication.run('Theoretical Duplication')
      duplication.enter('Hill Giant', 'theirs', 2)
      duplication.enter('Grizzly Bears', 'mine')
      duplication.drain()
      expect([duplication.tokens(1, 'Hill Giant').length, duplication.tokens(1, 'Grizzly Bears').length]).toEqual([1, 0])
    })
    it('blocks, attacks and deaths (Benefactor\'s Draught, Song of Blood, Gnawing Crescendo)', () => {
      const draught = table()
      draught.put(1, 'Hill Giant', 'giant').rotation = 90
      draught.put(2, 'Grizzly Bears', 'bears')
      draught.run("Benefactor's Draught")
      expect([draught.hand(), draught.find('giant').rotation]).toEqual([1, 0])
      draught.trigger([{ type: 'creature-blocks', cardId: 'bears', seatId: 2, attackerId: 'giant' }])
      draught.drain()
      expect(draught.hand()).toBe(2)
      draught.trigger([{ type: 'creature-blocks', cardId: 'giant', seatId: 1, attackerId: 'bears' }])
      draught.drain()
      expect(draught.hand()).toBe(2)
      const song = table()
      song.put(1, 'Grizzly Bears', 'bears')
      for (const [name, id] of [['Hill Giant', 'm1'], ['Shock', 'm2'], ['Craw Wurm', 'm3'], ['Island', 'm4']]) song.put(1, name, id, 'mainDeck')
      song.run('Song of Blood')
      song.attack('bears')
      song.drain()
      expect(song.power('bears')).toBe(4)
      const crescendo = table()
      crescendo.put(1, 'Grizzly Bears', 'bears')
      crescendo.put(2, 'Hill Giant', 'theirs')
      crescendo.run('Gnawing Crescendo')
      expect(crescendo.power('bears')).toBe(4)
      crescendo.kill('theirs')
      crescendo.kill('bears')
      crescendo.drain()
      expect(crescendo.tokens(1, 'Rat')).toHaveLength(1)
    })
    it('life, the monarch and damage (False Cure, Forth Eorlingas!, Arcbond)', () => {
      const cure = table()
      cure.run('False Cure')
      cure.state.lifeGainedBySeatThisTurn = {}
      cure.run('Healing Salve', { targetSeatId: 2 }, { modeIndexes: [0], modeIndex: 0 })
      cure.drain()
      expect(cure.life(2)).toBe(17)
      const forth = table()
      forth.run('Forth Eorlingas!', {}, { xValue: 2 })
      const knights = forth.tokens(1, 'Human Knight').map((card: any) => card.id)
      expect(knights).toHaveLength(2)
      forth.attack(...knights)
      forth.dealCombatDamage()
      expect(forth.state.stack).toHaveLength(1)
      forth.drain()
      expect(forth.state.monarchSeatId).toBe(1)
      const bond = table()
      bond.put(1, 'Craw Wurm', 'wurm')
      bond.put(2, 'Serra Angel', 'angel')
      bond.run('Arcbond', { targetCardId: 'wurm' })
      bond.hit('angel', { card: 'wurm' }, 2)
      bond.drain()
      expect([bond.find('angel').damageMarked, bond.find('wurm').damageMarked, bond.life(1), bond.life(2)]).toEqual([2, 2, 18, 18])
    })
    it('that creature (Rushed Rebirth, Fight for the Throne, Barreling Attack)', () => {
      const rebirth = table()
      rebirth.put(1, 'Hill Giant', 'giant')
      rebirth.put(1, 'Grizzly Bears', 'deck-bears', 'mainDeck')
      rebirth.run('Rushed Rebirth', { targetCardId: 'giant' })
      rebirth.kill('giant')
      rebirth.resolve()
      expect(JSON.parse(rebirth.seats[0].pendingLandcycling.searchValue).statCompare.to).toBe(4)
      const fight = table()
      fight.put(1, 'Hill Giant', 'giant')
      fight.put(2, 'Grizzly Bears', 'bears')
      fight.put(1, 'Serra Angel', 'commander').isCommander = true
      fight.run('Fight for the Throne', { targetCardId: 'giant', secondTargetCardId: 'bears' })
      expect([fight.counters('giant'), fight.find('bears')]).toEqual([1, undefined])
      const barreling = table()
      barreling.put(1, 'Hill Giant', 'giant')
      barreling.put(2, 'Grizzly Bears', 'a')
      barreling.put(2, 'Elite Vanguard', 'b')
      barreling.run('Barreling Attack', { targetCardId: 'giant' })
      expect(barreling.view(barreling.find('giant')).keywords).toContain('Trample')
      barreling.trigger([{ type: 'creature-becomes-blocked', cardId: 'giant', seatId: 1, blockerCardIds: ['a', 'b'] }])
      barreling.drain()
      expect(barreling.power('giant')).toBe(5)
    })
  })

  describe('DW1 creatures', () => {
    it('casts and deaths (Mountain Titan, Massacre Girl, Electric Seaweed, Infested Thrinax)', () => {
      const titan = table()
      titan.put(1, 'Mountain Titan', 'titan')
      titan.act('titan')
      titan.run('Dark Ritual')
      titan.run('Shock', { targetSeatId: 2 })
      expect(titan.counters('titan')).toBe(1)
      const girl = table()
      girl.put(2, 'Hill Giant', 'giant')
      girl.put(2, 'Craw Wurm', 'wurm')
      girl.enter('Massacre Girl', 'girl')
      girl.drain()
      expect(girl.power('wurm')).toBe(5)
      girl.kill('giant')
      girl.drain()
      expect(girl.power('wurm')).toBe(4)
      expect(girl.power('girl')).toBe(4)
      const seaweed = table()
      seaweed.put(2, 'Craw Wurm', 'wurm')
      seaweed.put(1, 'Grizzly Bears', 'bears')
      seaweed.enter('Electric Seaweed', 'seaweed')
      seaweed.drain()
      seaweed.kill('bears')
      seaweed.drain()
      expect([seaweed.find('wurm').damageMarked, seaweed.find('seaweed').damageMarked]).toEqual([1, 0])
      seaweed.act('seaweed', { targetSeatId: 2 })
      expect(seaweed.life(2)).toBe(19)
      const thrinax = table()
      thrinax.put(1, 'Hill Giant', 'giant')
      thrinax.enter('Infested Thrinax', 'thrinax')
      thrinax.drain()
      thrinax.kill('giant')
      thrinax.drain()
      expect(thrinax.tokens(1, 'Saproling')).toHaveLength(3)
    })
    it('damage (Green Dragon, Azra Oddsmaker, Aphelia, Mistway Spy)', () => {
      const dragon = table()
      dragon.put(2, 'Craw Wurm', 'wurm')
      dragon.put(1, 'Hill Giant', 'mine')
      dragon.enter('Green Dragon', 'dragon')
      dragon.drain()
      dragon.hit('mine', { card: 'wurm' }, 1)
      dragon.drain()
      expect(dragon.find('wurm')).toBeUndefined()
      dragon.hit('dragon', { card: 'mine' }, 1)
      dragon.drain()
      expect(dragon.find('mine')).toBeTruthy()
      const azra = table()
      azra.put(1, 'Azra Oddsmaker', 'azra')
      azra.put(1, 'Hill Giant', 'giant')
      azra.put(1, 'Shock', 'held', 'handCards')
      azra.step('precombatMain')
      azra.resolve()
      azra.answer(1, { value: 'yes' })
      while (azra.choice()) { const want = azra.offered().find((value: string) => ['held', 'giant'].includes(value)); azra.answer(1, azra.choice().decision?.type === 'chooseOption' ? { value: want } : { value: want, values: [want], cardIds: [want] }) }
      expect(azra.zone(1, 'graveyardCards')).toContain('held')
      azra.attack('giant', 'azra')
      azra.dealCombatDamage()
      azra.drain()
      expect(azra.hand()).toBe(2)
      const aphelia = table()
      aphelia.put(1, 'Aphelia, Viper Whisperer', 'aphelia')
      aphelia.act('aphelia')
      aphelia.attack('aphelia')
      aphelia.mana()
      aphelia.drain([aphelia.offered().find((value: string) => value !== 'decline') ?? 'pay'])
      expect(aphelia.tokens(1, 'Snake')).toHaveLength(1)
      aphelia.dealCombatDamage()
      aphelia.drain()
      expect(aphelia.life(2)).toBe(9)
      const spy = table()
      spy.put(1, 'Mistway Spy', 'spy')
      spy.put(1, 'Hill Giant', 'giant')
      spy.trigger([{ type: 'permanent-turned-face-up', cardId: 'spy', seatId: 1 }, { type: 'creature-turned-face-up', cardId: 'spy', seatId: 1 }])
      spy.drain()
      spy.attack('giant')
      spy.dealCombatDamage()
      spy.drain()
      expect(spy.tokens(1, 'Clue')).toHaveLength(1)
    })
    it('that creature (Saffi, Cryptek, Together Forever, Kjeldoran Elite Guard, Heart Wolf)', () => {
      const saffi = table()
      saffi.put(1, 'Saffi Eriksdotter', 'saffi')
      saffi.put(1, 'Hill Giant', 'giant')
      saffi.act('saffi', { targetCardId: 'giant' })
      saffi.kill('giant')
      saffi.drain()
      expect(saffi.seatOf('giant')).toBe(1)
      const late = table()
      late.put(1, 'Saffi Eriksdotter', 'saffi')
      late.put(1, 'Hill Giant', 'giant')
      late.act('saffi', { targetCardId: 'giant' })
      late.nextTurn()
      late.kill('giant')
      late.drain()
      expect(late.seatOf('giant')).toBeUndefined()
      const cryptek = table()
      cryptek.put(1, 'Cryptek', 'cryptek')
      cryptek.put(1, 'Ornithopter', 'ornithopter')
      cryptek.put(1, 'Grizzly Bears', 'bears')
      expect(cryptek.activate('cryptek', { targetCardId: 'bears' }).ok).toBe(false)
      cryptek.act('cryptek', { targetCardId: 'ornithopter' })
      cryptek.kill('ornithopter')
      cryptek.drain()
      expect(cryptek.find('ornithopter')?.rotation).toBe(90)
      const forever = table()
      forever.put(1, 'Together Forever', 'forever')
      forever.put(1, 'Hill Giant', 'giant')
      expect(forever.activate('forever', { targetCardId: 'giant' }).ok).toBe(false)
      Object.assign(forever.find('giant'), { plusOneCounters: 1, counters: { '+1/+1': 1 } })
      forever.act('forever', { targetCardId: 'giant' })
      forever.kill('giant')
      forever.drain()
      expect(forever.zone(1, 'handCards')).toContain('giant')
      const support = table()
      support.put(1, 'Hill Giant', 'giant')
      support.enter('Together Forever', 'forever')
      support.drain([['giant']])
      expect(support.counters('giant')).toBe(1)
      for (const [name, targetName] of [['Kjeldoran Elite Guard', 'Hill Giant'], ['Heart Wolf', 'Dwarven Trader']] as const) {
        const game = table()
        game.put(1, name, 'guard')
        game.put(1, targetName, 'target')
        expect(game.activate('guard', { targetCardId: 'target' }).ok, name).toBe(false)
        game.state.step = 'declareAttackers'
        const base = game.power('target')
        game.act('guard', { targetCardId: 'target' })
        expect(game.power('target'), name).toBe(base + 2)
        game.kill('target')
        game.drain()
        expect(game.find('guard'), name).toBeUndefined()
      }
    })
    it('cards put into an opponent\'s graveyard (Duskmantle Guildmage)', () => {
      const game = table()
      game.put(1, 'Duskmantle Guildmage', 'mage')
      game.put(2, 'Grizzly Bears', 'bears')
      game.act('mage')
      game.act('mage', { index: 1, targetSeatId: 2 })
      expect(game.life(2)).toBe(18)
      game.kill('bears')
      game.drain()
      expect(game.life(2)).toBe(17)
      game.act('mage', { index: 1, targetSeatId: 1 })
      expect(game.life(1)).toBe(20)
    })
  })

  describe('DW1 Sagas', () => {
    it('Thunder of Unity and The Revelations of Ezio', () => {
      const thunder = table()
      thunder.run('Thunder of Unity')
      expect([thunder.hand(), thunder.life(1)]).toEqual([2, 18])
      thunder.chapter()
      thunder.enter('Grizzly Bears', 'bears')
      thunder.drain()
      expect([thunder.life(1), thunder.life(2)]).toEqual([19, 19])
      const ezio = table()
      ezio.put(2, 'Grizzly Bears', 'tapped').rotation = 90
      ezio.put(1, 'Royal Assassin', 'assassin')
      ezio.put(1, 'Royal Assassin', 'dead', 'graveyardCards')
      ezio.run('The Revelations of Ezio')
      expect(ezio.find('tapped')).toBeUndefined()
      ezio.chapter()
      ezio.attack('assassin')
      ezio.drain()
      expect(ezio.counters('assassin')).toBe(1)
      ezio.chapter()
      expect([ezio.seatOf('dead'), ezio.counters('dead')]).toEqual([1, 1])
    })
    it('Harald Unites the Elves, Rediscover the Way and Origin of the Hidden Ones', () => {
      const harald = table()
      harald.put(1, 'Elvish Warrior', 'milled', 'mainDeck')
      harald.put(2, 'Elite Vanguard', 'theirs')
      harald.run('Harald Unites the Elves', {}, {}, [['milled']])
      expect(harald.seatOf('milled')).toBe(1)
      harald.chapter()
      expect(harald.counters('milled')).toBe(1)
      harald.put(1, 'Llanowar Elves', 'ready')
      harald.chapter()
      harald.attack('ready')
      harald.drain(harald.offered().includes('theirs') ? ['theirs'] : [])
      harald.trigger([])
      expect(harald.find('theirs') ? harald.view(harald.find('theirs')).toughness : 0).toBe(0)
      const way = table()
      way.put(1, 'Hill Giant', 'giant')
      for (const [name, id] of [['Shock', 't1'], ['Island', 't2'], ['Craw Wurm', 't3']]) way.put(1, name, id, 'mainDeck')
      way.run('Rediscover the Way', {}, {}, [['t2']])
      expect(way.zone(1, 'handCards')).toEqual(['t2'])
      way.chapter()
      way.chapter()
      way.run('Divination', {}, {}, [])
      expect(way.view(way.find('giant')).keywords.map((keyword: string) => keyword.toLowerCase())).toContain('double strike')
      const origin = table()
      origin.run('Origin of the Hidden Ones', {}, {}, [])
      expect(origin.life(1) + origin.life(2)).toBe(36)
      origin.chapter()
      const assassins = origin.tokens(1, 'Assassin')
      expect(assassins).toHaveLength(2)
      for (const token of assassins) token.enteredTurnNumber = 0
      origin.put(1, 'Royal Assassin', 'royal')
      origin.chapter()
      origin.attack('royal')
      origin.drain()
      expect(origin.tokens(1, 'Assassin')).toHaveLength(3)
      expect(origin.state.attackers.length).toBe(2)
    })
  })
})

describe("ej1a-empower-jace", () => {
  const family = authoredByNames(["Protege's Awakening","Keeper of the Quiet Hour","Mindseeker Oculus","Arcane Amphisbaena","No Admittance","Campus Crier","Academic Ascent","Overwrite the Multiverse","Repurposed Enforcer","Tam's Resistance","Vraska's Final Mercy","Rewrite Regrets","Solve for Disappointment","Theorist's Proxy","Violent Echoes","Hexhaven Battalion","Plan for All Outcomes"])

  // EJ1A: Empower Jace (the token, its counters, the choice among several, counter and token replacements) and the cards of the batch.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Jace Beleren', 'Doubling Season', 'Lightning Bolt', 'Divination', 'Llanowar Elves', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const jaces = (game: any, seatId = 1) => game.tokens(seatId, 'Jace')
  const loyalty = (card: any) => getCounterAmount(card, 'loyalty')

  describe('EJ1A Empower Jace', () => {
    it('creates the blue Jace planeswalker token with the counters when you control none (Protege\'s Awakening)', () => {
      const game = table()
      game.run('Protege\'s Awakening')
      expect(jaces(game)).toHaveLength(1)
      const [jace] = jaces(game)
      expect(loyalty(jace)).toBe(6)
      expect(jace.type_line).toBe('Token Planeswalker — Jace')
      expect(jace.colors).toEqual(['U'])
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(jaces(game, 2)).toHaveLength(0)
    })
    it('puts the counters on the Jace token you already control (Keeper of the Quiet Hour, Mindseeker Oculus)', () => {
      const game = table()
      game.enter('Keeper of the Quiet Hour', 'keeper')
      game.drain()
      expect(loyalty(jaces(game)[0])).toBe(2)
      game.enter('Mindseeker Oculus', 'oculus')
      game.drain()
      expect(jaces(game)).toHaveLength(1)
      expect(loyalty(jaces(game)[0])).toBe(6)
    })
    it('creates a token although you control a Jace planeswalker card, or an opponent controls a Jace token', () => {
      const game = table()
      game.put(1, 'Jace Beleren', 'beleren')
      game.run('Protege\'s Awakening', {}, {}, [])
      expect(jaces(game)).toHaveLength(1)
      // Seat 2's Mindseeker Oculus makes seat 2 its own token.
      game.enter('Mindseeker Oculus', 'oculus', 2)
      game.drain()
      expect(jaces(game, 2)).toHaveLength(1)
      expect(loyalty(jaces(game, 2)[0])).toBe(4)
      expect(loyalty(jaces(game)[0])).toBe(6)
    })
    it('lets you choose among several Jace tokens', () => {
      const game = table()
      game.enter('Keeper of the Quiet Hour', 'keeper')
      game.drain()
      const [first] = jaces(game)
      const second = { ...structuredClone(first), id: 'jace-2' }
      game.seats[0].battlefieldCards.push(second)
      game.enter('Mindseeker Oculus', 'oculus')
      game.drain([['jace-2']])
      expect(jaces(game)).toHaveLength(2)
      expect(loyalty(game.find('jace-2'))).toBe(6)
      expect(loyalty(first)).toBe(2)
    })
    it('applies counter and token replacements: Doubling Season doubles the counters; the second token, with 0 loyalty, is put into the graveyard', () => {
      const game = table()
      game.put(1, 'Doubling Season', 'season')
      game.enter('Keeper of the Quiet Hour', 'keeper')
      game.resolve()
      // Two tokens: you choose one of them.
      expect(game.offered()).toHaveLength(2)
      game.drain()
      expect(jaces(game)).toHaveLength(1)
      expect(loyalty(jaces(game)[0])).toBe(4)
    })
    it('the token activates its loyalty abilities and dies with 0 loyalty once state-based actions are checked', () => {
      const game = table()
      game.enter('Mindseeker Oculus', 'oculus')
      game.drain()
      const [jace] = jaces(game)
      game.act(jace.id, { index: 1 })
      expect(loyalty(jace)).toBe(1)
      expect(game.seats[0].handCards).toHaveLength(1)
    })
  })

  describe('EJ1A cards', () => {
    it('Arcane Amphisbaena has deathtouch and empowers on entering', () => {
      const game = table()
      const snake = game.enter('Arcane Amphisbaena', 'snake')
      game.drain()
      expect(game.view(snake).keywords).toContain('Deathtouch')
      expect(loyalty(jaces(game)[0])).toBe(2)
    })
    it('No Admittance deals 3 damage to any target and empowers 1', () => {
      const game = table()
      game.run('No Admittance', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(loyalty(jaces(game)[0])).toBe(1)
    })
    it('Campus Crier empowers only from the graveyard, exiling itself', () => {
      const game = table()
      game.put(1, 'Campus Crier', 'crier')
      expect(game.activate('crier').ok).toBe(false)
      game.put(1, 'Campus Crier', 'dead', 'graveyardCards')
      game.act('dead')
      expect(game.zone(1, 'exileCards')).toContain('dead')
      expect(loyalty(jaces(game)[0])).toBe(2)
    })
    it('Academic Ascent gives +2/+2 and flying and empowers 2', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.run('Academic Ascent', { targetCardId: 'bears' })
      expect(game.view(bears)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(bears).keywords).toContain('Flying')
      expect(loyalty(jaces(game)[0])).toBe(2)
    })
    it('Overwrite the Multiverse exiles all creatures and empowers for each one exiled (tokens too)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      game.run('Overwrite the Multiverse')
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['giant', 'angel']))
      expect(loyalty(jaces(game)[0])).toBe(3)
      game.run('Hexhaven Battalion')
      expect(game.tokens(1, 'Cadet')).toHaveLength(3)
      game.run('Overwrite the Multiverse')
      // The Jace token isn't a creature: it stays, with 2 + 3 more.
      expect(jaces(game)).toHaveLength(1)
      expect(loyalty(jaces(game)[0])).toBe(3 + 2 + 3)
    })
    it('Overwrite the Multiverse with no creature creates the token with no counters; state-based actions then put it into the graveyard', () => {
      const game = table()
      const cast = game.cast('Overwrite the Multiverse')
      expect(cast.ok, cast.error).toBe(true)
      const resolved = game.resolve()
      expect(resolved.events.filter((event: any) => event.type === 'token-created')).toHaveLength(1)
      expect(jaces(game)).toHaveLength(0)
    })
    it('Repurposed Enforcer empowers X on attacking, X the creatures you control as it resolves', () => {
      const game = table()
      game.put(1, 'Repurposed Enforcer', 'enforcer')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.attack('enforcer')
      game.drain()
      expect(loyalty(jaces(game)[0])).toBe(2)
    })
    it('Tam\'s Resistance puts a +1/+1 counter and vigilance on up to one creature, and empowers 4 with none chosen', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.run('Tam\'s Resistance', { targetCardIds: ['bears'] }, { hybridManaPayments: ['green'] })
      expect(getCounterAmount(bears, '+1/+1')).toBe(1)
      expect(game.view(bears).keywords).toContain('Vigilance')
      expect(loyalty(jaces(game)[0])).toBe(4)
      game.run('Tam\'s Resistance', { targetCardIds: [] }, { hybridManaPayments: ['blue'] })
      expect(loyalty(jaces(game)[0])).toBe(8)
      expect(getCounterAmount(bears, '+1/+1')).toBe(1)
      game.put(1, 'Island', 'island')
      expect(game.cast('Tam\'s Resistance', { targetCardIds: ['island'] }, { hybridManaPayments: ['blue'] }).ok).toBe(false)
    })
    it('Vraska\'s Final Mercy: lose 2 and destroy a creature or planeswalker, or lose 2 and empower 6', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Vraska\'s Final Mercy', { targetCardId: 'giant' }, { modeIndexes: [0] })
      expect(game.find('giant')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(jaces(game)).toHaveLength(0)
      game.run('Vraska\'s Final Mercy', {}, { modeIndexes: [1] })
      expect(game.seats[0].lifeTotal).toBe(16)
      expect(loyalty(jaces(game)[0])).toBe(6)
      game.put(1, 'Island', 'island')
      expect(game.cast('Vraska\'s Final Mercy', { targetCardId: 'island' }, { modeIndexes: [0] }).ok).toBe(false)
    })
    it('Rewrite Regrets returns a creature or planeswalker card with mana value 6 or less from your graveyard', () => {
      const game = table()
      game.put(1, 'Jace Beleren', 'beleren', 'graveyardCards')
      game.run('Rewrite Regrets', { targetCardId: 'beleren' })
      expect(game.find('beleren')).toBeDefined()
      expect(loyalty(jaces(game)[0])).toBe(2)
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      expect(game.cast('Rewrite Regrets', { targetCardId: 'theirs' }).ok).toBe(false)
      game.seats[0].handCards = []
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      expect(game.cast('Rewrite Regrets', { targetCardId: 'bolt' }).ok).toBe(false)
    })
    it('Solve for Disappointment makes the opponent discard the nonland permanent card you choose', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears', 'handCards')
      game.put(2, 'Serra Angel', 'angel', 'handCards')
      game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
      game.put(2, 'Forest', 'forest', 'handCards')
      game.run('Solve for Disappointment', { targetSeatId: 2 }, {}, [['bears']])
      expect(game.zone(2, 'graveyardCards')).toEqual(['bears'])
      expect(game.zone(2, 'handCards')).toEqual(['angel', 'bolt', 'forest'])
      expect(loyalty(jaces(game)[0])).toBe(1)
      expect(game.cast('Solve for Disappointment', { targetSeatId: 1 }).ok).toBe(false)
    })
    it('Theorist\'s Proxy empowers 3, and its sacrifice makes your next spell this turn uncounterable', () => {
      const game = table()
      game.enter('Theorist\'s Proxy', 'proxy')
      game.drain()
      expect(loyalty(jaces(game)[0])).toBe(3)
      game.act('proxy')
      expect(game.find('proxy')).toBeUndefined()
      expect(game.state.nextSpellUncounterablePermissions).toMatchObject([{ controllerSeatId: 1, grantedAtTurnNumber: game.state.turnNumber }])
    })
    it('Violent Echoes empowers by the excess damage only', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Violent Echoes', { targetCardId: 'bears' })
      expect(loyalty(jaces(game)[0])).toBe(4)
      game.put(2, 'Serra Angel', 'angel')
      const angel = game.find('angel')
      angel.toughness = 6
      game.run('Violent Echoes', { targetCardId: 'angel' })
      expect(loyalty(jaces(game)[0])).toBe(4)
    })
    it('Hexhaven Battalion creates three colorless 2/2 Cadets and empowers 2', () => {
      const game = table()
      game.run('Hexhaven Battalion')
      const cadets = game.tokens(1, 'Cadet')
      expect(cadets).toHaveLength(3)
      expect(game.view(cadets[0])).toMatchObject({ power: 2, toughness: 2 })
      expect(cadets[0].type_line).toBe('Token Creature — Wizard Soldier')
      expect(cadets[0].colors).toEqual([])
      expect(loyalty(jaces(game)[0])).toBe(2)
    })
    it('Plan for All Outcomes: the owner chooses top or bottom; empowers on your first noncreature spell each turn only', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.enter('Plan for All Outcomes', 'plan')
      expect(game.offered()).not.toContain('plan')
      game.answer(game.choice().chooserSeatId, { cardIds: ['giant'], values: ['giant'] })
      game.resolve()
      // The owner (seat 2) chooses top or bottom.
      expect(game.choice().chooserSeatId).toBe(2)
      game.drain(['bottom'])
      expect(game.find('giant')).toBeUndefined()
      expect(game.seats[1].mainDeck[0].id).toBe('giant')
      game.enter('Plan for All Outcomes', 'plan-2')
      game.drain([[]])
      expect(game.find('plan')).toBeDefined()
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'plan-2')
      // An opponent's noncreature spell and your creature spell don't trigger it.
      const theirs = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(theirs.ok, theirs.error).toBe(true)
      game.trigger(theirs.events ?? [])
      game.drain()
      game.run('Grizzly Bears')
      expect(jaces(game)).toHaveLength(0)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(loyalty(jaces(game)[0])).toBe(1)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(loyalty(jaces(game)[0])).toBe(1)
    })
  })
})

describe("ej1b-behold", () => {
  const activateLandAbility = __imp_3_activateLandAbility
  const family = authoredByNames(["Caustic Exhale","Lys Alana Dignitary","Silvergill Mentor","Kinsbaile Aspirant","Osseous Exhale","Champions of the Perfect","Champion of the Clachan","Champions of the Shoal","Champion of the Path","Piercing Exhale","Mudbutton Cursetosser","Dispelling Exhale","Hyperion's Atomic Vision","Soulbright Seeker","Sarkhan, Dragon Ascendant","Countersculpt"])

  // EJ1B: behold as an additional cost (a choice with mana, optional, "and exile it"), and as an effect step.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Shivan Dragon', 'Llanowar Elves', 'Lightning Bolt', 'Divination', 'Goblin Piker',
    'Kinsbaile Skirmisher', 'Silvergill Adept', 'Flamekin Harbinger', 'Jace Beleren', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const behold = (cardId: string, extra: any = {}) => ({ costs: { additionalChoice: 0, payments: [{ cardIds: [cardId] }] }, ...extra })
  const payInstead = { costs: { additionalChoice: 1 } }
  const optionalBehold = (cardId: string) => ({ costs: { optional: ['behold'], payments: [{ cardIds: [cardId] }] } })

  describe('EJ1B the behold cost part', () => {
    it('validates and labels it', () => {
      expect(costPartError({ behold: { filter: { creatureType: 'Dragon' }, count: 1 } })).toBeNull()
      expect(costPartError({ behold: { filter: { creatureType: 'Dragon' }, count: 1, exile: true } })).toBeNull()
      expect(costPartError({ behold: { filter: { creatureType: 'Dragon' }, count: 1, random: true } })).not.toBeNull()
      expect(costPartError({ behold: { count: 1 } })).not.toBeNull()
      expect(describeCostPart({ behold: { filter: { creatureType: 'Elf' }, count: 1, exile: true } }))
        .toMatchObject({ kind: 'behold', zone: 'battlefieldOrHand', count: 1, label: 'Behold an Elf (one you control or in your hand) and exile it' })
    })
  })

  describe('EJ1B behold or pay', () => {
    it('Caustic Exhale: behold a Dragon from your hand (it stays there) or one you control, or pay {1}', () => {
      const game = table()
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Shivan Dragon', 'hand-dragon', 'handCards')
      const blue = game.seats[0].manaCounters
      game.run('Caustic Exhale', { targetCardId: 'giant' }, behold('hand-dragon'))
      expect(game.find('giant')).toBeUndefined()
      expect(giant.name).toBe('Hill Giant')
      expect(game.zone(1, 'handCards')).toContain('hand-dragon')
      expect(blue).toBeDefined()
      const other = table()
      other.put(2, 'Hill Giant', 'giant')
      other.put(1, 'Shivan Dragon', 'dragon')
      other.run('Caustic Exhale', { targetCardId: 'giant' }, behold('dragon'))
      expect(other.find('dragon')).toBeDefined()
      const none = table()
      none.put(2, 'Hill Giant', 'giant')
      none.put(1, 'Grizzly Bears', 'bears')
      expect(none.cast('Caustic Exhale', { targetCardId: 'giant' }, behold('bears')).ok).toBe(false)
      expect(none.cast('Caustic Exhale', { targetCardId: 'giant' }, behold('giant')).ok).toBe(false)
      none.seats[0].handCards = []
      const paid = none.cast('Caustic Exhale', { targetCardId: 'giant' }, payInstead)
      expect(paid.ok, paid.error).toBe(true)
    })
    it('Caustic Exhale can\'t be cast with neither the behold nor the {1} chosen', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Caustic Exhale', { targetCardId: 'giant' }).ok).toBe(false)
    })
    it('Lys Alana Dignitary taps for {G}{G} only with an Elf card in your graveyard', () => {
      const game = table()
      game.put(1, 'Llanowar Elves', 'elves', 'handCards')
      game.run('Lys Alana Dignitary', {}, behold('elves'))
      const dignitary = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Lys Alana Dignitary')
      expect(dignitary).toBeDefined()
      dignitary.enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      expect(game.activate(dignitary.id).ok).toBe(false)
      game.put(1, 'Llanowar Elves', 'dead-elf', 'graveyardCards')
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      const tapped = activateNoRefill(game, dignitary.id)
      expect(tapped.ok, tapped.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].manaCounters.green).toBe(2)
    })
    it('Silvergill Mentor makes a 1/1 white and blue Merfolk on entering', () => {
      const game = table()
      game.run('Silvergill Mentor', {}, payInstead)
      const [merfolk] = game.tokens(1, 'Merfolk')
      expect(merfolk).toMatchObject({ power: 1, toughness: 1, colors: ['W', 'U'] })
    })
    it('Kinsbaile Aspirant gets +1/+1 when another creature you control enters, not an opponent\'s', () => {
      const game = table()
      game.put(1, 'Kinsbaile Skirmisher', 'kithkin')
      game.run('Kinsbaile Aspirant', {}, behold('kithkin'))
      const aspirant = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Kinsbaile Aspirant')
      expect(game.view(aspirant)).toMatchObject({ power: 2, toughness: 1 })
      game.enter('Grizzly Bears', 'bears')
      game.drain()
      expect(game.view(aspirant)).toMatchObject({ power: 3, toughness: 2 })
      game.enter('Hill Giant', 'giant', 2)
      game.drain()
      expect(game.view(aspirant)).toMatchObject({ power: 3, toughness: 2 })
    })
    it('Mudbutton Cursetosser can\'t block; when it dies it destroys an opponent\'s creature with power 2 or less', () => {
      const game = table()
      game.put(1, 'Goblin Piker', 'piker', 'handCards')
      game.run('Mudbutton Cursetosser', {}, behold('piker'))
      const tosser = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Mudbutton Cursetosser')
      expect(game.view(tosser).keywords).toContain('Can\'t block')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.kill(tosser.id)
      expect(game.offered()).not.toContain('giant')
      game.drain(['bears'])
      expect(game.find('bears')).toBeUndefined()
      expect(game.find('giant')).toBeDefined()
    })
    it('Soulbright Seeker gives trample, and adds {R}{R}{R}{R} on the third resolution this turn', () => {
      const game = table()
      game.put(1, 'Flamekin Harbinger', 'harbinger', 'handCards')
      game.run('Soulbright Seeker', {}, behold('harbinger'))
      const seeker = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Soulbright Seeker')
      for (let index = 1; index <= 3; index += 1) {
        game.act(seeker.id, { targetCardId: seeker.id })
        game.seats[0].manaCounters.red = index === 3 ? game.seats[0].manaCounters.red : 0
      }
      expect(game.view(seeker).keywords).toContain('Trample')
      expect(game.seats[0].manaCounters.red).toBeGreaterThanOrEqual(4)
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate(seeker.id, { targetCardId: 'giant' }).ok).toBe(false)
    })
    it('Countersculpt beholds a Jace (or pays {1}), counters the spell and empowers Jace 1', () => {
      const game = table()
      game.put(1, 'Jace Beleren', 'beleren')
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      const spell = game.state.stack.at(-1)
      game.run('Countersculpt', { stackObjectId: spell.id }, behold('beleren'))
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.zone(2, 'graveyardCards')).toContain('Lightning Bolt-spell')
      expect(getCounterAmount(game.tokens(1, 'Jace')[0], 'loyalty')).toBe(1)
    })
  })

  describe('EJ1B you may behold', () => {
    it('Osseous Exhale deals 5 to an attacking creature; you gain 2 only if a Dragon was beheld', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      game.state.attackers = [{ cardId: 'giant', defenderSeatId: 1 }]
      game.run('Osseous Exhale', { targetCardId: 'giant' }, optionalBehold('dragon'))
      expect(game.find('giant')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(22)
      const plain = table()
      plain.put(2, 'Hill Giant', 'giant')
      plain.state.attackers = [{ cardId: 'giant', defenderSeatId: 1 }]
      plain.run('Osseous Exhale', { targetCardId: 'giant' })
      expect(plain.seats[0].lifeTotal).toBe(20)
      plain.put(2, 'Grizzly Bears', 'bears')
      expect(plain.cast('Osseous Exhale', { targetCardId: 'bears' }).ok).toBe(false)
    })
    it('Piercing Exhale: your creature deals its power; surveil 2 only if beheld', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      game.run('Piercing Exhale', { targetCardId: 'angel', secondTargetCardId: 'giant' }, optionalBehold('dragon'))
      expect(game.find('giant')).toBeUndefined()
      const plain = table()
      plain.put(1, 'Serra Angel', 'angel')
      plain.put(2, 'Hill Giant', 'giant')
      const cast = plain.cast('Piercing Exhale', { targetCardId: 'angel', secondTargetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      plain.resolve()
      expect(plain.seats[0].pendingInspection).toBeFalsy()
      expect(plain.cast('Piercing Exhale', { targetCardId: 'giant', secondTargetCardId: 'angel' }).ok).toBe(false)
    })
    it('Dispelling Exhale asks for {2} without a Dragon beheld', () => {
      const game = table()
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      const cast = game.cast('Dispelling Exhale', { stackObjectId: game.state.stack.at(-1).id })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.choice().decision).toMatchObject({ type: 'payCost', chooserSeatId: 2, mana: { generic: 2 } })
      game.drain(['pay'])
      expect(game.seats[0].lifeTotal).toBe(17)
    })
    it('Dispelling Exhale asks for {4} when a Dragon was beheld', () => {
      const game = table()
      game.put(1, 'Shivan Dragon', 'dragon')
      const divination = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(divination.ok, divination.error).toBe(true)
      const spell = game.state.stack.at(-1)
      const cast = game.cast('Dispelling Exhale', { stackObjectId: spell.id }, optionalBehold('dragon'))
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.choice().decision?.prompt ?? game.choice().prompt).toContain('{4}')
      expect(game.choice().decision).toMatchObject({ type: 'payCost', chooserSeatId: 2, mana: { generic: 4 } })
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('Lightning Bolt-spell')
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('Hyperion\'s Atomic Vision destroys a tapped creature only; scry 2 only with a Hero beheld', () => {
      const game = table()
      const giant = game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Hyperion\'s Atomic Vision', { targetCardId: 'giant' }).ok).toBe(false)
      giant.rotation = 90
      game.seats[0].handCards = []
      const cast = game.cast('Hyperion\'s Atomic Vision', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.find('giant')).toBeUndefined()
      expect(game.seats[0].pendingInspection).toBeFalsy()
    })
  })

  describe('EJ1B behold and exile it', () => {
    it('Champions of the Perfect exiles the Elf; draws on your creature spells; the Elf returns to its owner\'s hand when it leaves', () => {
      const game = table()
      game.put(1, 'Llanowar Elves', 'elves')
      game.run('Champions of the Perfect', {}, { costs: { payments: [{ cardIds: ['elves'] }] } })
      expect(game.find('elves')).toBeUndefined()
      expect(game.zone(1, 'exileCards')).toContain('elves')
      const champions = game.find('Champions of the Perfect-spell')
      expect(champions).toBeDefined()
      const handBefore = game.seats[0].handCards.length
      game.run('Grizzly Bears')
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      game.kill(champions.id)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('elves')
    })
    it('Champions of the Perfect can\'t be cast without an Elf to exile', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Champions of the Perfect', {}, { costs: { payments: [{ cardIds: ['bears'] }] } }).ok).toBe(false)
      expect(game.cast('Champions of the Perfect').ok).toBe(false)
    })
    it('Champion of the Clachan exiles a Kithkin card from your hand; other Kithkin you control get +1/+1', () => {
      const alone = table()
      // It doesn't behold itself.
      expect(alone.cast('Champion of the Clachan', {}, { costs: { payments: [{ cardIds: ['Champion of the Clachan-spell'] }] } }).ok).toBe(false)
      const game = table()
      game.put(1, 'Kinsbaile Skirmisher', 'in-hand', 'handCards')
      const kithkin = game.put(1, 'Kinsbaile Skirmisher', 'kithkin')
      const theirs = game.put(2, 'Kinsbaile Skirmisher', 'theirs')
      game.run('Champion of the Clachan', {}, { costs: { payments: [{ cardIds: ['in-hand'] }] } })
      expect(game.zone(1, 'exileCards')).toContain('in-hand')
      const champion = game.find('Champion of the Clachan-spell')
      expect(game.view(kithkin)).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(theirs)).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(champion)).toMatchObject({ power: 4, toughness: 5 })
      game.kill(champion.id)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('in-hand')
    })
    it('Champions of the Shoal taps and stuns up to one creature on entering and on becoming tapped', () => {
      const game = table()
      game.put(1, 'Silvergill Adept', 'adept')
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.cast('Champions of the Shoal', {}, { costs: { payments: [{ cardIds: ['adept'] }] } })
      game.resolve()
      game.drain([['giant']])
      expect(giant.rotation).toBe(90)
      expect(getCounterAmount(giant, 'stun')).toBe(1)
      // Becoming tapped triggers it again; up to one: none chosen.
      const champions = game.find('Champions of the Shoal-spell')
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      champions.rotation = 90
      game.trigger([{ type: 'permanent-became-tapped', cardId: champions.id, seatId: 1, name: champions.name, typeLine: champions.type_line }])
      game.drain([['bears']])
      expect(bears.rotation).toBe(90)
      expect(getCounterAmount(bears, 'stun')).toBe(1)
      expect(getCounterAmount(giant, 'stun')).toBe(1)
    })
    it('Champion of the Path: another Elemental you control entering deals its power to each opponent', () => {
      const game = table()
      game.put(1, 'Flamekin Harbinger', 'harbinger')
      game.run('Champion of the Path', {}, { costs: { payments: [{ cardIds: ['harbinger'] }] } })
      expect(game.seats[1].lifeTotal).toBe(20)
      game.enter('Flamekin Harbinger', 'second')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.enter('Flamekin Harbinger', 'theirs', 2)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('EJ1B behold as an effect', () => {
    it('Sarkhan, Dragon Ascendant: you may behold a Dragon; if you do, a Treasure; a Dragon entering grows him', () => {
      const game = table()
      game.put(1, 'Shivan Dragon', 'dragon', 'handCards')
      const sarkhan = game.enter('Sarkhan, Dragon Ascendant', 'sarkhan')
      game.drain([['dragon']])
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      expect(game.zone(1, 'handCards')).toContain('dragon')
      game.enter('Sarkhan, Dragon Ascendant', 'declined')
      game.drain([[]])
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'declined')
      game.enter('Shivan Dragon', 'entering')
      game.drain()
      expect(getCounterAmount(sarkhan, '+1/+1')).toBe(1)
      const view = game.view(sarkhan)
      expect(view.keywords).toContain('Flying')
      expect(view.typeLine).toContain('Dragon')
      game.enter('Shivan Dragon', 'theirs', 2)
      game.drain()
      expect(getCounterAmount(sarkhan, '+1/+1')).toBe(1)
    })
  })

  function activateNoRefill(game: any, cardId: string) {
    return activateLandAbility(game.seats, game.state, 1, cardId, 0) as any
  }
})
