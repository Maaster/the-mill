// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, beginTurn, declareAttacker, declareBlocker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { table as makeTable } from './support/c3-table'
import { drainWithInspection as __imp_1_drain, find, lifeOf, named, untapAll } from './support/table-helpers'
import { declareAttackersDirect as attack, nextStep } from './support/combat-table'
import { drain as __imp_0_drain } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c44b-authored-creature-abilities", () => {
  const drain = __imp_0_drain
  // C44B: authored creatures with activated and static abilities.
  let cards: Map<string, any>
  const NAMES = ['Colossus of Akros', 'Sphinx of the Guildpact', 'Stronghold Overseer', 'Sawback Manticore', 'Warden of the Inner Sky',
    'Deathrite Shaman', 'Selvala, Explorer Returned', 'Captain America, Super-Soldier', 'Witch Engine', 'Reptil, Dinomorpher',
    'Lightning Bolt', 'Lightning Helix', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Plains', 'Island', 'Mountain', 'Forest', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const stats = (game: any, id: string, seat = 1) => { const v = game.view(game.onBattlefield(seat, id)); return [v.power, v.toughness] }
  const keywords = (game: any, id: string, seat = 1) => game.view(game.onBattlefield(seat, id)).keywords
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const act = (game: any, id: string, o: { index?: number, target?: string, seat?: number, costPayments?: any[] } = {}) =>
    activateLandAbility(game.seats, game.state, 1, id, o.index ?? 0, o.target, undefined, o.seat, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, o.costPayments) as any
  const run = (game: any, id: string, o: any = {}) => {
    const done = act(game, id, o)
    if (done.ok) drain(game)
    return done
  }
  const attack = (game: any, id: string) => {
    game.state.step = 'declareAttackers'
    game.state.attackers = []
    game.onBattlefield(1, id).rotation = 0
    game.view(game.onBattlefield(1, id))
    return (declareAttacker(game.seats, game.state, 1, id, 2) as any).ok === true
  }
  const graveyardCard = (game: any, seatIndex: number, name: string, id: string) =>
    game.seats[seatIndex].graveyardCards.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatIndex + 1 })

  describe('Colossus of Akros', () => {
    it('becomes monstrous for {10}, then has trample and can attack despite defender', () => {
      const game = table()
      game.put(1, 'Colossus of Akros', 'colossus')
      expect(keywords(game, 'colossus')).not.toContain('Trample')
      expect(attack(game, 'colossus')).toBe(false)
      dry(game, { colorless: 9 })
      expect(run(game, 'colossus').ok).toBe(false)
      dry(game, { colorless: 10 })
      const done = run(game, 'colossus')
      expect(done.ok, done.error).toBe(true)
      expect(stats(game, 'colossus')).toEqual([base('Colossus of Akros') + 10, base('Colossus of Akros', 'toughness') + 10])
      expect(keywords(game, 'colossus')).toContain('Trample')
      expect(keywords(game, 'colossus')).toContain('Indestructible')
      expect(attack(game, 'colossus')).toBe(true)
    })
    it('gets no more counters the second time', () => {
      const game = table()
      game.put(1, 'Colossus of Akros', 'colossus')
      dry(game, { colorless: 20 })
      expect(run(game, 'colossus').ok).toBe(true)
      expect(run(game, 'colossus').ok).toBe(true)
      expect(stats(game, 'colossus')[0]).toBe(base('Colossus of Akros') + 10)
    })
  })

  describe('Sphinx of the Guildpact', () => {
    it('is all colors, and hexproof from monocolored spells only', () => {
      const game = table()
      game.put(1, 'Sphinx of the Guildpact', 'sphinx')
      expect([...game.view(game.onBattlefield(1, 'sphinx')).colors].sort()).toEqual(['B', 'G', 'R', 'U', 'W'])
      game.state.activeSeatId = 2
      game.seats[1].manaCounters = { ...none, red: 3, white: 3 }
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'sphinx' }).ok).toBe(false)
      const helix = game.cast(2, 'Lightning Helix', 'helix', { targetCardId: 'sphinx' })
      expect(helix.ok, helix.error).toBe(true)
    })
  })

  describe('Stronghold Overseer', () => {
    it('gives shadow creatures +1/+0 and the others -1/-0 until end of turn', () => {
      const game = table()
      game.put(1, 'Stronghold Overseer', 'overseer')
      game.put(2, 'Grizzly Bears', 'bears')
      const overseer = stats(game, 'overseer')
      const bears = stats(game, 'bears', 2)
      dry(game, { black: 1 })
      expect(run(game, 'overseer').ok).toBe(false)
      dry(game, { black: 2 })
      expect(run(game, 'overseer').ok).toBe(true)
      expect(stats(game, 'overseer')).toEqual([overseer[0] + 1, overseer[1]])
      expect(stats(game, 'bears', 2)).toEqual([bears[0] - 1, bears[1]])
    })
  })

  describe('Sawback Manticore', () => {
    it('gains flying for {4}', () => {
      const game = table()
      game.put(1, 'Sawback Manticore', 'manticore')
      dry(game, { colorless: 4 })
      expect(run(game, 'manticore', { index: 0 }).ok).toBe(true)
      expect(keywords(game, 'manticore')).toContain('Flying')
    })
    it('deals 2 damage to an attacking or blocking creature, only while it is in combat and once each turn', () => {
      const game = table()
      game.put(1, 'Sawback Manticore', 'manticore')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'idle')
      dry(game, { colorless: 3 })
      expect(act(game, 'manticore', { index: 1, target: 'giant' }).ok).toBe(false)
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'manticore', seatId: 1, defenderSeatId: 2 }]
      game.state.blockers = [{ cardId: 'giant', attackerId: 'manticore' }]
      expect(act(game, 'manticore', { index: 1, target: 'idle' }).ok).toBe(false)
      const done = run(game, 'manticore', { index: 1, target: 'giant' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(2)
      expect(act(game, 'manticore', { index: 1, target: 'giant' }).ok).toBe(false)
    })
  })

  describe('Warden of the Inner Sky', () => {
    it('taps three untapped artifacts and creatures for a counter and scry at sorcery speed', () => {
      const game = table()
      game.put(1, 'Warden of the Inner Sky', 'warden')
      game.put(1, 'Grizzly Bears', 'a')
      game.put(1, 'Sol Ring', 'ring')
      expect(act(game, 'warden', { costPayments: [{ cardIds: ['a', 'ring'] }] }).ok).toBe(false)
      game.state.step = 'declareAttackers'
      expect(act(game, 'warden', { costPayments: [{ cardIds: ['warden', 'a', 'ring'] }] }).ok).toBe(false)
      game.state.step = 'precombatMain'
      const done = act(game, 'warden', { costPayments: [{ cardIds: ['warden', 'a', 'ring'] }] })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(game.state.pendingInspectionSeatId).toBe(1)
      expect(resolveInspection(game.seats[0], ['top'], [0]).ok).toBe(true)
      expect(getCounterAmount(game.onBattlefield(1, 'warden'), '+1/+1')).toBe(1)
      expect(game.onBattlefield(1, 'ring').rotation).toBe(90)
    })
    it('has flying and vigilance with three or more counters of any kind', () => {
      const game = table()
      const warden = game.put(1, 'Warden of the Inner Sky', 'warden')
      expect(keywords(game, 'warden')).not.toContain('Flying')
      warden.counters = { '+1/+1': 1, oil: 2 }
      expect(keywords(game, 'warden')).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
      warden.counters = { oil: 2 }
      expect(keywords(game, 'warden')).not.toContain('Flying')
    })
  })

  describe('Deathrite Shaman', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Deathrite Shaman', 'shaman')
      graveyardCard(game, 1, 'Forest', 'land')
      graveyardCard(game, 1, 'Lightning Bolt', 'bolt')
      graveyardCard(game, 0, 'Grizzly Bears', 'bears')
      return game
    }
    it('exiles a land card from a graveyard for one mana of any color', () => {
      const game = setup()
      dry(game)
      expect(act(game, 'shaman', { index: 0, target: 'bolt' }).ok).toBe(false)
      const done = act(game, 'shaman', { index: 0, target: 'land' })
      expect(done.ok, done.error).toBe(true)
      drain(game, ['R'])
      expect(game.seats[1].exileCards.map((card: any) => card.id)).toContain('land')
      expect(game.seats[0].manaCounters.red).toBe(1)
    })
    it('exiles an instant or sorcery card for {B}: each opponent loses 2 life', () => {
      const game = setup()
      dry(game, { black: 1 })
      expect(act(game, 'shaman', { index: 1, target: 'land' }).ok).toBe(false)
      const done = run(game, 'shaman', { index: 1, target: 'bolt' })
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[1].exileCards.map((card: any) => card.id)).toContain('bolt')
    })
    it('exiles a creature card for {G}: you gain 2 life', () => {
      const game = setup()
      dry(game, { green: 1 })
      expect(act(game, 'shaman', { index: 2, target: 'bolt' }).ok).toBe(false)
      const done = run(game, 'shaman', { index: 2, target: 'bears' })
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('bears')
    })
  })

  describe('Selvala, Explorer Returned', () => {
    it('adds {G} and gains 1 life for each nonland card revealed, then each player draws', () => {
      const game = table()
      game.put(1, 'Selvala, Explorer Returned', 'selvala')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'top-1', ownerSeatId: 1 })
      game.seats[1].mainDeck.push({ ...structuredClone(cards.get('Hill Giant')), id: 'top-2', ownerSeatId: 2 })
      dry(game)
      const done = run(game, 'selvala')
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[0].handCards.map((card: any) => card.id)).toContain('top-1')
      expect(game.seats[1].handCards.map((card: any) => card.id)).toContain('top-2')
    })
    it('adds nothing when only lands are revealed', () => {
      const game = table()
      game.put(1, 'Selvala, Explorer Returned', 'selvala')
      dry(game)
      expect(run(game, 'selvala').ok).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[0].handCards.length).toBe(1)
    })
  })

  describe('Captain America, Super-Soldier', () => {
    it('enters with a shield counter', () => {
      const game = table()
      dry(game, { white: 2, colorless: 1 })
      const cast = game.cast(1, 'Captain America, Super-Soldier', 'cap')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(getCounterAmount(game.onBattlefield(1, 'cap'), 'shield')).toBe(1)
    })
    it('gives you and other Heroes hexproof only while it has a shield counter', () => {
      const game = table()
      const cap = game.put(1, 'Captain America, Super-Soldier', 'cap')
      game.put(1, 'Reptil, Dinomorpher', 'hero')
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 2
      game.seats[1].manaCounters = { ...none, red: 9 }
      expect(game.cast(2, 'Lightning Bolt', 'bolt-1', { targetCardId: 'hero' }).ok).toBe(true)
      expect(game.cast(2, 'Lightning Bolt', 'bolt-2', { targetCardId: 'bears' }).ok).toBe(true)
      cap.counters = { shield: 1 }
      game.view(cap)
      expect(game.cast(2, 'Lightning Bolt', 'bolt-3', { targetCardId: 'hero' }).ok).toBe(false)
      expect(game.cast(2, 'Lightning Bolt', 'bolt-4', { targetCardId: 'bears' }).ok).toBe(true)
      expect(game.cast(2, 'Lightning Bolt', 'bolt-5', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.cast(2, 'Lightning Bolt', 'bolt-6', { targetCardId: 'cap' }).ok).toBe(true)
    })
  })

  describe('Witch Engine', () => {
    it('adds {B}{B}{B}{B} and gives control of itself to the target opponent', () => {
      const game = table()
      game.put(1, 'Witch Engine', 'engine')
      dry(game)
      expect(act(game, 'engine', { seat: 1 }).ok).toBe(false)
      const done = run(game, 'engine', { seat: 2 })
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[0].manaCounters.black).toBe(4)
      expect(game.onBattlefield(1, 'engine')).toBeUndefined()
      expect(game.onBattlefield(2, 'engine')).toBeDefined()
    })
  })
})

describe("c45b-authored-auras-and-upkeeps", () => {
  const drain = __imp_1_drain
  // C45B: authored Auras (fights, color-conditional statics, a granted firebreathing) and enchantments (a counter-and-Birds trigger, an upkeep tap-or-sacrifice with an attack tax, the Chants, snow damage, age-counter destruction).
  let cards: Map<string, any>
  const NAMES = ["Meltstrider's Resolve", 'Cartouche of Strength', 'Steel of the Godhead', 'Scourge of the Nobilis', 'Dovescape', 'Koskun Falls', "Tourach's Chant", "Thelon's Chant", 'Cold Snap', 'Wave of Terror',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Mountain', 'Plains', 'Swamp', 'Snow-Covered Island', 'Merfolk of the Pearl Trident', 'Sol Ring', 'Lightning Bolt', 'Char', 'Llanowar Elves', 'Giant Spider']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    const upkeepCost = (generic: number) => ({ 'Cumulative upkeep': { generic, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } })
    cards.get('Cold Snap').keywordCosts = upkeepCost(2)
    cards.get('Wave of Terror').keywordCosts = upkeepCost(1)
  })
  const table = () => makeTable(cards)
  const aura = (game: any, seatId: number, name: string, host: string, id = `aura-${name}-${host}`) => {
    const card = game.put(seatId, name, id)
    card.attachedToCardId = host
    return card
  }
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const keywords = (game: any, id: string) => game.view(find(game, id)).keywords

  describe('C45B casting', () => {
    it('casts each card for its mana cost', () => {
      const costs: Record<string, any> = { "Meltstrider's Resolve": { green: 1 }, 'Cartouche of Strength': { green: 1, colorless: 2 }, 'Koskun Falls': { black: 2, colorless: 2 },
        "Tourach's Chant": { black: 2, colorless: 1 }, "Thelon's Chant": { green: 2, colorless: 1 }, 'Cold Snap': { white: 1, colorless: 2 }, 'Wave of Terror': { black: 1, colorless: 2 } }
      for (const [name, cost] of Object.entries(costs)) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        const before = structuredClone(game.seats[0].manaCounters)
        const result = game.cast(1, name, 'card', /Resolve|Cartouche/.test(name) ? { targetCardId: 'bears' } : {})
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
      }
      const hybrid = table()
      hybrid.put(1, 'Grizzly Bears', 'bears')
      expect(hybrid.cast(1, 'Steel of the Godhead', 'steel', { targetCardId: 'bears' }, { hybridManaPayments: ['white'] }).ok).toBe(true)
      hybrid.resolve()
      const dove = hybrid.cast(1, 'Dovescape', 'dove', {}, { hybridManaPayments: ['white', 'white', 'blue'] })
      expect(dove.ok, dove.error).toBe(true)
    })
    it('refuses to enchant an opponent creature with a creature-you-control Aura', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast(1, "Meltstrider's Resolve", 'aura', { targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.cast(1, 'Cartouche of Strength', 'aura2', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })

  describe("C45B Meltstrider's Resolve", () => {
    it('has the enchanted creature fight up to one opposing creature, then gives +0/+2 and a one-blocker limit', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, "Meltstrider's Resolve", 'aura', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      drain(game, [{ value: 'giant' }])
      expect(find(game, 'giant').damageMarked).toBe(2)
      expect(find(game, 'bears').damageMarked).toBe(3)
      expect(stats(game, 'bears')).toEqual([2, 4])
      expect(find(game, 'bears')).toBeTruthy()
    })
    it("can't be blocked by more than one creature", () => {
      const game = table()
      game.put(1, 'Hill Giant', 'attacker')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Giant Spider', 'spider')
      aura(game, 1, "Meltstrider's Resolve", 'attacker')
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      expect((declareAttacker(game.seats, game.state, 1, 'attacker', 2) as any).ok).toBe(true)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.state.step = 'declareBlockers'
      game.state.blockers = []
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'attacker') as any).ok).toBe(true)
      expect((declareBlocker(game.seats, game.state, 2, 'spider', 'attacker') as any).ok).toBe(false)
    })
    it('can enter without a target (up to one) and still gives its bonuses', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, "Meltstrider's Resolve", 'aura', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      drain(game)
      expect(stats(game, 'bears')).toEqual([2, 4])
      expect(find(game, 'bears').damageMarked).toBe(0)
    })
  })

  describe('C45B Cartouche of Strength', () => {
    const play = (answers: any[]) => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Cartouche of Strength', 'aura', { targetCardId: 'giant' }).ok).toBe(true)
      game.resolve()
      drain(game, answers)
      return game
    }
    it('gives +1/+1 and trample, and fights the target when you say yes', () => {
      const game = play([{ value: 'bears' }, { value: 'yes' }])
      expect(stats(game, 'giant')).toEqual([4, 4])
      expect(keywords(game, 'giant')).toContain('Trample')
      expect(find(game, 'bears')).toBeUndefined()
      expect(find(game, 'giant').damageMarked).toBe(2)
    })
    it('does not fight when you decline', () => {
      const game = play([{ value: 'bears' }, { value: 'no' }])
      expect(find(game, 'bears')).toBeTruthy()
      expect(find(game, 'bears').damageMarked).toBe(0)
      expect(find(game, 'giant').damageMarked).toBe(0)
    })
  })

  describe('C45B Steel of the Godhead and Scourge of the Nobilis', () => {
    it('Steel gives +1/+1 and lifelink to a white creature, +1/+1 and unblockable to a blue one, and nothing to a green one', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'white')
      game.put(1, 'Merfolk of the Pearl Trident', 'blue')
      game.put(1, 'Grizzly Bears', 'green')
      for (const host of ['white', 'blue', 'green']) aura(game, 1, 'Steel of the Godhead', host)
      expect(stats(game, 'white')).toEqual([5, 5])
      expect(keywords(game, 'white')).toContain('Lifelink')
      expect(keywords(game, 'white')).not.toContain("Can't be blocked")
      expect(stats(game, 'blue')).toEqual([2, 2])
      expect(keywords(game, 'blue')).toContain("Can't be blocked")
      expect(keywords(game, 'blue')).not.toContain('Lifelink')
      expect(stats(game, 'green')).toEqual([2, 2])
      expect(keywords(game, 'green')).not.toContain('Lifelink')
    })
    it('Scourge gives a red creature +1/+1 and a {R/W} pump, a white creature +1/+1 and lifelink, and a green one nothing', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'red')
      game.put(1, 'Serra Angel', 'white')
      game.put(1, 'Grizzly Bears', 'green')
      for (const host of ['red', 'white', 'green']) aura(game, 1, 'Scourge of the Nobilis', host)
      expect(stats(game, 'red')).toEqual([4, 4])
      expect(keywords(game, 'red')).not.toContain('Lifelink')
      expect(stats(game, 'white')).toEqual([5, 5])
      expect(keywords(game, 'white')).toContain('Lifelink')
      expect(stats(game, 'green')).toEqual([2, 2])
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.activate('red').ok).toBe(false)
      game.seats[0].manaCounters.white = 1
      const result = game.activate('red', { hybrid: ['white'] })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(stats(game, 'red')).toEqual([5, 4])
      expect(game.activate('green').ok).toBe(false)
    })
  })

  describe('C45B Dovescape', () => {
    it("counters a noncreature spell of either player and gives the caster Birds equal to its mana value, but leaves creature spells alone", () => {
      const game = table()
      game.put(1, 'Dovescape', 'dove')
      const char = game.cast(1, 'Char', 'char', { targetSeatId: 2 })
      expect(char.ok, char.error).toBe(true)
      drain(game)
      expect(lifeOf(game, 2)).toBe(20)
      expect(game.seats[0].graveyardCards.some((card: any) => card.id === 'char')).toBe(true)
      expect(named(game, 1, 'Bird')).toHaveLength(3)
      expect(game.view(named(game, 1, 'Bird')[0]).keywords).toContain('Flying')
      game.state.prioritySeatId = 2
      const ring = game.cast(2, 'Lightning Bolt', 'ring', { targetSeatId: 1 })
      expect(ring.ok, ring.error).toBe(true)
      drain(game)
      expect(find(game, 'ring')).toBeUndefined()
      expect(named(game, 2, 'Bird')).toHaveLength(1)
      expect(named(game, 1, 'Bird')).toHaveLength(3)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(find(game, 'bears')).toBeTruthy()
      expect(named(game, 1, 'Bird')).toHaveLength(3)
    })
  })

  describe('C45B Koskun Falls', () => {
    it('keeps the enchantment when you tap an untapped creature, and sacrifices it with none to tap', () => {
      let game = table()
      game.put(1, 'Koskun Falls', 'falls')
      game.put(1, 'Grizzly Bears', 'bears')
      nextStep(game, 'untap', 1)
      drain(game, [{ cardIds: ['bears'] }])
      expect(find(game, 'falls')).toBeTruthy()
      expect(find(game, 'bears').rotation).not.toBe(0)
      game = table()
      game.put(1, 'Koskun Falls', 'falls')
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      nextStep(game, 'untap', 1)
      drain(game)
      expect(find(game, 'falls')).toBeUndefined()
    })
    it('lets the creature decline to tap and sacrifices it, and does not trigger at an opponent upkeep', () => {
      let game = table()
      game.put(1, 'Koskun Falls', 'falls')
      game.put(1, 'Grizzly Bears', 'bears')
      nextStep(game, 'untap', 1)
      drain(game, [{ cardIds: [] }])
      expect(find(game, 'falls')).toBeUndefined()
      expect(find(game, 'bears').rotation).toBe(0)
      game = table()
      game.put(1, 'Koskun Falls', 'falls')
      nextStep(game, 'untap', 2)
      expect(game.state.stack).toHaveLength(0)
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    })
    it('taxes {2} for each creature attacking you', () => {
      const game = table()
      game.put(1, 'Koskun Falls', 'falls')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Hill Giant', 'giant')
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      const first: any = declareAttacker(game.seats, game.state, 2, 'theirs', 1)
      expect(first.ok, first.error).toBe(true)
      expect(game.seats[1].manaCounters.colorless).toBe(1)
      expect((declareAttacker(game.seats, game.state, 2, 'giant', 1) as any).ok).toBe(false)
    })
  })

  describe('C45B Chants', () => {
    const chant = (name: string, land: string, otherLand: string) => {
      const make = () => {
        const game = table()
        game.put(1, name, 'chant')
        game.put(2, 'Grizzly Bears', 'bears')
        return game
      }
      it(`${name}: 3 damage to a player who puts a ${land} onto the battlefield unless they put a -1/-1 counter on a creature`, () => {
        let game = make()
        game.put(2, land, 'land')
        game.trigger([{ type: 'permanent-entered', cardId: 'land', seatId: 2 }])
        drain(game, [{ cardIds: [] }])
        expect(lifeOf(game, 2)).toBe(17)
        game = make()
        game.put(2, land, 'land')
        game.trigger([{ type: 'permanent-entered', cardId: 'land', seatId: 2 }])
        drain(game, [{ cardIds: ['bears'] }])
        expect(lifeOf(game, 2)).toBe(20)
        expect(game.view(game.seats[1].battlefieldCards.find((card: any) => card.id === 'bears')).power).toBe(1)
      })
      it(`${name}: ignores other lands, and is sacrificed at your upkeep unless you pay`, () => {
        let game = make()
        game.put(2, otherLand, 'land')
        game.trigger([{ type: 'permanent-entered', cardId: 'land', seatId: 2 }])
        expect(game.state.stack).toHaveLength(0)
        game = make()
        nextStep(game, 'untap', 1)
        drain(game, [{ value: 'decline' }])
        expect(find(game, 'chant')).toBeUndefined()
        game = make()
        nextStep(game, 'untap', 1)
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 9, red: 0, green: 9, colorless: 0 }
        drain(game, [{ value: 'pay' }])
        expect(find(game, 'chant')).toBeTruthy()
        expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.green).toBe(17)
      })
    }
    chant("Tourach's Chant", 'Forest', 'Island')
    chant("Thelon's Chant", 'Swamp', 'Island')
  })

  describe('C45B Cold Snap', () => {
    it("damages each player at their own upkeep for their snow lands, and never another player's", () => {
      const game = table()
      game.put(1, 'Cold Snap', 'snap')
      game.put(1, 'Snow-Covered Island', 'snow1')
      game.put(1, 'Island', 'plain1')
      game.put(2, 'Snow-Covered Island', 'snow2')
      game.put(2, 'Snow-Covered Island', 'snow3')
      nextStep(game, 'untap', 2)
      drain(game)
      expect(lifeOf(game, 2)).toBe(18)
      expect(lifeOf(game, 1)).toBe(20)
      nextStep(game, 'untap', 1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 9 }
      drain(game, [{ value: 'pay' }, { value: 'pay' }])
      expect(find(game, 'snap')).toBeTruthy()
      expect(game.seats[0].manaCounters.colorless).toBe(7)
      expect(lifeOf(game, 1)).toBe(19)
    })
  })

  describe('C45B Wave of Terror', () => {
    it('destroys each creature whose mana value equals its age counters at your draw step, not others, and not at an opponent draw step', () => {
      const make = () => {
        const game = table()
        game.put(1, 'Wave of Terror', 'wave').counters = { age: 2 }
        game.put(1, 'Hill Giant', 'three')
        game.put(1, 'Grizzly Bears', 'two')
        game.put(2, 'Giant Spider', 'five')
        game.put(2, 'Llanowar Elves', 'one')
        return game
      }
      const age = (game: any, value: number) => { const wave = find(game, 'wave'); wave.counters = { age: value }; wave.ageCounters = value }
      const game = make()
      age(game, 2)
      nextStep(game, 'upkeep', 1)
      drain(game)
      expect(find(game, 'two')).toBeUndefined()
      expect(find(game, 'three')).toBeTruthy()
      expect(find(game, 'one')).toBeTruthy()
      const theirs = make()
      age(theirs, 2)
      nextStep(theirs, 'upkeep', 2)
      drain(theirs)
      expect(find(theirs, 'two')).toBeTruthy()
    })
  })
})

describe("c45c-authored-sagas-and-enchantments", () => {
  const drain = __imp_1_drain
  // C45C: authored Sagas (face form, `chapter` abilities, reached by the game's own lore counter) and enchantments with counters, tokens, mill and a life-total change.
  let cards: Map<string, any>
  const NAMES = ["Chainer's Torment", 'Korvold and the Noble Thief', "The Huntsman's Redemption", 'Birth of the Imperium', 'The Night of the Doctor', 'Paradox Zone', 'Sigil of Myrkul', 'Killer Service', "Death's Oasis", 'Form of the Dinosaur',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Mountain', 'Swamp', 'Plains', 'Llanowar Elves', 'Lightning Bolt', 'Isamaru, Hound of Konda', 'Sol Ring']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  // Resolves the top of the stack once, as the server does (the table helper queues the resolution's events a second time).
  const table = () => {
    const game = makeTable(cards)
    game.resolve = () => {
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      return resolved
    }
    return game
  }
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const plus = (game: any, id: string) => getCounterAmount(find(game, id), '+1/+1')
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${seatId}-${index}`, ownerSeatId: seatId }))
  }
  const refill = (game: any) => game.seats.forEach((seat: any) => { seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } })
  // The Saga's next chapter, as the game adds it: the lore counter comes with the turn's step change (the engine adds it as the upkeep begins).
  const advance = (game: any) => {
    game.state.step = 'draw'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
    game.state.step = 'precombatMain'
    refill(game)
  }
  const cast = (game: any, name: string) => {
    const result = game.cast(1, name, 'saga')
    expect(result.ok, `${name}: ${result.error}`).toBe(true)
    game.resolve()
  }

  describe('C45C casting', () => {
    it('casts each card for its mana cost; a Saga comes in with a lore counter', () => {
      const costs: Record<string, any> = { "Chainer's Torment": { black: 1, colorless: 3 }, 'Korvold and the Noble Thief': { red: 1, colorless: 3 }, "The Huntsman's Redemption": { green: 1, colorless: 2 },
        'Birth of the Imperium': { white: 1, blue: 1, black: 1, colorless: 2 }, 'The Night of the Doctor': { white: 2, colorless: 4 }, 'Paradox Zone': { green: 1, colorless: 4 },
        'Sigil of Myrkul': { black: 1, colorless: 2 }, 'Killer Service': { green: 1, colorless: 2 }, "Death's Oasis": { white: 1, black: 1, green: 1 }, 'Form of the Dinosaur': { red: 2, colorless: 4 } }
      for (const [name, cost] of Object.entries(costs)) {
        const game = table()
        const before = structuredClone(game.seats[0].manaCounters)
        const result = game.cast(1, name, 'card')
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
        game.resolve()
        expect(find(game, 'card'), name).toBeTruthy()
        if (/Torment|Korvold|Huntsman|Imperium|Doctor/.test(name)) expect(find(game, 'card').loreCounters, name).toBe(1)
      }
    })
  })

  describe("C45C Chainer's Torment", () => {
    it('drains 2 in chapters I and II, then makes an X/X Nightmare Horror (X = half your life, rounded up) that deals X damage to you; the Saga leaves after III', () => {
      const game = table()
      game.seats[0].lifeTotal = 25
      cast(game, "Chainer's Torment")
      drain(game)
      expect([lifeOf(game, 1), lifeOf(game, 2)]).toEqual([27, 18])
      advance(game)
      drain(game)
      expect([lifeOf(game, 1), lifeOf(game, 2)]).toEqual([29, 16])
      advance(game)
      drain(game)
      const [horror] = named(game, 1, 'Nightmare Horror')
      expect(horror).toBeTruthy()
      expect(game.view(horror).power).toBe(15)
      expect(game.view(horror).toughness).toBe(15)
      expect(lifeOf(game, 1)).toBe(14)
      expect(find(game, 'saga')).toBeUndefined()
    })
  })

  describe('C45C Korvold and the Noble Thief', () => {
    it('creates a Treasure in chapters I and II, then exiles the top three cards of the target opponent\'s library', () => {
      const game = table()
      library(game, 2, ['Island', 'Forest', 'Mountain', 'Swamp', 'Plains'])
      library(game, 1, ['Plains', 'Plains'])
      cast(game, 'Korvold and the Noble Thief')
      drain(game)
      expect(named(game, 1, 'Treasure')).toHaveLength(1)
      advance(game)
      drain(game)
      expect(named(game, 1, 'Treasure')).toHaveLength(2)
      advance(game)
      drain(game, [{ value: '2' }])
      // The exiled cards are tracked in the exile zone of the player who may play them (the engine's form of "you may play those cards").
      expect(game.seats[0].exileCards).toHaveLength(3)
      expect(game.seats[0].exileCards.every((card: any) => card.ownerSeatId === 2)).toBe(true)
      expect(game.seats[1].mainDeck).toHaveLength(2)
      expect(game.seats[0].mainDeck).toHaveLength(2)
      expect(find(game, 'saga')).toBeUndefined()
    })
  })

  describe("C45C The Huntsman's Redemption", () => {
    it('makes a 3/3 Beast; chapter II sacrifices a creature to fetch a creature or basic land, and does nothing if you decline', () => {
      const game = table()
      library(game, 1, ['Island', 'Lightning Bolt', 'Forest', 'Grizzly Bears'])
      cast(game, "The Huntsman's Redemption")
      drain(game)
      const [beast] = named(game, 1, 'Beast')
      expect(game.view(beast).power).toBe(3)
      advance(game)
      drain(game, [{ cardIds: [] }])
      expect(named(game, 1, 'Beast')).toHaveLength(1)
      expect(game.seats[0].handCards).toHaveLength(0)
    })
    it('sacrifices the chosen creature and puts a creature or basic land card from the library into your hand', () => {
      const game = table()
      library(game, 1, ['Island', 'Lightning Bolt', 'Forest', 'Grizzly Bears'])
      game.put(1, 'Hill Giant', 'giant')
      cast(game, "The Huntsman's Redemption")
      drain(game)
      advance(game)
      drain(game, [{ cardIds: ['giant'] }], ['lib-1-3'])
      expect(find(game, 'giant')).toBeUndefined()
      expect(game.seats[0].handCards.map((card: any) => card.name)).toEqual(['Grizzly Bears'])
      expect(game.seats[0].mainDeck.some((card: any) => card.name === 'Lightning Bolt')).toBe(true)
    })
    it('gives up to two target creatures +2/+2 and trample until end of turn in chapter III', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      cast(game, "The Huntsman's Redemption")
      drain(game)
      advance(game)
      drain(game, [{ cardIds: [] }])
      advance(game)
      drain(game, [{ cardIds: ['bears', 'giant'] }, { value: 'bears' }, { value: 'giant' }])
      expect(stats(game, 'bears')).toEqual([4, 4])
      expect(stats(game, 'giant')).toEqual([5, 5])
      expect(game.view(find(game, 'bears')).keywords).toContain('Trample')
    })
  })

  describe('C45C Birth of the Imperium', () => {
    it('makes a 2/2 vigilance Warrior per opponent, makes the opponent sacrifice a creature, and draws two only if they control fewer creatures', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'b2')
      library(game, 1, ['Island', 'Island', 'Island', 'Island'])
      cast(game, 'Birth of the Imperium')
      drain(game)
      const [warrior] = named(game, 1, 'Astartes Warrior')
      expect(named(game, 1, 'Astartes Warrior')).toHaveLength(1)
      expect(game.view(warrior).keywords).toContain('Vigilance')
      advance(game)
      drain(game, [{ cardIds: ['b1'] }])
      expect(find(game, 'b1')).toBeUndefined()
      expect(find(game, 'b2')).toBeTruthy()
      // One creature each: the opponent doesn't control fewer.
      advance(game)
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(0)
    })
    it('draws two cards when the opponent controls fewer creatures', () => {
      const game = table()
      library(game, 1, ['Island', 'Island', 'Island', 'Island'])
      cast(game, 'Birth of the Imperium')
      drain(game)
      game.put(1, 'Hill Giant', 'giant')
      advance(game)
      drain(game)
      advance(game)
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(find(game, 'saga')).toBeUndefined()
    })
  })

  describe('C45C The Night of the Doctor', () => {
    it('destroys every creature, then returns a legendary creature card from your graveyard with the counter you choose, and leaves after chapter II', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru', 'graveyardCards')
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      cast(game, 'The Night of the Doctor')
      drain(game)
      expect(find(game, 'mine')).toBeUndefined()
      expect(find(game, 'theirs')).toBeUndefined()
      advance(game)
      drain(game, [{ value: 'isamaru' }, { value: 'lifelink' }])
      expect(find(game, 'isamaru')).toBeTruthy()
      expect(find(game, 'angel')).toBeUndefined()
      expect(getCounterAmount(find(game, 'isamaru'), 'lifelink')).toBe(1)
      expect(getCounterAmount(find(game, 'isamaru'), 'first strike')).toBe(0)
      expect(find(game, 'saga')).toBeUndefined()
    })
  })

  describe('C45C Paradox Zone', () => {
    it('enters with a growth counter, doubles them each of your end steps and makes a Fractal with that many +1/+1 counters; not at an opponent end step', () => {
      const game = table()
      cast(game, 'Paradox Zone')
      expect(getCounterAmount(find(game, 'saga'), 'growth')).toBe(1)
      nextStep(game, 'postcombatMain', 2)
      drain(game)
      expect(named(game, 1, 'Fractal')).toHaveLength(0)
      nextStep(game, 'postcombatMain', 1)
      drain(game)
      expect(getCounterAmount(find(game, 'saga'), 'growth')).toBe(2)
      expect(named(game, 1, 'Fractal')).toHaveLength(1)
      expect(plus(game, named(game, 1, 'Fractal')[0].id)).toBe(2)
      nextStep(game, 'postcombatMain', 1)
      drain(game)
      expect(getCounterAmount(find(game, 'saga'), 'growth')).toBe(4)
      expect(named(game, 1, 'Fractal').map((card: any) => plus(game, card.id)).sort()).toEqual([2, 4])
    })
  })

  describe('C45C Sigil of Myrkul', () => {
    const combat = (creatures: number) => {
      const game = table()
      game.put(1, 'Sigil of Myrkul', 'sigil')
      game.put(1, 'Grizzly Bears', 'bears')
      for (let i = 0; i < creatures; i += 1) game.put(1, 'Llanowar Elves', `gy-${i}`, 'graveyardCards')
      library(game, 1, ['Island', 'Island'])
      nextStep(game, 'precombatMain', 1)
      return game
    }
    it('mills a card each of your combats, and puts a +1/+1 counter and deathtouch on a creature with four or more creature cards in your graveyard', () => {
      const game = combat(4)
      drain(game, [{ value: 'bears' }])
      expect(game.seats[0].graveyardCards).toHaveLength(5)
      expect(plus(game, 'bears')).toBe(1)
      expect(game.view(find(game, 'bears')).keywords).toContain('Deathtouch')
    })
    it('only mills with three creature cards in your graveyard, and not at an opponent combat', () => {
      const game = combat(3)
      drain(game)
      expect(game.seats[0].graveyardCards).toHaveLength(4)
      expect(plus(game, 'bears')).toBe(0)
      const theirs = table()
      theirs.put(1, 'Sigil of Myrkul', 'sigil')
      library(theirs, 1, ['Island'])
      nextStep(theirs, 'precombatMain', 2)
      drain(theirs)
      expect(theirs.seats[0].graveyardCards).toHaveLength(0)
    })
  })

  describe('C45C Killer Service', () => {
    it('creates a Food per opponent, and at your end step pays {2} and sacrifices a token for a 4/4 Rhino Warrior', () => {
      const game = table()
      cast(game, 'Killer Service')
      drain(game)
      expect(named(game, 1, 'Food')).toHaveLength(1)
      nextStep(game, 'postcombatMain', 1)
      refill(game)
      const before = game.seats[0].manaCounters.colorless
      drain(game, [{ cardIds: [named(game, 1, 'Food')[0].id] }, { value: 'pay' }])
      expect(named(game, 1, 'Food')).toHaveLength(0)
      const [rhino] = named(game, 1, 'Rhino Warrior')
      expect(game.view(rhino)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.seats[0].manaCounters.colorless).toBe(before - 2)
    })
    it('does nothing when you decline, or can\'t pay', () => {
      const game = table()
      cast(game, 'Killer Service')
      drain(game)
      nextStep(game, 'postcombatMain', 1)
      refill(game)
      drain(game, [{ cardIds: [] }])
      expect(named(game, 1, 'Food')).toHaveLength(1)
      expect(named(game, 1, 'Rhino Warrior')).toHaveLength(0)
      nextStep(game, 'postcombatMain', 1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      drain(game, [{ cardIds: [named(game, 1, 'Food')[0].id] }, { value: 'decline' }])
      expect(named(game, 1, 'Food')).toHaveLength(1)
      expect(named(game, 1, 'Rhino Warrior')).toHaveLength(0)
    })
  })

  describe("C45C Death's Oasis", () => {
    it('mills two and returns a creature card of lesser mana value when your nontoken creature dies, and ignores tokens and opposing creatures', () => {
      const game = table()
      game.put(1, "Death's Oasis", 'oasis')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Grizzly Bears', 'cheap', 'graveyardCards')
      game.put(1, 'Serra Angel', 'expensive', 'graveyardCards')
      library(game, 1, ['Island', 'Island', 'Island'])
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'theirs' }).ok).toBe(true)
      drain(game)
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      expect(game.seats[0].graveyardCards).toHaveLength(3)
      expect(game.cast(1, 'Lightning Bolt', 'bolt2', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game, [{ cardIds: ['cheap'] }])
      expect(find(game, 'giant')).toBeUndefined()
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['cheap'])
      expect(game.seats[0].graveyardCards.some((card: any) => card.id === 'expensive')).toBe(true)
      expect(game.seats[0].mainDeck).toHaveLength(1)
    })
    it('sacrifices itself for {1} to gain life equal to the greatest mana value among your creatures', () => {
      const game = table()
      game.put(1, "Death's Oasis", 'oasis')
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'bears')
      const result = game.activate('oasis')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(find(game, 'oasis')).toBeUndefined()
      expect(lifeOf(game, 1)).toBe(25)
    })
  })

  describe('C45C Form of the Dinosaur', () => {
    it('sets your life to 15 as it enters, then each upkeep deals 15 damage to an opposing creature that deals damage equal to its power to you', () => {
      const game = table()
      game.seats[0].lifeTotal = 31
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 'Form of the Dinosaur')
      drain(game)
      expect(lifeOf(game, 1)).toBe(15)
      nextStep(game, 'untap', 2)
      expect(game.state.stack).toHaveLength(0)
      nextStep(game, 'untap', 1)
      drain(game, [{ value: 'giant' }])
      expect(find(game, 'giant')).toBeUndefined()
      expect(find(game, 'mine')).toBeTruthy()
      expect(lifeOf(game, 1)).toBe(12)
    })
  })
})

describe("c45d-authored-enchantments-untap-counters", () => {
  const drain = __imp_1_drain
  // C45D: authored enchantments and Auras: the "don't untap" family, Living Artifact's damage counters, Historian's Wisdom, Stolen Strategy, a tap-counting Quest, Assault Formation, a domain cost reduction with exile, and a clash for control.
  let cards: Map<string, any>
  const NAMES = ['Dream Tides', 'Mudslide', 'Magnetic Mountain', "Thelon's Curse", 'Living Artifact', "Historian's Wisdom", 'Stolen Strategy', 'Quest for Renewal', 'Assault Formation', 'Leyline Binding', 'Captivating Glance', 'Wall of Wood', 'Plains',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Merfolk of the Pearl Trident', 'Island', 'Forest', 'Mountain', 'Swamp', 'Sol Ring', 'Lightning Bolt', 'Llanowar Elves', 'Giant Spider']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })
  const table = () => makeTable(cards)
  const aura = (game: any, seatId: number, name: string, host: string, id = `aura-${name}-${host}`) => {
    const card = game.put(seatId, name, id)
    card.attachedToCardId = host
    return card
  }
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const tapped = (game: any, id: string) => find(game, id).rotation === 90
  const tap = (game: any, ...ids: string[]) => ids.forEach((id) => { find(game, id).rotation = 90 })
  const pool = (game: any, seatId: number, amounts: Record<string, number>) => { game.seats[seatId - 1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...amounts } }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${seatId}-${index}`, ownerSeatId: seatId }))
  }

  describe('C45D casting', () => {
    it('casts each card for its mana cost', () => {
      const costs: Record<string, any> = { 'Dream Tides': { blue: 2, colorless: 2 }, Mudslide: { red: 1, colorless: 2 }, 'Magnetic Mountain': { red: 2, colorless: 1 }, "Thelon's Curse": { green: 2 },
        'Living Artifact': { green: 1 }, "Historian's Wisdom": { green: 1, colorless: 2 }, 'Stolen Strategy': { red: 1, colorless: 4 } }
      for (const [name, cost] of Object.entries(costs)) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Sol Ring', 'ring')
        const before = structuredClone(game.seats[0].manaCounters)
        const target = name === 'Living Artifact' ? 'ring' : 'bears'
        const result = game.cast(1, name, 'card', /Artifact|Wisdom/.test(name) ? { targetCardId: target } : {})
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
      }
    })
    it('refuses to put Living Artifact on a creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Living Artifact', 'aura', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe("C45D the don't-untap enchantments", () => {
    // [name, a locked creature, a creature that untaps normally (or none), the mana pool that pays for one, for two]
    const family: [string, string, string | null, Record<string, number>, number][] = [
      ['Dream Tides', 'Serra Angel', null, { colorless: 2 }, 2],
      ['Mudslide', 'Hill Giant', 'Serra Angel', { colorless: 2 }, 2],
      ['Magnetic Mountain', 'Merfolk of the Pearl Trident', 'Hill Giant', { colorless: 4 }, 4],
      ["Thelon's Curse", 'Merfolk of the Pearl Trident', 'Hill Giant', { blue: 1 }, 1],
    ]
    for (const [name, lockedName, freeName, onePool, per] of family) {
      const setup = () => {
        const game = table()
        game.put(1, name, 'card')
        game.put(1, lockedName, 'locked')
        if (freeName) game.put(1, freeName, 'free')
        tap(game, 'locked', ...(freeName ? ['free'] : []))
        refreshBattlefieldRuleEffects(game.seats, game.state)
        return game
      }
      it(`${name}: the creatures it names don't untap in their untap step; others do`, () => {
        const game = setup()
        game.state = Object.assign(game.state, beginTurn(game.seats, game.state, 1))
        expect(tapped(game, 'locked')).toBe(true)
        if (freeName) expect(tapped(game, 'free')).toBe(false)
      })
      it(`${name}: at each player's upkeep the player may pay ${per} per chosen creature to untap it, or decline`, () => {
        let game = setup()
        nextStep(game, 'untap', 1)
        pool(game, 1, onePool)
        drain(game, [{ cardIds: ['locked'] }, { value: 'pay' }])
        expect(tapped(game, 'locked')).toBe(false)
        expect(Object.values(game.seats[0].manaCounters).reduce((total: number, amount: any) => total + amount, 0)).toBe(0)
        game = setup()
        nextStep(game, 'untap', 1)
        pool(game, 1, onePool)
        drain(game, [{ cardIds: ['locked'] }, { value: 'decline' }])
        expect(tapped(game, 'locked')).toBe(true)
        game = setup()
        nextStep(game, 'untap', 1)
        pool(game, 1, onePool)
        drain(game, [{ cardIds: [] }])
        expect(tapped(game, 'locked')).toBe(true)
        expect(Object.values(game.seats[0].manaCounters).reduce((total: number, amount: any) => total + amount, 0)).toBe(per)
      })
    }
    it('lets the opponent untap their own creature at their upkeep, and a creature the enchantment does not name is not offered', () => {
      const game = table()
      game.put(1, 'Magnetic Mountain', 'card')
      game.put(2, 'Merfolk of the Pearl Trident', 'theirs')
      game.put(2, 'Hill Giant', 'giant')
      tap(game, 'theirs', 'giant')
      nextStep(game, 'untap', 2)
      pool(game, 2, { colorless: 4 })
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice.chooserSeatId).toBe(2)
      expect(choice.decision.options.map((option: any) => option.id)).toEqual(['theirs'])
      drain(game, [{ cardIds: ['theirs'] }, { value: 'pay' }])
      expect(tapped(game, 'theirs')).toBe(false)
    })
    it("Dream Tides doesn't offer green creatures", () => {
      const game = table()
      game.put(1, 'Dream Tides', 'card')
      game.put(1, 'Grizzly Bears', 'green')
      game.put(1, 'Serra Angel', 'white')
      tap(game, 'green', 'white')
      nextStep(game, 'untap', 1)
      game.resolve()
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['white'])
    })
  })

  describe('C45D Living Artifact', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'bears')
      aura(game, 1, 'Living Artifact', 'ring', 'artifact-aura')
      return game
    }
    it("puts vitality counters equal to the damage dealt to you, and not for damage to a creature or another player", () => {
      const game = setup()
      game.state.prioritySeatId = 2
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(getCounterAmount(find(game, 'artifact-aura'), 'vitality')).toBe(3)
      expect(lifeOf(game, 1)).toBe(17)
      expect(game.cast(2, 'Lightning Bolt', 'bolt2', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.cast(1, 'Lightning Bolt', 'bolt3', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(getCounterAmount(find(game, 'artifact-aura'), 'vitality')).toBe(3)
    })
    it('lets you remove a vitality counter at your upkeep to gain 1 life, or decline, and does nothing without one', () => {
      const game = setup()
      find(game, 'artifact-aura').counters = { vitality: 2 }
      nextStep(game, 'untap', 1)
      drain(game, [{ value: 'yes' }])
      expect(getCounterAmount(find(game, 'artifact-aura'), 'vitality')).toBe(1)
      expect(lifeOf(game, 1)).toBe(21)
      nextStep(game, 'untap', 1)
      drain(game, [{ value: 'no' }])
      expect(getCounterAmount(find(game, 'artifact-aura'), 'vitality')).toBe(1)
      expect(lifeOf(game, 1)).toBe(21)
      find(game, 'artifact-aura').counters = {}
      nextStep(game, 'untap', 1)
      drain(game, [{ value: 'yes' }])
      expect(lifeOf(game, 1)).toBe(21)
    })
  })

  describe("C45D Historian's Wisdom", () => {
    const cast = (host: string, others: (g?: any) => void = () => {}) => {
      const game = table()
      library(game, 1, ['Island', 'Island'])
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sol Ring', 'ring')
      others.call(game, game)
      const result = game.cast(1, "Historian's Wisdom", 'aura', { targetCardId: host })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      drain(game)
      return game
    }
    it('draws a card when it enters on the creature with the greatest power (a tie counts), and gives +2/+1 to a creature', () => {
      const game = cast('bears')
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(stats(game, 'bears')).toEqual([4, 3])
      const tied = table()
      library(tied, 1, ['Island'])
      tied.put(1, 'Grizzly Bears', 'bears')
      tied.put(2, 'Grizzly Bears', 'theirs')
      expect(tied.cast(1, "Historian's Wisdom", 'aura', { targetCardId: 'bears' }).ok).toBe(true)
      tied.resolve()
      drain(tied)
      expect(tied.seats[0].handCards).toHaveLength(1)
    })
    it("doesn't draw when a creature has more power, or when it enchants an artifact, and an artifact gets no bonus", () => {
      const bigger = cast('bears', (g) => { g.put(2, 'Hill Giant', 'giant').plusOneCounters = 2 })
      expect(bigger.seats[0].handCards).toHaveLength(0)
      expect(stats(bigger, 'bears')).toEqual([4, 3])
      const artifact = cast('ring')
      expect(artifact.seats[0].handCards).toHaveLength(0)
      expect(find(artifact, 'aura').attachedToCardId).toBe('ring')
      expect(stats(artifact, 'bears')).toEqual([2, 2])
    })
  })

  describe('C45D Stolen Strategy', () => {
    it("exiles the top card of each opponent's library at your upkeep and lets you cast it this turn, and does nothing at an opponent's upkeep", () => {
      const game = table()
      game.put(1, 'Stolen Strategy', 'card')
      library(game, 2, ['Island', 'Lightning Bolt'])
      nextStep(game, 'untap', 2)
      drain(game)
      expect(game.seats[1].mainDeck).toHaveLength(2)
      nextStep(game, 'untap', 1)
      drain(game)
      expect(game.seats[1].mainDeck).toHaveLength(1)
      const exiled = [...game.seats[0].exileCards, ...game.seats[1].exileCards]
      expect(exiled.map((card: any) => card.name)).toEqual(['Lightning Bolt'])
      expect(Object.keys(exiled[0]).filter((key) => /permission|playable|castable/i.test(key)).length).toBeGreaterThan(0)
    })
  })

  describe('C45D Quest for Renewal', () => {
    it('puts a quest counter on a yes when your creature becomes tapped (an attack), not for an opponent creature, and not on a no', () => {
      const game = table()
      game.put(1, 'Quest for Renewal', 'quest')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, ['bears'])
      drain(game, [{ value: 'yes' }])
      expect(getCounterAmount(find(game, 'quest'), 'quest')).toBe(1)
      untapAll(game)
      attack(game, ['bears'])
      drain(game, [{ value: 'no' }])
      expect(getCounterAmount(find(game, 'quest'), 'quest')).toBe(1)
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      attack(game, ['giant'], 1)
      drain(game)
      expect(getCounterAmount(find(game, 'quest'), 'quest')).toBe(1)
    })
    it("untaps your creatures in each other player's untap step only with four or more quest counters", () => {
      for (const [counters, tappedAfter] of [[3, true], [4, false]] as const) {
        const game = table()
        const quest = game.put(1, 'Quest for Renewal', 'quest')
        quest.counters = { quest: counters }
        game.put(1, 'Grizzly Bears', 'bears')
        tap(game, 'bears')
        refreshBattlefieldRulesFor(game)
        game.state = Object.assign(game.state, beginTurn(game.seats, game.state, 2))
        expect(tapped(game, 'bears'), `${counters} counters`).toBe(tappedAfter)
      }
    })
  })
  const refreshBattlefieldRulesFor = (game: any) => refreshBattlefieldRuleEffects(game.seats, game.state)

  describe('C45D Assault Formation', () => {
    const combatDamage = (game: any, id: string) => {
      game.state.activeSeatId = 1
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      game.state.blockers = []
      refreshBattlefieldRulesFor(game)
      const declared: any = declareAttacker(game.seats, game.state, 1, id, 2)
      expect(declared.ok, declared.error).toBe(true)
      game.state.step = 'combatDamage'
      const result: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      if (result.turnState) Object.assign(game.state, result.turnState)
    }
    it('makes your creatures assign combat damage equal to their toughness, and only yours', () => {
      const game = table()
      game.put(1, 'Assault Formation', 'formation')
      game.put(1, 'Giant Spider', 'spider')
      combatDamage(game, 'spider')
      expect(lifeOf(game, 2)).toBe(16)
      const theirs = table()
      theirs.put(2, 'Assault Formation', 'formation')
      theirs.put(1, 'Giant Spider', 'spider')
      combatDamage(theirs, 'spider')
      expect(lifeOf(theirs, 2)).toBe(18)
    })
    it('lets a creature with defender attack this turn for {G}, only a creature with defender can be chosen, and {2}{G} gives your creatures +0/+1', () => {
      const game = table()
      game.put(1, 'Assault Formation', 'formation')
      game.put(1, 'Wall of Wood', 'wall')
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      refreshBattlefieldRulesFor(game)
      expect((declareAttacker(game.seats, game.state, 1, 'wall', 2) as any).ok).toBe(false)
      expect(game.activate('formation', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
      const result = game.activate('formation', { index: 0, targetCardId: 'wall' })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      refreshBattlefieldRulesFor(game)
      expect((declareAttacker(game.seats, game.state, 1, 'wall', 2) as any).ok).toBe(true)
      const pump = game.activate('formation', { index: 1 })
      expect(pump.ok, pump.error).toBe(true)
      drain(game)
      expect(stats(game, 'bears')).toEqual([2, 3])
      expect(stats(game, 'wall')).toEqual([0, 4])
    })
  })

  describe('C45D Leyline Binding', () => {
    it('costs {1} less for each basic land type among your lands, has flash, and exiles an opposing nonland permanent', () => {
      const game = table()
      game.put(1, 'Plains', 'plains')
      game.put(1, 'Plains', 'plains2')
      game.put(1, 'Island', 'island')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(2, 'Forest', 'forest')
      game.put(1, 'Hill Giant', 'mine')
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 1
      const before = structuredClone(game.seats[0].manaCounters)
      const result = game.cast(1, 'Leyline Binding', 'binding')
      expect(result.ok, result.error).toBe(true)
      expect(before.white - game.seats[0].manaCounters.white).toBe(1)
      const spent = Object.keys(before).reduce((total, key) => total + before[key] - game.seats[0].manaCounters[key], 0)
      expect(spent).toBe(4)
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice.decision.options.map((option: any) => option.value)).toEqual(['theirs'])
      game.answer(1, { value: 'theirs' })
      drain(game)
      expect(find(game, 'theirs')).toBeUndefined()
      expect(find(game, 'mine')).toBeTruthy()
      expect(find(game, 'forest')).toBeTruthy()
      expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['theirs'])
    })
  })

  describe('C45D Captivating Glance', () => {
    // The top card of a library is the last card of `mainDeck`.
    const play = (mine: string, theirs: string, giantSeat: number) => {
      const game = table()
      game.put(giantSeat, 'Hill Giant', 'giant')
      aura(game, 1, 'Captivating Glance', 'giant', 'glance')
      library(game, 1, ['Island', mine])
      library(game, 2, ['Island', theirs])
      nextStep(game, 'postcombatMain', 1)
      drain(game, [], [], 'top')
      return game
    }
    const controller = (game: any) => game.seats.find((seat: any) => seat.battlefieldCards.some((card: any) => card.id === 'giant')).id
    it('gives you control of the enchanted creature when you win the clash', () => {
      expect(controller(play('Serra Angel', 'Grizzly Bears', 2))).toBe(1)
    })
    it('gives the opponent control when they win or tie', () => {
      expect(controller(play('Grizzly Bears', 'Serra Angel', 1))).toBe(2)
      expect(controller(play('Serra Angel', 'Serra Angel', 1))).toBe(2)
    })
    it('keeps the creature where it is when the winner already controls it, and does nothing at an opponent end step', () => {
      expect(controller(play('Serra Angel', 'Grizzly Bears', 1))).toBe(1)
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      aura(game, 1, 'Captivating Glance', 'giant', 'glance')
      nextStep(game, 'postcombatMain', 2)
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("c45e-authored-enchantments-returns-and-grants", () => {
  const drain = __imp_1_drain
  // C45E: authored enchantments: a death return with a finality counter, affinity with landfall tokens, granted enters triggers, a revolt end-step reveal, a sacrifice-and-search and a look-at-the-top quest.
  let cards: Map<string, any>
  const NAMES = ['Thunderbolts Conspiracy', 'Sapling Nursery', 'Clash of Realities', 'Aid from the Cowl', 'Enigmatic Incarnation', "Quest for Ula's Temple", 'Path of Bravery', 'Aethersquall Ancient', 'Corpses of the Lost', 'Grave Betrayal', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Mountain', 'Swamp', 'Plains', 'Lightning Bolt', 'Accursed Spirit', 'A.I.M. Bot', 'Llanowar Elves', 'Char']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${seatId}-${index}`, ownerSeatId: seatId }))
  }
  const entered = (game: any, id: string, seatId = 1) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId }])

  describe('C45E casting', () => {
    it('casts each card for its mana cost; Sapling Nursery costs {1} less per Forest and Thunderbolts Conspiracy can be cast with flash', () => {
      const costs: Record<string, any> = { 'Thunderbolts Conspiracy': { black: 1, colorless: 3 }, 'Clash of Realities': { red: 1, colorless: 3 }, 'Aid from the Cowl': { green: 2, colorless: 3 } }
      for (const [name, cost] of Object.entries(costs)) {
        const game = table()
        const before = structuredClone(game.seats[0].manaCounters)
        const result = game.cast(1, name, 'card')
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
      }
      const nursery = table()
      for (let i = 0; i < 3; i += 1) nursery.put(1, 'Forest', `forest-${i}`)
      nursery.put(1, 'Island', 'island')
      const before = structuredClone(nursery.seats[0].manaCounters)
      expect(nursery.cast(1, 'Sapling Nursery', 'nursery').ok).toBe(true)
      const spent = Object.keys(before).reduce((total, key) => total + before[key] - nursery.seats[0].manaCounters[key], 0)
      expect(spent).toBe(5)
      const flash = table()
      flash.state.activeSeatId = 2
      flash.state.prioritySeatId = 1
      const result = flash.cast(1, 'Thunderbolts Conspiracy', 'card')
      expect(result.ok, result.error).toBe(true)
    })
  })

  describe('C45E Thunderbolts Conspiracy', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Thunderbolts Conspiracy', 'plot')
      return game
    }
    it('returns a Villain you control when it dies, with a finality counter, as a Hero in addition to its other types', () => {
      const game = setup()
      game.put(1, 'A.I.M. Bot', 'villain')
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'villain' }).ok).toBe(true)
      drain(game)
      const back = find(game, 'villain')
      expect(back).toBeTruthy()
      expect(getCounterAmount(back, 'finality')).toBe(1)
      expect(game.view(back).typeLine).toMatch(/Hero/)
      expect(game.view(back).typeLine).toMatch(/Villain/)
    })
    it("doesn't return a creature that isn't a Villain or an opponent's Villain", () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'A.I.M. Bot', 'theirs')
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(find(game, 'bears')).toBeUndefined()
      expect(game.cast(1, 'Lightning Bolt', 'bolt2', { targetCardId: 'theirs' }).ok).toBe(true)
      drain(game)
      expect(find(game, 'theirs')).toBeUndefined()
      expect(game.seats[1].graveyardCards.some((card: any) => card.id === 'theirs')).toBe(true)
    })
  })

  describe('C45E Sapling Nursery', () => {
    it('creates a 3/4 Treefolk with reach whenever a land enters under your control, not an opponent land', () => {
      const game = table()
      game.put(1, 'Sapling Nursery', 'nursery')
      game.put(1, 'Forest', 'forest')
      entered(game, 'forest')
      drain(game)
      const [treefolk] = named(game, 1, 'Treefolk')
      expect(treefolk).toBeTruthy()
      expect(game.view(treefolk).keywords).toContain('Reach')
      expect(stats(game, treefolk.id)).toEqual([3, 4])
      game.put(2, 'Forest', 'theirs')
      entered(game, 'theirs', 2)
      drain(game)
      expect(named(game, 1, 'Treefolk')).toHaveLength(1)
      expect(named(game, 2, 'Treefolk')).toHaveLength(0)
    })
    it('exiles itself for {1}{G} to give your Treefolk and Forests indestructible until end of turn, and not other permanents', () => {
      const game = table()
      game.put(1, 'Sapling Nursery', 'nursery')
      game.put(1, 'Forest', 'forest')
      game.put(1, 'Island', 'island')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Forest', 'theirs')
      const token = game.put(1, 'Grizzly Bears', 'treefolk')
      token.type_line = 'Token Creature — Treefolk'
      const result = game.activate('nursery')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(find(game, 'nursery')).toBeUndefined()
      expect(game.seats[0].exileCards.some((card: any) => card.id === 'nursery')).toBe(true)
      const keywords = (id: string) => game.view(find(game, id)).keywords ?? []
      expect(keywords('forest')).toContain('Indestructible')
      expect(keywords('treefolk')).toContain('Indestructible')
      expect(keywords('island')).not.toContain('Indestructible')
      expect(keywords('bears')).not.toContain('Indestructible')
      expect(keywords('theirs')).not.toContain('Indestructible')
    })
  })

  describe('C45E Clash of Realities', () => {
    it('gives a non-Spirit creature an enters trigger that may deal 3 damage to a Spirit creature', () => {
      for (const [answer, dies] of [['yes', true], ['no', false]] as const) {
        const game = table()
        game.put(1, 'Clash of Realities', 'clash')
        game.put(2, 'Accursed Spirit', 'spirit')
        game.put(1, 'Grizzly Bears', 'bears')
        entered(game, 'bears')
        drain(game, [{ value: 'spirit' }, { value: answer }])
        expect(find(game, 'spirit') === undefined, answer).toBe(dies)
      }
    })
    it('gives a Spirit an enters trigger that may deal 3 damage to a non-Spirit creature, and a Spirit is not offered as a target', () => {
      const game = table()
      game.put(1, 'Clash of Realities', 'clash')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Accursed Spirit', 'theirs')
      game.put(1, 'Accursed Spirit', 'spirit')
      entered(game, 'spirit')
      const choice = game.state.pendingKeywordChoice
      expect(choice.decision.options.map((option: any) => option.value ?? option.id)).toEqual(['bears'])
      drain(game, [{ value: 'bears' }, { value: 'yes' }])
      expect(find(game, 'bears')).toBeUndefined()
      expect(find(game, 'theirs')).toBeTruthy()
    })
  })

  describe('C45E Aid from the Cowl', () => {
    const setup = (top: string, revolt: boolean) => {
      const game = table()
      game.put(1, 'Aid from the Cowl', 'cowl')
      game.put(1, 'Grizzly Bears', 'bears')
      library(game, 1, ['Island', top])
      if (revolt) {
        expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
        drain(game)
      }
      nextStep(game, 'postcombatMain', 1)
      return game
    }
    it('puts a revealed permanent card onto the battlefield when a permanent left the battlefield under your control this turn', () => {
      const game = setup('Forest', true)
      drain(game, [{ value: 'yes' }])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Forest')).toBe(true)
      expect(game.seats[0].mainDeck).toHaveLength(1)
    })
    it('lets you leave a permanent card on top, and may put a nonpermanent card on the bottom', () => {
      const keep = setup('Forest', true)
      drain(keep, [{ value: 'no' }])
      expect(keep.seats[0].mainDeck.at(-1).name).toBe('Forest')
      const bottom = setup('Lightning Bolt', true)
      drain(bottom, [{ value: 'yes' }])
      expect(bottom.seats[0].mainDeck[0].name).toBe('Lightning Bolt')
      const top = setup('Lightning Bolt', true)
      drain(top, [{ value: 'no' }])
      expect(top.seats[0].mainDeck.at(-1).name).toBe('Lightning Bolt')
    })
    it("does nothing without revolt, and not at an opponent's end step", () => {
      const quiet = setup('Forest', false)
      expect(quiet.state.stack).toHaveLength(0)
      expect(quiet.state.pendingKeywordChoice ?? null).toBeNull()
      const theirs = table()
      theirs.put(1, 'Aid from the Cowl', 'cowl')
      theirs.put(1, 'Grizzly Bears', 'bears')
      expect(theirs.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      drain(theirs)
      nextStep(theirs, 'postcombatMain', 2)
      expect(theirs.state.stack).toHaveLength(0)
    })
  })

  describe('C45E Enigmatic Incarnation', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Enigmatic Incarnation', 'incarnation')
      game.put(1, 'Path of Bravery', 'path')
      library(game, 1, ['Serra Angel', 'Grizzly Bears', 'Hill Giant'])
      nextStep(game, 'postcombatMain', 1)
      return game
    }
    it('sacrifices another enchantment to search for a creature card with mana value 1 greater and puts it onto the battlefield', () => {
      const game = setup()
      drain(game, [{ cardIds: ['path'] }], ['lib-1-2'])
      expect(find(game, 'path')).toBeUndefined()
      expect(find(game, 'incarnation')).toBeTruthy()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Hill Giant')).toBe(true)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Serra Angel')).toBe(false)
      expect(game.seats[0].mainDeck.map((card: any) => card.name).sort()).toEqual(['Grizzly Bears', 'Serra Angel'])
    })
    it('does nothing when you decline, and does not offer itself', () => {
      const game = setup()
      const choice = game.state.pendingKeywordChoice ?? (game.resolve(), game.state.pendingKeywordChoice)
      expect(choice.decision.options.map((option: any) => option.id)).toEqual(['path'])
      drain(game, [{ cardIds: [] }])
      expect(find(game, 'path')).toBeTruthy()
      expect(game.seats[0].mainDeck).toHaveLength(3)
    })
  })

  describe("C45E Quest for Ula's Temple", () => {
    const upkeep = (top: string, answers: any[]) => {
      const game = table()
      game.put(1, "Quest for Ula's Temple", 'quest')
      library(game, 1, ['Island', top])
      nextStep(game, 'untap', 1)
      drain(game, answers)
      return game
    }
    it('puts a quest counter on it when you reveal a creature card on top, not for a noncreature card or if you decline', () => {
      expect(getCounterAmount(find(upkeep('Grizzly Bears', [{ value: 'yes' }, { value: 'yes' }]), 'quest'), 'quest')).toBe(1)
      expect(getCounterAmount(find(upkeep('Grizzly Bears', [{ value: 'yes' }, { value: 'no' }]), 'quest'), 'quest')).toBe(0)
      expect(getCounterAmount(find(upkeep('Grizzly Bears', [{ value: 'no' }]), 'quest'), 'quest')).toBe(0)
      expect(getCounterAmount(find(upkeep('Lightning Bolt', [{ value: 'yes' }]), 'quest'), 'quest')).toBe(0)
    })
    it('with three quest counters puts a Kraken, Leviathan, Octopus or Serpent from your hand onto the battlefield at each end step; not with two', () => {
      for (const [counters, expected] of [[3, true], [2, false]] as const) {
        const game = table()
        game.put(1, "Quest for Ula's Temple", 'quest').counters = { quest: counters }
        game.put(1, 'Aethersquall Ancient', 'leviathan', 'handCards')
        game.put(1, 'Grizzly Bears', 'bears', 'handCards')
        nextStep(game, 'postcombatMain', 2)
        drain(game, [{ value: 'leviathan' }])
        expect(find(game, 'leviathan') !== undefined, `${counters} counters`).toBe(expected)
        expect(find(game, 'bears')).toBeUndefined()
      }
    })
  })

  describe('C45E Corpses of the Lost', () => {
    it('creates a 2/2 Skeleton Pirate that gets +1/+0 and haste', () => {
      const game = table()
      expect(game.cast(1, 'Corpses of the Lost', 'corpses').ok).toBe(true)
      game.resolve()
      drain(game)
      const [skeleton] = named(game, 1, 'Skeleton Pirate')
      expect(stats(game, skeleton.id)).toEqual([3, 2])
      expect(game.view(skeleton).keywords).toContain('Haste')
      game.put(2, 'Grizzly Bears', 'theirs').type_line = 'Creature — Skeleton'
      expect(stats(game, 'theirs')).toEqual([2, 2])
    })
    const endStep = (descended: boolean, answer: string, seatId = 1) => {
      const game = table()
      game.put(1, 'Corpses of the Lost', 'corpses')
      game.put(1, 'Grizzly Bears', 'bears')
      if (descended) {
        expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
        drain(game)
      }
      nextStep(game, 'postcombatMain', seatId)
      drain(game, [{ value: answer }])
      return game
    }
    it('returns to your hand for 1 life at your end step if you descended, and stays if you decline', () => {
      const paid = endStep(true, 'yes')
      expect(find(paid, 'corpses')).toBeUndefined()
      expect(paid.seats[0].handCards.map((card: any) => card.id)).toEqual(['corpses'])
      expect(lifeOf(paid, 1)).toBe(19)
      const declined = endStep(true, 'no')
      expect(find(declined, 'corpses')).toBeTruthy()
      expect(lifeOf(declined, 1)).toBe(20)
    })
    it("does nothing if you didn't descend, and not at an opponent end step", () => {
      const quiet = endStep(false, 'yes')
      expect(find(quiet, 'corpses')).toBeTruthy()
      expect(lifeOf(quiet, 1)).toBe(20)
      const theirs = endStep(true, 'yes', 2)
      expect(find(theirs, 'corpses')).toBeTruthy()
      expect(lifeOf(theirs, 1)).toBe(20)
    })
  })

  describe('C45E Grave Betrayal', () => {
    it("returns a creature you don't control under your control at the beginning of the next end step with a +1/+1 counter, as a black Zombie", () => {
      const game = table()
      game.put(1, 'Grave Betrayal', 'betrayal')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      expect(find(game, 'giant')).toBeUndefined()
      nextStep(game, 'postcombatMain', 1)
      drain(game)
      const back = game.seats[0].battlefieldCards.find((card: any) => card.id === 'giant')
      expect(back).toBeTruthy()
      expect(getCounterAmount(back, '+1/+1')).toBe(1)
      expect(stats(game, 'giant')).toEqual([4, 4])
      const view = game.view(back)
      expect(view.typeLine).toMatch(/Zombie/)
      expect(view.colors).toContain('B')
      expect(view.colors).toContain('R')
    })
    it("doesn't trigger for your own creature", () => {
      const game = table()
      game.put(1, 'Grave Betrayal', 'betrayal')
      game.put(1, 'Hill Giant', 'giant')
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      nextStep(game, 'postcombatMain', 1)
      drain(game)
      expect(find(game, 'giant')).toBeUndefined()
    })
  })
})
