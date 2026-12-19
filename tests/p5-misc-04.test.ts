// Consolidated test suite (11 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority } from '../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-engine.mjs'
import { ready } from './support/combat-table'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { castSpell as __imp_castSpell_3 } from '../server/rules-casting.mjs'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { authoredByNames } from './support/authored-lookup'
const family = authoredByNames(["Follow the Lumarets","Genesis Ultimatum","Kamahl's Druidic Vow","Shower of Coals"])
const __imp_family_1 = authoredByNames(["Unnerving Assault","Mind's Desire","Down in the Valley","Corporeal Projection","Regal Leosaur","Vedalken Humiliator"])
const __imp_family_2 = authoredByNames(["Stolen Goods","Beseech the Queen"])

describe("l9c-library-digs-and-counted-damage", () => {
  // L9C: digs into the top of the library and a Threshold amount on counted targets.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elite Vanguard', 'Island', 'Forest', 'Lightning Bolt', 'Sol Ring', 'Isamaru, Hound of Konda', 'Akroma, Angel of Wrath', 'Thalia, Guardian of Thraben']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  // The library, bottom first: the last card is the top.
  const library = (game: any, ...entries: [string, string][]) => {
    game.seats[0].mainDeck = []
    for (const [name, id] of entries) game.put(1, name, id, 'mainDeck')
  }
  const hand = (game: any) => game.zone(1, 'handCards')

  describe('Follow the Lumarets', () => {
    const setup = () => {
      const game = table()
      library(game, ['Island', 'deep'], ['Hill Giant', 'giant'], ['Lightning Bolt', 'bolt'], ['Forest', 'forest'], ['Grizzly Bears', 'bears'])
      return game
    }
    it('without life gained this turn: one creature or land card from the top four goes to your hand, the rest to the bottom', () => {
      const game = setup()
      game.run('Follow the Lumarets', {}, {}, [['bears']])
      expect(hand(game)).toContain('bears')
      expect(hand(game)).not.toContain('forest')
      // The unchosen cards of the four went under the library (the card below them stays).
      expect(game.seats[0].mainDeck.map((card: any) => card.id).slice(-1)).toEqual(['deep'])
      expect(game.seats[0].mainDeck).toHaveLength(4)
    })
    it('having gained life this turn: two creature and/or land cards', () => {
      const game = setup()
      game.state.lifeGainedBySeatThisTurn = { 1: 3 }
      game.run('Follow the Lumarets', {}, {}, [['bears', 'forest']])
      expect(hand(game)).toEqual(expect.arrayContaining(['bears', 'forest']))
      expect(hand(game)).not.toContain('bolt')
    })
    it('a card outside the top four or a noncreature, nonland card cannot be taken', () => {
      const game = setup()
      game.run('Follow the Lumarets', {}, {}, [[]])
      expect(hand(game)).not.toContain('deep')
      expect(hand(game)).not.toContain('bolt')
    })
  })

  describe('Genesis Ultimatum', () => {
    it('puts any number of permanent cards from the top five onto the battlefield, the rest into your hand, and exiles it', () => {
      const game = table()
      library(game, ['Island', 'deep'], ['Lightning Bolt', 'bolt'], ['Sol Ring', 'ring'], ['Grizzly Bears', 'bears'], ['Hill Giant', 'giant'], ['Forest', 'forest'])
      game.run('Genesis Ultimatum', {}, {}, [['bears', 'giant', 'forest']])
      for (const id of ['bears', 'giant', 'forest']) expect(game.find(id), id).toBeDefined()
      expect(hand(game)).toEqual(expect.arrayContaining(['bolt', 'ring']))
      expect(game.find('ring')).toBeUndefined()
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['deep'])
      expect(game.seats[0].exileCards.map((card: any) => card.name)).toContain('Genesis Ultimatum')
      expect(game.zone(1, 'graveyardCards')).not.toContain('Genesis Ultimatum-spell')
    })
    it('a nonpermanent card cannot be put onto the battlefield (it goes to your hand)', () => {
      const game = table()
      library(game, ['Lightning Bolt', 'bolt'], ['Sol Ring', 'ring'], ['Island', 'a'], ['Island', 'b'], ['Island', 'c'])
      game.run('Genesis Ultimatum', {}, {}, [[]])
      expect(game.find('bolt')).toBeUndefined()
    })
  })

  describe("Kamahl's Druidic Vow", () => {
    it('needs a legendary creature or planeswalker; then looks at X, puts lands and legendary permanents with mana value X or less onto the battlefield, the rest into the graveyard', () => {
      const none = table()
      expect(none.cast("Kamahl's Druidic Vow", {}, { xValue: 4 }).ok).toBe(false)
      const game = table()
      game.put(1, 'Thalia, Guardian of Thraben', 'legend')
      library(game, ['Island', 'deep'], ['Akroma, Angel of Wrath', 'akroma'], ['Hill Giant', 'giant'], ['Island', 'land'], ['Isamaru, Hound of Konda', 'isamaru2'])
      game.run("Kamahl's Druidic Vow", {}, { xValue: 4 }, [['land', 'isamaru2']])
      expect(game.find('land')).toBeDefined()
      expect(game.find('isamaru2')).toBeDefined()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['akroma', 'giant']))
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['deep'])
    })
    it('a legendary permanent with mana value above X is not offered', () => {
      const game = table()
      game.put(1, 'Thalia, Guardian of Thraben', 'legend')
      library(game, ['Akroma, Angel of Wrath', 'akroma'], ['Island', 'land'])
      game.run("Kamahl's Druidic Vow", {}, { xValue: 2 }, [['land']])
      expect(game.find('land')).toBeDefined()
      expect(game.find('akroma')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('akroma')
    })
  })

  describe('Shower of Coals', () => {
    const cast = (inGraveyard: number) => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Elite Vanguard', 'vanguard'); game.put(2, 'Hill Giant', 'giant')
      for (let index = 0; index < inGraveyard; index += 1) game.put(1, 'Island', `g${index}`, 'graveyardCards')
      game.run('Shower of Coals', { targetCardIds: ['angel', 'giant'], targetSeatIds: [2] })
      return game
    }
    it('deals 2 damage to each of up to three targets', () => {
      const game = cast(2)
      expect(game.find('angel').damageMarked).toBe(2)
      expect(game.find('giant').damageMarked).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('vanguard').damageMarked ?? 0).toBe(0)
    })
    it('Threshold: 4 damage to each of them with seven or more cards in your graveyard, six is not enough', () => {
      const six = cast(6)
      expect(six.seats[1].lifeTotal).toBe(18)
      const seven = cast(7)
      expect(seven.find('angel')).toBeUndefined()
      expect(seven.seats[1].lifeTotal).toBe(16)
    })
    it('more than three targets are refused; none is allowed', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'a'); game.put(2, 'Hill Giant', 'b'); game.put(2, 'Elite Vanguard', 'c'); game.put(1, 'Grizzly Bears', 'd')
      expect(game.cast('Shower of Coals', { targetCardIds: ['a', 'b', 'c', 'd'] }).ok).toBe(false)
    })
  })
})

describe("l9c-mana-spent-and-free-play", () => {
  const family = __imp_family_1
  // L9C: mana spent on a hybrid spell, a free play of the top card.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Mountain', 'Lightning Bolt', 'Forest', 'Llanowar Elves', 'Elvish Mystic', 'Serra Angel', 'Hill Giant', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => {
    const names = [...(family as any[]).map((card) => card.name), ...OTHERS]
    cards = await loadCommanderCardMap(names)
    // The card map leaves out the catalog's keyword costs (mutate): add them from the profiles.
    for (const profile of await loadCommanderCardProfiles(names) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => familyTable(cards)
  const power = (game: any, id: string) => Number(game.view(game.find(id)).power)

  describe('Unnerving Assault', () => {
    const cast = (mana: Record<string, number>, hybrid: string) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      game.mana()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
      const result = game.castRaw(1, 'Unnerving Assault', 'assault', {}, { hybridManaPayments: [hybrid] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      return game
    }
    it('with {U} spent, creatures your opponents control get -1/-0 only', () => {
      const game = cast({ blue: 1, colorless: 2 }, 'blue')
      expect([power(game, 'theirs'), power(game, 'mine')]).toEqual([2, 2])
    })
    it('with {R} spent, creatures you control get +1/+0 only', () => {
      const game = cast({ red: 1, colorless: 2 }, 'red')
      expect([power(game, 'theirs'), power(game, 'mine')]).toEqual([3, 3])
    })
    it('with {U}{R} spent, both happen: the hybrid symbol paid with {U}, the generic cost with {R} and another mana', () => {
      const game = cast({ blue: 1, red: 1, colorless: 1 }, 'blue')
      expect([power(game, 'theirs'), power(game, 'mine')]).toEqual([2, 3])
    })
    it('with neither {U} nor {R} spent (colorless mana can\'t pay the hybrid symbol) it can\'t be cast', () => {
      const none = table()
      none.mana()
      none.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      expect(none.castRaw(1, 'Unnerving Assault', 'assault', {}, { hybridManaPayments: ['blue'] }).ok).toBe(false)
    })
  })

  describe("Mind's Desire", () => {
    it('shuffles, exiles the top card of your library and lets you play it without paying its mana cost this turn', () => {
      const game = table()
      const library = game.seats[0].mainDeck.length
      game.run("Mind's Desire")
      expect(library - game.seats[0].mainDeck.length).toBe(1)
      const exiled = game.seats[0].exileCards.find((card: any) => card.landImpulsePermission)
      expect(exiled).toBeDefined()
      expect(exiled.landImpulsePermission).toMatchObject({ free: true, duration: 'endOfCurrentTurn', controllerSeatId: 1 })
      // Not a card of the opponent's library.
      expect(game.seats[1].mainDeck.length).toBe(4)
    })
  })

  describe('Down in the Valley', () => {
    it('I: a basic land to your hand; II: landfall makes Elves; III and IV: your Elves get +1/+0 and vigilance until end of turn', () => {
      const game = table()
      game.put(1, 'Llanowar Elves', 'elves'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Elvish Mystic', 'theirs')
      const hand = game.seats[0].handCards.length
      game.run('Down in the Valley', {}, {}, ['deck-1-1'])
      // The Saga left the hand when cast; the found Island is the only card in it.
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.zone(1, 'handCards')).toContain('deck-1-1')
      // Before chapter II a land entering does nothing.
      game.enter('Forest', 'early')
      expect(game.state.stack).toHaveLength(0)
      game.step('draw')
      game.drain()
      game.enter('Forest', 'land')
      game.drain()
      expect(game.tokens(1, 'Elf')).toHaveLength(1)
      // An opponent's land entering does not count.
      game.enter('Forest', 'theirs-land', 2)
      game.drain()
      expect(game.tokens(1, 'Elf')).toHaveLength(1)
      expect(game.tokens(2, 'Elf')).toHaveLength(0)
      game.step('draw')
      game.drain()
      expect(Number(game.view(game.find('elves')).power)).toBe(2)
      expect(game.view(game.find('elves')).keywords).toContain('Vigilance')
      expect(Number(game.view(game.tokens(1, 'Elf')[0]).power)).toBe(2)
      expect(Number(game.view(game.find('bears')).power)).toBe(2)
      expect(Number(game.view(game.find('theirs')).power)).toBe(1)
      game.step('draw')
      game.drain()
      // The Saga is sacrificed after chapter IV.
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Down in the Valley')).toBe(false)
    })
  })

  describe('Corporeal Projection', () => {
    it('the target creature you control gains myriad until end of turn; overloaded, each creature you control does', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      expect(game.cast('Corporeal Projection', { targetCardId: 'angel' }).ok).toBe(false)
      game.run('Corporeal Projection', { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).keywords).toContain('Myriad')
      expect(game.view(game.find('giant')).keywords).not.toContain('Myriad')
      const all = table()
      all.put(1, 'Grizzly Bears', 'bears'); all.put(1, 'Hill Giant', 'giant'); all.put(2, 'Serra Angel', 'angel')
      all.run('Corporeal Projection', {}, { overload: true })
      expect(all.view(all.find('bears')).keywords).toContain('Myriad')
      expect(all.view(all.find('giant')).keywords).toContain('Myriad')
      expect(all.view(all.find('angel')).keywords).not.toContain('Myriad')
    })
  })

  describe('Regal Leosaur', () => {
    it('when it mutates, other creatures you control get +2/+1 until end of turn (not the mutated creature or an opponent\'s)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      const cast = game.castRaw(1, 'Regal Leosaur', 'leosaur', { targetCardId: 'bears' }, { mutate: true, mutateTop: true })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect([Number(game.view(game.find('giant')).power), Number(game.view(game.find('giant')).toughness)]).toEqual([5, 4])
      expect(Number(game.view(game.find('angel')).power)).toBe(4)
    })
    it('its Mutate cost is {1}{R/W}{R/W}, not the {1} the catalog cut it to (DF7)', () => {
      const cast = (mana: Record<string, number>) => {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
        return { game, result: game.castRaw(1, 'Regal Leosaur', 'leosaur', { targetCardId: 'bears' }, { mutate: true, mutateTop: true }) }
      }
      expect(cast({ colorless: 1 }).result.ok).toBe(false)
      expect(cast({ colorless: 1, blue: 2 }).result.ok).toBe(false)
      const paid = cast({ colorless: 1, red: 1, white: 1 })
      expect(paid.result.ok, paid.result.error).toBe(true)
      expect(paid.game.seats[0].manaCounters).toMatchObject({ colorless: 0, red: 0, white: 0 })
    })
    it('cast normally it does not mutate, so nothing happens', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.run('Regal Leosaur')
      expect(Number(game.view(game.find('giant')).power)).toBe(3)
    })
  })

  describe('Vedalken Humiliator', () => {
    const attackWith = (artifacts: number) => {
      const game = table()
      game.put(1, 'Vedalken Humiliator', 'hum'); game.put(2, 'Serra Angel', 'angel')
      for (let index = 0; index < artifacts; index += 1) game.put(1, 'Ornithopter', `art-${index}`)
      game.attack('hum')
      game.drain()
      return game
    }
    it('with three or more artifacts, creatures your opponents control lose all abilities and are 1/1 until end of turn', () => {
      const game = attackWith(3)
      const angel = game.view(game.find('angel'))
      expect([Number(angel.power), Number(angel.toughness)]).toEqual([1, 1])
      expect(angel.keywords).not.toContain('Flying')
      expect(Number(game.view(game.find('art-0')).power)).toBe(0)
    })
    it('with only two artifacts the trigger does not go on the stack', () => {
      const game = table()
      game.put(1, 'Vedalken Humiliator', 'hum'); game.put(2, 'Serra Angel', 'angel')
      game.put(1, 'Ornithopter', 'a'); game.put(1, 'Ornithopter', 'b')
      game.attack('hum')
      expect(game.state.stack).toHaveLength(0)
      expect(Number(game.view(game.find('angel')).power)).toBe(4)
    })
  })
})

describe("l9d-exile-until-and-limited-search", () => {
  const family = __imp_family_2
  // L9D: exile from the top until a nonland card with a free cast, and a search limited by the number of lands you control.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Swamp', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)

  describe('Stolen Goods', () => {
    it('the opponent exiles cards from the top of their library until a nonland card; you may cast that card (only) for free this turn', () => {
      const game = table()
      game.seats[1].mainDeck = []
      game.put(2, 'Grizzly Bears', 'deep', 'mainDeck'); game.put(2, 'Hill Giant', 'giant', 'mainDeck'); game.put(2, 'Island', 'land1', 'mainDeck'); game.put(2, 'Island', 'land2', 'mainDeck')
      game.run('Stolen Goods', { targetSeatId: 2 })
      expect(game.seats[1].exileCards.map((card: any) => card.id).sort()).toEqual(['giant', 'land1', 'land2'])
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).toEqual(['deep'])
      const permitted = game.seats[1].exileCards.filter((card: any) => card.landImpulsePermission)
      expect(permitted.map((card: any) => card.id)).toEqual(['giant'])
      expect(permitted[0].landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', free: true, duration: 'endOfCurrentTurn' })
    })
    it('it needs an opponent as its target', () => {
      const game = table()
      expect(game.cast('Stolen Goods', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.cast('Stolen Goods', {}).ok).toBe(false)
    })
  })

  describe('Beseech the Queen', () => {
    const setup = (lands: number) => {
      const game = table()
      for (let index = 0; index < lands; index += 1) game.put(1, 'Island', `land-${index}`)
      game.seats[0].mainDeck = []
      game.put(1, 'Serra Angel', 'angel', 'mainDeck'); game.put(1, 'Hill Giant', 'giant', 'mainDeck'); game.put(1, 'Grizzly Bears', 'bears', 'mainDeck'); game.put(1, 'Island', 'basic', 'mainDeck')
      game.mana()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 3, red: 0, green: 0, colorless: 0 }
      return game
    }
    it('can be paid with {B}{B}{B}; finds a card with mana value up to the number of lands you control, and nothing above it', () => {
      const game = setup(2)
      const cast = game.castRaw(1, 'Beseech the Queen', 'queen', {}, { hybridManaPayments: ['black', 'black', 'black'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect([...game.seats[0].pendingLandcycling.candidateCardIds].sort()).toEqual(['basic', 'bears'])
      game.drain(['bears'])
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(1, 'handCards')).not.toContain('angel')
    })
    it('with five lands a mana value 5 card can be found', () => {
      const game = setup(5)
      const cast = game.castRaw(1, 'Beseech the Queen', 'queen', {}, { hybridManaPayments: ['black', 'black', 'black'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.seats[0].pendingLandcycling.candidateCardIds).toContain('angel')
      expect(game.seats[0].pendingLandcycling.candidateCardIds).toContain('giant')
      game.drain(['angel'])
      expect(game.zone(1, 'handCards')).toContain('angel')
    })
    it('it cannot be paid with one mana alone', () => {
      const game = setup(2)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 }
      expect(game.castRaw(1, 'Beseech the Queen', 'queen', {}, { hybridManaPayments: ['black', 'black', 'black'] }).ok).toBe(false)
    })
  })
})

describe("n1a-first-names", () => {
  const NAMES = [
    'Baylen, the Haymaker', 'Summon: Kujata', 'Dead Reckoning', 'Final Showdown',
    'Graaz, Unstoppable Juggernaut', 'Bladecoil Serpent', 'Gilraen, Dúnedain Protector', 'Living Destiny',
    'Grizzly Bears', 'Craw Wurm', 'Hill Giant', 'Wall of Stone', 'Serra Angel', 'Murder', 'Forest', 'Island', 'Swamp', 'Mountain', 'Plains',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const t = () => familyTable(cards) as any

  describe('N1A Baylen, the Haymaker', () => {
    it('taps 2 tokens for mana, 3 tokens to draw, 4 tokens for +1/+1 counters and trample; refuses nontokens or too few', () => {
      const game = t()
      const baylen = game.put(1, 'Baylen, the Haymaker', 'baylen')
      game.put(1, 'Grizzly Bears', 'bears')
      const tok = (id: string) => {
        const c = game.put(1, 'Grizzly Bears', id)
        c.isToken = true
        return c
      }
      tok('t1'); tok('t2'); tok('t3'); tok('t4')

      // Refuses nontoken creature
      expect(game.activate('baylen', { index: 0, color: 'blue', costPayments: [{ cardIds: ['t1', 'bears'] }] }).ok).toBe(false)
      // Taps 2 tokens for any color mana (familyTable.act refills mana to 20, then resolves -> 21)
      game.act('baylen', { index: 0, color: 'blue', costPayments: [{ cardIds: ['t1', 't2'] }] })
      expect(game.seats[0].manaCounters.blue).toBe(21)

      // Untap tokens and tap 3 tokens to draw
      game.onBattlefield(1, 't1').rotation = 0; game.onBattlefield(1, 't2').rotation = 0
      const handBefore = game.seats[0].handCards.length
      expect(game.activate('baylen', { index: 1, costPayments: [{ cardIds: ['t1', 't2'] }] }).ok).toBe(false)
      game.act('baylen', { index: 1, costPayments: [{ cardIds: ['t1', 't2', 't3'] }] })
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)

      // Untap and tap 4 tokens for three +1/+1 counters and trample
      for (const id of ['t1', 't2', 't3']) game.onBattlefield(1, id).rotation = 0
      game.act('baylen', { index: 2, costPayments: [{ cardIds: ['t1', 't2', 't3', 't4'] }] })
      expect(baylen.plusOneCounters).toBe(3)
      expect(game.view(baylen).keywords).toContain('Trample')
    })
  })

  describe('N1A Summon: Kujata', () => {
    it('resolves chapters I (3 damage to up to two), II (up to three cannot block), and III (discard, draw 2, reflexive damage to each opponent)', () => {
      const game = t()
      game.put(2, 'Craw Wurm', 'w1') // 6/4
      game.put(2, 'Hill Giant', 'g1') // 3/3
      game.put(1, 'Craw Wurm', 'inHand', 'handCards') // MV 6

      // Cast Kujata -> chapter I triggers
      game.run('Summon: Kujata', {}, {}, [['w1', 'g1']])
      expect(game.onBattlefield(2, 'w1').damageMarked).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('g1')

      // Chapter II via draw step advance (add lore counter 2)
      game.put(2, 'Grizzly Bears', 'b2')
      game.step('draw', 1)
      game.drain([['w1', 'b2']])
      expect(game.view(game.onBattlefield(2, 'w1')).keywords).toContain("Can't block")
      expect(game.view(game.onBattlefield(2, 'b2')).keywords).toContain("Can't block")

      // Chapter III: discard Craw Wurm (MV 6), draw 2, deal 6 damage to opponent
      const lifeBefore = game.seats[1].lifeTotal
      const handBefore = game.seats[0].handCards.length
      game.step('draw', 1)
      game.drain(['inHand'])
      expect(game.seats[0].handCards.length).toBe(handBefore - 1 + 2)
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 6)
    })
  })

  describe('N1A Dead Reckoning', () => {
    it('may put target creature from graveyard on library top to deal its power as damage; deals 0 if declined', () => {
      const game = t()
      game.put(1, 'Craw Wurm', 'wurm', 'graveyardCards') // 6/4
      game.put(2, 'Craw Wurm', 'oppWurm') // 6/4
      game.run('Dead Reckoning', { targetCardId: 'wurm', secondTargetCardId: 'oppWurm' }, {}, ['yes'])
      expect(game.zone(1, 'graveyardCards')).not.toContain('wurm')
      expect(game.seats[0].mainDeck.at(-1)?.id).toBe('wurm')
      expect(game.zone(2, 'graveyardCards')).toContain('oppWurm')

      const declined = t()
      declined.put(1, 'Craw Wurm', 'wurm', 'graveyardCards')
      declined.put(2, 'Grizzly Bears', 'bears')
      declined.run('Dead Reckoning', { targetCardId: 'wurm', secondTargetCardId: 'bears' }, {}, ['no'])
      expect(declined.zone(1, 'graveyardCards')).toContain('wurm')
      expect(declined.onBattlefield(2, 'bears')).toBeDefined()
    })
  })

  describe('N1A Final Showdown', () => {
    it('supports Spree modes: lose abilities, choose indestructible, and destroy all creatures', () => {
      const game = t()
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Craw Wurm', 'wurm')
      // Modes 1 (choose creature -> indestructible) and 2 (destroy all)
      game.run('Final Showdown', {}, { modeIndexes: [1, 2] }, ['angel'])
      expect(game.onBattlefield(1, 'angel')).toBeDefined()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(2, 'graveyardCards')).toContain('wurm')

      // Mode 0: all creatures lose all abilities until end of turn
      const stripped = t()
      const sa = stripped.put(1, 'Serra Angel', 'angel')
      stripped.run('Final Showdown', {}, { modeIndexes: [0] })
      expect(stripped.view(sa).keywords).not.toContain('Flying')
    })
  })

  describe('N1A Graaz, Unstoppable Juggernaut', () => {
    it('makes other creatures 5/3 Juggernauts, forces Juggernauts to attack if able, and blocks Walls from blocking them', () => {
      const game = t()
      const graaz = game.put(1, 'Graaz, Unstoppable Juggernaut', 'graaz')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const wall = game.put(2, 'Wall of Stone', 'wall')
      graaz.summoningSickness = false
      bears.summoningSickness = false
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.view(bears).power).toBe(5)
      expect(game.view(bears).toughness).toBe(3)
      expect(game.view(bears).typeLine).toContain('Juggernaut')
      expect(game.view(graaz).power).toBe(7)

      // Must attack if able: declaring only graaz fails to finish declareAttackers while bears can also attack
      game.state.phase = 'combat'; game.state.step = 'declareAttackers'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      expect(declareAttacker(game.seats, game.state, 1, 'graaz', 2).ok).toBe(true)
      expect(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(false)
      expect(declareAttacker(game.seats, game.state, 1, 'bears', 2).ok).toBe(true)
      expect(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)

      // Wall cannot block Juggernauts
      game.state.step = 'declareBlockers'; game.state.prioritySeatId = 2
      expect(declareBlocker(game.seats, game.state, 2, 'wall', 'bears').ok).toBe(false)
      expect(game.view(wall)).toBeDefined()
    })
  })

  describe('N1A Bladecoil Serpent', () => {
    it('counts {U}{U}, {B}{B}, and {R}{R} spent to cast it', () => {
      const game = t()
      game.seats[0].manaCounters = { white: 0, blue: 4, black: 2, red: 2, green: 0, colorless: 0 }
      game.put(2, 'Island', 'o1', 'handCards')
      const handBefore = game.seats[0].handCards.length
      const cast = game.castRaw(1, 'Bladecoil Serpent', 'serpent', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['o1'])
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
      expect(game.zone(2, 'graveyardCards')).toContain('o1')
      const serpent = game.onBattlefield(1, 'serpent')
      expect(game.view(serpent).power).toBe(6)
      expect(game.view(serpent).keywords).toContain('Trample')
      expect(game.view(serpent).keywords).toContain('Haste')
    })
  })

  describe('N1A Gilraen, Dúnedain Protector', () => {
    it('exiles another creature you control and returns immediately or at next end step with vigilance and lifelink counters', () => {
      const game = t()
      game.put(1, 'Gilraen, Dúnedain Protector', 'gilraen')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.plusOneCounters = 2
      // Cannot target self
      expect(game.activate('gilraen', { targetCardId: 'gilraen' }).ok).toBe(false)
      // Immediate return
      game.act('gilraen', { targetCardId: 'bears' }, ['yes'])
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
      expect(game.onBattlefield(1, 'bears').plusOneCounters ?? 0).toBe(0)

      // Wait until end step -> vigilance + lifelink counters
      game.onBattlefield(1, 'gilraen').rotation = 0
      game.act('gilraen', { targetCardId: 'bears' }, ['no'])
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.zone(1, 'exileCards')).toContain('bears')
      game.state.phase = 'combat'; game.state.step = 'postcombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      const endStep = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(endStep.ok, endStep.error).toBe(true)
      Object.assign(game.state, endStep.turnState)
      game.drain()
      const returned = game.onBattlefield(1, 'bears')
      expect(returned).toBeDefined()
      expect(game.view(returned).keywords).toContain('Vigilance')
      expect(game.view(returned).keywords).toContain('Lifelink')
    })
  })

  describe('N1A Living Destiny', () => {
    it('requires revealing a creature card from hand and gains life equal to its mana value', () => {
      const game = t()
      game.put(1, 'Craw Wurm', 'wurm', 'handCards') // MV 6
      game.put(1, 'Island', 'isl', 'handCards')
      expect(game.cast('Living Destiny', {}, {}).ok).toBe(false)
      expect(game.cast('Living Destiny', {}, { costs: { payments: [{ cardIds: ['isl'] }] } }).ok).toBe(false)
      const before = game.seats[0].lifeTotal
      game.run('Living Destiny', {}, { costs: { payments: [{ cardIds: ['wurm'] }] } })
      expect(game.seats[0].lifeTotal).toBe(before + 6)
    })
  })
})

describe("n1b-more-names", () => {
  const NAMES = [
    'Solphim, Mayhem Dominus', "Braids's Frightful Return", 'Hisoka, Minamo Sensei',
    "Archon of Valor's Reach", 'Fblthp, Impossibly Lost', 'The Caves of Androzani',
    'Founding the Third Path', 'Grizzly Bears', 'Craw Wurm', 'Shock', 'Divination', 'Glorious Anthem', 'Island', 'The Tenth Doctor',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const t = () => familyTable(cards) as any

  describe('N1B Solphim, Mayhem Dominus', () => {
    it('doubles noncombat damage to opponents and their permanents (not combat damage), and gains indestructible counter with {1}{R/P}{R/P} and discard 2', () => {
      const game = t()
      const solphim = game.put(1, 'Solphim, Mayhem Dominus', 'solphim')
      solphim.summoningSickness = false
      const lifeBefore = game.seats[1].lifeTotal

      // Noncombat damage doubled (Shock 2 -> 4)
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 4)

      // Combat damage NOT doubled (Solphim 5 power -> 5)
      game.attack('solphim')
      game.pass(1); game.pass(2)
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 4 - 5)

      // Activated ability with Phyrexian red paid with life + discard 2
      game.put(1, 'Island', 'd1', 'handCards')
      game.put(1, 'Island', 'd2', 'handCards')
      const p1Before = game.seats[0].lifeTotal
      game.act('solphim', { hybrid: ['life', 'life'], costPayments: [{ cardIds: ['d1', 'd2'] }] })
      expect(game.seats[0].lifeTotal).toBe(p1Before - 4)
      expect(solphim.indestructibleCounters).toBe(1)
      expect(game.view(solphim).keywords).toContain('Indestructible')
    })
  })

  describe("N1B Braids's Frightful Return", () => {
    it('supports read ahead and resolves all three chapters', () => {
      // Chapter I (sacrifice creature -> opponents discard)
      const g1 = t()
      g1.put(1, 'Grizzly Bears', 'bears')
      g1.put(1, 'Craw Wurm', 'wurm')
      g1.put(2, 'Island', 'oppCard', 'handCards')
      g1.put(2, 'Island', 'oppCard2', 'handCards')
      g1.run("Braids's Frightful Return", {}, { readAheadChapter: 1 }, ['yes', ['bears'], 'oppCard'])
      expect(g1.zone(1, 'graveyardCards')).toContain('bears')
      expect(g1.zone(2, 'graveyardCards')).toContain('oppCard')

      // Read ahead to chapter II (return creature from graveyard)
      const g2 = t()
      g2.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      g2.run("Braids's Frightful Return", {}, { readAheadChapter: 2 }, ['bears'])
      expect(g2.zone(1, 'handCards')).toContain('bears')

      // Read ahead to chapter III (opponent declines sacrifice -> loses 2 life and you draw 1)
      const g3 = t()
      g3.put(2, 'Glorious Anthem', 'ant')
      const handBefore = g3.seats[0].handCards.length
      const oppLife = g3.seats[1].lifeTotal
      g3.run("Braids's Frightful Return", {}, { readAheadChapter: 3 }, ['2', 'decline'])
      expect(g3.seats[1].lifeTotal).toBe(oppLife - 2)
      expect(g3.seats[0].handCards.length).toBe(handBefore + 1)
    })
  })

  describe('N1B Hisoka, Minamo Sensei', () => {
    it('counters target spell only if its mana value matches the discarded card', () => {
      const game = t()
      game.put(1, 'Hisoka, Minamo Sensei', 'hisoka')
      game.put(1, 'Divination', 'mv3', 'handCards')
      game.put(1, 'Shock', 'mv1', 'handCards')

      // Opponent casts Divination (MV 3) on their turn; discarding MV 1 fails to counter
      game.state.activeSeatId = 2
      const cast1 = game.cast('Divination', {}, {}, 2)
      expect(cast1.ok, cast1.error).toBe(true)
      const spell1 = game.state.stack.at(-1).id
      game.state.prioritySeatId = 1
      game.act('hisoka', { targetStackObjectId: spell1, costPayments: [{ cardIds: ['mv1'] }] })
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('Divination-spell')

      // Opponent casts Divination (MV 3); discarding MV 3 counters it
      const cast2 = game.cast('Divination', {}, {}, 2)
      expect(cast2.ok, cast2.error).toBe(true)
      const spell2 = game.state.stack.at(-1).id
      game.state.prioritySeatId = 1
      const hand2Before = game.seats[1].handCards.length
      game.act('hisoka', { targetStackObjectId: spell2, costPayments: [{ cardIds: ['mv3'] }] })
      expect(game.seats[1].handCards.length).toBe(hand2Before) // Divination countered, did not draw 2
    })
  })

  describe("N1B Archon of Valor's Reach", () => {
    it('forbids casting spells of the chosen type', () => {
      const game = t()
      game.run("Archon of Valor's Reach", {}, {}, ['Instant'])
      expect(game.cast('Shock', { targetSeatId: 2 }).ok).toBe(false)
      expect(game.cast('Shock', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
      expect(game.cast('Divination').ok).toBe(true) // Sorcery allowed
    })
  })

  describe('N1B Fblthp, Impossibly Lost', () => {
    it('draws two cards and shuffles into library on combat damage to opponent during your turn, and wins with empty library', () => {
      const game = t()
      game.put(1, 'Fblthp, Impossibly Lost', 'fblthp')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.summoningSickness = false
      const handBefore = game.seats[0].handCards.length
      game.attack('bears')
      game.pass(1); game.pass(2)
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
      expect(game.onBattlefield(1, 'fblthp')).toBeUndefined()
      expect(game.zone(1, 'mainDeck')).toContain('fblthp')

      // Empty library -> wins the game
      const winGame = t()
      winGame.put(1, 'Fblthp, Impossibly Lost', 'fblthp')
      const b2 = winGame.put(1, 'Grizzly Bears', 'bears')
      b2.summoningSickness = false
      winGame.seats[0].mainDeck = []
      winGame.attack('bears')
      winGame.pass(1); winGame.pass(2)
      winGame.dealCombatDamage()
      winGame.drain()
      expect(winGame.state.gameOver).toBe(true)
      expect(winGame.state.winnerSeatId).toBe(1)
    })
  })

  describe('N1B The Caves of Androzani', () => {
    it('puts stun counters on tapped creatures, adds chosen counters to non-Saga permanents, and searches for a Doctor', () => {
      const game = t()
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      bears.rotation = 90
      bears.plusOneCounters = 1
      const untapBears = game.put(2, 'Grizzly Bears', 'untap')
      game.put(1, 'The Tenth Doctor', 'doc', 'mainDeck')

      // Cannot target untapped creature on chapter I
      game.run('The Caves of Androzani', {}, {}, [['bears']])
      expect(bears.stunCounters).toBe(2)
      expect(untapBears.stunCounters ?? 0).toBe(0)

      // Chapter II: choose +1/+1 on bears (has +1/+1 and stun), add 1 more
      game.step('draw', 1)
      game.drain(['+1/+1', 'yes'])
      expect(bears.plusOneCounters).toBe(2)
      // Saga itself did not get an extra lore counter
      const caves = game.seats[0].battlefieldCards.find((c: any) => c.name === 'The Caves of Androzani')
      expect(caves.loreCounters).toBe(2)

      // Chapter III: decline adding counter
      game.step('draw', 1)
      game.drain(['+1/+1', 'no'])

      // Chapter IV: search for Doctor
      game.step('draw', 1)
      game.drain(['doc'])
      expect(game.zone(1, 'handCards')).toContain('doc')
    })
  })

  describe('N1B Founding the Third Path', () => {
    it('supports read ahead, casts MV 1-2 instant/sorcery from hand free on I, mills 4 on II, and casts a paid copy from graveyard on III', () => {
      const game = t()
      game.put(1, 'Shock', 'shock', 'handCards')
      game.put(1, 'Divination', 'divHand', 'handCards')
      game.put(1, 'Grizzly Bears', 'bearsHand', 'handCards')
      game.put(1, 'Divination', 'divGy', 'graveyardCards')
      for (let i = 0; i < 6; i += 1) game.put(2, 'Island', `oppLib${i}`, 'mainDeck')
      for (let i = 0; i < 4; i += 1) game.put(1, 'Island', `p1Lib${i}`, 'mainDeck')

      // Cast Founding with read ahead chapter 1
      const castSaga = game.cast('Founding the Third Path', {}, { readAheadChapter: 1 })
      expect(castSaga.ok, castSaga.error).toBe(true)
      game.trigger(castSaga.events ?? [])
      // Resolve saga spell onto battlefield, then resolve chapter I up to castOffer
      game.resolve()
      game.resolve()
      const offer1 = game.state.pendingKeywordChoice
      expect(offer1?.decision?.type).toBe('castOffer')
      expect(offer1.decision.options.map((o: any) => o.id)).toEqual(['shock'])
      expect(offer1.decision.options[0]).toMatchObject({ free: true })

      // Zero mana in pool, cast Shock free targeting seat 2
      for (const c of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[c] = 0
      const oppLifeBefore = game.seats[1].lifeTotal
      const shockCast: any = castSpell(game.seats, game.state, 1, 'shock', getCardSpellDefinition(offer1.decision.options[0].spellCard),
        { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(shockCast.ok, shockCast.error).toBe(true)
      game.trigger(shockCast.events ?? [])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 2)

      // Chapter II: target player (seat 2) mills 4
      const oppGyBefore = game.seats[1].graveyardCards.length
      game.step('draw', 1)
      game.drain(['2'])
      expect(game.seats[1].graveyardCards.length).toBe(oppGyBefore + 4)

      // Chapter III: exile Divination from graveyard and cast paid copy
      game.step('draw', 1)
      game.answer(1, { value: 'divGy' })
      game.resolve()
      expect(game.zone(1, 'exileCards')).toContain('divGy')
      const offer3 = game.state.pendingKeywordChoice
      expect(offer3?.decision?.type).toBe('castOffer')
      const copyOpt = offer3.decision.options[0]
      expect(copyOpt.copy).toBe(true)
      expect(copyOpt.free).toBeUndefined()

      // Cannot cast copy with 0 mana; succeeds with mana in pool
      for (const c of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[c] = 0
      const failedCopy: any = castSpell(game.seats, game.state, 1, copyOpt.id, getCardSpellDefinition(copyOpt.spellCard),
        {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(failedCopy.ok).toBe(false)

      game.seats[0].manaCounters.blue = 1
      game.seats[0].manaCounters.colorless = 2
      const handBefore = game.seats[0].handCards.length
      const okCopy: any = castSpell(game.seats, game.state, 1, copyOpt.id, getCardSpellDefinition(copyOpt.spellCard),
        {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(okCopy.ok, okCopy.error).toBe(true)
      game.trigger(okCopy.events ?? [])
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
      expect(game.zone(1, 'exileCards')).toContain('divGy')
    })
  })
})

describe("n2c-third-batch", () => {
  const NAMES = [
    'Kang Dynasty',
    'Nameless Race',
    'Sewers of Estark',
    'Soulfire Eruption',
    'The Death of Gwen Stacy',
    'This Is How It Ends',
    'Swindler\'s Scheme',
    'Fumble',
    'Fíli the Pathfinder',
    'Grizzly Bears',
    'Hill Giant',
    'Air Elemental',
    'Sol Ring',
    'Shock',
    'Divination',
    'Forest',
    'Island',
    'Savannah Lions',
    'Pacifism',
    'Short Sword',
    'Dwarven Trader',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('N2C Kang Dynasty', () => {
    it('taps and goads opponent creature, draws when it deals combat damage, and buffs+unblocks on III', () => {
      const game = familyTable(cards) as any
      const ogre = game.put(2, 'Hill Giant', 'ogre')
      game.put(2, 'Grizzly Bears', 'p2b') // second opponent creature so choice asks
      game.put(1, 'Grizzly Bears', 'bear')
      game.run('Kang Dynasty', {}, {}, [['ogre']])
      expect(ogre.rotation).toBe(90)
      expect(ogre.goadedBySeatIds).toContain(1)

      ogre.rotation = 0
      const handBefore = game.zone(1, 'handCards').length
      game.attackAs(2, 'ogre')
      game.dealCombatDamage()
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(handBefore + 1)

      const kang = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Kang Dynasty')
      kang.loreCounters = 2
      game.step('draw', 1)
      game.drain(['bear'])
      const expectedHand = game.zone(1, 'handCards').length
      expect(game.view(game.find('bear')).power).toBe(2 + expectedHand)
      expect(game.view(game.find('bear')).cantBeBlockedByFilters.length).toBeGreaterThanOrEqual(1)
    })
  })

  describe('N2C Nameless Race', () => {
    it('pays life up to opponent white permanents + white graveyard cards and sets power/toughness', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Savannah Lions', 'lions1')
      game.put(2, 'Pacifism', 'pac', 'graveyardCards')
      const lifeBefore = game.seats[0].lifeTotal
      game.run('Nameless Race', {}, {}, ['2'])
      const race = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Nameless Race')
      expect(race).toBeDefined()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 2)
      expect(game.view(race).power).toBe(2)
      expect(game.view(race).toughness).toBe(2)
    })
  })

  describe('N2C Sewers of Estark', () => {
    it('makes an attacking creature unblockable this turn, and prevents combat damage by blocker and blocked creatures', () => {
      const g1 = familyTable(cards) as any
      g1.put(1, 'Grizzly Bears', 'atk')
      g1.put(2, 'Hill Giant', 'blk')
      g1.attack('atk')
      g1.run('Sewers of Estark', { targetCardId: 'atk' })
      const res = declareBlocker(g1.seats, g1.state, 2, 'blk', 'atk')
      expect(res.ok).toBe(false)

      const g2 = familyTable(cards) as any
      const atk = g2.put(1, 'Hill Giant', 'atk') // 3/3
      const blk = g2.put(2, 'Grizzly Bears', 'blk') // 2/2
      g2.attack('atk')
      expect(g2.state.step).toBe('declareBlockers')
      const b: any = declareBlocker(g2.seats, g2.state, 2, 'blk', 'atk')
      expect(b.ok, b.error).toBe(true)
      Object.assign(g2.state, b.turnState)
      g2.mana()
      const cast: any = castSpell(g2.seats, g2.state, 1, (() => { const c = g2.put(1, 'Sewers of Estark', 'sewers', 'handCards'); return c.id })(),
        getCardSpellDefinition(cards.get('Sewers of Estark')), { targetCardId: 'blk' }, getBattlefieldTriggeredAbilities)
      expect(cast.ok, cast.error).toBe(true)
      g2.drain()
      g2.dealCombatDamage()
      g2.drain()
      expect(atk.damageMarked).toBe(0)
      expect(blk.damageMarked).toBe(0)
    })
  })

  describe('N2C Soulfire Eruption', () => {
    it('exiles a card per target, deals its MV damage, and lets you play them until end of next turn', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant') // 3/3
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'f_extra1', 'mainDeck')
      game.put(1, 'Forest', 'f_extra2', 'mainDeck')
      game.put(1, 'Divination', 'dv', 'mainDeck') // MV 3
      game.put(1, 'Hill Giant', 'hg', 'mainDeck') // MV 4 -> top card!

      const p2Before = game.seats[1].lifeTotal
      game.run('Soulfire Eruption', { targetCardIds: ['giant'], targetSeatIds: [2] })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[1].lifeTotal).toBe(p2Before - 3)
      expect(game.zone(1, 'exileCards')).toContain('hg')
      expect(game.zone(1, 'exileCards')).toContain('dv')

      const exDv = game.seats[0].exileCards.find((c: any) => c.id === 'dv')
      expect(exDv.landImpulsePermission).toBeDefined()
      game.mana()
      const res: any = castSpell(game.seats, game.state, 1, exDv.id, getCardSpellDefinition(exDv), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(res.ok, res.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('dv')
    })
  })

  describe('N2C The Death of Gwen Stacy', () => {
    it('destroys a creature on I, forces discard or lose 3 on II, and exiles graveyards on III', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(1, 'Forest', 'f1', 'handCards')
      game.run('The Death of Gwen Stacy', {}, {}, ['bear'])
      expect(game.zone(2, 'graveyardCards')).toContain('bear')

      const p1Before = game.seats[0].lifeTotal
      const p2Before = game.seats[1].lifeTotal
      game.step('draw', 1) // II: seat 1 discards f1, seat 2 has no hand cards -> loses 3
      game.drain(['f1'])
      expect(game.zone(1, 'graveyardCards')).toContain('f1')
      expect(game.seats[0].lifeTotal).toBe(p1Before)
      expect(game.seats[1].lifeTotal).toBe(p2Before - 3)

      game.step('draw', 1) // III: target player 2's graveyard
      game.drain([['seat:2']])
      expect(game.zone(2, 'exileCards')).toContain('bear')
      expect(game.zone(2, 'graveyardCards')).not.toContain('bear')
    })
  })

  describe('N2C This Is How It Ends', () => {
    it('shuffles target creature into owner library and owner loses 5 or shuffles another owned creature', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      const p2Before = game.seats[1].lifeTotal

      game.run('This Is How It Ends', { targetCardId: 'bear' }, {}, ['lose'])
      expect(game.seats[1].mainDeck.some((c: any) => c.id === 'bear')).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(p2Before - 5)

      // Second option: shuffle another owned creature (with 2 choices so prompt opens)
      game.put(2, 'Air Elemental', 'air')
      game.put(2, 'Savannah Lions', 'lions')
      game.run('This Is How It Ends', { targetCardId: 'giant' }, {}, ['shuffle', ['air']])
      expect(game.seats[1].mainDeck.some((c: any) => c.id === 'air')).toBe(true)
      expect(game.zone(2, 'battlefieldCards')).toContain('lions')
    })
  })

  describe('N2C Swindler\'s Scheme', () => {
    it('reveals top card; if sharing a type with opponent spell from hand, counters it and lets opponent cast free', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Swindler\'s Scheme', 'scheme')
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'f1', 'mainDeck')
      game.put(1, 'Forest', 'f2', 'mainDeck')
      game.put(1, 'Divination', 'dv', 'mainDeck') // Sorcery matches Sorcery!

      const oppSpell = game.put(2, 'Divination', 'opp-dv', 'handCards')
      game.mana()
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      game.state.step = 'precombatMain'
      const cast: any = castSpell(game.seats, game.state, 2, oppSpell.id, getCardSpellDefinition(oppSpell), {}, getBattlefieldTriggeredAbilities)
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve() // opens may reveal
      game.answer(1, { value: 'yes' })
      expect(game.choice()?.decision?.type).toBe('castOffer')
      expect(game.zone(2, 'graveyardCards')).toContain('opp-dv')

      const offer = game.choice().decision.options[0]
      const oppCast: any = castSpell(game.seats, game.state, 2, offer.id, offer.spellCard.rulesSpell, {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(oppCast.ok, oppCast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards').length).toBe(2)
    })
  })

  describe('N2C Fumble', () => {
    it('returns target creature to hand, takes control of its Aura/Equipment, and attaches them to another creature', () => {
      const game = familyTable(cards) as any
      const giant = game.put(2, 'Hill Giant', 'giant')
      const aura = game.put(2, 'Pacifism', 'pac')
      aura.attachedToCardId = giant.id
      const sword = game.put(2, 'Short Sword', 'sword')
      sword.attachedToCardId = giant.id
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Savannah Lions', 'lions') // second creature so chooseObjects prompts

      game.run('Fumble', { targetCardId: 'giant' }, {}, [['bear']])
      expect(game.zone(2, 'handCards')).toContain('giant')
      expect(game.seatOf('pac')).toBe(1)
      expect(game.seatOf('sword')).toBe(1)
      expect(aura.attachedToCardId).toBe(bear.id)
      expect(sword.attachedToCardId).toBe(bear.id)
    })
  })

  describe('N2C Fíli the Pathfinder', () => {
    it('makes 2/2 red Dwarf tokens on enter and for other nontoken Dwarves, and buffs +1/+1 with enduring story', () => {
      const game = familyTable(cards) as any
      game.run('Fíli the Pathfinder')
      expect(game.tokens(1, 'Dwarf')).toHaveLength(1)
      game.run('Dwarven Trader')
      expect(game.tokens(1, 'Dwarf')).toHaveLength(2)

      game.seats[0].hasEnduringStory = true
      const fili = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Fíli the Pathfinder')
      expect(game.view(fili).power).toBe(3)
      expect(game.view(game.tokens(1, 'Dwarf')[0]).power).toBe(3)
    })
  })
})

describe("n2e-fifth-batch", () => {
  const NAMES = [
    'Polymorphous Rush',
    'Summon: Primal Odin',
    'Dance of Many',
    'Icatian Moneychanger',
    'Linvala, Shield of Sea Gate',
    'Grizzly Bears',
    'Hill Giant',
    'Sol Ring',
    'Forest',
    'Shock',
    'Auriok Champion', // Human Cleric
    'Merfolk Looter', // Merfolk Rogue
    'Dwarven Trader', // Dwarf -> need Warrior! Let's use Devoted Hero or Bellowing Tanglewurm? Wait: Goblin Balloon Brigade / Kargan Intimidator / Borderland Marauder
    'Borderland Marauder', // Human Warrior
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const totalMana = (game: any) => Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0) as number

  describe('N2E Polymorphous Rush', () => {
    it('pays Strive extra cost for 2 targets and makes both become copies of a chosen creature until EOT', () => {
      const game = familyTable(cards) as any
      const b1 = game.put(1, 'Grizzly Bears', 'b1')
      const b2 = game.put(1, 'Grizzly Bears', 'b2')
      game.put(2, 'Hill Giant', 'giant')
      game.mana()
      const before = totalMana(game)
      // Bypass game.run's automatic mana reset after cast? game.cast calls mana() first then casts.
      const spell = game.put(1, 'Polymorphous Rush', 'rush', 'handCards')
      const res: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardIds: ['b1', 'b2'] }, getBattlefieldTriggeredAbilities)
      expect(res.ok, res.error).toBe(true)
      expect(before - totalMana(game)).toBe(5) // {2}{U} + {1}{U} for 2nd target
      game.drain([['giant']])
      expect(game.view(b1).name).toBe('Hill Giant')
      expect(game.view(b1).power).toBe(3)
      expect(game.view(b2).name).toBe('Hill Giant')
      expect(game.view(b2).toughness).toBe(3)

      game.step('endStep', 1)
      expect(game.view(b1).name).toBe('Grizzly Bears')
      expect(game.view(b1).power).toBe(2)
    })
  })

  describe('N2E Summon: Primal Odin', () => {
    it('destroys opp creature on I, grants combat-damage loss trigger on II, and draws 2 / drains 2 on III', () => {
      const g1 = familyTable(cards) as any
      g1.put(2, 'Hill Giant', 'giant')
      g1.run('Summon: Primal Odin', {}, {}, ['giant'])
      expect(g1.zone(2, 'graveyardCards')).toContain('giant')

      const odin = g1.find('Summon: Primal Odin-spell')
      odin.loreCounters = 1
      g1.step('draw', 1) // II
      g1.drain()

      ready(g1, 'Summon: Primal Odin-spell')
      g1.attack('Summon: Primal Odin-spell')
      g1.dealCombatDamage()
      g1.drain()
      expect(g1.seats[1].isEliminated || g1.seats[1].pendingLossReason === 'effect').toBe(true)

      const g2 = familyTable(cards) as any
      g2.put(1, 'Summon: Primal Odin', 'odin')
      const o2 = g2.find('odin')
      o2.loreCounters = 2
      g2.seats[0].mainDeck = []
      g2.put(1, 'Forest', 'f1', 'mainDeck')
      g2.put(1, 'Forest', 'f2', 'mainDeck')
      g2.put(1, 'Forest', 'f3', 'mainDeck')
      const handBefore = g2.zone(1, 'handCards').length
      const p1Before = g2.seats[0].lifeTotal
      const p2Before = g2.seats[1].lifeTotal
      g2.step('draw', 1) // III
      g2.drain()
      expect(g2.zone(1, 'handCards').length).toBe(handBefore + 2)
      expect(g2.seats[0].lifeTotal).toBe(p1Before - 2)
      expect(g2.seats[1].lifeTotal).toBe(p2Before - 2)
    })
  })

  describe('N2E Dance of Many', () => {
    it('creates a token copy on enter, exiles token when Dance leaves on upkeep nonpayment, and sacs Dance when token leaves', () => {
      const g1 = familyTable(cards) as any
      g1.put(2, 'Hill Giant', 'giant')
      g1.put(2, 'Grizzly Bears', 'p2b')
      g1.run('Dance of Many', {}, {}, ['giant'])
      expect(g1.tokens(1, 'Hill Giant')).toHaveLength(1)

      // Upkeep: decline paying {U}{U} -> sacrifices Dance -> leaves trigger exiles token
      g1.step('untap', 1)
      g1.drain(['decline'])
      expect(g1.zone(1, 'graveyardCards')).toContain('Dance of Many-spell')
      expect(g1.tokens(1, 'Hill Giant')).toHaveLength(0)

      const g2 = familyTable(cards) as any
      g2.put(2, 'Hill Giant', 'giant')
      g2.put(2, 'Grizzly Bears', 'p2b')
      g2.run('Dance of Many', {}, {}, ['giant'])
      const tok = g2.tokens(1, 'Hill Giant')[0]
      g2.kill(tok.id)
      g2.drain()
      expect(g2.zone(1, 'graveyardCards')).toContain('Dance of Many-spell')
    })
  })

  describe('N2E Icatian Moneychanger', () => {
    it('enters with 3 credit counters, deals 3 to controller, adds counter on upkeep, and sacs only in upkeep for life', () => {
      const game = familyTable(cards) as any
      game.run('Icatian Moneychanger')
      const mc = game.find('Icatian Moneychanger-spell')
      expect(mc.creditCounters).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(17)

      // Cannot sacrifice during precombatMain
      expect(game.activate(mc.id).ok).toBe(false)

      // Upkeep puts 4th counter and allows sacrificing to gain 4 life
      game.step('untap', 1)
      game.drain()
      expect(mc.creditCounters).toBe(4)
      game.act(mc.id)
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.zone(1, 'graveyardCards')).toContain(mc.id)
    })
  })

  describe('N2E Linvala, Shield of Sea Gate', () => {
    it('detains opponent nonland permanent at beginning of combat with full party and sacrifices for Hexproof/Indestructible', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Linvala, Shield of Sea Gate', 'linvala') // Wizard
      game.put(1, 'Auriok Champion', 'cleric') // Cleric
      game.put(1, 'Merfolk Looter', 'rogue') // Rogue
      game.put(1, 'Borderland Marauder', 'warrior') // Warrior
      const ring = game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Hill Giant', 'giant')

      game.step('precombatMain', 1)
      game.drain(['ring'])
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.state.prioritySeatId = 2
      expect(game.activate('ring', { seatId: 2 }).ok).toBe(false)
      game.state.prioritySeatId = 1

      // Sacrifice Linvala for Indestructible
      game.act('linvala', {}, ['Indestructible'])
      expect(game.zone(1, 'graveyardCards')).toContain('linvala')
      expect(game.view(game.find('cleric')).keywords).toContain('Indestructible')
    })
  })
})

describe("n2f-sixth-batch", () => {
  const NAMES = [
    'Surge Engine',
    'Clear the Land',
    'Shilgengar, Sire of Famine',
    'Expedited Inheritance',
    'Raphael, Fiendish Savior',
    'Grizzly Bears',
    'Hill Giant',
    'Serra Angel',
    'Demon of Catastrophes',
    'Forest',
    'Shock',
    'Divination',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('N2F Surge Engine', () => {
    it('loses defender + gains unblockable, becomes 5/4 blue only without defender, and draws 3 once only when blue', () => {
      const game = familyTable(cards) as any
      const engine = game.put(1, 'Surge Engine', 'eng')
      game.put(2, 'Hill Giant', 'blk')
      expect(game.view(engine).keywords).toContain('Defender')
      expect(game.activate('eng', { index: 1 }).ok).toBe(false)
      expect(game.activate('eng', { index: 2 }).ok).toBe(false)

      // {U}: loses defender and can't be blocked
      game.act('eng', { index: 0 })
      expect(game.view(engine).keywords).not.toContain('Defender')
      expect(game.view(engine).keywords).toContain("Can't be blocked")

      game.attack('eng')
      const blk: any = declareBlocker(game.seats, game.state, 2, 'blk', 'eng')
      expect(blk.ok).toBe(false)

      // {2}{U}: becomes 5/4 blue
      game.state.step = 'precombatMain'
      game.act('eng', { index: 1 })
      expect(game.view(engine).colors).toEqual(['U'])
      expect(game.view(engine).power).toBe(5)
      expect(game.view(engine).toughness).toBe(4)

      // {4}{U}{U}: draw 3 once
      const handBefore = game.zone(1, 'handCards').length
      game.act('eng', { index: 2 })
      expect(game.zone(1, 'handCards').length).toBe(handBefore + 3)
      expect(game.activate('eng', { index: 2 }).ok).toBe(false)
    })
  })

  describe('N2F Clear the Land', () => {
    it('reveals top 5 for each player, puts lands onto battlefield tapped, and exiles the rest', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      game.seats[1].mainDeck = []
      game.put(1, 'Forest', 'p1-extra', 'mainDeck')
      game.put(1, 'Forest', 'p1-l1', 'mainDeck')
      game.put(1, 'Shock', 'p1-n1', 'mainDeck')
      game.put(1, 'Forest', 'p1-l2', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'p1-n2', 'mainDeck')
      game.put(1, 'Shock', 'p1-n3', 'mainDeck')

      game.put(2, 'Forest', 'p2-extra', 'mainDeck')
      game.put(2, 'Shock', 'p2-n1', 'mainDeck')
      game.put(2, 'Forest', 'p2-l1', 'mainDeck')
      game.put(2, 'Hill Giant', 'p2-n2', 'mainDeck')
      game.put(2, 'Shock', 'p2-n3', 'mainDeck')
      game.put(2, 'Shock', 'p2-n4', 'mainDeck')

      game.run('Clear the Land')
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['p1-l1', 'p1-l2']))
      expect(game.find('p1-l1').rotation).toBe(90)
      expect(game.find('p1-l2').rotation).toBe(90)
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['p1-n1', 'p1-n2', 'p1-n3']))

      expect(game.zone(2, 'battlefieldCards')).toContain('p2-l1')
      expect(game.find('p2-l1').rotation).toBe(90)
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['p2-n1', 'p2-n2', 'p2-n3', 'p2-n4']))
    })
  })

  describe('N2F Shilgengar, Sire of Famine', () => {
    it('creates 1 Blood or toughness Blood for an Angel, then returns graveyard creatures as Vampires with finality counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shilgengar, Sire of Famine', 'shil')
      game.put(1, 'Grizzly Bears', 'bear1')
      game.put(1, 'Grizzly Bears', 'bear2')
      game.put(1, 'Serra Angel', 'angel') // toughness 4

      game.act('shil', { index: 0, costPayments: [{ cardIds: ['bear1'] }] })
      expect(game.tokens(1, 'Blood')).toHaveLength(1)

      game.act('shil', { index: 0, costPayments: [{ cardIds: ['angel'] }] })
      expect(game.tokens(1, 'Blood')).toHaveLength(5) // 1 + 4

      game.act('shil', { index: 0, costPayments: [{ cardIds: ['bear2'] }] })
      const bloodIds = game.tokens(1, 'Blood').map((t: any) => t.id)
      expect(bloodIds).toHaveLength(6)

      game.act('shil', { index: 1, hybrid: ['black', 'black', 'black'], costPayments: [{ cardIds: bloodIds }] })
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['bear1', 'bear2', 'angel']))
      expect(game.find('bear1').finalityCounters).toBe(1)
      expect(game.view(game.find('bear1')).typeLine).toContain('Vampire')
    })
  })

  describe('N2F Expedited Inheritance', () => {
    it('lets damaged creature controller exile that many cards and play them until end of their next turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Expedited Inheritance', 'ei')
      game.put(2, 'Hill Giant', 'giant') // 3/3 survives Shock (2 dmg)
      game.seats[1].mainDeck = []
      game.put(2, 'Forest', 'p2-extra', 'mainDeck')
      game.put(2, 'Forest', 'p2-f1', 'mainDeck')
      game.put(2, 'Shock', 'p2-shk', 'mainDeck')

      game.run('Shock', { targetCardId: 'giant' }, {}, ['yes'])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['p2-f1', 'p2-shk']))
      const exShk = game.seats[1].exileCards.find((c: any) => c.id === 'p2-shk')
      expect(exShk.landImpulsePermission).toBeDefined()

      // Player 2 can cast exiled Shock on their turn
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      game.state.step = 'precombatMain'
      game.mana()
      const p1Before = game.seats[0].lifeTotal
      const cast: any = castSpell(game.seats, game.state, 2, exShk.id, getCardSpellDefinition(exShk), { targetSeatId: 1 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(p1Before - 2)
    })
  })

  describe('N2F Raphael, Fiendish Savior', () => {
    it('buffs other Demons/Devils/Imps/Tieflings +1/+1 with lifelink and makes 1/1 Devil token with death trigger at end step', () => {
      const game = familyTable(cards) as any
      const raphael = game.put(1, 'Raphael, Fiendish Savior', 'raphael')
      const demon = game.put(1, 'Demon of Catastrophes', 'demon') // 6/6 -> 7/7 lifelink
      expect(game.view(raphael).power).toBe(4)
      expect(game.view(demon).power).toBe(7)
      expect(game.view(demon).keywords).toContain('Lifelink')

      // Put a creature card into graveyard this turn
      const c = game.put(1, 'Grizzly Bears', 'gyb', 'handCards')
      game.seats[0].handCards.pop()
      putCardIntoGraveyard(game.seats[0], c, { from: 'hand', seats: game.seats, turnState: game.state })

      game.step('postcombatMain', 1)
      game.drain()
      const devils = game.tokens(1, 'Devil')
      expect(devils).toHaveLength(1)
      expect(game.view(devils[0]).power).toBe(2) // 1/1 + 1/+1 from Raphael
      expect(game.view(devils[0]).keywords).toContain('Lifelink')

      // Devil dies -> deals 1 damage to any target
      const p2Before = game.seats[1].lifeTotal
      game.kill(devils[0].id)
      game.drain(['2'])
      expect(game.seats[1].lifeTotal).toBe(p2Before - 1)
    })
  })
})

describe("n3a-party-food-daleks", () => {
  // N3A: Champions from Beyond, Banquet Guests, The Dalek Emperor.
  const NAMES = ['Champions from Beyond', 'Banquet Guests', 'The Dalek Emperor', 'Grizzly Bears', 'Hill Giant', 'Dubious Delicacy', 'Dalek Squadron', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
  const stock = (game: any) => { for (const id of ['l1', 'l2', 'l3', 'l4']) game.put(1, 'Island', id, 'mainDeck') }
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('N3A Champions from Beyond', () => {
    it('creates X Hero tokens as it enters (two values of X)', () => {
      for (const x of [2, 3]) {
        const game = familyTable(cards) as any
        game.run('Champions from Beyond', {}, { xValue: x })
        expect(game.tokens(1, 'Hero')).toHaveLength(x)
      }
    })
    it('Light Party: scry 2 then draw only when attacking with four or more creatures', () => {
      const three = familyTable(cards) as any
      three.put(1, 'Champions from Beyond', 'cfb'); stock(three)
      for (const id of ['a', 'b', 'c']) three.put(1, 'Grizzly Bears', id)
      const handBefore = three.zone(1, 'handCards').length
      three.attack('a', 'b', 'c'); three.drain()
      expect(three.zone(1, 'handCards')).toHaveLength(handBefore)
      const four = familyTable(cards) as any
      four.put(1, 'Champions from Beyond', 'cfb'); stock(four)
      for (const id of ['a', 'b', 'c', 'd']) four.put(1, 'Grizzly Bears', id)
      four.put(1, 'Hill Giant', 'extra')
      const before = four.zone(1, 'handCards').length
      four.attack('a', 'b', 'c', 'd'); four.drain()
      expect(four.zone(1, 'handCards')).toHaveLength(before + 1)
      expect(size(four, 'a')).toEqual([2, 2])
    })
    it('Full Party: those creatures get +4/+4 with eight or more attackers, not with seven', () => {
      const seven = familyTable(cards) as any
      seven.put(1, 'Champions from Beyond', 'cfb'); stock(seven)
      const ids = Array.from({ length: 8 }, (_, index) => `b${index}`)
      for (const id of ids) seven.put(1, 'Grizzly Bears', id)
      seven.attack(...ids.slice(0, 7)); seven.drain()
      expect(size(seven, 'b0')).toEqual([2, 2])
      const eight = familyTable(cards) as any
      eight.put(1, 'Champions from Beyond', 'cfb'); stock(eight)
      for (const id of ids) eight.put(1, 'Grizzly Bears', id)
      eight.put(1, 'Hill Giant', 'idle')
      eight.attack(...ids); eight.drain()
      expect(size(eight, 'b0')).toEqual([6, 6])
      expect(size(eight, 'idle')).toEqual([3, 3])
    })
  })

  describe('N3A Banquet Guests', () => {
    it('enters with twice X +1/+1 counters (X 2 and 3)', () => {
      for (const x of [2, 3]) {
        const game = familyTable(cards) as any
        game.run('Banquet Guests', {}, { xValue: x })
        const guests = named(game, 1, 'Banquet Guests')[0]
        expect(size(game, guests.id)).toEqual([2 * x, 2 * x])
      }
    })
    it('affinity for Foods: each Food you control makes it cost {1} less (other artifacts do not)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dubious Delicacy', 'food1'); game.put(1, 'Dubious Delicacy', 'food2')
      // X = 3 costs {3}{G}{W}; two Foods leave {1}{G}{W}.
      pool(game, { green: 1, white: 1 })
      expect(game.castRaw(1, 'Banquet Guests', 'g1', {}, { xValue: 3 }).ok).toBe(false)
      pool(game, { green: 1, white: 1, colorless: 1 })
      expect(game.castRaw(1, 'Banquet Guests', 'g2', {}, { xValue: 3 }).ok).toBe(true)
      const none = familyTable(cards) as any
      none.put(1, 'Grizzly Bears', 'bears')
      pool(none, { green: 1, white: 1, colorless: 2 })
      expect(none.castRaw(1, 'Banquet Guests', 'g3', {}, { xValue: 3 }).ok).toBe(false)
    })
    it('{2}, sacrifice a Food: indestructible until end of turn; refused without a Food or without the mana', () => {
      const game = familyTable(cards) as any
      game.run('Banquet Guests', {}, { xValue: 2 })
      const guests = named(game, 1, 'Banquet Guests')[0].id
      pool(game, { colorless: 2 })
      expect(game.activate(guests).ok).toBe(false)
      game.put(1, 'Dubious Delicacy', 'food')
      pool(game, { colorless: 1 })
      expect(game.activate(guests).ok).toBe(false)
      expect(game.zone(1, 'battlefieldCards')).toContain('food')
      game.act(guests, { costPayments: [{ cardIds: ['food'] }] })
      expect(game.zone(1, 'battlefieldCards')).not.toContain('food')
      expect(game.zone(1, 'graveyardCards')).toContain('food')
      expect(game.view(game.find(guests)).keywords ?? []).toContain('Indestructible')
    })
  })

  describe('N3A The Dalek Emperor', () => {
    it('affinity for Daleks: {1} less for each Dalek you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dalek Squadron', 'd1'); game.put(1, 'Dalek Squadron', 'd2'); game.put(1, 'Grizzly Bears', 'bears')
      pool(game, { black: 1, red: 1, colorless: 2 })
      expect(game.castRaw(1, 'The Dalek Emperor', 'e1', {}).ok).toBe(false)
      pool(game, { black: 1, red: 1, colorless: 3 })
      expect(game.castRaw(1, 'The Dalek Emperor', 'e2', {}).ok).toBe(true)
    })
    it('other Daleks you control have haste (not the Emperor, not your other creatures, not an opponent\'s Daleks)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Dalek Emperor', 'emp'); game.put(1, 'Dalek Squadron', 'dalek'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Dalek Squadron', 'theirs')
      const haste = (id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? []).includes('Haste')
      expect(haste('dalek')).toBe(true)
      expect(haste('emp')).toBe(false); expect(haste('bears')).toBe(false); expect(haste('theirs')).toBe(false)
    })
    it('at the beginning of your combat each opponent chooses: sacrifice a creature, or you get a 3/3 Dalek with menace', () => {
      const sac = familyTable(cards) as any
      sac.put(1, 'The Dalek Emperor', 'emp'); sac.put(2, 'Grizzly Bears', 'b1'); sac.put(2, 'Hill Giant', 'b2')
      sac.runTo('beginningOfCombat'); sac.drain(['sacrifice', ['b1']])
      expect(sac.zone(2, 'graveyardCards')).toEqual(['b1']); expect(sac.zone(2, 'battlefieldCards')).toEqual(['b2'])
      expect(sac.tokens(1, 'Dalek')).toHaveLength(0)
      const dalek = familyTable(cards) as any
      dalek.put(1, 'The Dalek Emperor', 'emp'); dalek.put(2, 'Grizzly Bears', 'b1')
      dalek.runTo('beginningOfCombat'); dalek.drain(['dalek'])
      expect(dalek.zone(2, 'battlefieldCards')).toEqual(['b1'])
      const token = dalek.tokens(1, 'Dalek')
      expect(token).toHaveLength(1)
      expect(size(dalek, token[0].id)).toEqual([3, 3])
    })
  })
})

describe("n3b-initiative-stun-graveyard", () => {
  const castSpell = __imp_castSpell_3
  // N3B: Seasoned Dungeoneer, Slumbering Trudge, Ebondeath, Dracolich.
  const NAMES = ['Seasoned Dungeoneer', 'Slumbering Trudge', 'Ebondeath, Dracolich', 'Grizzly Bears', 'Hill Giant', 'Island', 'Elvish Mystic', 'Llanowar Elves', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const hasKeyword = (game: any, id: string, word: string) => JSON.stringify(game.view(game.find(id)).keywords ?? []).includes(word)
  const castFromGraveyard = (game: any, id: string) => castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(game.seats[0].graveyardCards.find((card: any) => card.id === id)), {},
    getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any

  describe('N3B Seasoned Dungeoneer', () => {
    it('takes the initiative as it enters', () => {
      const game = familyTable(cards) as any
      game.run('Seasoned Dungeoneer')
      expect(game.state.initiativeSeatId).toBe(1)
    })
    it('on your attack an attacking Cleric, Rogue, Warrior or Wizard gains protection from creatures and explores (nonland: a counter)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Seasoned Dungeoneer', 'dungeoneer'); game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].mainDeck = [1, 2, 3].map((index) => ({ ...structuredClone(cards.get('Hill Giant')), id: `top${index}`, ownerSeatId: 1 }))
      game.attack('dungeoneer', 'bears'); game.drain(['dungeoneer'])
      expect(hasKeyword(game, 'dungeoneer', 'Protection from creatures')).toBe(true)
      expect(hasKeyword(game, 'bears', 'Protection from creatures')).toBe(false)
      expect(size(game, 'dungeoneer')).toEqual([4, 5])
    })
    it('explores a land into your hand; a Bear (not a listed type) is no legal target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Seasoned Dungeoneer', 'dungeoneer'); game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].mainDeck = [1, 2, 3].map((index) => ({ ...structuredClone(cards.get('Island')), id: `land${index}`, ownerSeatId: 1 }))
      game.attack('dungeoneer', 'bears'); game.drain(['dungeoneer'])
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      expect(size(game, 'dungeoneer')).toEqual([3, 4])
      const bearsOnly = familyTable(cards) as any
      bearsOnly.put(1, 'Seasoned Dungeoneer', 'dungeoneer'); bearsOnly.put(1, 'Grizzly Bears', 'bears')
      bearsOnly.attack('bears'); bearsOnly.drain()
      expect(hasKeyword(bearsOnly, 'bears', 'Protection from creatures')).toBe(false)
    })
  })

  describe('N3B Slumbering Trudge', () => {
    it('enters with 3 − X stun counters, tapped when X is 2 or less (X 0, 1, 3)', () => {
      const results: Record<number, [number, boolean]> = {}
      for (const x of [0, 1, 3]) {
        const game = familyTable(cards) as any
        game.run('Slumbering Trudge', {}, { xValue: x })
        const trudge = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Slumbering Trudge')
        results[x] = [getCounterAmount(trudge, 'stun'), trudge.rotation !== 0]
      }
      expect(results).toEqual({ 0: [3, true], 1: [2, true], 3: [0, false] })
    })
    it('is a 6/6', () => {
      const game = familyTable(cards) as any
      game.run('Slumbering Trudge', {}, { xValue: 4 })
      const trudge = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Slumbering Trudge')
      expect(size(game, trudge.id)).toEqual([6, 6])
    })
  })

  describe('N3B Ebondeath, Dracolich', () => {
    it('cannot be cast from the graveyard until a creature not named Ebondeath died this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ebondeath, Dracolich', 'eb', 'graveyardCards')
      expect(castFromGraveyard(game, 'eb').ok).toBe(false)
      game.put(2, 'Grizzly Bears', 'victim'); game.kill('victim')
      const cast = castFromGraveyard(game, 'eb')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const eb = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Ebondeath, Dracolich')
      expect(eb).toBeTruthy(); expect(eb.rotation).not.toBe(0)
    })
    it("Ebondeath's own death does not enable the cast", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ebondeath, Dracolich', 'eb1'); game.put(1, 'Ebondeath, Dracolich', 'eb2', 'graveyardCards')
      game.kill('eb1')
      expect(game.zone(1, 'graveyardCards')).toContain('eb1')
      expect(castFromGraveyard(game, 'eb2').ok).toBe(false)
    })
  })
})

describe("n3c-auras-sagas-counters", () => {
  // N3C: Tourach's Gate, Xathrid Gorgon, Yotia Declares War, Evolved Sleeper.
  const NAMES = ["Tourach's Gate", 'Xathrid Gorgon', 'Yotia Declares War', 'Evolved Sleeper', 'Thrull Surgeon', 'Mountain', 'Island',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Wurmcoil Engine', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const view = (game: any, id: string) => game.view(game.find(id))
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  const upkeepOfSeat1 = (game: any) => { game.runTo('upkeep'); game.runTo('endStep'); game.runTo('upkeep'); game.drain() }

  describe("N3C Tourach's Gate", () => {
    const gate = (counters: number) => {
      const game = familyTable(cards) as any
      game.put(1, 'Mountain', 'land'); game.put(1, "Tourach's Gate", 'gate'); game.onBattlefield(1, 'gate').attachedToCardId = 'land'
      for (let index = 0; index < counters; index += 1) game.act('gate', { index: 0, costPayments: [{ cardIds: ['thrull'] }] }, [])
      return game
    }
    it('sacrificing a Thrull puts three time counters on it (two Thrulls: six); refused without a Thrull', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mountain', 'land'); game.put(1, "Tourach's Gate", 'gate'); game.onBattlefield(1, 'gate').attachedToCardId = 'land'
      expect(game.activate('gate', { index: 0, costPayments: [{ cardIds: [] }] }).ok).toBe(false)
      game.put(1, 'Thrull Surgeon', 'thrull'); game.put(1, 'Thrull Surgeon', 'thrull2')
      game.act('gate', { index: 0, costPayments: [{ cardIds: ['thrull'] }] })
      expect(getCounterAmount(game.find('gate'), 'time')).toBe(3)
      expect(game.zone(1, 'graveyardCards')).toContain('thrull')
      game.act('gate', { index: 0, costPayments: [{ cardIds: ['thrull2'] }] })
      expect(getCounterAmount(game.find('gate'), 'time')).toBe(6)
    })
    it('each upkeep of yours removes a time counter, and the Aura is sacrificed when none are left', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mountain', 'land'); game.put(1, "Tourach's Gate", 'gate'); game.onBattlefield(1, 'gate').attachedToCardId = 'land'
      game.put(1, 'Thrull Surgeon', 'thrull')
      game.act('gate', { index: 0, costPayments: [{ cardIds: ['thrull'] }] })
      upkeepOfSeat1(game)
      expect(getCounterAmount(game.find('gate'), 'time')).toBe(2)
      expect(game.zone(1, 'battlefieldCards')).toContain('gate')
      const lone = familyTable(cards) as any
      lone.put(1, 'Mountain', 'land'); lone.put(1, "Tourach's Gate", 'gate'); lone.onBattlefield(1, 'gate').attachedToCardId = 'land'
      upkeepOfSeat1(lone)
      expect(lone.zone(1, 'graveyardCards')).toContain('gate')
    })
    it('tap enchanted land: attacking creatures you control get +2/-1; only while the land is untapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mountain', 'land'); game.put(1, "Tourach's Gate", 'gate'); game.onBattlefield(1, 'gate').attachedToCardId = 'land'
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('giant'); game.drain()
      game.act('gate', { index: 1, costPayments: [{ cardIds: ['land'] }] })
      expect(size(game, 'giant')).toEqual([5, 2]); expect(size(game, 'bears')).toEqual([2, 2])
      expect(game.find('land').rotation).not.toBe(0)
      expect(game.activate('gate', { index: 1, costPayments: [{ cardIds: ['land'] }] }).ok).toBe(false)
    })
  })

  describe('N3C Xathrid Gorgon', () => {
    it('{2}{B},{T}: a petrification counter makes the target a colorless artifact with defender that cannot activate abilities', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Xathrid Gorgon', 'gorgon'); game.put(2, 'Llanowar Elves', 'elves'); game.put(2, 'Hill Giant', 'giant')
      game.find('gorgon').enteredTurnNumber = 0
      expect(view(game, 'elves').colors).toEqual(['G'])
      game.act('gorgon', { index: 0, targetCardId: 'elves' })
      expect(getCounterAmount(game.find('elves'), 'petrification')).toBe(1)
      const elves = view(game, 'elves')
      expect(elves.typeLine).toMatch(/Artifact/); expect(elves.typeLine).toMatch(/Creature/); expect(elves.colors).toEqual([])
      expect(JSON.stringify(elves.keywords)).toMatch(/Defender/)
      expect(game.activate('elves').ok).toBe(false)
      expect(view(game, 'giant').typeLine).not.toMatch(/Artifact/); expect(JSON.stringify(view(game, 'giant').keywords)).not.toMatch(/Defender/)
      // The changes do not depend on the counter staying.
      adjustPermanentCounter(game.find('elves'), 'petrification', -1)
      expect(getCounterAmount(game.find('elves'), 'petrification')).toBe(0)
      expect(view(game, 'elves').typeLine).toMatch(/Artifact/); expect(JSON.stringify(view(game, 'elves').keywords)).toMatch(/Defender/); expect(game.activate('elves').ok).toBe(false)
      expect(game.find('gorgon').rotation).not.toBe(0)
      expect(game.activate('gorgon', { index: 0, targetCardId: 'giant' }).ok).toBe(false)
    })
  })

  describe('N3C Yotia Declares War', () => {
    const saga = (game: any, chapter: number, answers: any[] = []) => {
      game.run('Yotia Declares War', {}, { readAheadChapter: chapter }, answers)
    }
    it('chapter I creates a 0/2 flying Thopter named Ornithopter', () => {
      const game = familyTable(cards) as any
      saga(game, 1)
      const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(token?.name).toBe('Ornithopter')
      expect(size(game, token.id)).toEqual([0, 2]); expect(JSON.stringify(view(game, token.id).keywords)).toMatch(/Flying/)
    })
    it('chapter II taps the chosen untapped artifacts and deals that much damage (two and then three)', () => {
      for (const [tapIds, damage] of [[['a1', 'a2'], 2], [['a1', 'a2', 'a3'], 3]] as const) {
        const game = familyTable(cards) as any
        game.put(1, 'Sol Ring', 'a1'); game.put(1, 'Sol Ring', 'a2'); game.put(1, 'Sol Ring', 'a3'); game.put(2, 'Wurmcoil Engine', 'wurm')
        saga(game, 2, [[...tapIds], 'wurm'])
        for (const id of tapIds) expect(game.find(id).rotation).not.toBe(0)
        expect(game.find('wurm').damageMarked).toBe(damage)
      }
    })
    it('chapter II with no artifacts tapped deals no damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'a1'); game.put(2, 'Wurmcoil Engine', 'wurm')
      saga(game, 2, [[]])
      expect(game.find('wurm').damageMarked).toBe(0); expect(game.find('a1').rotation).toBe(0)
    })
    it('chapter III makes up to one artifact you control a 4/4 artifact creature until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'ring'); game.put(2, 'Sol Ring', 'theirs')
      saga(game, 3)
      game.drain()
      expect(size(game, 'ring')).toEqual([4, 4]); expect(view(game, 'ring').typeLine).toMatch(/Artifact Creature/)
      expect(view(game, 'theirs').typeLine).not.toMatch(/Creature/)
    })
  })

  describe('N3C Evolved Sleeper', () => {
    it('{B}: becomes a Human Cleric 2/2; the next steps need the Cleric and the Phyrexian types', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Evolved Sleeper', 'sleeper')
      expect(size(game, 'sleeper')).toEqual([1, 1])
      game.act('sleeper', { index: 1 })
      expect(size(game, 'sleeper')).toEqual([1, 1]); expect(getCounterAmount(game.find('sleeper'), 'deathtouch')).toBe(0)
      const life = game.seats[0].lifeTotal
      game.act('sleeper', { index: 2 })
      expect(game.seats[0].lifeTotal).toBe(life); expect(getCounterAmount(game.find('sleeper'), '+1/+1')).toBe(0)
      game.act('sleeper', { index: 0 })
      expect(size(game, 'sleeper')).toEqual([2, 2]); expect(view(game, 'sleeper').typeLine).toBe('Creature — Human Cleric')
      game.act('sleeper', { index: 1 })
      expect(size(game, 'sleeper')).toEqual([3, 3]); expect(getCounterAmount(game.find('sleeper'), 'deathtouch')).toBe(1)
      expect(view(game, 'sleeper').typeLine).toBe('Creature — Phyrexian Human Cleric')
      const hand = game.zone(1, 'handCards').length
      game.act('sleeper', { index: 2 })
      expect(size(game, 'sleeper')).toEqual([4, 4]); expect(game.seats[0].lifeTotal).toBe(life - 1)
      expect(game.zone(1, 'handCards')).toHaveLength(hand + 1)
    })
  })
})
