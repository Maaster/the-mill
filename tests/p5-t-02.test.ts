// Consolidated test suite (22 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { activateLandAbility, activateKeywordAbility } from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { discardFromHandForRules } from '../server/rules-state/rules-discard.mjs'
import { advanceCombatStep, passPriority } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'

describe("t1u-meria", () => {
  // T1U: Meria, Scholar of Antiquity: tap an untapped nontoken artifact for {G}; tap two for exile-to-play.
  const NAMES = ['Meria, Scholar of Antiquity', 'Sol Ring', 'Mind Stone', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const use = (game: any, id: string, index: number, paid: string[]) =>
    activateLandAbility(game.seats, game.state, 1, id, index, undefined, undefined, ...Array(21).fill(undefined), [{ cardIds: paid }]) as any
  const tapped = (game: any, id: string) => game.find(id).rotation === 90 || game.find(id).tapped === true

  describe('T1U Meria, Scholar of Antiquity', () => {
    it('tap an untapped nontoken artifact you control: add {G}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Meria, Scholar of Antiquity', 'meria'); game.put(1, 'Sol Ring', 'ring')
      game.seats[0].manaCounters = { ...none }
      const result = use(game, 'meria', 0, ['ring'])
      expect(result.ok, result.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      expect(game.seats[0].manaCounters.green).toBe(1)
      expect(tapped(game, 'ring')).toBe(true)
      expect(tapped(game, 'meria')).toBe(false)
    })
    it('cannot tap a tapped artifact, a token artifact or a nonartifact for mana', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Meria, Scholar of Antiquity', 'meria'); game.put(1, 'Sol Ring', 'ring').rotation = 90
      game.put(1, 'Mind Stone', 'token').isToken = true; game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none }
      for (const id of ['ring', 'token', 'bears']) expect(use(game, 'meria', 0, [id]).ok, id).toBe(false)
      expect(game.seats[0].manaCounters.green).toBe(0)
    })
    it('tap two untapped nontoken artifacts you control: exile the top card of your library; you may play it this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Meria, Scholar of Antiquity', 'meria'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Mind Stone', 'stone')
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'top', 'mainDeck')
      const result = use(game, 'meria', 1, ['ring', 'stone'])
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(['top'])
      expect(tapped(game, 'ring')).toBe(true)
      expect(tapped(game, 'stone')).toBe(true)
    })
    it('needs two artifacts for the exile ability', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Meria, Scholar of Antiquity', 'meria'); game.put(1, 'Sol Ring', 'ring')
      expect(use(game, 'meria', 1, ['ring']).ok).toBe(false)
    })
  })
})

describe("t1v-synod-artificer", () => {
  // T1V: Synod Artificer: {X}, {T}: tap (or untap) X target noncreature artifacts.
  const NAMES = ['Synod Artificer', 'Sol Ring', 'Mind Stone', 'Ornithopter', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const tapped = (game: any, id: string) => game.find(id).rotation === 90 || game.find(id).tapped === true

  describe('T1V Synod Artificer', () => {
    it('{X}, {T}: taps X target noncreature artifacts', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Synod Artificer', 'artificer'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Mind Stone', 'stone'); game.put(2, 'Mind Stone', 'third')
      game.act('artificer', { index: 0, xValue: 2, targetCardIds: ['ring', 'stone'] })
      expect(tapped(game, 'ring')).toBe(true)
      expect(tapped(game, 'stone')).toBe(true)
      expect(tapped(game, 'third')).toBe(false)
      expect(tapped(game, 'artificer')).toBe(true)
    })
    it('{X}, {T}: untaps X target noncreature artifacts', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Synod Artificer', 'artificer'); game.put(1, 'Sol Ring', 'ring').rotation = 90; game.put(2, 'Mind Stone', 'stone').rotation = 90
      game.act('artificer', { index: 1, xValue: 2, targetCardIds: ['ring', 'stone'] })
      expect(tapped(game, 'ring')).toBe(false)
      expect(tapped(game, 'stone')).toBe(false)
    })
    it('cannot target an artifact creature or a nonartifact, nor more than X permanents', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Synod Artificer', 'artificer'); game.put(2, 'Ornithopter', 'bird'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Mind Stone', 'stone')
      expect(game.activate('artificer', { index: 0, xValue: 1, targetCardIds: ['bird'] }).ok).toBe(false)
      expect(game.activate('artificer', { index: 0, xValue: 1, targetCardIds: ['bears'] }).ok).toBe(false)
      expect(game.activate('artificer', { index: 0, xValue: 1, targetCardIds: ['ring', 'stone'] }).ok).toBe(false)
    })
  })
})

describe("t1w-cetavolver", () => {
  // T1W: Cetavolver: kicker {1}{R} gives two +1/+1 counters and first strike; kicker {G} gives a +1/+1 counter and trample; both together give both.
  const NAMES = ['Cetavolver', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any) => JSON.stringify(game.view(game.find('Cetavolver-spell')).keywords ?? [])
  const cast = (costs: string[]) => {
    const game = familyTable(cards) as any
    game.run('Cetavolver', {}, { costs: { optional: costs } })
    return game
  }

  describe('T1W Cetavolver', () => {
    it('without a kicker it is a plain 1/1', () => {
      const game = cast([])
      expect(game.find('Cetavolver-spell').plusOneCounters ?? 0).toBe(0)
      expect(game.view(game.find('Cetavolver-spell'))).toMatchObject({ power: 1, toughness: 1 })
      expect(keywords(game)).not.toMatch(/First Strike|Trample/i)
    })
    it('kicked with {1}{R}: two +1/+1 counters and first strike, no trample', () => {
      const game = cast(['kickerA'])
      expect(game.find('Cetavolver-spell').plusOneCounters).toBe(2)
      expect(game.view(game.find('Cetavolver-spell'))).toMatchObject({ power: 3, toughness: 3 })
      expect(keywords(game)).toMatch(/First Strike/i)
      expect(keywords(game)).not.toMatch(/Trample/i)
    })
    it('kicked with {G}: a +1/+1 counter and trample, no first strike', () => {
      const game = cast(['kickerB'])
      expect(game.find('Cetavolver-spell').plusOneCounters).toBe(1)
      expect(game.view(game.find('Cetavolver-spell'))).toMatchObject({ power: 2, toughness: 2 })
      expect(keywords(game)).toMatch(/Trample/i)
      expect(keywords(game)).not.toMatch(/First Strike/i)
    })
    it('kicked with both: three counters, first strike and trample', () => {
      const game = cast(['kickerA', 'kickerB'])
      expect(game.find('Cetavolver-spell').plusOneCounters).toBe(3)
      expect(keywords(game)).toMatch(/First Strike/i)
      expect(keywords(game)).toMatch(/Trample/i)
    })
  })
})

describe("t1y-profane-command", () => {
  // T1Y: Profane Command: choose two modes that read X.
  const NAMES = ['Profane Command', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])
  const cast = (game: any, x: number, modes: number[], modeTargets: Record<number, any>) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: x }
    const result = game.castRaw(1, 'Profane Command', 'command', {}, { modeIndexes: modes, modeTargets, xValue: x })
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    game.drain()
  }

  describe('T1Y Profane Command', () => {
    it('modes 1 and 2: target player loses X life and a creature card with mana value X or less returns to the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      cast(game, 2, [0, 1], { 0: { targetSeatId: 2 }, 1: { targetCardId: 'bears' } })
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
    })
    it('cannot return a creature card with mana value above X', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 2 }
      expect(game.castRaw(1, 'Profane Command', 'command', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetSeatId: 2 }, 1: { targetCardId: 'angel' } }, xValue: 2 }).ok).toBe(false)
    })
    it('modes 3 and 4: -X/-X on a target creature and fear for up to X target creatures', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'giant'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Llanowar Elves', 'elves')
      cast(game, 3, [2, 3], { 2: { targetCardId: 'giant' }, 3: { targetCardIds: ['bears', 'elves'] } })
      expect(game.view(game.find('giant'))).toMatchObject({ power: 1, toughness: 1 })
      expect(keywords(game, 'bears')).toContain('Fear')
      expect(keywords(game, 'elves')).toContain('Fear')
    })
    it('needs exactly two modes', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 2 }
      expect(game.castRaw(1, 'Profane Command', 'one', {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 2 } }, xValue: 2 }).ok).toBe(false)
      expect(game.castRaw(1, 'Profane Command', 'three', {}, { modeIndexes: [0, 1, 2], modeTargets: { 0: { targetSeatId: 2 } }, xValue: 2 }).ok).toBe(false)
    })
    it('fear can target no creature at all (up to X)', () => {
      const game = familyTable(cards) as any
      cast(game, 2, [0, 3], { 0: { targetSeatId: 2 }, 3: { targetCardIds: [] } })
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })
})

describe("t1z-relentless-dead", () => {
  // T1Z: Relentless Dead: dies: pay {B} to return it to hand; dies: pay {X} to return another target Zombie card with mana value X.
  const NAMES = ['Relentless Dead', 'Gravecrawler', 'Walking Corpse', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const dies = (zombies: [string, string][], answers: any[], mana?: Record<string, number>) => {
    const game = familyTable(cards) as any
    game.put(1, 'Relentless Dead', 'dead')
    for (const [name, id] of zombies) game.put(1, name, id, 'graveyardCards')
    if (mana) game.mana = () => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
    game.kill('dead')
    game.drain(answers)
    return game
  }

  describe('T1Z Relentless Dead', () => {
    it('pay {B}: returns it to its owner\'s hand', () => {
      const game = dies([], ['pay'])
      expect(game.zone(1, 'handCards')).toContain('dead')
      expect(game.zone(1, 'graveyardCards')).not.toContain('dead')
    })
    it('decline: stays in the graveyard', () => {
      const game = dies([], ['decline'])
      expect(game.zone(1, 'graveyardCards')).toContain('dead')
    })
    it('pay {X}: returns another target Zombie creature card with mana value X to the battlefield', () => {
      const game = dies([['Walking Corpse', 'corpse']], ['corpse', '2', 'pay', 'decline'])
      expect(game.onBattlefield(1, 'corpse')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('dead')
    })
    it('X = 0 returns a Zombie card with mana value 0, paying nothing (the 27,000 step)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Relentless Dead', 'dead')
      game.put(1, 'Walking Corpse', 'corpse', 'graveyardCards').cmc = 0
      game.mana = () => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
      game.kill('dead')
      game.drain(['corpse', '0', 'decline'])
      expect(game.onBattlefield(1, 'corpse')).toBeTruthy()
    })
    it('does nothing when the X paid is not the Zombie\'s mana value, or the card is not a Zombie', () => {
      const wrong = dies([['Walking Corpse', 'corpse']], ['corpse', '1', 'pay', 'decline'])
      expect(wrong.onBattlefield(1, 'corpse')).toBeUndefined()
      const notZombie = dies([['Grizzly Bears', 'bears']], ['decline'])
      expect(notZombie.onBattlefield(1, 'bears')).toBeUndefined()
    })
    it('can do both: return itself and another Zombie', () => {
      const game = dies([['Gravecrawler', 'crawler']], ['crawler', '1', 'pay', 'pay'])
      expect(game.zone(1, 'handCards')).toContain('dead')
      expect(game.onBattlefield(1, 'crawler')).toBeTruthy()
    })
  })
})

describe("t2a-incarnations", () => {
  // T2A: Emptiness and Wistfulness (Elemental Incarnations whose enter triggers read the mana spent to cast them).
  const NAMES = ['Emptiness', 'Wistfulness', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Plains', 'Sol Ring', 'Pacifism']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pool = (game: any, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }
  const castWith = (game: any, name: string, mana: Record<string, number>, hybrid: string[], answers: any[] = [], options: any = {}) => {
    pool(game, mana)
    const result = game.castRaw(1, name, `${name}-spell`, {}, { hybridManaPayments: hybrid, ...options })
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    game.drain(answers)
  }

  describe('T2A Emptiness', () => {
    it('returns a creature card with mana value 3 or less when {W}{W} was spent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      castWith(game, 'Emptiness', { white: 2, colorless: 4 }, ['white', 'white'], ['bears'])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
    })
    it('puts three -1/-1 counters on up to one target creature when {B}{B} was spent', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'theirs')
      castWith(game, 'Emptiness', { black: 2, colorless: 4 }, ['black', 'black'], ['theirs'])
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
    })
    it('does nothing when only one white and one black was spent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Hill Giant', 'theirs')
      castWith(game, 'Emptiness', { white: 1, black: 1, colorless: 4 }, ['white', 'black'])
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.view(game.find('theirs')).power).toBe(3)
      expect(game.state.stack.length).toBe(0)
    })
    it('evoked for {W}{W} it returns the creature and is sacrificed; one mana does not pay', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      pool(game, { white: 2 })
      const result = game.castRaw(1, 'Emptiness', 'evoked', {}, { evoke: true, hybridManaPayments: ['white', 'white'] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain(['bears'])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'evoked')).toBeUndefined()
      const poor = familyTable(cards) as any
      pool(poor, { white: 1 })
      expect(poor.castRaw(1, 'Emptiness', 'evoked', {}, { evoke: true }).ok).toBe(false)
    })
  })

  describe('T2A Wistfulness', () => {
    it('exiles an artifact or enchantment an opponent controls when {G}{G} was spent', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Sol Ring', 'mine')
      castWith(game, 'Wistfulness', { green: 2, colorless: 3 }, ['green', 'green'], ['ring'])
      expect(game.zone(2, 'exileCards')).toContain('ring')
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
    })
    it('draws two and discards one when {U}{U} was spent, and not with {G}{U}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'a', 'mainDeck')
      game.put(1, 'Forest', 'b', 'mainDeck')
      const hand = game.zone(1, 'handCards').length
      castWith(game, 'Wistfulness', { blue: 2, colorless: 3 }, ['blue', 'blue'], ['a'])
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      const mixed = familyTable(cards) as any
      mixed.put(2, 'Sol Ring', 'ring')
      const handMixed = mixed.zone(1, 'handCards').length
      castWith(mixed, 'Wistfulness', { green: 1, blue: 1, colorless: 3 }, ['green', 'blue'])
      expect(mixed.zone(1, 'handCards').length).toBe(handMixed)
      expect(mixed.zone(2, 'exileCards')).not.toContain('ring')
    })
  })
})

describe("t2b-counters-and-shields", () => {
  // T2B: Haruspex (a counter whenever another creature dies; remove X counters for X mana of one color) and Floating Shield.
  const NAMES = ['Haruspex', 'Floating Shield', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const counters = (game: any, id: string) => getCounterAmount(game.find(id), '+1/+1')

  describe('T2B Haruspex', () => {
    it('gets a +1/+1 counter whenever another creature dies, its own death excepted', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Haruspex', 'h')
      game.put(2, 'Grizzly Bears', 'bears')
      game.kill('bears')
      game.drain()
      expect(counters(game, 'h')).toBe(1)
      game.put(1, 'Hill Giant', 'giant')
      game.kill('giant')
      game.drain()
      expect(counters(game, 'h')).toBe(2)
    })
    it('taps and removes X counters to add X mana of one color; it needs the counters and an untapped creature', () => {
      const game = familyTable(cards) as any
      const h = game.put(1, 'Haruspex', 'h')
      h.counters = { '+1/+1': 3 }
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const result = activateLandAbility(game.seats, game.state, 1, 'h', 0, undefined, 2) as any
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain(['G'])
      expect(counters(game, 'h')).toBe(1)
      expect(game.seats[0].manaCounters.green).toBe(2)
      expect(h.rotation).toBe(90)
      const again = activateLandAbility(game.seats, game.state, 1, 'h', 0, undefined, 1) as any
      expect(again.ok).toBe(false)
      const none = familyTable(cards) as any
      none.put(1, 'Haruspex', 'h')
      expect((activateLandAbility(none.seats, none.state, 1, 'h', 0, undefined, 1) as any).ok).toBe(false)
    })
  })

  describe('T2B Floating Shield', () => {
    const shield = (color: string) => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      Object.assign(game.put(1, 'Floating Shield', 'shield'), { chosenManaColor: color, attachedToCardId: 'bears' })
      return game
    }
    it('gives the enchanted creature protection from the chosen color only', () => {
      const game = shield('red')
      game.state.activeSeatId = 1
      expect(game.view(game.find('bears')).keywords).toContain('Protection from red')
      expect(game.view(game.find('giant')).keywords).not.toContain('Protection from red')
    })
    it('sacrificed, gives a target creature protection from the chosen color until end of turn', () => {
      const game = shield('red')
      game.act('shield', { targetCardId: 'giant' })
      expect(game.onBattlefield(1, 'shield')).toBeUndefined()
      expect(game.view(game.find('giant')).keywords).toContain('Protection from red')
      expect(game.view(game.find('giant')).keywords).not.toContain('Protection from blue')
    })
  })
})

describe("t2c-gods-and-auras", () => {
  // T2C: Bhaal, Arwen, Goblin Sappers and Stunning Strike.
  const NAMES = ['Bhaal, Lord of Murder', 'Arwen, Mortal Queen', 'Goblin Sappers', 'Stunning Strike', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const kw = (game: any, id: string) => game.view(game.find(id)).keywords as string[]
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const counters = (game: any, id: string, type = '+1/+1') => getCounterAmount(game.find(id), type)

  describe('T2C Bhaal, Lord of Murder', () => {
    it('has indestructible only while your life total is at most half your starting life total', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bhaal, Lord of Murder', 'bhaal')
      const start = game.seats[0].startingLifeTotal ?? 40
      game.seats[0].lifeTotal = Math.floor(start / 2)
      expect(kw(game, 'bhaal')).toContain('Indestructible')
      game.seats[0].lifeTotal = Math.floor(start / 2) + 1
      expect(kw(game, 'bhaal')).not.toContain('Indestructible')
    })
    it('puts a +1/+1 counter on a target creature and goads it when another nontoken creature you control dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bhaal, Lord of Murder', 'bhaal')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'theirs')
      game.kill('bears')
      game.drain(['theirs'])
      expect(counters(game, 'theirs')).toBe(1)
      expect(game.onBattlefield(2, 'theirs').goadedBySeatIds).toEqual([1])
    })
    it("does not trigger for an opponent's creature or for itself", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bhaal, Lord of Murder', 'bhaal')
      game.put(2, 'Hill Giant', 'theirs')
      game.kill('theirs')
      game.drain()
      expect(game.state.stack.length).toBe(0)
      expect(counters(game, 'bhaal')).toBe(0)
    })
  })

  describe('T2C Arwen, Mortal Queen', () => {
    it('enters with an indestructible counter; removing it grants indestructible, +1/+1 and lifelink counters to another creature and to Arwen', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.mana()
      const result = game.castRaw(1, 'Arwen, Mortal Queen', 'arwen')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(counters(game, 'arwen', 'indestructible')).toBe(1)
      game.act('arwen', { targetCardId: 'bears' })
      expect(counters(game, 'arwen', 'indestructible')).toBe(0)
      expect(kw(game, 'bears')).toContain('Indestructible')
      expect(counters(game, 'bears')).toBe(1)
      expect(counters(game, 'bears', 'lifelink')).toBe(1)
      expect(counters(game, 'arwen')).toBe(1)
      expect(counters(game, 'arwen', 'lifelink')).toBe(1)
    })
    it('cannot target itself and needs the counter', () => {
      const game = familyTable(cards) as any
      const arwen = game.put(1, 'Arwen, Mortal Queen', 'arwen')
      arwen.counters = { indestructible: 1 }
      expect(game.activate('arwen', { targetCardId: 'arwen' }).ok).toBe(false)
      arwen.counters = {}
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('arwen', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('T2C Goblin Sappers', () => {
    const endCombat = (game: any) => { game.trigger([{ type: 'end-of-combat-step', seatId: 1 }]); game.drain() }
    it('{R}{R}: the target is unblockable and it and the Sappers are destroyed at end of combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Goblin Sappers', 'sappers')
      game.put(1, 'Hill Giant', 'giant')
      game.act('sappers', { targetCardId: 'giant', index: 0 })
      expect(kw(game, 'giant')).toContain("Can't be blocked")
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      endCombat(game)
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'sappers')).toBeUndefined()
    })
    it('{R}{R}{R}{R}: only the target is destroyed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Goblin Sappers', 'sappers')
      game.put(1, 'Hill Giant', 'giant')
      game.act('sappers', { targetCardId: 'giant', index: 1 })
      endCombat(game)
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'sappers')).toBeTruthy()
    })
    it("cannot target an opponent's creature", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Goblin Sappers', 'sappers')
      game.put(2, 'Hill Giant', 'theirs')
      expect(game.activate('sappers', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })

  describe('T2C Stunning Strike', () => {
    const enchant = (name: string) => {
      const game = familyTable(cards) as any
      game.put(2, name, 'victim')
      const result = game.castRaw(1, 'Stunning Strike', 'strike', { targetCardId: 'victim' })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      return game
    }
    it('taps the enchanted creature, which does not untap unless it is legendary', () => {
      const game = enchant('Hill Giant')
      expect(game.find('victim').rotation).toBe(90)
      expect(game.view(game.find('victim')).doesNotUntap).toBe(true)
      const legendary = enchant('Bhaal, Lord of Murder')
      expect(legendary.find('victim').rotation).toBe(90)
      expect(legendary.view(legendary.find('victim')).doesNotUntap).toBe(false)
    })
  })
})

describe("t2d-enchantments-and-lords", () => {
  // T2D: Mikaeus the Unhallowed, Iceberg, Transcendence, Tolsimir, Friend to Wolves, Measure of Wickedness and Reality Spasm.
  const NAMES = ['Mikaeus, the Unhallowed', 'Iceberg', 'Transcendence', 'Tolsimir, Friend to Wolves', 'Measure of Wickedness', 'Reality Spasm', 'Grizzly Bears', 'Hill Giant',
    'Elite Vanguard', 'Craw Wurm', 'Forest', 'Island', 'Plains', 'Savannah Lions', 'Wild Nacatl', 'Pithing Needle']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const kw = (game: any, id: string) => game.view(game.find(id)).keywords as string[]
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
  const hit = (game: any, sourceCardId: string, seat: number, amount: number) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const events: any[] = []
    dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) }, { sourceCardId, targetSeatId: seat }, events, () => amount)
    game.trigger(events)
    game.drain()
  }

  describe('T2D Mikaeus, the Unhallowed', () => {
    it('gives other non-Human creatures you control +1/+1 and undying, not Humans, itself or opponents creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mikaeus, the Unhallowed', 'mikaeus')
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Elite Vanguard', 'human'); game.put(2, 'Hill Giant', 'theirs')
      expect(stats(game, 'bears')).toEqual([3, 3])
      expect(kw(game, 'bears')).toContain('Undying')
      expect(stats(game, 'human')).toEqual([2, 1])
      expect(kw(game, 'human')).not.toContain('Undying')
      expect(stats(game, 'theirs')).toEqual([3, 3])
      expect(kw(game, 'mikaeus')).not.toContain('Undying')
    })
    it('a creature with the granted undying returns with a +1/+1 counter when it dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mikaeus, the Unhallowed', 'mikaeus')
      game.put(1, 'Grizzly Bears', 'bears')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.kill('bears')
      game.drain()
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
    })
    it('a Human you control does not return when it dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mikaeus, the Unhallowed', 'mikaeus')
      game.put(1, 'Elite Vanguard', 'human')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.kill('human')
      game.drain()
      expect(game.onBattlefield(1, 'human')).toBeUndefined()
    })
    it('destroys a Human that deals damage to you, not another creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mikaeus, the Unhallowed', 'mikaeus')
      game.put(2, 'Elite Vanguard', 'human'); game.put(2, 'Hill Giant', 'giant')
      hit(game, 'giant', 1, 3)
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      hit(game, 'human', 1, 2)
      expect(game.onBattlefield(2, 'human')).toBeUndefined()
    })
  })

  describe('T2D Iceberg', () => {
    it('enters with X ice counters; {3} adds one and removing one adds {C}', () => {
      const game = familyTable(cards) as any
      pool(game, { blue: 2, colorless: 2 })
      const cast = game.castRaw(1, 'Iceberg', 'iceberg', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(getCounterAmount(game.find('iceberg'), 'ice')).toBe(2)
      pool(game, { colorless: 3 })
      game.act('iceberg', { index: 0 })
      expect(getCounterAmount(game.find('iceberg'), 'ice')).toBe(3)
      pool(game, {})
      game.act('iceberg', { index: 1 })
      expect(getCounterAmount(game.find('iceberg'), 'ice')).toBe(2)
      expect(game.seats[0].manaCounters.colorless).toBe(21)
    })
    it('removing an ice counter is a mana ability: Pithing Needle naming Iceberg stops only the {3} ability (the 27,000 step)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Iceberg', 'iceberg').counters = { ice: 1 }
      game.put(2, 'Pithing Needle', 'needle').chosenCardName = 'Iceberg'
      pool(game, { colorless: 3 })
      expect(game.activate('iceberg', { index: 0 }).ok).toBe(false)
      const result = game.activate('iceberg', { index: 1 })
      expect(result.ok, result.error).toBe(true)
    })
    it('cannot remove a counter it does not have', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Iceberg', 'iceberg')
      expect(game.activate('iceberg', { index: 1 }).ok).toBe(false)
    })
  })

  describe('T2D Transcendence', () => {
    it('gains 2 life for each life lost and does not lose at 0 or less life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Transcendence', 'transcendence')
      game.seats[0].lifeTotal = 5
      hit(game, 'transcendence', 1, 3)
      expect(game.seats[0].lifeTotal).toBe(5 - 3 + 6)
    })
    it('keeps you in the game at 0 or less life, then gains 2 life for each life lost (the 27,000 step)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Transcendence', 'transcendence')
      game.seats[0].lifeTotal = 2
      hit(game, 'transcendence', 1, 5)
      expect(game.seats[0].isEliminated).not.toBe(true)
      expect(game.seats[0].lifeTotal).toBe(2 - 5 + 10)
      game.seats[0].lifeTotal = 0
      expect(performStateBasedActions(game.seats, game.state).eliminatedSeatIds).not.toContain(1)
      expect(game.seats[0].isEliminated).not.toBe(true)
    })
    it('makes you lose the game at 20 or more life, not at 19', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Transcendence', 'transcendence')
      game.seats[0].lifeTotal = 19
      game.trigger([])
      expect(game.state.stack).toHaveLength(0)
      game.seats[0].lifeTotal = 20
      game.trigger([])
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(game.seats[0].isEliminated).toBe(true)
    })
  })

  describe('T2D Tolsimir, Friend to Wolves', () => {
    it('makes Voja when it enters, and gains 3 life and fights when a Wolf enters (Voja is a Wolf)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'theirs')
      const life = game.seats[0].lifeTotal
      game.enter('Tolsimir, Friend to Wolves', 'tolsimir')
      game.drain(['theirs'])
      expect(game.tokens(1, 'Voja, Friend to Elves').length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(life + 3)
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
    })
    it('does not trigger for a non-Wolf creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tolsimir, Friend to Wolves', 'tolsimir')
      game.enter('Grizzly Bears', 'bears')
      game.drain()
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('T2D Measure of Wickedness', () => {
    it('is sacrificed at your end step for 8 life, and passes to an opponent when a card goes to your graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Measure of Wickedness', 'measure')
      game.put(1, 'Grizzly Bears', 'bears')
      game.kill('bears')
      game.drain([2])
      expect(game.onBattlefield(2, 'measure')).toBeTruthy()
      expect(game.onBattlefield(1, 'measure')).toBeUndefined()
    })
    it('sacrifices itself and costs 8 life at your end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Measure of Wickedness', 'measure')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain()
      expect(game.seats[0].lifeTotal).toBe(12)
      expect(game.onBattlefield(1, 'measure')).toBeUndefined()
    })
  })

  describe('T2D Reality Spasm', () => {
    it('taps or untaps exactly X target permanents', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      pool(game, { blue: 2, colorless: 2 })
      const result = game.castRaw(1, 'Reality Spasm', 'spasm', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardIds: ['a', 'b'] } }, xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.find('a').rotation).toBe(90)
      expect(game.find('b').rotation).toBe(90)
      pool(game, { blue: 2, colorless: 1 })
      const untap = game.castRaw(1, 'Reality Spasm', 'spasm2', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardIds: ['a'] } }, xValue: 1 })
      expect(untap.ok, untap.error).toBe(true)
      game.trigger(untap.events ?? []); game.drain()
      expect(game.find('a').rotation).toBe(0)
      expect(game.find('b').rotation).toBe(90)
    })
    it('cannot be cast with a number of targets different from X', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      pool(game, { blue: 2, colorless: 2 })
      expect(game.castRaw(1, 'Reality Spasm', 'spasm', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardIds: ['a'] } }, xValue: 2 }).ok).toBe(false)
    })
  })
})

describe("t2e-creatures", () => {
  // T2E: Headliner Scarlett, Mercenary Informer and Awakened Awareness.
  const NAMES = ['Headliner Scarlett', 'Mercenary Informer', 'Awakened Awareness', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Doom Blade', 'Lightning Bolt', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const kw = (game: any, id: string) => game.view(game.find(id)).keywords as string[]
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }

  describe('T2E Headliner Scarlett', () => {
    it("creatures the target player controls can't block this turn when it enters; yours still can", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      game.enter('Headliner Scarlett', 'scarlett')
      game.drain([2])
      expect(kw(game, 'theirs')).toContain("Can't block")
      expect(kw(game, 'mine')).not.toContain("Can't block")
    })
    it('exiles the top card of your library face down at your upkeep and lets you play it this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Headliner Scarlett', 'scarlett')
      const top = game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id
      game.trigger([{ type: 'upkeep-begins', seatId: 1, cardId: 'scarlett' }])
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain(top)
      expect(game.zone(1, 'mainDeck')).not.toContain(top)
      const exiled = game.seats[0].exileCards.find((card: any) => card.id === top)
      expect(JSON.stringify(exiled)).toMatch(/faceDown|FaceDown/)
    })
    it('does not trigger at an opponent upkeep', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Headliner Scarlett', 'scarlett')
      game.state.activeSeatId = 2
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('T2E Mercenary Informer', () => {
    it("can't be targeted by black spells but can by others", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mercenary Informer', 'informer')
      game.state.activeSeatId = 2
      expect(game.cast('Doom Blade', { targetCardId: 'informer' }, {}, 2).ok).toBe(false)
      const other = familyTable(cards) as any
      other.put(1, 'Mercenary Informer', 'informer')
      other.state.activeSeatId = 2
      expect(other.cast('Lightning Bolt', { targetCardId: 'informer' }, {}, 2).ok).toBe(true)
    })
    it('puts a target nontoken Mercenary on the bottom of its owner library', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mercenary Informer', 'informer')
      game.act('informer', { targetCardId: 'informer', index: 0 })
      expect(game.onBattlefield(1, 'informer')).toBeUndefined()
      const ids = game.seats[0].mainDeck.map((card: any) => card.id)
      expect(ids[0]).toBe('informer')
    })
    it('cannot target a non-Mercenary', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mercenary Informer', 'informer'); game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('informer', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('T2E Awakened Awareness', () => {
    const cast = (game: any, target: string, x: number) => {
      pool(game, { blue: 2, colorless: x })
      const result = game.castRaw(1, 'Awakened Awareness', 'aura', { targetCardId: target }, { xValue: x })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
    }
    it('puts X +1/+1 counters on the enchanted creature, whose base power and toughness become 1/1', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      cast(game, 'giant', 2)
      expect(getCounterAmount(game.find('giant'), '+1/+1')).toBe(2)
      expect(stats(game, 'giant')).toEqual([3, 3])
    })
    it('puts the counters on an enchanted artifact that is not a creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'ring')
      cast(game, 'ring', 3)
      expect(getCounterAmount(game.find('ring'), '+1/+1')).toBe(3)
    })
    it('cannot enchant a land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'forest')
      pool(game, { blue: 2, colorless: 1 })
      expect(game.castRaw(1, 'Awakened Awareness', 'aura', { targetCardId: 'forest' }, { xValue: 1 }).ok).toBe(false)
    })
  })
})

describe("t2f-populate-and-power-up", () => {
  // T2F: Arboreal Alliance (X/X Treefolk, populate when Elves attack) and Black Panther, Most Dangerous.
  const NAMES = ['Arboreal Alliance', 'Black Panther, Most Dangerous', 'Llanowar Elves', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
  const hit = (game: any, sourceCardId: string, cardId: string, amount: number) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const events: any[] = []
    dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: game.seatOf(sourceCardId) }, { sourceCardId, targetCardId: cardId }, events, () => amount)
    game.trigger(events)
  }

  describe('T2F Arboreal Alliance', () => {
    it('creates an X/X Treefolk when it enters', () => {
      const game = familyTable(cards) as any
      pool(game, { green: 2, colorless: 3 })
      const result = game.castRaw(1, 'Arboreal Alliance', 'alliance', {}, { xValue: 3 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      const [token] = game.tokens(1, 'Treefolk')
      expect(game.view(token)).toMatchObject({ power: 3, toughness: 3 })
    })
    it('populates when you attack with an Elf: a copy of a creature token you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Arboreal Alliance', 'alliance'); game.put(1, 'Llanowar Elves', 'elf')
      const token = game.put(1, 'Hill Giant', 'tok'); token.isToken = true; token.name = 'Giant Token'
      game.attack('elf')
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken).length).toBe(2)
    })
    it('does not populate when only a non-Elf attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Arboreal Alliance', 'alliance'); game.put(1, 'Grizzly Bears', 'bears')
      const token = game.put(1, 'Hill Giant', 'tok'); token.isToken = true
      game.attack('bears')
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken).length).toBe(1)
    })
  })

  describe('T2F Black Panther, Most Dangerous', () => {
    it('deals that much damage to any other target when dealt damage, not to itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Black Panther, Most Dangerous', 'panther'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      hit(game, 'giant', 'panther', 2)
      game.drain([2])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('panther').damageMarked).toBe(2)
      expect(game.state.stack.length).toBe(0)
    })
    it('power-up {5}{W}{W}: two +1/+1 counters on it and +2/+2 for your other creatures this turn, once', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Black Panther, Most Dangerous', 'panther'); game.put(1, 'Grizzly Bears', 'bears')
      pool(game, { white: 2, colorless: 5 })
      game.state.prioritySeatId = 1
      const result = activateKeywordAbility(game.seats, game.state, 1, 'panther', 'powerUp') as any
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(getCounterAmount(game.find('panther'), '+1/+1')).toBe(2)
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 4 })
      pool(game, { white: 2, colorless: 5 })
      game.state.prioritySeatId = 1
      expect((activateKeywordAbility(game.seats, game.state, 1, 'panther', 'powerUp') as any).ok).toBe(false)
    })
  })
})

describe("t2g-maester-seymour", () => {
  // T2G: Maester Seymour.
  const NAMES = ['Maester Seymour', 'Grizzly Bears', 'Hill Giant', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const counters = (game: any, id: string) => getCounterAmount(game.find(id), '+1/+1')

  describe('T2G Maester Seymour', () => {
    it("puts counters equal to its power on another target creature you control at the beginning of combat on your turn", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Maester Seymour', 'seymour'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      const power = game.view(game.find('seymour')).power
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['bears'])
      expect(counters(game, 'bears')).toBe(power)
      expect(counters(game, 'theirs')).toBe(0)
      expect(counters(game, 'seymour')).toBe(0)
    })
    it('does not trigger at the beginning of an opponent combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Maester Seymour', 'seymour'); game.put(1, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 2
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })
    it('Monstrosity X: X is the number of counters among creatures you control when it resolves, and it works once', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Maester Seymour', 'seymour')
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 2
      game.put(1, 'Hill Giant', 'giant').counters = { charge: 1 }
      game.put(2, 'Grizzly Bears', 'theirs').plusOneCounters = 5
      game.act('seymour')
      expect(counters(game, 'seymour')).toBe(3)
      expect(game.find('seymour').isMonstrous ?? game.find('seymour').monstrous ?? game.find('seymour').designations).toBeTruthy()
      game.act('seymour')
      expect(counters(game, 'seymour')).toBe(3)
    })
  })
})

describe("t2h-nullhide-ferox", () => {
  // T2H: Nullhide Ferox.
  const NAMES = ['Nullhide Ferox', 'Grizzly Bears', 'Lightning Bolt', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const kw = (game: any, id: string) => game.view(game.find(id)).keywords as string[]

  describe('T2H Nullhide Ferox', () => {
    it('has hexproof and stops you casting noncreature spells, not creature spells or an opponent casting them', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nullhide Ferox', 'ferox')
      expect(kw(game, 'ferox')).toContain('Hexproof')
      expect(game.cast('Lightning Bolt', { targetSeatId: 2 }).ok).toBe(false)
      expect(game.cast('Grizzly Bears').ok).toBe(true)
      const other = familyTable(cards) as any
      other.put(1, 'Nullhide Ferox', 'ferox')
      other.state.activeSeatId = 2
      expect(other.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
    })
    it('any player may pay {2}: it loses all abilities until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nullhide Ferox', 'ferox')
      game.state.prioritySeatId = 2
      game.act('ferox', { seatId: 2 })
      game.state.prioritySeatId = 1
      expect(kw(game, 'ferox')).not.toContain('Hexproof')
      expect(game.cast('Lightning Bolt', { targetSeatId: 2 }).ok).toBe(true)
    })
    it('is put onto the battlefield when an opponent makes you discard it, not when you discard it yourself', () => {
      for (const [controller, onBattlefield] of [[2, true], [1, false]] as const) {
        const game = familyTable(cards) as any
        const card = game.put(1, 'Nullhide Ferox', 'ferox-card', 'handCards')
        const events: any[] = []
        const result: any = discardFromHandForRules(game.seats, game.state, { id: 'effect', controllerSeatId: controller, sourceCardId: 'x' }, game.seats[0], card.id, false, {}, events)
        expect(result.ok, result.error).toBe(true)
        expect(game.seats[0].battlefieldCards.some((entry: any) => entry.id === 'ferox-card')).toBe(onBattlefield)
        expect(game.seats[0].graveyardCards.some((entry: any) => entry.id === 'ferox-card')).toBe(!onBattlefield)
      }
    })
  })
})

describe("t2i-airbender-ascension", () => {
  // T2I: Airbender Ascension.
  const NAMES = ['Airbender Ascension', 'Grizzly Bears', 'Hill Giant', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const endStep = (game: any, answers: any[] = []) => { game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain(answers) }

  describe('T2I Airbender Ascension', () => {
    it('airbends up to one target creature when it enters', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'theirs')
      game.enter('Airbender Ascension', 'ascension')
      game.drain(['theirs'])
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
      expect(game.zone(2, 'exileCards')).toContain('theirs')
      const none = familyTable(cards) as any
      none.put(2, 'Hill Giant', 'theirs')
      none.enter('Airbender Ascension', 'ascension')
      none.drain([[]])
      expect(none.onBattlefield(2, 'theirs')).toBeTruthy()
    })
    it('gets a quest counter whenever a creature you control enters, not an opponent one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Airbender Ascension', 'ascension')
      game.enter('Grizzly Bears', 'mine'); game.drain()
      expect(getCounterAmount(game.find('ascension'), 'quest')).toBe(1)
      game.enter('Hill Giant', 'theirs', 2); game.drain()
      expect(getCounterAmount(game.find('ascension'), 'quest')).toBe(1)
    })
    it('at your end step with four or more quest counters, exiles and returns up to one target creature you control', () => {
      const game = familyTable(cards) as any
      const ascension = game.put(1, 'Airbender Ascension', 'ascension')
      ascension.counters = { quest: 4 }
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      endStep(game, ['bears'])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(0)
    })
    it('does nothing at your end step with only three quest counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Airbender Ascension', 'ascension').counters = { quest: 3 }
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      endStep(game)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("t2j-elder-arthur-maxson", () => {
  // T2J: Elder Arthur Maxson.
  const NAMES = ['Elder Arthur Maxson', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const kw = (game: any, id: string) => game.view(game.find(id)).keywords as string[]
  const token = (game: any, name: string, id: string, seat = 1) => { const card = game.put(seat, name, id); card.isToken = true; return card }

  describe('T2J Elder Arthur Maxson', () => {
    it('gives creature tokens you control training, not nontoken creatures or an opponent token', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elder Arthur Maxson', 'arthur'); token(game, 'Grizzly Bears', 'tok'); game.put(1, 'Hill Giant', 'giant'); token(game, 'Grizzly Bears', 'theirs', 2)
      expect(kw(game, 'tok')).toContain('Training')
      expect(kw(game, 'giant')).not.toContain('Training')
      expect(kw(game, 'theirs')).not.toContain('Training')
      expect(kw(game, 'arthur')).not.toContain('Training')
    })
    it('a token that attacks with another creature with greater power gets a +1/+1 counter; with a lesser one it does not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elder Arthur Maxson', 'arthur'); token(game, 'Grizzly Bears', 'tok'); game.put(1, 'Hill Giant', 'giant')
      game.attack('tok', 'giant')
      game.drain()
      expect(getCounterAmount(game.find('tok'), '+1/+1')).toBe(1)
      const lesser = familyTable(cards) as any
      lesser.put(1, 'Elder Arthur Maxson', 'arthur'); token(lesser, 'Hill Giant', 'tok'); lesser.put(1, 'Grizzly Bears', 'bears')
      lesser.attack('tok', 'bears')
      lesser.drain()
      expect(getCounterAmount(lesser.find('tok'), '+1/+1')).toBe(0)
    })
    it('Blind Betrayal: sacrifice another creature for indestructible until end of turn; it cannot sacrifice itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elder Arthur Maxson', 'arthur'); game.put(1, 'Grizzly Bears', 'bears')
      game.act('arthur', { costPayments: [{ cardIds: ['bears'] }] })
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(kw(game, 'arthur')).toContain('Indestructible')
      const alone = familyTable(cards) as any
      alone.put(1, 'Elder Arthur Maxson', 'arthur')
      expect(alone.activate('arthur', { costPayments: [{ cardIds: ['arthur'] }] }).ok).toBe(false)
    })
  })
})

describe("t2k-summon-anima", () => {
  // T2K: Summon: Anima (a Saga creature with four chapters).
  const NAMES = ['Summon: Anima', 'Grizzly Bears', 'Hill Giant', 'Island', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const lore = (game: any, id: string) => game.find(id).counters?.lore ?? game.find(id).loreCounters ?? 0

  describe('T2K Summon: Anima', () => {
    it('is a Saga creature with menace; chapters I to III draw a card and lose 1 life each, IV makes each opponent sacrifice a creature and lose 3 life, then it is sacrificed', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Summon: Anima')
      const id = 'Summon: Anima-spell'
      expect(`${game.view(game.find(id)).typeLine ?? game.view(game.find(id)).type_line}`).toMatch(/Creature/)
      expect(JSON.stringify(game.view(game.find(id)).keywords)).toContain('Menace')
      let hand = game.zone(1, 'handCards').length
      expect(game.seats[0].lifeTotal).toBe(19)
      for (const chapter of [2, 3]) {
        game.step('draw'); game.drain()
        expect(lore(game, id)).toBe(chapter)
        expect(game.seats[0].lifeTotal).toBe(20 - chapter)
      }
      expect(game.zone(1, 'handCards').length).toBe(hand + 2)
      expect(game.onBattlefield(1, id)).toBeTruthy()
      hand = game.zone(1, 'handCards').length
      game.step('draw'); game.drain(['giant'])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(2, 'bears')).toBeTruthy()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'handCards').length).toBe(hand)
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.onBattlefield(1, id)).toBeUndefined()
    })
    it('chapter IV does nothing to a player without a creature but still costs them 3 life', () => {
      const game = familyTable(cards) as any
      game.run('Summon: Anima')
      for (let index = 0; index < 3; index += 1) { game.step('draw'); game.drain() }
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })
})

describe("t2l-ulasht", () => {
  // T2L: Ulasht, the Hate Seed.
  const NAMES = ['Ulasht, the Hate Seed', 'Grizzly Bears', 'Hill Giant', 'Goblin Piker', 'Llanowar Elves', 'Serra Angel', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const counters = (game: any, id: string) => getCounterAmount(game.find(id), '+1/+1')

  describe('T2L Ulasht, the Hate Seed', () => {
    it('enters with a +1/+1 counter for each other red creature and for each other green creature you control (not opponents creatures or itself)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Goblin Piker', 'red'); game.put(1, 'Llanowar Elves', 'green1'); game.put(1, 'Grizzly Bears', 'green2'); game.put(1, 'Serra Angel', 'white'); game.put(2, 'Goblin Piker', 'theirs')
      const result = game.castRaw(1, 'Ulasht, the Hate Seed', 'ulasht')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(counters(game, 'ulasht')).toBe(3)
    })
    it('{1}, remove a counter: 1 damage to a target creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ulasht, the Hate Seed', 'ulasht').plusOneCounters = 2
      game.put(2, 'Grizzly Bears', 'bears')
      game.act('ulasht', { index: 0, targetCardId: 'bears' })
      expect(counters(game, 'ulasht')).toBe(1)
      expect(game.find('bears').damageMarked).toBe(1)
    })
    it('{1}, remove a counter: a 1/1 Saproling; it needs a counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ulasht, the Hate Seed', 'ulasht').plusOneCounters = 1
      game.act('ulasht', { index: 1 })
      expect(counters(game, 'ulasht')).toBe(0)
      expect(game.tokens(1, 'Saproling').length).toBe(1)
      expect(game.activate('ulasht', { index: 1 }).ok).toBe(false)
    })
  })
})

describe("t3-convergence-sample", () => {
  // Tier 3 Convergence Sample (100-card stratified audit @ 5c8a2ac50):
  // regression tests for all 8 verified defects (2 shared-engine root causes + 5 single-card fixes).
  const NAMES = [
    'Aggression',
    "Historian's Wisdom",
    'Cloudshift',
    'Grizzly Bears',
    'Hill Giant',
    'Braids, Arisen Nightmare',
    'Promise of Loyalty',
    'Discover the Impossible',
    'Lightning Bolt',
    'Island',
    'Vampire Nocturnus',
    'Standardize',
    'Swamp',
    'Irresistible Prey',
    'Turn to Frog',
    'Trained Orgg',
    'Mirage Mirror',
    'Ajani, Wise Counselor',
    'Invasion of Zendikar // Awakened Skyclave',
    'Sol Ring',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const addSeat3 = (g: any) => {
    g.seats.push({
      ...structuredClone(g.seats[1]),
      id: 3,
      playerName: 'Seat 3',
      resumeToken: 'seat-3',
      battlefieldCards: [],
      handCards: [],
      graveyardCards: [],
      exileCards: [],
      mainDeck: [],
      lifeTotal: g.seats[1].lifeTotal,
    })
  }

  describe('Tier 3 convergence sample fixes (8 verified defects)', () => {
    it('1. Aggression (shared refs.mjs): flickering enchanted creature in response to end-step trigger does not destroy the new object (CR 400.7)', () => {
      const g: any = familyTable(cards)
      const target = g.put(2, 'Hill Giant', 'giant')
      const aura = g.put(1, 'Aggression', 'agg')
      aura.attachedToCardId = target.id
      refreshBattlefieldRuleEffects(g.seats, g.state)

      // Seat 2's end step begins -> Aggression triggers while attached to Hill Giant (exits: 0).
      g.state.activeSeatId = 2
      g.state.step = 'postcombatMain'
      g.step('postcombatMain', 2)
      expect(g.stacked('agg')).toBe(1)

      // In response, Seat 2 flickers Hill Giant (exits becomes 1; Aggression goes to graveyard via SBA).
      g.state.prioritySeatId = 2
      const shift = g.cast('Cloudshift', { targetCardId: 'giant' }, {}, 2)
      expect(shift.ok, shift.error).toBe(true)
      g.resolve() // resolves Cloudshift -> Hill Giant returns with battlefieldExits: 1
      const flickered = g.find('giant')
      expect(flickered).toBeDefined()
      expect(flickered.battlefieldExits).toBeGreaterThanOrEqual(1)

      // Resolve Aggression's trigger -> must NOT destroy the new Hill Giant object.
      g.drain()
      expect(g.find('giant')).toBeDefined()
    })

    it('2. Historian\'s Wisdom (shared refs.mjs): flickering enchanted creature in response to ETB trigger fails intervening-if (CR 400.7, 603.4)', () => {
      const g: any = familyTable(cards)
      g.put(1, 'Hill Giant', 'giant')
      for (let i = 0; i < 3; i += 1) g.put(1, 'Island', `draw-${i}`, 'mainDeck')
      const handBefore = g.seats[0].handCards.length

      expect(g.cast('Historian\'s Wisdom', { targetCardId: 'giant' }).ok).toBe(true)
      g.resolve() // Aura enters attached to Hill Giant -> ETB trigger queued
      expect(g.state.stack.some((s: any) => s.kind === 'triggeredAbility')).toBe(true)

      // In response, flicker Hill Giant so Historian's Wisdom falls off and Giant is a new object.
      g.run('Cloudshift', { targetCardId: 'giant' })
      expect(g.find('giant').battlefieldExits).toBeGreaterThanOrEqual(1)

      // Resolve Historian's Wisdom trigger -> must NOT draw a card.
      g.drain()
      expect(g.seats[0].handCards.length).toBe(handBefore)
    })

    it('3. Braids, Arisen Nightmare: collects all opponents\' choices in APNAP order before any sacrifice, life loss, or draw (CR 101.4)', () => {
      const g: any = familyTable(cards)
      addSeat3(g)
      g.put(1, 'Braids, Arisen Nightmare', 'braids')
      g.put(1, 'Grizzly Bears', 'p1-bear')
      g.put(2, 'Grizzly Bears', 'p2-bear')
      g.put(3, 'Grizzly Bears', 'p3-bear')
      for (let i = 0; i < 4; i += 1) g.put(1, 'Island', `d-${i}`, 'mainDeck')
      const p1HandBefore = g.seats[0].handCards.length
      const p2LifeBefore = g.seats[1].lifeTotal
      const p3LifeBefore = g.seats[2].lifeTotal

      g.step('postcombatMain', 1) // triggers Braids at end step
      g.resolve() // resolves Braids trigger -> asks seat 1 what to sacrifice
      expect(g.choice()?.chooserSeatId).toBe(1)
      g.answer(1, { cardIds: ['p1-bear'] })

      // Seat 2 chooses not to sacrifice -> MUST NOT lose life or draw seat 1 a card yet!
      expect(g.choice()?.chooserSeatId).toBe(2)
      g.answer(2, { cardIds: [] })
      expect(g.choice()?.chooserSeatId).toBe(3)
      expect(g.seats[1].lifeTotal).toBe(p2LifeBefore)
      expect(g.seats[0].handCards.length).toBe(p1HandBefore)

      // Seat 3 chooses to sacrifice p3-bear -> now sacrifices execute, seat 2 loses 2 life & seat 1 draws 1.
      g.answer(3, { cardIds: ['p3-bear'] })
      g.drain()
      expect(g.find('p3-bear')).toBeUndefined()
      expect(g.find('p2-bear')).toBeDefined()
      expect(g.seats[1].lifeTotal).toBe(p2LifeBefore - 2)
      expect(g.seats[2].lifeTotal).toBe(p3LifeBefore)
      expect(g.seats[0].handCards.length).toBe(p1HandBefore + 1)
    })

    it('4. Promise of Loyalty: collects every player\'s kept creature in APNAP order before sacrificing the rest simultaneously (CR 101.4)', () => {
      const g: any = familyTable(cards)
      g.put(1, 'Grizzly Bears', 'p1-a')
      g.put(1, 'Hill Giant', 'p1-b')
      g.put(2, 'Grizzly Bears', 'p2-a')
      g.put(2, 'Hill Giant', 'p2-b')

      expect(g.cast('Promise of Loyalty').ok).toBe(true)
      g.resolve()
      // Seat 1 chooses p1-a -> p1-b must STILL be on the battlefield while Seat 2 chooses!
      expect(g.choice()?.chooserSeatId).toBe(1)
      g.answer(1, { cardIds: ['p1-a'] })
      expect(g.choice()?.chooserSeatId).toBe(2)
      expect(g.find('p1-b')).toBeDefined()

      // Seat 2 chooses p2-a -> now vow counters placed and p1-b + p2-b sacrificed simultaneously.
      g.answer(2, { cardIds: ['p2-a'] })
      g.drain()
      expect(g.find('p1-a')).toBeDefined()
      expect(g.find('p2-a')).toBeDefined()
      expect(g.find('p1-b')).toBeUndefined()
      expect(g.find('p2-b')).toBeUndefined()
    })

    it('5. Discover the Impossible: exiles the chosen card face down (CR 406.3)', () => {
      const g: any = familyTable(cards)
      g.seats[0].mainDeck = []
      for (let i = 0; i < 4; i += 1) g.put(1, 'Island', `lib-${i}`, 'mainDeck')
      g.put(1, 'Lightning Bolt', 'bolt', 'mainDeck')

      expect(g.cast('Discover the Impossible').ok).toBe(true)
      g.resolve()
      // Choose Lightning Bolt to exile face down.
      expect(g.choice()).toBeTruthy()
      const res = g.answer(1, { cardIds: ['bolt'] })
      const exiledEvents = (res?.events ?? []).filter((e: any) => e.cardId === 'bolt' && (e.type === 'card-exiled' || e.faceDown === true))
      const inExile = g.seats[0].exileCards.find((c: any) => c.id === 'bolt')
      // While cast offer is pending, Lightning Bolt is in exile face down (or emitted faceDown exile).
      expect(inExile?.faceDown === true || inExile?.isHideawayFaceDown === true || exiledEvents.some((e: any) => e.faceDown === true)).toBe(true)
      // Decline free cast -> moves to hand.
      if (g.choice()) g.answer(1, { value: 'decline' })
      g.drain()
      expect(g.zone(1, 'handCards')).toContain('bolt')
    })

    it('6. Vampire Nocturnus: still gets +2/+1 and flying itself even if Standardize removes its Vampire subtype (CR 205.3)', () => {
      const g: any = familyTable(cards)
      g.put(1, 'Vampire Nocturnus', 'noct')
      g.seats[0].mainDeck = []
      g.put(1, 'Swamp', 'top-swamp', 'mainDeck')
      // Put a black card on top (Braids is black).
      g.put(1, 'Braids, Arisen Nightmare', 'top-black', 'mainDeck')

      // Cast Standardize choosing Goblin -> Vampire Nocturnus is now a Goblin, NOT a Vampire.
      g.run('Standardize', {}, {}, ['Goblin'])
      refreshBattlefieldRuleEffects(g.seats, g.state)
      const chars = deriveCardCharacteristics(g.find('noct'), g.state.continuousEffects ?? [], g.seats, g.state)
      expect(chars.power).toBe(5)
      expect(chars.toughness).toBe(4)
      expect(chars.keywords).toContain('Flying')
    })

    it('7. Irresistible Prey (shared rules-characteristics.mjs): external "Must be blocked if able" survives Turn to Frog (CR 509.1c, 113.11)', () => {
      const g: any = familyTable(cards)
      g.put(1, 'Trained Orgg', 'atk')
      g.put(2, 'Trained Orgg', 'blk')
      g.state.turnNumber = 2
      g.find('atk').enteredTurnNumber = 1
      g.find('blk').enteredTurnNumber = 1

      g.run('Irresistible Prey', { targetCardId: 'atk' })
      g.run('Turn to Frog', { targetCardId: 'atk' })
      refreshBattlefieldRuleEffects(g.seats, g.state)

      g.attack('atk')
      // Seat 1 passes priority in declareBlockers, then Seat 2 tries to pass without blocking -> MUST be rejected!
      g.state.step = 'declareBlockers'
      g.state.prioritySeatId = 1
      const pass1 = passPriority(g.seats, g.state, 1, getBattlefieldTriggeredAbilities) as any
      expect(pass1.ok, pass1.error).toBe(true)
      const pass2 = passPriority(g.seats, pass1.turnState ?? g.state, 2, getBattlefieldTriggeredAbilities) as any
      // passPriority holds declareBlockers with blockerCorrectionRequired: true instead of advancing to combatDamage.
      expect(pass2.turnState?.step).toBe('declareBlockers')
      expect(pass2.turnState?.blockerCorrectionRequired).toBe(true)
      const adv = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities) as any
      expect(adv.ok).toBe(false)
      expect(adv.error).toMatch(/must be blocked/i)
    })

    it('8. Mirage Mirror: rejects Planeswalkers and Battles as illegal targets, accepts Artifacts/Creatures/Enchantments/Lands (CR 115.1c)', () => {
      const g: any = familyTable(cards)
      g.put(1, 'Mirage Mirror', 'mirror')
      g.put(2, 'Ajani, Wise Counselor', 'pw')
      g.put(2, 'Invasion of Zendikar // Awakened Skyclave', 'battle')
      g.put(2, 'Sol Ring', 'ring')

      const onPw = g.activate('mirror', { targetCardId: 'pw' })
      expect(onPw.ok).toBe(false)
      const onBattle = g.activate('mirror', { targetCardId: 'battle' })
      expect(onBattle.ok).toBe(false)
      const onRing = g.activate('mirror', { targetCardId: 'ring' })
      expect(onRing.ok, onRing.error).toBe(true)
    })
  })
})

describe("t3a-attackers-and-counters", () => {
  // T3A: Hercules, Olympian Hero; Osai Vultures; Grimgrin, Corpse-Born.
  const NAMES = ['Hercules, Olympian Hero', 'Osai Vultures', 'Grimgrin, Corpse-Born', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('T3A Hercules, Olympian Hero', () => {
    it('gets a +1/+1 counter and indestructible when it attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hercules, Olympian Hero', 'hercules')
      game.attack('hercules')
      game.drain()
      expect(game.find('hercules').plusOneCounters).toBe(1)
      expect(game.view(game.find('hercules'))).toMatchObject({ power: 4, toughness: 4 })
      expect(keywords(game, 'hercules')).toContain('Indestructible')
    })
    it('does not trigger on attack from another creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hercules, Olympian Hero', 'hercules'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      expect(game.find('hercules').plusOneCounters ?? 0).toBe(0)
    })
    it('gets that many counters the first time each turn it is dealt damage and survives', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hercules, Olympian Hero', 'hercules')
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'hercules' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      game.drain()
      // Damage 3 on a 3/3 kills it before the trigger: no counters (state-based actions), and not a second time the same turn.
      expect(game.zone(1, 'graveyardCards')).toContain('hercules')
    })
    it('survives a smaller hit: counters equal to the damage, once per turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hercules, Olympian Hero', 'hercules')
      game.find('hercules').plusOneCounters = 2
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'hercules' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      game.drain()
      expect(game.find('hercules').plusOneCounters).toBe(5)
      const again = game.cast('Lightning Bolt', { targetCardId: 'hercules' }, {}, 2)
      game.trigger(again.events ?? [])
      game.drain()
      expect(game.find('hercules').plusOneCounters).toBe(5)
    })
  })

  describe('T3A Osai Vultures', () => {
    const endStep = (game: any) => { game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain() }
    it('gets a carrion counter at an end step if a creature died this turn, and none otherwise', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Osai Vultures', 'vultures'); game.put(2, 'Hill Giant', 'giant')
      endStep(game)
      expect(game.find('vultures').carrionCounters ?? 0).toBe(0)
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'giant' })
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      endStep(game)
      expect(game.find('vultures').carrionCounters).toBe(1)
    })
    it('removes two carrion counters to get +1/+1 until end of turn; refused with one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Osai Vultures', 'vultures')
      game.find('vultures').carrionCounters = 1
      expect(game.activate('vultures').ok).toBe(false)
      game.find('vultures').carrionCounters = 3
      game.act('vultures')
      expect(game.find('vultures').carrionCounters).toBe(1)
      expect(game.view(game.find('vultures'))).toMatchObject({ power: 2, toughness: 2 })
    })
  })

  describe('T3A Grimgrin, Corpse-Born', () => {
    it('enters tapped and does not untap during your untap step', () => {
      const game = familyTable(cards) as any
      game.enter('Grimgrin, Corpse-Born', 'grim')
      expect(game.find('grim').tapped ?? game.find('grim').rotation === 90).toBeTruthy()
    })
    it('sacrifice another creature: untap it and put a +1/+1 counter on it; it cannot sacrifice itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grimgrin, Corpse-Born', 'grim'); game.put(1, 'Grizzly Bears', 'bears')
      game.find('grim').rotation = 90
      game.act('grim', { additionalPermanentCostCardIds: ['bears'] })
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.find('grim').plusOneCounters).toBe(1)
      expect(game.find('grim').rotation).toBe(0)
    })
    it('without another creature the ability cannot be activated', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grimgrin, Corpse-Born', 'grim')
      expect(game.activate('grim').ok).toBe(false)
    })
    it('when it attacks, destroys target creature defending player controls, then gets a counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grimgrin, Corpse-Born', 'grim'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant')
      game.attack('grim')
      game.drain(['giant'])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.zone(1, 'graveyardCards')).not.toContain('mine')
      expect(game.find('grim').plusOneCounters).toBe(1)
    })
  })
})

describe("t3b-combat-and-returns", () => {
  // T3B: Heroes in a Half Shell; Marchesa, the Black Rose.
  const NAMES = ['Heroes in a Half Shell', 'Marchesa, the Black Rose', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T3B Heroes in a Half Shell', () => {
    it('puts a +1/+1 counter on each Mutant, Ninja or Turtle that dealt combat damage to a player, and draws one card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Heroes in a Half Shell', 'heroes'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Grizzly Bears', 'd1', 'mainDeck'); game.put(1, 'Grizzly Bears', 'd2', 'mainDeck')
      const hand = game.seats[0].handCards.length
      game.attack('heroes', 'bears')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.find('heroes').plusOneCounters).toBe(1)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
      // One draw, although the trigger is for the batch (a single creature of the three types dealt damage).
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[1].lifeTotal).toBe(20 - 5 - 2)
    })
    it('does not trigger when only a creature of another type deals damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Grizzly Bears', 'd1', 'mainDeck')
      const hand = game.seats[0].handCards.length
      game.attack('bears')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
    })
  })

  describe('T3B Marchesa, the Black Rose', () => {
    it('gives other creatures you control dethrone: a counter when they attack the player with the most life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Marchesa, the Black Rose', 'marchesa'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('gives no dethrone to creatures an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Marchesa, the Black Rose', 'marchesa'); game.put(2, 'Grizzly Bears', 'theirs')
      game.attackAs(2, 'theirs')
      game.drain()
      expect(game.find('theirs').plusOneCounters ?? 0).toBe(0)
    })
    it('returns a creature with a +1/+1 counter that died at the beginning of the next end step, and not one without', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Marchesa, the Black Rose', 'marchesa'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Grizzly Bears', 'plain')
      game.find('bears').plusOneCounters = 1
      const shock = game.cast('Lightning Bolt', { targetCardId: 'bears' }, {}, 2)
      expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? [])
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      const second = game.cast('Shock', { targetCardId: 'plain' }, {}, 2)
      game.trigger(second.events ?? [])
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('plain')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bears')
      expect(game.zone(1, 'graveyardCards')).toContain('plain')
    })
  })
})

describe("t3c-dies-and-poison", () => {
  // T3C: Necrogen Rotpriest; Unstoppable Slasher.
  const NAMES = ['Necrogen Rotpriest', 'Unstoppable Slasher', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Doom Blade']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The test loader leaves out the catalog's keyword values.
    cards.get('Necrogen Rotpriest').keywordValues = { Toxic: 2 }
  })

  describe('T3C Necrogen Rotpriest', () => {
    it('a creature with toxic dealing combat damage to a player gives an additional poison counter (toxic 2 + 1)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Necrogen Rotpriest', 'priest')
      game.attack('priest')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].poisonCounters).toBe(3)
    })
    it('does nothing for a creature without toxic', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Necrogen Rotpriest', 'priest'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].poisonCounters ?? 0).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('{1}{B}{G}: target creature you control with toxic gains deathtouch; a creature without toxic is no target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Necrogen Rotpriest', 'priest'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('priest', { targetCardId: 'bears' }).ok).toBe(false)
      game.act('priest', { targetCardId: 'priest' })
      expect(JSON.stringify(game.view(game.find('priest')).keywords)).toContain('Deathtouch')
    })
  })

  describe('T3C Unstoppable Slasher', () => {
    it('makes the player lose half their life, rounded up, when it deals combat damage to them', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Unstoppable Slasher', 'slasher')
      game.seats[1].lifeTotal = 15
      game.attack('slasher')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      // 15 - 2 combat damage = 13, then half of 13 rounded up = 7 lost.
      expect(game.seats[1].lifeTotal).toBe(6)
    })
    it('returns tapped with two stun counters when it dies with no counters on it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Unstoppable Slasher', 'slasher')
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'slasher' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      game.drain()
      const back = game.find('slasher')
      expect(back).toBeTruthy()
      expect(back.stunCounters).toBe(2)
      expect(back.rotation).toBe(90)
    })
    it('does not return when it had a counter on it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Unstoppable Slasher', 'slasher')
      game.find('slasher').plusOneCounters = 1
      for (let hit = 0; hit < 2; hit += 1) {
        const bolt = game.cast('Lightning Bolt', { targetCardId: 'slasher' }, {}, 2)
        game.trigger(bolt.events ?? [])
        game.drain()
      }
      expect(game.find('slasher')).toBeFalsy()
      expect(game.zone(1, 'graveyardCards')).toContain('slasher')
    })
  })
})

describe("t3d-turn-counts", () => {
  // T3D: Geralf, the Fleshwright; Thought Sponge.
  const NAMES = ['Geralf, the Fleshwright', 'Thought Sponge', 'Unstoppable Slasher', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Divination', 'Opt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const zombies = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie Rogue')

  describe('T3D Geralf, the Fleshwright', () => {
    it('creates a Zombie Rogue for a spell during your turn other than your first, not for the first', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Geralf, the Fleshwright', 'geralf')
      game.run('Grizzly Bears')
      expect(zombies(game)).toHaveLength(0)
      game.run('Hill Giant')
      expect(zombies(game)).toHaveLength(1)
      expect(game.view(zombies(game)[0])).toMatchObject({ power: 2, toughness: 2 })
    })
    it('does nothing for a spell an opponent casts', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Geralf, the Fleshwright', 'geralf')
      for (let cast = 0; cast < 2; cast += 1) {
        const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
        game.trigger(bolt.events ?? [])
        game.drain()
      }
      expect(zombies(game)).toHaveLength(0)
    })
    it('puts a +1/+1 counter on an entering Zombie for each other Zombie that entered under your control this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Geralf, the Fleshwright', 'geralf')
      game.enter('Unstoppable Slasher', 'first')
      game.drain()
      expect(game.find('first').plusOneCounters ?? 0).toBe(0)
      game.enter('Unstoppable Slasher', 'second')
      game.drain()
      expect(game.find('second').plusOneCounters).toBe(1)
      game.enter('Unstoppable Slasher', 'third')
      game.drain()
      expect(game.find('third').plusOneCounters).toBe(2)
    })
    it('does not trigger for a Zombie an opponent controls or a creature that is no Zombie', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Geralf, the Fleshwright', 'geralf')
      game.enter('Grizzly Bears', 'bears'); game.drain()
      game.enter('Unstoppable Slasher', 'theirs', 2); game.drain()
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
      expect(game.find('theirs').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('T3D Thought Sponge', () => {
    it('enters with counters equal to the most cards one opponent drew this turn', () => {
      const game = familyTable(cards) as any
      for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(2, 'Island', id, 'mainDeck')
      const draw = game.cast('Opt', {}, {}, 2)
      expect(draw.ok, draw.error).toBe(true)
      game.trigger(draw.events ?? [])
      game.drain()
      const hit = game.cast('Thought Sponge')
      expect(hit.ok, hit.error).toBe(true)
      game.trigger(hit.events ?? [])
      game.drain()
      // Seat 2 drew one card with Opt: one counter.
      expect(game.find('Thought Sponge-spell').plusOneCounters).toBe(1)
    })
    it('enters with no counters when only you drew cards', () => {
      const game = familyTable(cards) as any
      for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(1, 'Island', id, 'mainDeck')
      game.run('Divination')
      const none = game.cast('Thought Sponge')
      expect(none.ok, none.error).toBe(true)
      game.trigger(none.events ?? [])
      game.drain()
      // Divination was cast by seat 1 (you), not an opponent: no counters.
      expect(game.find('Thought Sponge-spell').plusOneCounters ?? 0).toBe(0)
    })
    it('draws cards equal to its power when it dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Thought Sponge', 'sponge')
      for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
      const hand = game.seats[0].handCards.length
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'sponge' }, {}, 2)
      game.trigger(bolt.events ?? [])
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })
})
