// Consolidated test suite (24 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it, afterEach, vi } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { activateLandAbility, cycleCard, resolveTopOfStack, resolveWardPayment } from '../server/rules-engine.mjs'
import { refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { attack, block, toBlockers, settleBlocks } from './support/combat-table'
import { destroyForRules } from '../server/rules-state/rules-destruction.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getClassLevel } from '../shared/class-level.ts'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { scriptedTable as a7Table } from './support/table-helpers'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'

describe("u1j-bloodchief-ascension", () => {
  // U1J: Bloodchief Ascension (and the `highest` option of the lifeLostThisTurn watcher).
  const NAMES = ['Bloodchief Ascension', 'Grizzly Bears', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const quest = (game: any) => game.find('asc').questCounters ?? 0
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Bloodchief Ascension', 'asc')
    return game
  }
  const endStep = (game: any, answers: string[] = ['yes']) => {
    game.step('postcombatMain')
    game.drain(answers)
  }

  describe('U1J Bloodchief Ascension', () => {
    it('puts a quest counter at the end step when an opponent lost 2 or more life this turn, only if you want it', () => {
      const game = setup()
      game.state.lifeLostBySeatThisTurn = { 2: 3 }
      endStep(game)
      expect(quest(game)).toBe(1)
      const declined = setup()
      declined.state.lifeLostBySeatThisTurn = { 2: 3 }
      endStep(declined, ['no'])
      expect(quest(declined)).toBe(0)
    })
    it('does nothing when the opponent lost less than 2 life, or only you lost life', () => {
      const one = setup()
      one.state.lifeLostBySeatThisTurn = { 2: 1 }
      endStep(one, [])
      expect(quest(one)).toBe(0)
      const mine = setup()
      mine.state.lifeLostBySeatThisTurn = { 1: 5 }
      endStep(mine, [])
      expect(quest(mine)).toBe(0)
    })
    it('needs one opponent to have lost 2 life, not two opponents 1 life each', () => {
      const game = setup()
      game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', mainDeck: [] })
      game.state.lifeLostBySeatThisTurn = { 2: 1, 3: 1 }
      endStep(game, [])
      expect(quest(game)).toBe(0)
      game.state.lifeLostBySeatThisTurn = { 2: 1, 3: 2 }
      endStep(game)
      expect(quest(game)).toBe(1)
    })
    it('with three quest counters, a card put into an opponent\'s graveyard may make them lose 2 life and gain you 2', () => {
      const game = setup()
      game.put(2, 'Grizzly Bears', 'theirs')
      game.find('asc').questCounters = 3
      game.run('Lightning Bolt', { targetCardId: 'theirs' }, {}, ['yes'])
      expect(game.find('theirs')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(22)
    })
    it('checks the three counters again as the trigger resolves (603.4)', () => {
      const game = setup()
      game.put(2, 'Grizzly Bears', 'theirs')
      game.find('asc').questCounters = 3
      game.kill('theirs')
      expect(game.stacked('asc')).toBe(1)
      game.find('asc').questCounters = 2
      game.drain([])
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('does nothing with fewer than three counters, or for a card in your own graveyard', () => {
      const few = setup()
      few.put(2, 'Grizzly Bears', 'theirs')
      few.find('asc').questCounters = 2
      few.run('Lightning Bolt', { targetCardId: 'theirs' })
      expect(few.seats[1].lifeTotal).toBe(20)
      const own = setup()
      own.put(1, 'Grizzly Bears', 'mine')
      own.find('asc').questCounters = 3
      own.run('Lightning Bolt', { targetCardId: 'mine' })
      expect(own.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("u1l-vindictive-flamestoker", () => {
  // U1L: Vindictive Flamestoker.
  const NAMES = ['Vindictive Flamestoker', 'Grizzly Bears', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const oil = (game: any) => game.find('flame').oilCounters ?? 0
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
  const activate = (game: any) => activateLandAbility(game.seats, game.state, 1, 'flame', 0) as any

  describe('U1L Vindictive Flamestoker', () => {
    it('puts an oil counter on it whenever you cast a noncreature spell, not a creature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vindictive Flamestoker', 'flame')
      const cast = game.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(oil(game)).toBe(1)
      game.cast('Grizzly Bears')
      game.drain()
      expect(oil(game)).toBe(1)
    })
    it('{6}{R}, sacrifice: discard your hand, draw four; costs {1} less for each oil counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vindictive Flamestoker', 'flame').oilCounters = 3
      game.put(1, 'Grizzly Bears', 'inhand', 'handCards')
      pool(game, { red: 1, colorless: 3 })
      const result = activate(game)
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.find('flame')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('inhand')
      expect(game.zone(1, 'handCards')).not.toContain('inhand')
      expect(game.zone(1, 'handCards')).toHaveLength(4)
    })
    it('cannot be activated when the reduced cost is not paid', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vindictive Flamestoker', 'flame').oilCounters = 3
      pool(game, { red: 1, colorless: 2 })
      expect(activate(game).ok).toBe(false)
      expect(game.find('flame')).toBeDefined()
      const none = familyTable(cards) as any
      none.put(1, 'Vindictive Flamestoker', 'flame')
      pool(none, { red: 1, colorless: 3 })
      expect(activate(none).ok).toBe(false)
    })
  })
})

describe("u1n-true-polymorph", () => {
  // U1N: True Polymorph.
  const NAMES = ['True Polymorph', 'Grizzly Bears', 'Serra Angel', 'Bonesplitter', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('U1N True Polymorph', () => {
    it('makes the first creature a copy of the second, and it stays one after the turn ends', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'angel')
      game.run('True Polymorph', { targetCardId: 'bears', secondTargetCardId: 'angel' })
      expect(game.view(game.find('bears'))).toMatchObject({ name: 'Serra Angel', power: 4, toughness: 4 })
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toContain('Flying')
      expect(game.view(game.find('angel')).name).toBe('Serra Angel')
      game.endTurn()
      expect(game.view(game.find('bears')).name).toBe('Serra Angel')
    })
    it('works on artifacts, and cannot target the same permanent twice or a land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bonesplitter', 'bone')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'island')
      expect(game.cast('True Polymorph', { targetCardId: 'bears', secondTargetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast('True Polymorph', { targetCardId: 'island', secondTargetCardId: 'bears' }).ok).toBe(false)
      game.run('True Polymorph', { targetCardId: 'bone', secondTargetCardId: 'bears' })
      expect(game.view(game.find('bone')).name).toBe('Grizzly Bears')
    })
  })
})

describe("u1o-rangers-of-ithilien", () => {
  // U1O: Rangers of Ithilien.
  const NAMES = ['Rangers of Ithilien', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const rangers = (game: any) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.name === 'Rangers of Ithilien')

  describe('U1O Rangers of Ithilien', () => {
    it('gains control of a creature with lesser power, then the Ring tempts you', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Rangers of Ithilien', {}, {}, ['theirs', 'theirs'])
      expect(game.seatOf('theirs')).toBe(1)
      expect(game.state.ringLevelsBySeatId?.[1]).toBe(1)
    })
    it('returns the creature when you stop controlling Rangers of Ithilien', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Rangers of Ithilien', {}, {}, ['theirs', 'theirs'])
      game.kill(rangers(game).id)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.seatOf('theirs')).toBe(2)
    })
    it('cannot take a creature with power equal to or greater than its own; the Ring still tempts you with no target', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      game.run('Rangers of Ithilien', {}, {}, [])
      expect(game.seatOf('giant')).toBe(2)
      expect(game.seatOf('angel')).toBe(2)
      expect(game.state.ringLevelsBySeatId?.[1]).toBe(1)
    })
  })
})

describe("u1p-grasping-giant", () => {
  // U1P: Grasping Giant (and `cardFrom` of exileUntilSourceLeaves).
  const NAMES = ['Grasping Giant', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const blocked = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grasping Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    attack(game, 'giant')
    toBlockers(game)
    block(game, 'bears', 'giant')
    settleBlocks(game)
    return game
  }

  describe('U1P Grasping Giant', () => {
    it('exiles a creature that blocks it until the Giant leaves the battlefield', () => {
      const game = blocked()
      expect(game.find('bears')).toBeUndefined()
      expect(game.zone(2, 'exileCards')).toContain('bears')
      game.kill('giant')
      expect(game.zone(2, 'exileCards')).not.toContain('bears')
      expect(game.seatOf('bears')).toBe(2)
    })
    it('does nothing when it is not blocked', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grasping Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      attack(game, 'giant')
      toBlockers(game)
      settleBlocks(game)
      expect(game.find('bears')).toBeDefined()
      expect(game.zone(2, 'exileCards')).toHaveLength(0)
    })
  })
})

describe("u1q-sadistic-sacrament", () => {
  // U1Q: Sadistic Sacrament.
  const NAMES = ['Sadistic Sacrament', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game = familyTable(cards) as any
    game.seats[1].mainDeck = []
    for (let index = 0; index < 20; index += 1) game.put(2, 'Island', `lib${index}`, 'mainDeck')
    return game
  }
  const ids = (count: number) => Array.from({ length: count }, (_, index) => `lib${index}`)

  describe('U1Q Sadistic Sacrament', () => {
    it('exiles up to three cards from the target player\'s library', () => {
      const game = setup()
      game.run('Sadistic Sacrament', { targetSeatId: 2 }, {}, [ids(3)])
      expect([...game.zone(2, 'exileCards')].sort()).toEqual(ids(3))
      expect(game.zone(2, 'mainDeck')).toHaveLength(17)
    })
    it('may exile fewer, or none', () => {
      const game = setup()
      game.run('Sadistic Sacrament', { targetSeatId: 2 }, {}, [ids(1)])
      expect(game.zone(2, 'exileCards')).toHaveLength(1)
      const none = setup()
      none.run('Sadistic Sacrament', { targetSeatId: 2 }, {}, [[]])
      expect(none.zone(2, 'exileCards')).toHaveLength(0)
    })
    it('kicked, searches for up to fifteen; unkicked, three are the most', () => {
      const kicked = setup()
      kicked.run('Sadistic Sacrament', { targetSeatId: 2 }, { costs: { optional: ['kicker'] } }, [ids(15)])
      expect(kicked.zone(2, 'exileCards')).toHaveLength(15)
      expect(kicked.zone(2, 'mainDeck')).toHaveLength(5)
      const plain = setup()
      const cast = plain.cast('Sadistic Sacrament', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      plain.game = undefined
      plain.resolve()
      const choice = plain.state.pendingKeywordChoice
      expect(choice.decision.max).toBe(3)
    })
  })
})

describe("u1r-intuition", () => {
  // U1R: Intuition.
  const NAMES = ['Intuition', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    for (let index = 0; index < 10; index += 1) game.put(1, 'Island', `lib${index}`, 'mainDeck')
    return game
  }

  describe('U1R Intuition', () => {
    it('finds three cards; the opponent chooses one for your hand and the other two go to your graveyard', () => {
      const game = setup()
      const hand = game.zone(1, 'handCards').length
      game.run('Intuition', { targetSeatId: 2 }, {}, [['lib0', 'lib1', 'lib2'], ['lib1']])
      expect(game.zone(1, 'handCards')).toContain('lib1')
      expect(game.zone(1, 'handCards')).toHaveLength(hand + 1)
      expect([...game.zone(1, 'graveyardCards')].filter((id: string) => id.startsWith('lib')).sort()).toEqual(['lib0', 'lib2'])
      expect(game.zone(1, 'mainDeck')).toHaveLength(7)
    })
    it('asks the opponent (seat 2), not you, to choose among exactly the three found cards', () => {
      const game = setup()
      const cast = game.cast('Intuition', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(1)
      game.answer(1, { values: ['lib3', 'lib4', 'lib5'] })
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      expect((game.state.pendingKeywordChoice.decision.options ?? []).map((option: any) => option.id).sort()).toEqual(['lib3', 'lib4', 'lib5'])
    })
    it('the opponent chooses among the found cards only, and the spell needs an opponent as its target', () => {
      const game = setup()
      game.run('Intuition', { targetSeatId: 2 }, {}, [['lib0', 'lib1', 'lib2']])
      expect(game.zone(1, 'handCards').some((id: string) => ['lib0', 'lib1', 'lib2'].includes(id))).toBe(true)
      const self = setup()
      expect(self.cast('Intuition', { targetSeatId: 1 }).ok).toBe(false)
    })
  })
})

describe("u1s-bring-to-light", () => {
  // U1S: Bring to Light.
  const NAMES = ['Bring to Light', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = (mana: Record<string, number>) => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    game.put(1, 'Island', 'land', 'mainDeck')
    game.put(1, 'Hill Giant', 'giant', 'mainDeck')
    game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
    game.put(1, 'Lightning Bolt', 'bolt', 'mainDeck')
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
    return game
  }
  const cast = (game: any) => {
    const spell = game.castRaw(1, 'Bring to Light', 'btl-spell', {}, {})
    expect(spell.ok, spell.error).toBe(true)
    game.resolve()
    return game.state.pendingKeywordChoice
  }

  describe('U1S Bring to Light', () => {
    it('offers only creature, instant and sorcery cards with mana value up to the colors of mana spent (two here)', () => {
      const game = setup({ green: 1, blue: 1, colorless: 3 })
      const choice = cast(game)
      expect((choice.decision.options ?? []).map((option: any) => option.id).sort()).toEqual(['bears', 'bolt'])
    })
    it('exiles the chosen card and lets you cast it without paying', () => {
      const game = setup({ green: 1, blue: 1, colorless: 3 })
      const choice = cast(game)
      game.answer(choice.chooserSeatId, { values: ['bolt'] })
      expect(game.zone(1, 'exileCards')).toContain('bolt')
      expect(game.zone(1, 'mainDeck')).not.toContain('bolt')
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      game.answer(1, { value: 'decline' })
      expect(game.zone(1, 'exileCards')).toContain('bolt')
    })
    it('with five colors of mana spent, the mana value 3 creature can be found too', () => {
      const game = setup({ green: 1, blue: 1, white: 1, red: 1, black: 1 })
      const choice = cast(game)
      expect((choice.decision.options ?? []).map((option: any) => option.id).sort()).toEqual(['bears', 'bolt', 'giant'])
    })
  })
})

describe("u1t-reveal-until-x", () => {
  // U1T: Kindred Summons, Empty the Laboratory (and the quantity `count` of revealTopUntil).
  const NAMES = ['Kindred Summons', 'Empty the Laboratory', 'Grizzly Bears', 'Hill Giant', 'Walking Corpse', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  // The library from the bottom up; the last entry is the top card.
  const library = (game: any, entries: [string, string][]) => {
    game.seats[0].mainDeck = []
    for (const [name, id] of entries) game.put(1, name, id, 'mainDeck')
  }

  describe('U1T Kindred Summons', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine1')
      game.put(1, 'Grizzly Bears', 'mine2')
      library(game, [['Island', 'i1'], ['Grizzly Bears', 'b3'], ['Island', 'i2'], ['Grizzly Bears', 'b2'], ['Hill Giant', 'g1'], ['Grizzly Bears', 'b1']])
      return game
    }
    it('reveals until as many creature cards of the chosen type as you control of it, puts them onto the battlefield and shuffles the rest', () => {
      const game = setup()
      game.run('Kindred Summons', {}, {}, ['Bear'])
      expect(game.seatOf('b1')).toBe(1)
      expect(game.seatOf('b2')).toBe(1)
      expect(game.seatOf('b3')).toBeUndefined()
      expect(game.seatOf('g1')).toBeUndefined()
      expect([...game.zone(1, 'mainDeck')].sort()).toEqual(['b3', 'g1', 'i1', 'i2'])
    })
    it('puts nothing onto the battlefield when you control no creature of the chosen type', () => {
      const game = setup()
      game.run('Kindred Summons', {}, {}, ['Zombie'])
      expect(game.zone(1, 'battlefieldCards')).toEqual(['mine1', 'mine2'])
      expect(game.zone(1, 'mainDeck')).toHaveLength(6)
    })
  })

  describe('U1T Empty the Laboratory', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Walking Corpse', 'z1')
      game.put(1, 'Walking Corpse', 'z2')
      game.put(1, 'Grizzly Bears', 'mine')
      library(game, [['Island', 'i1'], ['Walking Corpse', 'zc3'], ['Hill Giant', 'g1'], ['Walking Corpse', 'zc2'], ['Island', 'i2'], ['Walking Corpse', 'zc1']])
      return game
    }
    it('sacrifices X Zombies, then puts that many Zombie cards from the library onto the battlefield and the rest on the bottom', () => {
      const game = setup()
      game.run('Empty the Laboratory', {}, { xValue: 2 })
      expect(game.seatOf('z1')).toBeUndefined()
      expect(game.seatOf('z2')).toBeUndefined()
      expect(game.seatOf('zc1')).toBe(1)
      expect(game.seatOf('zc2')).toBe(1)
      expect(game.seatOf('zc3')).toBeUndefined()
      expect(game.seatOf('mine')).toBe(1)
      expect([...game.zone(1, 'mainDeck')].sort()).toEqual(['g1', 'i1', 'i2', 'zc3'])
    })
    it('with X 0 or no Zombies, nothing is revealed', () => {
      const game = setup()
      game.run('Empty the Laboratory', {}, { xValue: 0 })
      expect(game.zone(1, 'mainDeck')).toHaveLength(6)
    })
  })
})

describe("u1v-kolodin-triumph-caster", () => {
  // U1V: Kolodin, Triumph Caster.
  const NAMES = ['Kolodin, Triumph Caster', 'Fortune, Loyal Steed', "Smuggler's Copter", 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Kolodin, Triumph Caster', 'kolodin')
    return game
  }

  describe('U1V Kolodin, Triumph Caster', () => {
    it('gives your Mounts and Vehicles haste, not other creatures or the opponent\'s', () => {
      const game = setup()
      game.put(1, 'Fortune, Loyal Steed', 'mount')
      game.put(1, "Smuggler's Copter", 'copter')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, "Smuggler's Copter", 'theirs')
      expect(keywords(game, 'mount')).toContain('Haste')
      expect(keywords(game, 'copter')).toContain('Haste')
      expect(keywords(game, 'bears')).not.toContain('Haste')
      expect(keywords(game, 'theirs')).not.toContain('Haste')
    })
    it('a Vehicle entering under your control becomes an artifact creature until end of turn', () => {
      const game = setup()
      game.enter("Smuggler's Copter", 'copter')
      game.drain()
      expect(game.view(game.find('copter')).typeLine).toContain('Creature')
      // The types are replaced (the 27,000 step), and the Vehicle subtype is kept: it fits an artifact.
      expect(game.view(game.find('copter')).typeLine).toMatch(/Artifact Creature — .*Vehicle/)
      const effect = game.state.continuousEffects.find((entry: any) => entry.operation?.cardType === 'Creature' || JSON.stringify(entry).includes('Creature'))
      expect(effect).toBeDefined()
      expect(JSON.stringify(effect)).toMatch(/untilEndOfTurn|expires|turnNumber/)
    })
    it('a Mount entering under your control becomes saddled this turn', () => {
      const game = setup()
      game.enter('Fortune, Loyal Steed', 'mount')
      game.drain()
      expect(game.find('mount').saddledTurnNumber).toBe(game.state.turnNumber)
    })
    it('does nothing for a creature that is neither, or for the opponent\'s Vehicle', () => {
      const game = setup()
      game.enter('Grizzly Bears', 'bears')
      game.enter("Smuggler's Copter", 'theirs', 2)
      game.drain()
      expect(game.view(game.find('theirs')).typeLine).not.toContain('Creature')
      expect(game.find('bears').saddledTurnNumber).toBeUndefined()
    })
  })
})

describe("u1w-skyfire-phoenix", () => {
  // U1W: Skyfire Phoenix.
  const NAMES = ['Skyfire Phoenix', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Skyfire Phoenix', 'phoenix', 'graveyardCards')
    game.put(1, 'Grizzly Bears', 'cmdr', 'handCards')
    game.seats[0].commanderCard = game.seats[0].handCards.find((card: any) => card.id === 'cmdr')
    return game
  }

  describe('U1W Skyfire Phoenix', () => {
    it('returns from the graveyard to the battlefield when you cast your commander', () => {
      const game = setup()
      const cast = game.castRaw(1, 'Grizzly Bears', 'cmdr', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seatOf('phoenix')).toBe(1)
      expect(game.zone(1, 'graveyardCards')).not.toContain('phoenix')
    })
    it('does nothing when you cast another spell, or an opponent casts their commander', () => {
      const other = setup()
      other.put(1, 'Hill Giant', 'giant', 'handCards')
      expect(other.cast('Hill Giant').ok).toBe(true)
      other.drain()
      expect(other.seatOf('phoenix')).toBeUndefined()
      const theirs = setup()
      theirs.put(2, 'Grizzly Bears', 'theirCmdr', 'handCards')
      theirs.seats[1].commanderCard = theirs.seats[1].handCards.find((card: any) => card.id === 'theirCmdr')
      Object.assign(theirs.state, { activeSeatId: 2, prioritySeatId: 2 })
      expect(theirs.cast('Grizzly Bears', {}, {}, 2).ok).toBe(true)
      theirs.drain()
      expect(theirs.seatOf('phoenix')).toBeUndefined()
    })
  })
})

describe("u1x-ghost-lit-drifter", () => {
  // U1X: Ghost-Lit Drifter.
  const NAMES = ['Ghost-Lit Drifter', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('U1X Ghost-Lit Drifter', () => {
    it('{2}{U}: another target creature gains flying until end of turn, but not itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ghost-Lit Drifter', 'drifter')
      game.put(1, 'Grizzly Bears', 'bears')
      game.act('drifter', { index: 0, targetCardId: 'bears' })
      expect(keywords(game, 'bears')).toContain('Flying')
      expect(game.activate('drifter', { index: 0, targetCardId: 'drifter' }).ok).toBe(false)
    })
    it('channel: {X}{U}, discard it from your hand: X target creatures gain flying', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ghost-Lit Drifter', 'drifter', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const result = game.activate('drifter', { index: 1, xValue: 2, targetCardIds: ['bears', 'giant'] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('drifter')
      expect(keywords(game, 'bears')).toContain('Flying')
      expect(keywords(game, 'giant')).toContain('Flying')
    })
    it('channel: cannot be activated from the battlefield, or with more targets than X', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ghost-Lit Drifter', 'onField')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('onField', { index: 1, xValue: 1, targetCardIds: ['bears'] }).ok).toBe(false)
      const hand = familyTable(cards) as any
      hand.put(1, 'Ghost-Lit Drifter', 'drifter', 'handCards')
      hand.put(1, 'Grizzly Bears', 'bears')
      hand.put(2, 'Hill Giant', 'giant')
      expect(hand.activate('drifter', { index: 1, xValue: 1, targetCardIds: ['bears', 'giant'] }).ok).toBe(false)
    })
  })
})

describe("u1y-samurai-of-the-pale-curtain", () => {
  // U1Y: Samurai of the Pale Curtain (and the `enteringFrom` condition of a graveyard-entry replacement).
  const NAMES = ['Samurai of the Pale Curtain', 'Grizzly Bears', 'Lightning Bolt', 'Bonesplitter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('U1Y Samurai of the Pale Curtain', () => {
    it('exiles a permanent that would be put into a graveyard from the battlefield, either player\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Samurai of the Pale Curtain', 'samurai')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.put(1, 'Bonesplitter', 'sword')
      game.run('Lightning Bolt', { targetCardId: 'theirs' })
      expect(game.zone(2, 'graveyardCards')).not.toContain('theirs')
      expect(game.zone(2, 'exileCards')).toContain('theirs')
      destroyForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'sword'), {}, [])
      expect(game.zone(1, 'exileCards')).toContain('sword')
    })
    it('exiles itself too, and a spell or discarded card still goes to the graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Samurai of the Pale Curtain', 'samurai')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Lightning Bolt', { targetCardId: 'theirs' })
      expect(game.zone(1, 'graveyardCards').some((id: string) => id.includes('Lightning Bolt') || id.endsWith('-spell'))).toBe(true)
      game.kill('samurai')
      expect(game.zone(1, 'exileCards')).toContain('samurai')
    })
    it('without Samurai, destroyed permanents go to the graveyard', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Lightning Bolt', { targetCardId: 'theirs' })
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
    })
  })
})

describe("u1z-war-elemental", () => {
  // U1Z: War Elemental.
  const NAMES = ['War Elemental', 'Grizzly Bears', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const counters = (game: any) => game.find('war')?.plusOneCounters ?? 0

  describe('U1Z War Elemental', () => {
    it('is sacrificed as it enters unless an opponent was dealt damage this turn', () => {
      const game = familyTable(cards) as any
      game.enter('War Elemental', 'war')
      game.drain()
      expect(game.find('war')).toBeUndefined()
      const damaged = familyTable(cards) as any
      damaged.run('Lightning Bolt', { targetSeatId: 2 })
      damaged.enter('War Elemental', 'war')
      damaged.drain()
      expect(damaged.find('war')).toBeDefined()
    })
    it('an opponent being dealt damage puts that many +1/+1 counters on it, you being dealt damage does not', () => {
      const game = familyTable(cards) as any
      game.run('Lightning Bolt', { targetSeatId: 2 })
      game.enter('War Elemental', 'war')
      game.drain()
      expect(counters(game)).toBe(0)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(counters(game)).toBe(3)
      game.run('Lightning Bolt', { targetSeatId: 1 })
      expect(counters(game)).toBe(3)
    })
  })
})

describe("u2a-first-names", () => {
  // U2A: Fortified Area; Ondu Rising; Urza's Avenger; Sandman's Quicksand.
  const NAMES = ['Fortified Area', 'Ondu Rising', "Urza's Avenger", "Sandman's Quicksand", 'Grizzly Bears', 'Hill Giant', 'Wall of Wood']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('U2A Fortified Area', () => {
    it('gives your Walls +1/+0 and banding, and nothing else', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Fortified Area', 'area'); game.put(1, 'Wall of Wood', 'wall'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Wall of Wood', 'theirs')
      expect(game.view(game.find('wall'))).toMatchObject({ power: 1, toughness: 3 })
      expect(keywords(game, 'wall')).toContain('Banding')
      expect(game.view(game.find('bears')).power).toBe(2)
      expect(keywords(game, 'bears')).not.toContain('Banding')
      expect(game.view(game.find('theirs')).power).toBe(0)
    })
  })

  describe('U2A Ondu Rising', () => {
    it('gives lifelink to each creature that attacks this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run('Ondu Rising')
      game.attack('bears')
      game.drain()
      expect(keywords(game, 'bears')).toContain('Lifelink')
      expect(keywords(game, 'giant')).not.toContain('Lifelink')
    })
    it('does nothing for a creature that attacks before it is cast', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      expect(keywords(game, 'bears')).not.toContain('Lifelink')
    })
  })

  describe("U2A Urza's Avenger", () => {
    it('gets -1/-1 and the chosen keyword', () => {
      const game = familyTable(cards) as any
      game.put(1, "Urza's Avenger", 'avenger')
      game.act('avenger', {}, ['trample'])
      expect(game.view(game.find('avenger'))).toMatchObject({ power: 3, toughness: 3 })
      expect(keywords(game, 'avenger')).toContain('Trample')
      expect(keywords(game, 'avenger')).not.toContain('Flying')
    })
  })

  describe("U2A Sandman's Quicksand", () => {
    it('gives all creatures -2/-2 when cast from the hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      game.run("Sandman's Quicksand")
      expect(game.view(game.find('mine'))).toMatchObject({ power: 1, toughness: 1 })
      expect(game.view(game.find('theirs'))).toMatchObject({ power: 1, toughness: 1 })
    })
    it('with its mayhem cost paid only creatures your opponents control get -2/-2', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      const quicksand = game.put(1, "Sandman's Quicksand", 'quicksand', 'graveyardCards')
      game.state.discardedCardIdsThisTurn = ['quicksand']
      game.mana()
      const result = castSpell(game.seats, game.state, 1, 'quicksand', getCardSpellDefinition(quicksand), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'mayhem' }) as any
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.view(game.find('mine'))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.find('theirs'))).toMatchObject({ power: 1, toughness: 1 })
    })
  })
})

describe("u2a-zero-piece", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Kotis, Sibsig Champion', 'Celes, Rune Knight', 'Duggan, Private Detective',
    'Avengers Assemble!', 'Advanced Reconstruction',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt',
  ]
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const nextStep = (game: any, step: string, activeSeatId = 1) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }

  describe('U2A zero-piece cards', () => {
    it('Kotis, Sibsig Champion: casts creature from graveyard by exiling 3 other cards, refuses <3, and triggers on graveyard entry', () => {
      const game = a7Table(cards)
      const kotis = game.copy('Kotis, Sibsig Champion', 'kotis')
      game.seats[0].battlefieldCards.push(kotis)
      const bears = game.copy('Grizzly Bears', 'bears')
      const g1 = game.copy('Island', 'g1')
      const g2 = game.copy('Island', 'g2')
      const g3 = game.copy('Island', 'g3')
      game.seats[0].graveyardCards.push(bears, g1, g2)
      // Only 2 other cards in graveyard: cannot pay exile 3 other cards.
      expect(game.cast(1, bears, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)

      game.seats[0].graveyardCards.push(g3)
      const cast = game.cast(1, bears, {}, {
        sourceZone: 'graveyardPermission',
        costs: { payments: [{ cardIds: ['g1', 'g2', 'g3'] }] },
      })
      expect(cast.ok, cast.error).toBe(true)
      game.resolveAll()
      expect(game.where('bears')).toBe('1:battlefieldCards')
      expect(game.where('g1')).toBe('1:exileCards')
      expect(getCounterAmount(kotis, '+1/+1')).toBe(2)

      // Refuses second graveyard cast in the same turn.
      const hill = game.copy('Hill Giant', 'hill')
      const g4 = game.copy('Island', 'g4')
      const g5 = game.copy('Island', 'g5')
      const g6 = game.copy('Island', 'g6')
      game.seats[0].graveyardCards.push(hill, g4, g5, g6)
      expect(game.cast(1, hill, {}, {
        sourceZone: 'graveyardPermission',
        costs: { payments: [{ cardIds: ['g4', 'g5', 'g6'] }] },
      }).ok).toBe(false)
    })

    it('Celes, Rune Knight: discards any number, draws that many + 1, and puts +1/+1 counters when another creature enters from graveyard', () => {
      const game = a7Table(cards)
      const celes = game.copy('Celes, Rune Knight', 'celes')
      const h1 = game.copy('Island', 'h1')
      const h2 = game.copy('Island', 'h2')
      const h3 = game.copy('Island', 'h3')
      game.seats[0].handCards.push(celes, h1, h2, h3)
      expect(game.cast(1, celes).ok).toBe(true)
      const discardIds = ['h1', 'h2']
      game.resolveAll((d) => {
        if (d.type === 'chooseOption' && discardIds.length) {
          return { value: discardIds.shift() }
        }
        return { value: 'decline' }
      })
      // Discarded 2, drew 3 (remaining 1 + 3 = 4 in hand).
      expect(game.seats[0].graveyardCards.length).toBe(2)
      expect(game.seats[0].handCards.length).toBe(4)
      // Entering Celes itself did not trigger its "other creatures" trigger.
      expect(getCounterAmount(game.find('celes'), '+1/+1')).toBe(0)

      // Put a Kotis on battlefield to cast bears from graveyard so bears is cast from graveyard.
      game.seats[0].battlefieldCards.push(game.copy('Kotis, Sibsig Champion', 'kotis'))
      const bears = game.copy('Grizzly Bears', 'bears')
      const g1 = game.copy('Island', 'g1')
      const g2 = game.copy('Island', 'g2')
      const g3 = game.copy('Island', 'g3')
      game.seats[0].graveyardCards.push(bears, g1, g2, g3)
      const cast = game.cast(1, bears, {}, {
        sourceZone: 'graveyardPermission',
        costs: { payments: [{ cardIds: ['g1', 'g2', 'g3'] }] },
      })
      expect(cast.ok, cast.error).toBe(true)
      game.resolveAll()
      expect(getCounterAmount(game.find('celes'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
    })

    it('Duggan, Private Detective: P/T equals hand size, investigates on enter/attack, punches once only', () => {
      const game = a7Table(cards)
      const duggan = game.copy('Duggan, Private Detective', 'duggan')
      const h1 = game.copy('Island', 'h1')
      const h2 = game.copy('Island', 'h2')
      const h3 = game.copy('Island', 'h3')
      const target = game.copy('Hill Giant', 'target', 2)
      game.seats[0].handCards.push(duggan, h1, h2, h3)
      game.seats[1].battlefieldCards.push(target)

      expect(game.cast(1, duggan).ok).toBe(true)
      game.resolveAll()
      game.sync()
      // 3 cards in hand -> 3/3; enters investigated -> 1 Clue.
      expect(game.chars(game.find('duggan')).power).toBe(3)
      expect(game.chars(game.find('duggan')).toughness).toBe(3)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Clue').length).toBe(1)

      // Attacking investigates again -> 2 Clues.
      game.state.turnNumber = 3
      game.attack('duggan')
      game.resolveAll()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Clue').length).toBe(2)

      // Untap Duggan and activate punch: deals 2 * 3 = 6 damage to Hill Giant (3/3 -> dies).
      game.find('duggan').rotation = 0
      game.find('duggan').tapped = false
      game.state.step = 'postcombatMain'
      const act1 = game.activate(1, 'duggan', 0, 'target')
      expect(act1.ok, act1.error).toBe(true)
      game.resolveAll()
      expect(game.where('target')).toBe('2:graveyardCards')

      // Activate only once: second activation refused even after untap.
      game.find('duggan').rotation = 0
      game.find('duggan').tapped = false
      const target2 = game.copy('Grizzly Bears', 'target2', 2)
      game.seats[1].battlefieldCards.push(target2)
      expect(game.activate(1, 'duggan', 0, 'target2').ok).toBe(false)
    })

    it('Avengers Assemble!: buffs Heroes +2/+2, draws at end step only if Hero attacked or entered', () => {
      const game = a7Table(cards)
      const avengers = game.copy('Avengers Assemble!', 'avengers')
      const hero = { ...game.copy('Grizzly Bears', 'hero'), type_line: 'Creature — Hero' }
      game.seats[0].battlefieldCards.push(avengers, hero)
      game.sync()
      expect(game.chars(hero).power).toBe(4)
      expect(game.chars(hero).toughness).toBe(4)

      // No Hero attacked or entered this turn -> no draw at end step.
      const handBefore = game.seats[0].handCards.length
      nextStep(game, 'postcombatMain', 1)
      game.resolveAll()
      expect(game.seats[0].handCards.length).toBe(handBefore)

      // Hero attacks -> draws 1 at end step.
      game.state.turnNumber = 3
      game.attack('hero')
      game.resolveAll()
      nextStep(game, 'postcombatMain', 1)
      game.resolveAll()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('Advanced Reconstruction: level 1 mills & exiles random card to play, level 2 burns on GY leave, level 3 reduces nonhand cost', () => {
      const game = a7Table(cards)
      const adv = game.copy('Advanced Reconstruction', 'adv')
      game.seats[0].handCards.push(adv)
      expect(game.cast(1, adv).ok).toBe(true)
      game.resolveAll()

      // Put a single Lightning Bolt on top of library so mill puts it into GY and it's exiled.
      const bolt = game.copy('Lightning Bolt', 'bolt')
      game.seats[0].mainDeck.push(bolt)
      nextStep(game, 'draw', 1)
      game.resolveAll()
      expect(game.where('bolt')).toBe('1:exileCards')

      // Level 2 not unlocked yet: opponent still at 20.
      expect(game.seats[1].lifeTotal).toBe(20)
      // Level 3 not unlocked yet: casting exiled Bolt costs {R} (1 mana), not {2} less.
      const bears = game.copy('Grizzly Bears', 'bears')
      game.seats[0].handCards.push(bears)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 0 }
      // Level up to 2 ({1}{R}).
      const lvl2 = game.activate(1, 'adv', 0)
      expect(lvl2.ok, lvl2.error).toBe(true)
      game.resolveAll()
      expect(getClassLevel(game.find('adv'))).toBe(2)

      // Level up to 3 ({1}{R}).
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 0 }
      const lvl3 = game.activate(1, 'adv', 1)
      expect(lvl3.ok, lvl3.error).toBe(true)
      game.resolveAll()
      expect(getClassLevel(game.find('adv'))).toBe(3)

      // Cast exiled Bolt: it was exiled from GY earlier; cast it now from exile.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      const castExiled = game.cast(1, bolt, { targetSeatId: 2 }, { sourceZone: 'landImpulse' })
      expect(castExiled.ok, castExiled.error).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(17)

      // Hand spell (Grizzly Bears, {1}{G}) is NOT reduced by level 3.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
      expect(game.cast(1, bears).ok).toBe(false)

      // Level 2 trigger: when a card leaves your graveyard, deals 2 damage to each opponent.
      game.state.turnNumber = 3
      game.seats[0].mainDeck = []
      const island = game.copy('Island', 'gy-island')
      game.seats[0].graveyardCards.push(island)
      nextStep(game, 'draw', 1)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(15)
    })
  })
})

describe("u2b-second-names", () => {
  // U2B: Don't Move; Fall of Gil-galad; Master of Dark Rites; Twinflame; Rilsa Rael, Kingpin.
  const NAMES = ["Don't Move", 'Fall of Gil-galad', 'Master of Dark Rites', 'Twinflame', 'Rilsa Rael, Kingpin', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])
  const tap = (game: any, id: string) => { game.find(id).rotation = 90 }

  describe("U2B Don't Move", () => {
    it('destroys every tapped creature and none of the untapped ones', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'tappedMine'); game.put(2, 'Hill Giant', 'tappedTheirs'); game.put(2, 'Grizzly Bears', 'untapped')
      tap(game, 'tappedMine'); tap(game, 'tappedTheirs')
      game.run("Don't Move")
      expect(game.zone(1, 'graveyardCards')).toContain('tappedMine')
      expect(game.zone(2, 'graveyardCards')).toContain('tappedTheirs')
      expect(game.zone(2, 'battlefieldCards')).toContain('untapped')
    })
    it('destroys a creature that becomes tapped later, until your next turn', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.run("Don't Move")
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      tap(game, 'giant')
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'giant', seatId: 2, ownerSeatId: 2 }])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('stops once your next turn has begun', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.run("Don't Move")
      game.state.turnNumber += 2; game.state.activeSeatId = 1
      tap(game, 'giant')
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'giant', seatId: 2, ownerSeatId: 2 }])
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
    })
  })

  describe('U2B Fall of Gil-galad', () => {
    const id = 'Fall of Gil-galad-spell'
    const lore = (game: any) => game.find(id).counters?.lore ?? game.find(id).loreCounters ?? 0
    it('chapter I scries 2 and chapter II puts two +1/+1 counters on a creature you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Fall of Gil-galad')
      expect(lore(game)).toBe(1)
      game.step('draw')
      game.drain(['bears'])
      expect(lore(game)).toBe(2)
      expect(game.find('bears').plusOneCounters).toBe(2)
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 4 })
    })
    it('chapter III gives the creature a dies trigger until end of turn and fights up to one other creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run('Fall of Gil-galad')
      game.step('draw'); game.drain(['bears'])
      game.step('draw'); game.drain(['bears', 'giant'])
      // 4/4 bears (two counters) fight a 3/3 giant: the giant dies, the bears survive with damage.
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.find('bears').copiedTriggeredAbilities?.length ?? 0).toBeGreaterThan(0)
    })
    it('chapter III fights nothing when no other creature is chosen, and the granted trigger draws two when it dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Fall of Gil-galad')
      game.step('draw'); game.drain(['bears'])
      game.step('draw'); game.drain(['bears'])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      const handBefore = game.zone(1, 'handCards').length
      game.kill('bears')
      game.drain()
      expect(game.zone(1, 'handCards').length).toBe(handBefore + 2)
    })
  })

  describe('U2B Master of Dark Rites', () => {
    it('sacrifices another creature for BBB that only casts Vampire, Cleric or Demon spells', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Master of Dark Rites', 'master'); game.put(1, 'Grizzly Bears', 'bears')
      for (const seat of game.seats) { for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0 }
      const result = game.activate('master', { additionalPermanentCostCardIds: ['bears'] })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      const restricted = JSON.stringify(game.seats[0].restrictedManaCounters ?? {})
      expect(restricted).toContain('subtype-spell:vampire')
      expect(restricted).toContain('"black":3')
    })
    it('cannot sacrifice itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Master of Dark Rites', 'master')
      const result = game.activate('master', { additionalPermanentCostCardIds: ['master'] })
      expect(result.ok).toBe(false)
    })
  })

  describe('U2B Twinflame', () => {
    it('makes a hasty token copy of each chosen creature you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      const result = game.cast('Twinflame', { targetCardIds: ['giant', 'bears'] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(1)
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(1)
      expect(keywords(game, game.tokens(1, 'Hill Giant')[0].id)).toContain('Haste')
    })
    it('makes no token for a creature you do not control', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'theirs')
      const result = game.cast('Twinflame', { targetCardId: 'theirs' })
      expect(result.ok).toBe(false)
    })
  })

  describe('U2B Rilsa Rael, Kingpin', () => {
    it('gives the target attacker deathtouch when you attack', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rilsa Rael, Kingpin', 'rilsa'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      expect(keywords(game, 'bears')).toContain('Deathtouch')
      expect(game.view(game.find('bears')).power).toBe(2)
    })
    it('adds +5/+0, first strike and menace once you have completed a dungeon', () => {
      const game = familyTable(cards) as any
      game.state.completedDungeonSeatIds = [1]
      game.put(1, 'Rilsa Rael, Kingpin', 'rilsa'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      expect(game.view(game.find('bears')).power).toBe(7)
      expect(keywords(game, 'bears')).toContain('Menace')
      expect(keywords(game, 'bears')).toContain('First strike')
    })
  })
})

describe("u2b-zero-piece", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Yuna, Hope of Spira', 'Cruel Calculations', 'Decree of Silence', 'Miles "Tails" Prower',
    'Honor of the Pure', 'Courser of Kruphix', 'Grizzly Bears', 'Island', 'Lightning Bolt',
    'Glimpse the Unthinkable', 'Smuggler\'s Copter', 'Cultivator\'s Caravan',
  ]
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const nextStep = (game: any, step: string, activeSeatId = 1) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }

  describe('U2B zero-piece cards', () => {
    it('Yuna, Hope of Spira: grants trample, lifelink, ward {2} on your turn only; returns enchantment with finality counter at end step', () => {
      const game = a7Table(cards)
      const yuna = game.copy('Yuna, Hope of Spira', 'yuna')
      const courser = game.copy('Courser of Kruphix', 'courser')
      const bears = game.copy('Grizzly Bears', 'bears')
      const honor = game.copy('Honor of the Pure', 'honor')
      game.seats[0].battlefieldCards.push(yuna, courser, bears)
      game.seats[0].graveyardCards.push(honor)
      game.sync()

      // On your turn (activeSeatId = 1): Yuna and enchantment creature Courser have trample, lifelink, ward {2}; Bears does not.
      const yunaChars = game.chars(yuna)
      expect(yunaChars.keywords).toContain('Trample')
      expect(yunaChars.keywords).toContain('Lifelink')
      const courserChars = game.chars(courser)
      expect(courserChars.keywords).toContain('Trample')
      expect(courserChars.keywords).toContain('Lifelink')
      expect(game.chars(bears).keywords).not.toContain('Trample')

      // Opponent targeting Yuna on your turn triggers Ward {2} (Bolt countered if opponent can't pay {2}).
      const wardBolt = game.copy('Lightning Bolt', 'ward-bolt', 2)
      game.seats[1].handCards.push(wardBolt)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      expect(game.cast(2, wardBolt, { targetCardId: 'yuna' }).ok).toBe(true)
      for (let i = 0; i < 6 && (game.state.stack.length > 0 || game.state.pendingWardPayment); i += 1) {
        if (game.state.pendingWardPayment) {
          const wardRes: any = resolveWardPayment(game.seats, game.state, 2, false)
          expect(wardRes.ok, wardRes.error).toBe(true)
        } else {
          const r: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
          expect(r.ok, r.error).toBe(true)
        }
      }
      expect(game.where('yuna')).toBe('1:battlefieldCards')
      expect(game.where('ward-bolt')).toBe('2:graveyardCards')

      // On opponent's turn: Yuna and Courser lose them.
      game.state.activeSeatId = 2
      expect(game.chars(yuna).keywords).not.toContain('Trample')
      expect(game.chars(courser).keywords).not.toContain('Trample')

      // Back to your turn, end step returns Honor of the Pure with a finality counter.
      game.state.activeSeatId = 1
      nextStep(game, 'postcombatMain', 1)
      game.resolveAll()
      expect(game.where('honor')).toBe('1:battlefieldCards')
      expect(getCounterAmount(game.find('honor'), 'finality')).toBe(1)
    })

    it('Cruel Calculations: draws X where X is cards put into target player graveyard from their library this turn', () => {
      const game = a7Table(cards)
      const cruel = game.copy('Cruel Calculations', 'cruel')
      game.seats[0].handCards.push(cruel)
      // Put 2 cards from library into opponent's graveyard and 1 from battlefield (should not count).
      putCardIntoGraveyard(game.seats[1], game.copy('Island', 'd1', 2), { from: 'library', seats: game.seats, turnState: game.state })
      putCardIntoGraveyard(game.seats[1], game.copy('Island', 'd2', 2), { from: 'library', seats: game.seats, turnState: game.state })
      putCardIntoGraveyard(game.seats[1], game.copy('Island', 'bf', 2), { from: 'battlefield', seats: game.seats, turnState: game.state })

      const handBefore = game.seats[0].handCards.length
      expect(game.cast(1, cruel, { targetSeatId: 2 }).ok).toBe(true)
      game.resolveAll()
      // 1 card cast (cruel) + 2 drawn = handBefore - 1 + 2 = handBefore + 1.
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('Decree of Silence: counters 3 opponent spells and sacrifices at 3 depletion counters; cycling counters target spell when accepted', () => {
      const game = a7Table(cards)
      const decree = game.copy('Decree of Silence', 'decree')
      game.seats[0].battlefieldCards.push(decree)
      for (let i = 1; i <= 3; i += 1) {
        const bolt = game.copy('Lightning Bolt', `opp-bolt-${i}`, 2)
        game.seats[1].handCards.push(bolt)
        expect(game.cast(2, bolt, { targetSeatId: 1 }).ok).toBe(true)
        game.resolveAll()
        expect(game.seats[0].lifeTotal).toBe(20)
      }
      expect(game.where('decree')).toBe('1:graveyardCards')

      // Cycling Decree of Silence when opponent casts a spell: declining leaves it, accepting counters it.
      const decree2 = { ...game.copy('Decree of Silence', 'decree2'), keywordCosts: { Cycling: { generic: 4, blue: 2 } } }
      const bolt4 = game.copy('Lightning Bolt', 'opp-bolt-4', 2)
      game.seats[0].handCards.push(decree2)
      game.seats[1].handCards.push(bolt4)
      expect(game.cast(2, bolt4, { targetSeatId: 1 }).ok).toBe(true)
      const boltStackId = game.state.stack[0].id
      game.state.prioritySeatId = 1
      const cyc: any = cycleCard(game.seats, game.state, 1, 'decree2', getBattlefieldTriggeredAbilities)
      expect(cyc.ok, cyc.error).toBe(true)
      game.resolveAll((d) => {
        if (d.type === 'chooseObjects') return { cardIds: [boltStackId] }
        if (d.type === 'yesNo') return { value: 'yes' }
        return undefined
      })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.where('opp-bolt-4')).toBe('2:graveyardCards')
    })

    it('Miles "Tails" Prower: draws on flying Vehicle entry, puts flying counter on non-flying Vehicle, ignores opponent Vehicle', () => {
      const game = a7Table(cards)
      const tails = game.copy('Miles "Tails" Prower', 'tails')
      game.seats[0].battlefieldCards.push(tails)

      const copter = game.copy("Smuggler's Copter", 'copter') // has Flying
      const caravan = game.copy("Cultivator's Caravan", 'caravan') // no Flying
      const oppCaravan = game.copy("Cultivator's Caravan", 'opp-caravan', 2)
      game.seats[0].handCards.push(copter, caravan)
      game.seats[1].handCards.push(oppCaravan)

      const handBefore = game.seats[0].handCards.length
      expect(game.cast(1, copter).ok).toBe(true)
      game.resolveAll()
      // Cast copter (-1) + drew 1 (+1) = handBefore.
      expect(game.seats[0].handCards.length).toBe(handBefore)
      expect(getCounterAmount(game.find('copter'), 'flying')).toBe(0)

      expect(game.cast(1, caravan).ok).toBe(true)
      game.resolveAll()
      // Cast caravan (-1), no draw, gets flying counter.
      expect(game.seats[0].handCards.length).toBe(handBefore - 1)
      expect(getCounterAmount(game.find('caravan'), 'flying')).toBe(1)

      // Opponent's Vehicle does not trigger Tails.
      game.state.activeSeatId = 2
      expect(game.cast(2, oppCaravan).ok).toBe(true)
      game.resolveAll()
      expect(getCounterAmount(game.find('opp-caravan'), 'flying')).toBe(0)
    })
  })
})

describe("u2c-third-names", () => {
  // U2C: Summon: G.F. Cerberus.
  const NAMES = ['Summon: G.F. Cerberus', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('U2C Summon: G.F. Cerberus', () => {
    const id = 'Summon: G.F. Cerberus-spell'
    const lore = (game: any) => game.find(id).counters?.lore ?? game.find(id).loreCounters ?? 0
    const bolt = (game: any, cardId = 'bolt') => {
      game.mana()
      const result = game.castRaw(1, 'Lightning Bolt', cardId, { targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
    }
    it('chapter I surveils and chapter II copies the next instant or sorcery you cast this turn once', () => {
      const game = familyTable(cards) as any
      game.run('Summon: G.F. Cerberus')
      expect(lore(game)).toBe(1)
      game.step('draw'); game.drain()
      expect(lore(game)).toBe(2)
      bolt(game)
      expect(game.seats[1].lifeTotal).toBe(14)
      bolt(game, 'bolt2')
      expect(game.seats[1].lifeTotal).toBe(11)
    })
    it('chapter III copies it twice', () => {
      const game = familyTable(cards) as any
      game.run('Summon: G.F. Cerberus')
      game.step('draw'); game.drain()
      game.state.nextInstantSorcerySpellCopyPermissions = []
      game.step('draw'); game.drain()
      bolt(game)
      expect(game.seats[1].lifeTotal).toBe(11)
    })
    it('does nothing for a creature spell', () => {
      const game = familyTable(cards) as any
      game.run('Summon: G.F. Cerberus')
      game.step('draw'); game.drain()
      game.mana()
      const bears = game.castRaw(1, 'Grizzly Bears', 'bears', {})
      expect(bears.ok, bears.error).toBe(true)
      game.trigger(bears.events ?? [])
      expect(game.state.stack.length).toBe(1)
    })
  })
})

describe("u2d-fourth-names", () => {
  // U2D: Leonardo da Vinci; Avatar Roku, Firebender; Charismatic Conqueror.
  const NAMES = ['Leonardo da Vinci', 'Avatar Roku, Firebender', 'Charismatic Conqueror', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Ornithopter', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('U2D Leonardo da Vinci', () => {
    it('draws, discards, and makes a 0/2 Thopter copy of a discarded artifact card (the card is exiled)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Leonardo da Vinci', 'leo')
      game.put(1, 'Sol Ring', 'ring', 'handCards')
      game.act('leo', { index: 1 }, ['ring'])
      expect(game.zone(1, 'graveyardCards')).not.toContain('ring')
      expect(game.zone(1, 'exileCards')).toContain('ring')
      const token = game.tokens(1, 'Sol Ring')[0]
      expect(token).toBeTruthy()
      expect(game.view(token)).toMatchObject({ power: 0, toughness: 2 })
      expect(game.view(token).typeLine).toContain('Thopter')
      expect(JSON.stringify(game.view(token).keywords)).toContain('Flying')
    })
    it('makes no token when the discarded card is not an artifact card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Leonardo da Vinci', 'leo'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.act('leo', { index: 1 }, ['bears'])
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
    })
    it('sets Thopters you control to X/X with X the cards in your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Leonardo da Vinci', 'leo'); game.put(1, 'Ornithopter', 'orni'); game.put(1, 'Grizzly Bears', 'bears')
      for (const id of ['a', 'b', 'c']) game.put(1, 'Island', id, 'handCards')
      game.act('leo', { index: 0 })
      expect(game.view(game.find('orni'))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2, toughness: 2 })
    })
  })

  describe('U2D Avatar Roku, Firebender', () => {
    const emptyPools = (game: any) => { for (const seat of game.seats) { for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0; seat.firebendingManaCounters = { red: 0 } } }
    it('adds six red mana whenever any player attacks, and keeps it until end of combat only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Avatar Roku, Firebender', 'roku'); game.put(2, 'Grizzly Bears', 'bears')
      emptyPools(game)
      game.attackAs(2, 'bears')
      game.drain()
      expect(game.seats[0].manaCounters.red).toBe(6)
      expect(game.seats[1].manaCounters.red).toBe(0)
      game.runTo('postcombatMain')
      expect(game.seats[0].manaCounters.red).toBe(0)
    })
    it('adds no mana when nobody attacks, and pumps a creature by +3/+0 for RRR', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Avatar Roku, Firebender', 'roku'); game.put(1, 'Grizzly Bears', 'bears')
      emptyPools(game)
      expect(game.seats[0].manaCounters.red).toBe(0)
      game.act('roku', { targetCardId: 'bears' })
      expect(game.view(game.find('bears'))).toMatchObject({ power: 5, toughness: 2 })
    })
  })

  describe('U2D Charismatic Conqueror', () => {
    const enter = (game: any, name: string, answers: string[]) => {
      game.enter(name, 'newcomer', 2)
      game.drain(answers)
    }
    it('taps the opposing permanent when they choose to', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Charismatic Conqueror', 'conq')
      enter(game, 'Hill Giant', ['yes'])
      expect(game.find('newcomer').rotation).toBe(90)
      expect(game.tokens(1, 'Vampire')).toHaveLength(0)
    })
    it('gives you a 1/1 lifelink Vampire when they do not tap it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Charismatic Conqueror', 'conq')
      enter(game, 'Hill Giant', ['no'])
      expect(game.find('newcomer').rotation).toBe(0)
      expect(game.tokens(1, 'Vampire')).toHaveLength(1)
    })
    it('does not trigger for your own creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Charismatic Conqueror', 'conq')
      game.enter('Hill Giant', 'mine', 1); game.drain()
      expect(game.tokens(1, 'Vampire')).toHaveLength(0)
    })
  })
})

describe("u2e-fifth-names", () => {
  // U2E: Profane Transfusion; Biomantic Mastery (two target players).
  const NAMES = ['Profane Transfusion', 'Biomantic Mastery', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('U2E Profane Transfusion', () => {
    it('exchanges the two life totals and makes an X/X Horror, X the difference', () => {
      const game = familyTable(cards) as any
      game.seats[0].lifeTotal = 5; game.seats[1].lifeTotal = 20
      const result = game.cast('Profane Transfusion', { targetSeatId: 1, secondTargetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 5])
      const horror = game.tokens(1, 'Horror')[0]
      expect(horror).toBeTruthy()
      expect(game.view(horror)).toMatchObject({ power: 15, toughness: 15 })
      expect(game.view(horror).typeLine).toContain('Artifact')
    })
    it('needs two different players', () => {
      const game = familyTable(cards) as any
      const same = game.cast('Profane Transfusion', { targetSeatId: 1, secondTargetSeatId: 1 })
      expect(same.ok).toBe(false)
      const one = game.cast('Profane Transfusion', { targetSeatId: 1 })
      expect(one.ok).toBe(false)
    })
  })

  describe('U2E Biomantic Mastery', () => {
    it('draws for each creature the first player controls, then for each creature the second controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b'); game.put(2, 'Grizzly Bears', 'c'); game.put(2, 'Hill Giant', 'd')
      const before = game.zone(1, 'handCards').length
      const result = game.cast('Biomantic Mastery', { targetSeatId: 2, secondTargetSeatId: 1 }, { hybridManaPayments: ['green', 'blue', 'green'] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'handCards').length - before).toBe(3 + 1)
    })
    it('refuses the same player twice', () => {
      const game = familyTable(cards) as any
      const result = game.cast('Biomantic Mastery', { targetSeatId: 2, secondTargetSeatId: 2 }, { hybridManaPayments: ['green', 'blue', 'green'] })
      expect(result.ok).toBe(false)
    })
  })
})

describe("u2f-sixth-names", () => {
  // U2F: Bonus Round.
  const NAMES = ['Bonus Round', 'Lightning Bolt', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('U2F Bonus Round', () => {
    const cast = (game: any, seatId: number, id: string, targetSeatId: number) => {
      game.mana()
      const result = game.castRaw(seatId, 'Lightning Bolt', id, { targetSeatId })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
    }
    it('copies your own instant or sorcery spell, and an opponent copies theirs', () => {
      const game = familyTable(cards) as any
      game.run('Bonus Round')
      cast(game, 1, 'mine', 2)
      expect(game.seats[1].lifeTotal).toBe(14)
      cast(game, 2, 'theirs', 1)
      expect(game.seats[0].lifeTotal).toBe(14)
    })
    it('does not copy a creature spell, and stops at end of turn', () => {
      const game = familyTable(cards) as any
      game.run('Bonus Round')
      game.mana()
      const bears = game.castRaw(1, 'Grizzly Bears', 'bears', {})
      game.trigger(bears.events ?? [])
      expect(game.state.stack.length).toBe(1)
      game.drain()
      game.state.turnNumber += 1
      cast(game, 1, 'late', 2)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })
})

describe("u2g-seventh-names", () => {
  // U2G: Aspiring Champion; Read the Runes; Thunderous Debut; Ransack.
  const NAMES = ['Aspiring Champion', 'Read the Runes', 'Thunderous Debut', 'Ransack', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Bloodgift Demon', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const hit = (game: any) => {
    game.put(1, 'Aspiring Champion', 'champ')
    game.attack('champ')
    game.drain()
    game.dealCombatDamage()
    game.drain()
  }

  describe('U2G Aspiring Champion', () => {
    it('sacrifices itself, puts the first revealed creature onto the battlefield and shuffles; a non-Demon deals no damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant', 'mainDeck')
      game.put(1, 'Island', 'top', 'mainDeck')
      hit(game)
      expect(game.zone(1, 'graveyardCards')).toContain('champ')
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.zone(1, 'mainDeck')).toContain('top')
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('a Demon deals damage equal to its power to each opponent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bloodgift Demon', 'demon', 'mainDeck')
      hit(game)
      expect(game.zone(1, 'battlefieldCards')).toContain('demon')
      expect(game.seats[1].lifeTotal).toBe(20 - 3 - 5)
    })
    it('does nothing before it has dealt combat damage to a player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant', 'mainDeck')
      game.put(1, 'Aspiring Champion', 'champ'); game.put(2, 'Grizzly Bears', 'blocker')
      game.attack('champ')
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('champ')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('giant')
    })
  })

  describe('U2G Read the Runes', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      return game
    }
    it('draws X cards and discards one for each unless a permanent is sacrificed instead', () => {
      const game = setup()
      const before = game.zone(1, 'handCards').length
      // X = 2: the first card is paid for by sacrificing the bears, the second is discarded.
      const result = game.cast('Read the Runes', {}, { xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain([['bears']])
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(1, 'handCards').length).toBe(before + 2 - 1)
    })
    it('discards for every card when nothing is sacrificed', () => {
      const game = setup()
      const before = game.zone(1, 'handCards').length
      const result = game.cast('Read the Runes', {}, { xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain([[], 'deck-1-4', []])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.zone(1, 'handCards').length).toBe(before)
    })
  })

  describe('U2G Thunderous Debut', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'g1', 'mainDeck'); game.put(1, 'Grizzly Bears', 'g2', 'mainDeck'); game.put(1, 'Hill Giant', 'g3', 'mainDeck')
      return game
    }
    it('puts up to two revealed creature cards into your hand when not bargained, then shuffles', () => {
      const game = setup()
      game.run('Thunderous Debut', {}, {}, [['g1', 'g2']])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
      expect(game.zone(1, 'handCards')).not.toContain('g3')
      expect(game.zone(1, 'mainDeck')).toContain('g3')
    })
    it('puts them onto the battlefield when bargained (a sacrificed artifact)', () => {
      const game = setup()
      game.put(1, 'Sol Ring', 'ring')
      game.run('Thunderous Debut', {}, { bargainSacrificeCardId: 'ring' }, [['g1', 'g2']])
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
    })
    it('may reveal none', () => {
      const game = setup()
      game.run('Thunderous Debut', {}, {}, [[]])
      expect(game.zone(1, 'handCards')).not.toContain('g1')
      expect(game.zone(1, 'mainDeck')).toContain('g1')
    })
  })

  describe('U2G Ransack', () => {
    const library = (game: any, seatId: number) => game.seats[seatId - 1].mainDeck.map((card: any) => card.id)
    const setup = () => {
      const game = familyTable(cards) as any
      // The top of a library is the end of its array: t1 is on top, then t2 ... t5, then the rest.
      game.seats[1].mainDeck = []
      for (const id of ['rest', 't5', 't4', 't3', 't2', 't1']) game.put(2, 'Island', id, 'mainDeck')
      return game
    }
    it('puts the chosen cards on the bottom in the chosen order and the rest back on top', () => {
      const game = setup()
      // Answers: the cards for the bottom, their order, the order of the top cards.
      game.run('Ransack', { targetSeatId: 2 }, {}, [['t1', 't2'], ['t2', 't1'], ['t3', 't4', 't5']])
      const ids = library(game, 2)
      expect(ids.at(-1)).toBe('t3')
      expect(ids.slice(0, 3)).toEqual(['t2', 't1', 'rest'])
      expect(ids).toHaveLength(6)
    })
    it('may put none on the bottom, and only affects the top five', () => {
      const game = setup()
      game.run('Ransack', { targetSeatId: 2 }, {}, [[], ['t5', 't4', 't3', 't2', 't1']])
      const ids = library(game, 2)
      expect(ids.at(-1)).toBe('t5')
      expect(ids[0]).toBe('rest')
    })
  })
})

describe("u2h-eighth-names", () => {
  // U2H: Arcane Endeavor; Grave Endeavor; Necratog.
  const NAMES = ['Arcane Endeavor', 'Grave Endeavor', 'Necratog', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })

  // The die roll of a given face for a die with `sides` sides: floor(random * sides) + 1.
  const faces = (sides: number, ...results: number[]) => {
    const spy = vi.spyOn(Math, 'random')
    for (const result of results) spy.mockReturnValueOnce((result - 0.5) / sides)
  }

  describe('U2H Arcane Endeavor', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      for (let index = 0; index < 8; index += 1) game.put(1, 'Island', `deck${index}`, 'mainDeck')
      return game
    }
    it('draws the chosen result and offers an instant or sorcery with mana value at most the other result', () => {
      const game = setup()
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      faces(8, 2, 5)
      const handBefore = game.zone(1, 'handCards').length
      const result = game.cast('Arcane Endeavor')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.resolve()
      // The first die (2) is chosen: two cards are drawn; the other result is 5.
      game.answer(1, { value: 'yes' })
      expect(game.zone(1, 'handCards').length).toBe(handBefore + 2)
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['bolt'])
    })
    it('draws the other die when the second result is chosen; a spell above the other result is not offered', () => {
      const game = setup()
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      faces(8, 2, 5)
      const handBefore = game.zone(1, 'handCards').length
      const result = game.cast('Arcane Endeavor')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.resolve()
      // The second die (5) is chosen: five cards are drawn; the other result is 2, which still allows the Bolt (mana value 1).
      game.answer(1, { value: 'no' })
      expect(game.zone(1, 'handCards').length).toBe(handBefore + 5)
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['bolt'])
    })
    it('offers nothing when the other result is below the spell mana value', () => {
      const game = setup()
      game.put(1, 'Arcane Endeavor', 'second', 'handCards')
      faces(8, 1, 4)
      const result = game.cast('Arcane Endeavor')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.resolve()
      game.answer(1, { value: 'no' })
      expect(game.state.pendingKeywordChoice).toBeFalsy()
    })
  })

  describe('U2H Grave Endeavor', () => {
    it('returns a creature card with counters equal to the chosen result; the other result is the drain', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      faces(10, 3, 4)
      const result = game.cast('Grave Endeavor')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain(['yes'])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.find('bears').plusOneCounters).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.seats[1].lifeTotal).toBe(16)
    })
    it('must return a creature card when there is one: the choice can not be declined (the 27,000 step)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      faces(10, 5, 5)
      const result = game.cast('Grave Endeavor')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      // The only creature card is returned without a question to decline.
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      game.drain()
      expect(game.find('bears').plusOneCounters).toBe(5)
    })
    it('still drains with no creature card in the graveyard, and a tie asks nothing', () => {
      const game = familyTable(cards) as any
      faces(10, 6, 6)
      const result = game.cast('Grave Endeavor')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(26)
      expect(game.seats[1].lifeTotal).toBe(14)
    })
  })

  describe('U2H Necratog', () => {
    it('exiles the top creature card of your graveyard to get +2/+2, and only that card can pay', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Necratog', 'atog')
      game.put(1, 'Grizzly Bears', 'older', 'graveyardCards'); game.put(1, 'Hill Giant', 'top', 'graveyardCards'); game.put(1, 'Island', 'land', 'graveyardCards')
      // The Island is on top of the graveyard but isn't a creature card: the Hill Giant is the top creature card.
      expect(game.activate('atog', { costPayments: [{ cardIds: ['older'] }] }).ok).toBe(false)
      expect(game.activate('atog', { costPayments: [{ cardIds: ['land'] }] }).ok).toBe(false)
      game.act('atog', { costPayments: [{ cardIds: ['top'] }] })
      expect(game.zone(1, 'exileCards')).toEqual(['top'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['older', 'land']))
      expect(game.view(game.find('atog'))).toMatchObject({ power: 3, toughness: 4 })
    })
    it('cannot be activated without a creature card in the graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Necratog', 'atog'); game.put(1, 'Island', 'land', 'graveyardCards')
      expect(game.activate('atog').ok).toBe(false)
    })
  })
})
