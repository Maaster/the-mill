// Consolidated test suite (34 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { advance, ready } from './support/combat-table'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { activateKeywordAbility, activateLandAbility } from '../server/rules-engine.mjs'
import { resolveDiscover } from '../server/table/library-actions.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'

describe("o16e-one-missing-line", () => {
  // O16E: names with one missing line (round 33, O16).
  const NAMES = ['Phantasmal Mount', 'Arcum Dagsson', 'Grizzly Bears', 'Hill Giant', 'Ornithopter', 'Sol Ring', 'Island', 'The Master of Lake-town', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('O16E Phantasmal Mount', () => {
    it('gives a creature with toughness 2 or less +1/+1 and flying, and sacrifices each when the other leaves', () => {
      const game = table()
      game.put(1, 'Phantasmal Mount', 'mount'); game.put(1, 'Grizzly Bears', 'bears')
      game.act('mount', { targetCardId: 'bears' })
      const view = game.view(game.onBattlefield(1, 'bears'))
      expect(view.power).toBe(3)
      expect(view.keywords).toContain('Flying')
      game.kill('bears')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['bears', 'mount']))
    })
    it('sacrifices the target when the Mount leaves the battlefield', () => {
      const game = table()
      game.put(1, 'Phantasmal Mount', 'mount'); game.put(1, 'Grizzly Bears', 'bears')
      game.act('mount', { targetCardId: 'bears' })
      game.kill('mount')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['bears', 'mount']))
    })
    it('cannot target a creature with toughness greater than 2 or an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Phantasmal Mount', 'mount'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.activate('mount', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.activate('mount', { targetCardId: 'theirs' }).ok).toBe(false)
    })
  })

  describe('O16E Arcum Dagsson', () => {
    it('has the artifact creature\'s controller sacrifice it and search for a noncreature artifact', () => {
      const game = table()
      game.put(1, 'Arcum Dagsson', 'arcum'); game.put(2, 'Ornithopter', 'thopter')
      game.put(2, 'Ornithopter', 'decoy', 'mainDeck'); game.put(2, 'Sol Ring', 'ring', 'mainDeck'); game.put(2, 'Island', 'land', 'mainDeck')
      game.act('arcum', { targetCardId: 'thopter' }, ['yes', 'ring'])
      expect(game.zone(2, 'graveyardCards')).toContain('thopter')
      expect(game.zone(2, 'battlefieldCards')).toContain('ring')
    })
    it('lets the controller decline the search, and cannot target a nonartifact creature', () => {
      const game = table()
      game.put(1, 'Arcum Dagsson', 'arcum'); game.put(2, 'Ornithopter', 'thopter'); game.put(2, 'Sol Ring', 'ring', 'mainDeck')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('arcum', { targetCardId: 'bears' }).ok).toBe(false)
      game.act('arcum', { targetCardId: 'thopter' }, ['no'])
      expect(game.zone(2, 'battlefieldCards')).not.toContain('ring')
    })
  })

  describe('O16E The Master of Lake-town', () => {
    const library = (game: any) => { for (let i = 0; i < 6; i += 1) { game.put(1, 'Island', `l1-${i}`, 'mainDeck'); game.put(2, 'Island', `l2-${i}`, 'mainDeck') } }
    it('mills a player who loses life for that many cards, you or an opponent', () => {
      const game = table()
      library(game)
      game.put(1, 'The Master of Lake-town', 'master')
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].graveyardCards.length).toBe(2)
      expect(game.seats[0].graveyardCards.length).toBe(1)
      game.run('Shock', { targetSeatId: 1 })
      expect(game.seats[0].graveyardCards.filter((card: any) => card.name === 'Island').length).toBe(2)
    })
    it('draws a card for each graveyard with seven or more cards when it dies, and nothing for smaller graveyards', () => {
      const game = table()
      library(game)
      game.put(1, 'The Master of Lake-town', 'master')
      for (let i = 0; i < 7; i += 1) game.put(1, 'Island', `g1-${i}`, 'graveyardCards')
      for (let i = 0; i < 6; i += 1) game.put(2, 'Island', `g2-${i}`, 'graveyardCards')
      game.kill('master')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(1)
      const both = table()
      library(both)
      both.put(1, 'The Master of Lake-town', 'master')
      for (let i = 0; i < 5; i += 1) both.put(1, 'Island', `g1-${i}`, 'graveyardCards') // with the Master itself, six
      for (let i = 0; i < 8; i += 1) both.put(2, 'Island', `g2-${i}`, 'graveyardCards')
      both.kill('master')
      both.drain()
      expect(both.seats[0].handCards.length).toBe(1)
    })
  })
})

describe("o16f-one-missing-line", () => {
  // O16F: names with one missing line (round 33, O16).
  const NAMES = ['Day of Black Sun', 'Starfall Invocation', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Darksteel Myr', 'Klothys, God of Destiny', 'Forest', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('O16F Day of Black Sun', () => {
    it('destroys each creature with mana value X or less and leaves the others', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      game.run('Day of Black Sun', {}, { xValue: 4 })
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.zone(2, 'battlefieldCards')).toContain('angel')
    })
    it('destroys an indestructible creature, because it loses all abilities first', () => {
      const game = table()
      game.put(2, 'Darksteel Myr', 'myr')
      game.run('Day of Black Sun', {}, { xValue: 3 })
      expect(game.zone(2, 'graveyardCards')).toContain('myr')
    })
    it('destroys nothing with X = 0 when only creatures with higher mana value are in play', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel')
      game.run('Day of Black Sun', {}, { xValue: 0 })
      expect(game.zone(2, 'battlefieldCards')).toContain('angel')
    })
  })

  describe('O16F Starfall Invocation', () => {
    it('destroys all creatures and returns one of yours when the gift was promised, giving the opponent a card', () => {
      const game = table()
      for (let i = 0; i < 4; i += 1) game.put(2, 'Island', `lib2-${i}`, 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      game.run('Starfall Invocation', {}, { giftPromised: true, giftTargetSeatId: 2 }, ['giant'])
      expect(game.zone(1, 'battlefieldCards')).toEqual(['giant'])
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.seats[1].handCards.length).toBe(1)
    })
    it('only destroys the creatures when no gift was promised', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel')
      game.run('Starfall Invocation')
      expect(game.zone(1, 'battlefieldCards')).toEqual([])
      expect(game.zone(2, 'battlefieldCards')).toEqual([])
    })
  })

  describe('O16F Klothys, God of Destiny', () => {
    const mainPhase = (game: any, seatId = 1) => { game.trigger([{ type: 'first-main-phase-begins', seatId }]); }
    it('is not a creature below seven devotion to red and green', () => {
      const game = table()
      game.put(1, 'Klothys, God of Destiny', 'klothys')
      expect(game.view(game.onBattlefield(1, 'klothys')).typeLine).not.toContain('Creature')
    })
    it('exiles a land card from a graveyard and adds {R} or {G} at your first main phase', () => {
      const game = table()
      game.put(1, 'Klothys, God of Destiny', 'klothys'); game.put(2, 'Forest', 'forest', 'graveyardCards')
      game.seats[0].manaCounters.red = 0; game.seats[0].manaCounters.green = 0
      mainPhase(game)
      game.drain(['forest', 'G'])
      expect(game.zone(2, 'exileCards')).toContain('forest')
      expect(game.seats[0].manaCounters.green).toBe(1)
      expect(game.seats[0].manaCounters.red).toBe(0)
    })
    it('gains 2 life and deals 2 damage to each opponent for a nonland card, and does nothing in an opponent\'s main phase', () => {
      const game = table()
      game.put(1, 'Klothys, God of Destiny', 'klothys'); game.put(2, 'Grizzly Bears', 'bears', 'graveyardCards')
      mainPhase(game, 2)
      expect(game.state.stack).toHaveLength(0)
      mainPhase(game)
      game.drain(['bears'])
      expect(game.zone(2, 'exileCards')).toContain('bears')
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })
})

describe("o16g-one-missing-line", () => {
  // O16G: names with one missing line (round 33, O16).
  const NAMES = ['Bloodcrazed Goblin', 'Grizzly Bears', 'Shock', 'Cooperation', 'Forest', 'Jin-Gitaxias, Progress Tyrant', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('O16G Bloodcrazed Goblin', () => {
    it('cannot attack until an opponent has been dealt damage this turn', () => {
      const game = table()
      game.put(1, 'Bloodcrazed Goblin', 'goblin'); ready(game, 'goblin')
      advance(game, 'beginningOfCombat', 1)
      expect((declareAttacker(game.seats, game.state, 1, 'goblin', 2) as any).ok).toBe(false)
    })
    it('can attack after an opponent was dealt damage, and not after only you were', () => {
      const hurt = table()
      hurt.put(1, 'Bloodcrazed Goblin', 'goblin'); ready(hurt, 'goblin')
      hurt.run('Shock', { targetSeatId: 2 })
      advance(hurt, 'beginningOfCombat', 1)
      const attacked: any = declareAttacker(hurt.seats, hurt.state, 1, 'goblin', 2)
      expect(attacked.ok, attacked.error).toBe(true)
      const self = table()
      self.put(1, 'Bloodcrazed Goblin', 'goblin'); ready(self, 'goblin')
      self.run('Shock', { targetSeatId: 1 })
      advance(self, 'beginningOfCombat', 1)
      expect((declareAttacker(self.seats, self.state, 1, 'goblin', 2) as any).ok).toBe(false)
    })
  })

  describe('O16G Cooperation', () => {
    it('gives the enchanted creature banding', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).not.toContain('Banding')
      game.run('Cooperation', { targetCardId: 'bears' })
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Banding')
    })
    it('cannot enchant a land', () => {
      const game = table()
      game.put(1, 'Forest', 'forest')
      expect(game.castRaw(1, 'Cooperation', 'coop', { targetCardId: 'forest' }).ok).toBe(false)
    })
  })

  describe('O16G Jin-Gitaxias, Progress Tyrant', () => {
    it('copies your first artifact, instant or sorcery spell each turn, not the second', () => {
      const game = table()
      game.put(1, 'Jin-Gitaxias, Progress Tyrant', 'jin')
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(16)
      game.run('Shock', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it('counters the first artifact, instant or sorcery spell an opponent casts each turn, not a creature spell', () => {
      const game = table()
      game.put(1, 'Jin-Gitaxias, Progress Tyrant', 'jin')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2; game.state.step = 'precombatMain'
      const creature: any = game.castRaw(2, 'Grizzly Bears', 'their-bears', {})
      expect(creature.ok, creature.error).toBe(true)
      game.trigger(creature.events ?? [])
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('their-bears')
      const shock: any = game.castRaw(2, 'Shock', 'their-shock', { targetSeatId: 1 })
      expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.zone(2, 'graveyardCards')).toContain('their-shock')
    })
  })
})

describe("o16h-one-missing-line", () => {
  // O16H: names with one missing line (round 33, O16).
  const NAMES = ['Vampire Hexmage', 'Grizzly Bears', 'Chandra Nalaar']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('O16H Vampire Hexmage', () => {
    it('sacrifices itself to remove every counter of every kind from the target permanent', () => {
      const game = table()
      game.put(1, 'Vampire Hexmage', 'hexmage'); game.put(2, 'Grizzly Bears', 'bears')
      const bears = game.onBattlefield(2, 'bears')
      bears.plusOneCounters = 2; bears.counters = { charge: 3 }
      game.act('hexmage', { targetCardId: 'bears' })
      expect(game.zone(1, 'graveyardCards')).toContain('hexmage')
      expect(getCounterAmount(bears, '+1/+1')).toBe(0)
      expect(getCounterAmount(bears, 'charge')).toBe(0)
    })
    it('can target a permanent with no counters, and itself cannot be sacrificed twice', () => {
      const game = table()
      game.put(1, 'Vampire Hexmage', 'hexmage'); game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('hexmage', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.activate('hexmage', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("o17a-marshdrinker-giant", () => {
  // O17A: Marshdrinker Giant.
  const NAMES = ['Marshdrinker Giant', 'Island', 'Swamp', 'Forest', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O17A Marshdrinker Giant', () => {
    it('destroys target Island an opponent controls when it enters', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Island', 'isl'); game.put(2, 'Swamp', 'swp'); game.put(2, 'Forest', 'for')
      game.enter('Marshdrinker Giant', 'giant')
      game.drain(['isl'])
      expect(game.zone(2, 'graveyardCards')).toContain('isl')
      expect(game.zone(2, 'battlefieldCards')).toContain('swp')
    })
    it('can destroy a Swamp', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Island', 'isl'); game.put(2, 'Swamp', 'swp')
      game.enter('Marshdrinker Giant', 'giant')
      game.drain(['swp'])
      expect(game.zone(2, 'graveyardCards')).toContain('swp')
    })
    it('cannot target your own Island or a Forest, and has no target if none qualifies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'mine'); game.put(2, 'Forest', 'for')
      game.enter('Marshdrinker Giant', 'giant')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).not.toContain('mine')
      expect(game.zone(2, 'graveyardCards')).not.toContain('for')
    })
  })
})

describe("o17aa-spikeshell-harrier", () => {
  // O17AA: Spikeshell Harrier (the speed op's `reduce`).
  const NAMES = ['Spikeshell Harrier', 'Grizzly Bears', 'Smuggler\'s Copter', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const speeds = (game: any) => game.seats.map((seat: any) => seat.speed ?? 0)

  describe('O17AA Spikeshell Harrier', () => {
    it('returns the creature and reduces the opponent\'s speed when it is greater than every other player\'s', () => {
      const game = familyTable(cards) as any
      game.seats[0].speed = 1; game.seats[1].speed = 3
      game.put(2, 'Grizzly Bears', 'bears')
      game.enter('Spikeshell Harrier', 'harrier')
      game.drain(['bears'])
      expect(game.zone(2, 'handCards')).toContain('bears')
      expect(speeds(game)).toEqual([1, 2])
    })
    it('does not reduce it when another player\'s speed is as high, and never below 1', () => {
      const tied = familyTable(cards) as any
      tied.seats[0].speed = 3; tied.seats[1].speed = 3
      tied.put(2, 'Grizzly Bears', 'bears')
      tied.enter('Spikeshell Harrier', 'harrier')
      tied.drain(['bears'])
      expect(speeds(tied)).toEqual([3, 3])
      const low = familyTable(cards) as any
      low.seats[0].speed = 0; low.seats[1].speed = 1
      low.put(2, "Smuggler's Copter", 'copter')
      low.enter('Spikeshell Harrier', 'harrier')
      low.drain(['copter'])
      expect(low.zone(2, 'handCards')).toContain('copter')
      expect(speeds(low)).toEqual([0, 1])
    })
    it('only targets creatures or Vehicles an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      game.enter('Spikeshell Harrier', 'harrier')
      game.drain()
      expect(game.zone(1, 'handCards')).not.toContain('mine')
    })
  })
})

describe("o17ac-dust-animus", () => {
  // O17AC: Dust Animus.
  const NAMES = ['Dust Animus', 'Plains', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const lands = (game: any, count: number, tapped = 0) => {
    for (let index = 0; index < count; index += 1) {
      game.put(1, 'Plains', `plains-${index}`)
      if (index < tapped) game.find(`plains-${index}`).rotation = 90
    }
  }
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('O17AC Dust Animus', () => {
    it('enters with two +1/+1 counters and a lifelink counter with five untapped lands', () => {
      const game = familyTable(cards) as any
      lands(game, 5)
      game.run('Dust Animus')
      const animus = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Dust Animus')
      expect(animus.plusOneCounters).toBe(2)
      expect(game.view(animus)).toMatchObject({ power: 4, toughness: 5 })
      expect(JSON.stringify(game.view(animus).keywords)).toContain('Lifelink')
    })
    it('enters without them with four untapped lands, or with five lands of which one is tapped', () => {
      const four = familyTable(cards) as any
      lands(four, 4)
      four.run('Dust Animus')
      const plain = four.seats[0].battlefieldCards.find((card: any) => card.name === 'Dust Animus')
      expect(plain.plusOneCounters ?? 0).toBe(0)
      expect(JSON.stringify(four.view(plain).keywords)).not.toContain('Lifelink')
      const tapped = familyTable(cards) as any
      lands(tapped, 5, 1)
      tapped.run('Dust Animus')
      expect((tapped.seats[0].battlefieldCards.find((card: any) => card.name === 'Dust Animus').plusOneCounters ?? 0)).toBe(0)
    })
  })
})

describe("o17ad-escaped-shapeshifter", () => {
  // O17AD: Escaped Shapeshifter.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Escaped Shapeshifter', 'Serra Angel', 'Grizzly Bears', 'White Knight', 'Black Knight', 'Wall of Wood']) })

  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? []).replace(/First [Ss]trike/g, 'First strike')

  describe('O17AD Escaped Shapeshifter', () => {
    it('has only the keywords an opponent\'s creature has', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Escaped Shapeshifter', 'shifter'); game.put(2, 'Serra Angel', 'angel')
      expect(keywords(game, 'shifter')).toContain('Flying')
      expect(keywords(game, 'shifter')).not.toContain('First strike')
      game.put(2, 'White Knight', 'knight')
      expect(keywords(game, 'shifter')).toContain('First strike')
      expect(keywords(game, 'shifter')).toContain('Protection from black')
      expect(keywords(game, 'shifter')).not.toContain('Protection from white')
      game.put(2, 'Black Knight', 'black')
      expect(keywords(game, 'shifter')).toContain('Protection from white')
    })
    it('does not copy keywords from your own creatures, and loses them when the creature leaves', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Escaped Shapeshifter', 'shifter'); game.put(1, 'Serra Angel', 'mine')
      expect(keywords(game, 'shifter')).not.toContain('Flying')
      game.put(2, 'Serra Angel', 'theirs')
      expect(keywords(game, 'shifter')).toContain('Flying')
      game.kill('theirs')
      expect(keywords(game, 'shifter')).not.toContain('Flying')
    })
    it('ignores another creature named Escaped Shapeshifter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Escaped Shapeshifter', 'shifter'); game.put(2, 'Escaped Shapeshifter', 'theirs'); game.put(2, 'Serra Angel', 'angel')
      expect(keywords(game, 'shifter')).toContain('Flying')
      game.kill('angel')
      expect(keywords(game, 'shifter')).not.toContain('Flying')
      expect(keywords(game, 'theirs')).not.toContain('Flying')
    })
  })
})

describe("o17ae-archon-of-the-wild-rose", () => {
  // O17AE: Archon of the Wild Rose (the object filter enchantedByOwnControllerAura).
  const NAMES = ['Archon of the Wild Rose', 'Grizzly Bears', 'Hill Giant', 'Pacifism', 'Arcane Flight']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('O17AE Archon of the Wild Rose', () => {
    it('other creatures you control enchanted by Auras you control are 4/4 fliers (an Aura\'s own bonus applies on top)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Archon of the Wild Rose', 'archon'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'plain')
      game.put(1, 'Arcane Flight', 'aura').attachedToCardId = 'bears'
      expect(game.view(game.find('bears'))).toMatchObject({ power: 5, toughness: 5 })
      expect(keywords(game, 'bears')).toContain('Flying')
      expect(game.view(game.find('plain'))).toMatchObject({ power: 3, toughness: 3 })
      expect(keywords(game, 'plain')).not.toContain('Flying')
    })
    it('not for the Archon itself, for an Aura an opponent controls, or without the Aura', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Archon of the Wild Rose', 'archon'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Pacifism', 'theirs').attachedToCardId = 'bears'
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2, toughness: 2 })
      expect(keywords(game, 'bears')).not.toContain('Flying')
      game.put(1, 'Arcane Flight', 'aura').attachedToCardId = 'archon'
      expect(game.view(game.find('archon'))).toMatchObject({ power: 5, toughness: 5 })
      game.put(2, 'Grizzly Bears', 'theirBears'); game.put(1, 'Pacifism', 'mine').attachedToCardId = 'theirBears'
      expect(game.view(game.find('theirBears'))).toMatchObject({ power: 2, toughness: 2 })
    })
  })
})

describe("o17af-umbra-mystic", () => {
  // O17AF: Umbra Mystic (the static keyword Umbra armor).
  const NAMES = ['Umbra Mystic', 'Grizzly Bears', 'Pacifism', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O17AF Umbra Mystic', () => {
    it('an Aura on a creature you control has umbra armor: destruction removes damage and destroys the Aura instead', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Umbra Mystic', 'mystic'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Pacifism', 'aura').attachedToCardId = 'bears'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.kill('bears')
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.zone(1, 'graveyardCards')).toContain('aura')
    })
    it('works for an opponent\'s Aura on your creature, not for an Aura on an opponent\'s creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Umbra Mystic', 'mystic'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Pacifism', 'theirAura').attachedToCardId = 'bears'
      game.put(1, 'Pacifism', 'myAura').attachedToCardId = 'giant'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.kill('giant')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      game.kill('bears')
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.zone(2, 'graveyardCards')).toContain('theirAura')
    })
    it('without the Mystic the creature dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Pacifism', 'aura').attachedToCardId = 'bears'
      game.kill('bears')
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
  })
})

describe("o17ag-sworn-defender", () => {
  // O17AG: Sworn Defender.
  const NAMES = ['Sworn Defender', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O17AG Sworn Defender', () => {
    it('blocking an attacker: power = its toughness - 1, toughness = 1 + its power', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'angel'); game.put(2, 'Sworn Defender', 'defender')
      game.attack('angel'); game.drain()
      game.runTo('declareBlockers')
      const blocked: any = declareBlocker(game.seats, game.state, 2, 'defender', 'angel')
      expect(blocked.ok, blocked.error).toBe(true)
      game.state.prioritySeatId = 2
      const result = game.activate('defender', { seatId: 2, targetCardId: 'angel' })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      // The attacker (a Hill Giant, 3/3): the Defender becomes 2/4.
      expect(game.view(game.find('defender'))).toMatchObject({ power: 2, toughness: 4 })
    })
    it('blocked by a creature, it works the same way; it cannot target a creature that is not in the block', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sworn Defender', 'defender'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.attack('defender'); game.drain()
      game.runTo('declareBlockers')
      const blocked: any = declareBlocker(game.seats, game.state, 2, 'giant', 'defender')
      expect(blocked.ok, blocked.error).toBe(true)
      expect(game.activate('defender', { targetCardId: 'bears' }).ok).toBe(false)
      const result = game.activate('defender', { targetCardId: 'giant' })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      // Hill Giant is 3/3: the Defender becomes 2/4.
      expect(game.view(game.find('defender'))).toMatchObject({ power: 2, toughness: 4 })
    })
  })
})

describe("o17b-workers", () => {
  // O17B: Tower Worker; Power Plant Worker.
  const NAMES = ['Tower Worker', 'Power Plant Worker', 'Mine Worker', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const colorless = (game: any) => game.seats[0].manaCounters.colorless

  describe('O17B Tower Worker', () => {
    const tapForMana = (game: any) => {
      game.act('tower')
      return colorless(game) - 20 // the table fills each pool to 20 before an activation
    }
    it('adds {C} by itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tower Worker', 'tower')
      expect(tapForMana(game)).toBe(1)
    })
    it('adds {C}{C}{C} with Mine Worker and Power Plant Worker', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tower Worker', 'tower'); game.put(1, 'Mine Worker', 'mine'); game.put(1, 'Power Plant Worker', 'plant')
      expect(tapForMana(game)).toBe(3)
    })
    it('adds only {C} with just one of the two, or when the opponent controls them', () => {
      const one = familyTable(cards) as any
      one.put(1, 'Tower Worker', 'tower'); one.put(1, 'Mine Worker', 'mine')
      expect(tapForMana(one)).toBe(1)
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Tower Worker', 'tower'); theirs.put(2, 'Mine Worker', 'mine'); theirs.put(2, 'Power Plant Worker', 'plant')
      expect(tapForMana(theirs)).toBe(1)
    })
  })

  describe('O17B Power Plant Worker', () => {
    it('{3}: gets +2/+2 until end of turn, once each turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Power Plant Worker', 'plant')
      game.act('plant')
      expect(game.view(game.find('plant'))).toMatchObject({ power: 6, toughness: 6 })
      expect(game.find('plant').plusOneCounters ?? 0).toBe(0)
      expect(game.activate('plant').ok).toBe(false)
    })
    it('puts two +1/+1 counters instead with Mine Worker and Tower Worker', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Power Plant Worker', 'plant'); game.put(1, 'Mine Worker', 'mine'); game.put(1, 'Tower Worker', 'tower')
      game.act('plant')
      expect(game.find('plant').plusOneCounters).toBe(2)
      expect(game.view(game.find('plant'))).toMatchObject({ power: 6, toughness: 6 })
    })
  })
})

describe("o17c-small-ones", () => {
  // O17C: Mister Negative; Dissipation Field; Dwindle; Timely Reinforcements; Smite.
  const NAMES = ['Mister Negative', 'Dissipation Field', 'Dwindle', 'Timely Reinforcements', 'Smite', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O17C Mister Negative', () => {
    it('exchanges life totals and draws cards equal to the life lost', () => {
      const game = familyTable(cards) as any
      game.seats[0].lifeTotal = 20; game.seats[1].lifeTotal = 12
      game.seats[0].mainDeck = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map((id) => ({ ...structuredClone(cards.get('Island')), id }))
      game.enter('Mister Negative', 'neg')
      game.drain([String(2), 'yes'])
      expect(game.seats[0].lifeTotal).toBe(12)
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].handCards).toHaveLength(8)
    })
    it('draws nothing when you gained life by it, and nothing happens if you decline', () => {
      const gained = familyTable(cards) as any
      gained.seats[0].lifeTotal = 5; gained.seats[1].lifeTotal = 20
      gained.enter('Mister Negative', 'neg')
      gained.drain([String(2), 'yes'])
      expect(gained.seats[0].lifeTotal).toBe(20)
      expect(gained.seats[0].handCards).toHaveLength(0)
      const declined = familyTable(cards) as any
      declined.seats[1].lifeTotal = 3
      declined.enter('Mister Negative', 'neg')
      declined.drain([String(2), 'no'])
      expect(declined.seats[0].lifeTotal).toBe(20)
      expect(declined.seats[1].lifeTotal).toBe(3)
    })
  })

  describe('O17C Dissipation Field', () => {
    it('returns a permanent that deals damage to you to its owner\'s hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dissipation Field', 'field'); game.put(2, 'Hill Giant', 'giant')
      game.attackAs(2, 'giant')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.zone(2, 'handCards')).toContain('giant')
    })
    it('does nothing when a spell deals the damage or the damage is dealt to an opponent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dissipation Field', 'field'); game.put(2, 'Hill Giant', 'giant')
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.zone(2, 'handCards')).not.toContain('giant')
      game.put(1, 'Hill Giant', 'mine')
      game.attack('mine')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.zone(1, 'handCards')).not.toContain('mine')
    })
  })

  describe('O17C Dwindle', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'wall')
      game.put(2, 'Dwindle', 'dwindle').attachedToCardId = 'bears'
      game.attack('giant')
      game.drain()
      game.runTo('declareBlockers')
      return game
    }
    const blockWith = (game: any, blocker: string) => {
      const result: any = declareBlocker(game.seats, game.state, 2, blocker, 'giant')
      expect(result.ok, result.error).toBe(true)
      game.pass(1)
      game.pass(2)
      game.drain()
    }
    it('gets -6/-0 and destroys the enchanted creature when it blocks', () => {
      const game = setup()
      expect(game.view(game.find('bears'))).toMatchObject({ power: -4, toughness: 2 })
      blockWith(game, 'bears')
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })
    it('does not destroy another blocker', () => {
      const game = setup()
      blockWith(game, 'wall')
      expect(game.zone(2, 'graveyardCards')).not.toContain('bears')
      expect(game.zone(2, 'battlefieldCards')).toContain('wall')
    })
  })

  describe('O17C Timely Reinforcements', () => {
    it('gains 6 life when you have less life than an opponent and makes three Soldiers when you control fewer creatures', () => {
      const game = familyTable(cards) as any
      game.seats[0].lifeTotal = 10
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Timely Reinforcements')
      expect(game.seats[0].lifeTotal).toBe(16)
      expect(game.tokens(1, 'Soldier')).toHaveLength(3)
    })
    it('does neither when you are not behind', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Timely Reinforcements')
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.tokens(1, 'Soldier')).toHaveLength(0)
    })
    it('can do just one of them', () => {
      const game = familyTable(cards) as any
      game.seats[1].lifeTotal = 25
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Timely Reinforcements')
      expect(game.seats[0].lifeTotal).toBe(26)
      expect(game.tokens(1, 'Soldier')).toHaveLength(0)
    })
  })

  describe('O17C Smite', () => {
    it('destroys a blocked creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.attack('giant')
      game.drain()
      game.runTo('declareBlockers')
      const result: any = declareBlocker(game.seats, game.state, 2, 'bears', 'giant')
      expect(result.ok, result.error).toBe(true)
      game.run('Smite', { targetCardId: 'giant' })
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
    })
    it('cannot target an unblocked creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.attack('giant')
      game.drain()
      game.runTo('declareBlockers')
      expect(game.cast('Smite', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.cast('Smite', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("o17d-canoptek-tomb-sentinel", () => {
  // O17D: Canoptek Tomb Sentinel (the entry-origin filter `from: 'graveyard'`).
  const NAMES = ['Canoptek Tomb Sentinel', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O17D Canoptek Tomb Sentinel', () => {
    it('unearthed from your graveyard it exiles up to one target nonland permanent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Canoptek Tomb Sentinel', 'tomb', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Island', 'isl')
      game.seats[0].graveyardCards[0].keywordCosts = { Unearth: { generic: 7 } }
      game.mana()
      const unearth: any = (activateKeywordAbility as any)(game.seats, game.state, 1, 'tomb', 'unearth')
      expect(unearth.ok, unearth.error).toBe(true)
      game.trigger(unearth.events ?? [])
      game.drain(['bears'])
      expect(game.zone(1, 'battlefieldCards')).toContain('tomb')
      expect(game.zone(2, 'exileCards')).toContain('bears')
      expect(game.zone(2, 'battlefieldCards')).toContain('isl')
    })
    it('also triggers when it enters from an opponent\'s graveyard', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.enter('Canoptek Tomb Sentinel', 'tomb', 1, { enteredFromZone: 'graveyard', enteredFromSeatId: 2 })
      game.drain(['bears'])
      expect(game.zone(2, 'exileCards')).toContain('bears')
    })
    it('does not trigger when it enters from the hand or is cast', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.enter('Canoptek Tomb Sentinel', 'tomb', 1, { enteredFromZone: 'hand', enteredFromSeatId: 1 })
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })
    it('has vigilance', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Canoptek Tomb Sentinel', 'tomb')
      expect(JSON.stringify(game.view(game.find('tomb')).keywords ?? [])).toContain('Vigilance')
    })
  })
})

describe("o17e-venerated-teacher", () => {
  // O17E: Venerated Teacher.
  const NAMES = ['Venerated Teacher', 'Student of Warfare', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O17E Venerated Teacher', () => {
    it('puts two level counters on each creature you control with level up, and no others', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Student of Warfare', 'student'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Student of Warfare', 'theirs')
      game.enter('Venerated Teacher', 'teacher')
      game.drain()
      expect(game.find('student').levelCounters ?? game.find('student').counters?.level).toBe(2)
      expect(game.find('bears').levelCounters ?? game.find('bears').counters?.level ?? 0).toBe(0)
      expect(game.find('theirs').levelCounters ?? game.find('theirs').counters?.level ?? 0).toBe(0)
      expect(game.find('teacher').levelCounters ?? game.find('teacher').counters?.level ?? 0).toBe(0)
    })
  })
})

describe("o17f-zenith-chronicler", () => {
  // O17F: Zenith Chronicler.
  const NAMES = ['Zenith Chronicler', 'Lightning Helix', 'Lightning Bolt', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const library = (game: any) => { for (const seat of game.seats) seat.mainDeck = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...structuredClone(cards.get('Island')), id: `${id}${seat.id}` })) }
  const hand = (game: any, seatId: number) => game.seats[seatId - 1].handCards.length

  describe('O17F Zenith Chronicler', () => {
    it('each other player draws when a player casts their first multicolored spell each turn', () => {
      const game = familyTable(cards) as any
      library(game)
      game.put(1, 'Zenith Chronicler', 'chronicler')
      game.run('Lightning Helix', { targetSeatId: 2 })
      expect(hand(game, 1)).toBe(0)
      expect(hand(game, 2)).toBe(1)
    })
    it('works for an opponent casting too, drawing for the other players', () => {
      const game = familyTable(cards) as any
      library(game)
      game.put(1, 'Zenith Chronicler', 'chronicler')
      const helix = game.cast('Lightning Helix', { targetSeatId: 1 }, {}, 2)
      expect(helix.ok, helix.error).toBe(true)
      game.trigger(helix.events ?? [])
      game.drain()
      expect(hand(game, 1)).toBe(1)
      expect(hand(game, 2)).toBe(0)
    })
    it('does not draw for the second multicolored spell, a monocolored spell, or when it is not on the battlefield', () => {
      const game = familyTable(cards) as any
      library(game)
      game.put(1, 'Zenith Chronicler', 'chronicler')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(hand(game, 2)).toBe(0)
      game.run('Lightning Helix', { targetSeatId: 2 })
      expect(hand(game, 2)).toBe(1)
      game.run('Lightning Helix', { targetSeatId: 2 })
      expect(hand(game, 2)).toBe(1)
      const bare = familyTable(cards) as any
      library(bare)
      bare.run('Lightning Helix', { targetSeatId: 2 })
      expect(hand(bare, 2)).toBe(0)
    })
  })
})

describe("o17g-whipkeeper", () => {
  // O17G: Whipkeeper (the quantity damageMarkedOnSource).
  const NAMES = ['Whipkeeper', 'Hill Giant', 'Grizzly Bears', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O17G Whipkeeper', () => {
    it('deals damage equal to the damage already dealt to it this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Whipkeeper', 'whip'); game.put(2, 'Hill Giant', 'giant')
      game.find('whip').plusOneCounters = 3 // a 1/1 would not survive the marked damage
      game.find('whip').damageMarked = 2
      game.act('whip', { targetCardId: 'giant' })
      expect(game.find('giant').damageMarked).toBe(2)
      expect(game.find('whip').rotation).toBe(90)
    })
    it('deals no damage when it has none marked', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Whipkeeper', 'whip'); game.put(2, 'Grizzly Bears', 'bears')
      game.act('whip', { targetCardId: 'bears' })
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
      expect(game.find('bears').damageMarked ?? 0).toBe(0)
    })
    it('after a Lightning Bolt (it survives with counters) it deals the damage it took', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Whipkeeper', 'whip'); game.put(2, 'Grizzly Bears', 'bears')
      game.find('whip').plusOneCounters = 3
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'whip' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      game.drain()
      expect(game.find('whip').damageMarked).toBe(3)
      game.act('whip', { targetCardId: 'bears' })
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })
    it('cannot be activated while tapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Whipkeeper', 'whip'); game.put(2, 'Grizzly Bears', 'bears')
      game.find('whip').rotation = 90
      expect(game.activate('whip', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("o17h-case-the-joint", () => {
  // O17H: Case the Joint.
  const NAMES = ['Case the Joint', 'Island', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O17H Case the Joint', () => {
    it('draws two cards, then looks at the top card of each player\'s library without moving any', () => {
      const game = familyTable(cards) as any
      for (const seat of game.seats) seat.mainDeck = ['Grizzly Bears', 'Hill Giant', 'Island', 'Island', 'Island'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `${name}-${seat.id}-${index}` }))
      const result = game.cast('Case the Joint')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        if (game.state.pendingKeywordChoice) game.drain(); else game.resolve()
      }
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[0].mainDeck).toHaveLength(3)
      expect(game.seats[1].mainDeck).toHaveLength(5)
      expect(game.zone(2, 'handCards')).toHaveLength(0)
    })
  })
})

describe("o17i-showstopping-surprise", () => {
  // O17I: Showstopping Surprise.
  const NAMES = ['Showstopping Surprise', 'Hill Giant', 'Grizzly Bears', 'Wall of Wood', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O17I Showstopping Surprise', () => {
    it('the chosen creature deals damage equal to its power to each other creature, yours too, and not to itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Wall of Wood', 'wall')
      game.run('Showstopping Surprise', { targetCardId: 'angel' })
      expect(game.find('angel').damageMarked ?? 0).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'wall']))
    })
    it('turns a face-down creature face up first and uses its real power', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      Object.assign(game.find('angel'), { isFlipped: true, isMorphedFaceDown: true })
      expect(game.view(game.find('angel')).power).toBe(2)
      game.run('Showstopping Surprise', { targetCardId: 'angel' })
      expect(game.find('angel').isFlipped).toBe(false)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('cannot target a creature you do not control', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Showstopping Surprise', { targetCardId: 'giant' }).ok).toBe(false)
    })
  })
})

describe("o17j-ellie-and-alan", () => {
  // O17J: Ellie and Alan, Paleontologists.
  const NAMES = ['Ellie and Alan, Paleontologists', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const stock = (game: any) => {
    game.seats[0].mainDeck = ['Island', 'Hill Giant', 'Grizzly Bears', 'Island'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
  }

  describe('O17J Ellie and Alan, Paleontologists', () => {
    it('exiles a creature card from your graveyard and discovers X, X its mana value', () => {
      const game = familyTable(cards) as any
      stock(game)
      game.put(1, 'Ellie and Alan, Paleontologists', 'ellie'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.act('ellie', { costPayments: [{ cardIds: ['bears'] }] })
      expect(game.zone(1, 'exileCards')).toContain('bears')
      // Discover 2 skips the lands and the 3-mana-value creature: Grizzly Bears waits in the discover choice; the rest go to the bottom.
      expect(game.seats[0].pendingDiscover).toMatchObject({ manaValue: 2, card: { id: 'lib-2' } })
      expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['lib-0', 'lib-1', 'lib-3']))
      expect(game.zone(1, 'mainDeck')).not.toContain('lib-2')
      expect(resolveDiscover(game.seats[0], 'hand')).toMatchObject({ ok: true })
      expect(game.zone(1, 'handCards')).toContain('lib-2')
      expect(game.find('ellie').rotation).toBe(90)
    })
    it('needs a creature card in your graveyard and cannot be activated at instant speed', () => {
      const game = familyTable(cards) as any
      stock(game)
      game.put(1, 'Ellie and Alan, Paleontologists', 'ellie')
      expect(game.activate('ellie').ok).toBe(false)
      game.put(1, 'Island', 'land', 'graveyardCards')
      expect(game.activate('ellie').ok).toBe(false)
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.state.step = 'combatDamage'
      expect(game.activate('ellie').ok).toBe(false)
    })
  })
})

describe("o17k-balan-wandering-knight", () => {
  // O17K: Balan, Wandering Knight.
  const NAMES = ['Balan, Wandering Knight', 'Bonesplitter', 'Short Sword', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('O17K Balan, Wandering Knight', () => {
    it('attaches all Equipment you control to it, and has double strike with two or more attached', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Balan, Wandering Knight', 'balan'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Bonesplitter', 'saw'); game.put(1, 'Short Sword', 'sword')
      game.find('saw').attachedToCardId = 'bears'
      expect(keywords(game, 'balan')).not.toContain('Double Strike')
      game.act('balan')
      expect(game.find('saw').attachedToCardId).toBe('balan')
      expect(game.find('sword').attachedToCardId).toBe('balan')
      expect(keywords(game, 'balan')).toContain('Double Strike')
      expect(keywords(game, 'balan')).toContain('First strike')
    })
    it('does not have double strike with only one Equipment attached, and leaves opponents\' Equipment alone', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Balan, Wandering Knight', 'balan'); game.put(1, 'Bonesplitter', 'saw'); game.put(2, 'Short Sword', 'theirs')
      game.act('balan')
      expect(game.find('saw').attachedToCardId).toBe('balan')
      expect(game.find('theirs').attachedToCardId).toBeUndefined()
      expect(keywords(game, 'balan')).not.toContain('Double Strike')
    })
  })
})

describe("o17l-tainted-specter", () => {
  // O17L: Tainted Specter.
  const NAMES = ['Tainted Specter', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O17L Tainted Specter', () => {
    it('the player puts a card from their hand on top of their library: nothing else happens', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tainted Specter', 'specter'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'h1', 'handCards')
      game.act('specter', { targetSeatId: 2 }, [['h1']])
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).toContain('h1')
      expect(game.zone(2, 'handCards')).toHaveLength(0)
      expect(game.zone(2, 'graveyardCards')).toHaveLength(0)
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20])
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })
    it('the player discards instead: 1 damage to each creature and each player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tainted Specter', 'specter'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'h1', 'handCards')
      game.act('specter', { targetSeatId: 2 }, [[]])
      expect(game.zone(2, 'graveyardCards')).toContain('h1')
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([19, 19])
      expect(game.find('angel').damageMarked).toBe(1)
      expect(game.find('bears').damageMarked).toBe(1)
      expect(game.find('specter').damageMarked).toBe(1)
    })
    it('with no cards in hand nothing is discarded and nothing is dealt', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tainted Specter', 'specter'); game.put(2, 'Grizzly Bears', 'bears')
      game.act('specter', { targetSeatId: 2 })
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20])
    })
    it('only as a sorcery', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tainted Specter', 'specter')
      game.state.step = 'declareBlockers'
      expect(game.activate('specter', { targetSeatId: 2 }).ok).toBe(false)
    })
  })
})

describe("o17n-power-up-cards", () => {
  // O17N: Viv Vision, Teen Synthezoid; Donald Blake, Guise of Thor.
  const NAMES = ['Viv Vision, Teen Synthezoid', 'Donald Blake, Guise of Thor', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pool = (game: any, mana: Record<string, number>) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = mana[key] ?? 0 }
  const powerUp = (game: any, id: string) => {
    game.state.prioritySeatId = 1
    const result = activateKeywordAbility(game.seats, game.state, 1, id, 'powerUp') as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])
  const library = (game: any) => { game.seats[0].mainDeck = ['a', 'b', 'c'].map((id) => ({ ...structuredClone(cards.get('Island')), id, ownerSeatId: 1 })) }

  describe('O17N Viv Vision, Teen Synthezoid', () => {
    it('draws a card when it attacks with power 4 or greater, not with less', () => {
      const small = familyTable(cards) as any
      library(small)
      small.put(1, 'Viv Vision, Teen Synthezoid', 'viv')
      small.attack('viv'); small.drain()
      expect(small.zone(1, 'handCards')).toHaveLength(0)
      const big = familyTable(cards) as any
      library(big)
      big.put(1, 'Viv Vision, Teen Synthezoid', 'viv')
      big.find('viv').plusOneCounters = 2
      big.attack('viv'); big.drain()
      expect(big.zone(1, 'handCards')).toHaveLength(1)
    })
    it('checks her power as the trigger resolves, not as she attacks (RV33)', () => {
      const game = familyTable(cards) as any
      library(game)
      game.put(1, 'Viv Vision, Teen Synthezoid', 'viv')
      game.attack('viv')
      expect(game.stacked('viv')).toBe(1)
      game.find('viv').plusOneCounters = 2
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(1)
    })
    it('power-up {7}: two +1/+1 counters, only once', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Viv Vision, Teen Synthezoid', 'viv')
      game.find('viv').enteredTurnNumber = 0
      pool(game, { colorless: 7 })
      expect(powerUp(game, 'viv').ok).toBe(true)
      expect(game.find('viv').plusOneCounters).toBe(2)
      expect(game.view(game.find('viv'))).toMatchObject({ power: 4, toughness: 4 })
      pool(game, { colorless: 7 })
      expect(powerUp(game, 'viv').ok).toBe(false)
    })
    it('cannot power up without the mana', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Viv Vision, Teen Synthezoid', 'viv')
      pool(game, { colorless: 6 })
      expect(powerUp(game, 'viv').ok).toBe(false)
    })
  })

  describe('O17N Donald Blake, Guise of Thor', () => {
    it('power-up: two +1/+1 counters, a flying counter, and he becomes a God Warrior Hero', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Donald Blake, Guise of Thor', 'donald')
      pool(game, { white: 2, colorless: 4 })
      expect(powerUp(game, 'donald').ok).toBe(true)
      const donald = game.find('donald')
      expect(donald.plusOneCounters).toBe(2)
      expect(game.view(donald)).toMatchObject({ power: 3, toughness: 5 })
      expect(keywords(game, 'donald')).toContain('Flying')
      expect(keywords(game, 'donald')).toContain('Lifelink')
      const typeLine = game.view(donald).typeLine ?? game.view(donald).type_line
      expect(typeLine).toMatch(/God Warrior Hero|God.*Warrior.*Hero/)
      expect(typeLine).not.toMatch(/Human|Doctor/)
    })
  })
})

describe("o17o-thanos-the-mad-titan", () => {
  // O17O: Thanos, the Mad Titan (the object filter manaValueParity).
  const NAMES = ['Thanos, the Mad Titan', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Memnite', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Thanos, the Mad Titan', 'thanos'); game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Memnite', 'memnite'); game.put(2, 'Island', 'island')
    for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = 1
    game.state.prioritySeatId = 1
    return game
  }
  const powerUp = (game: any, answers: string[]) => {
    const result = activateKeywordAbility(game.seats, game.state, 1, 'thanos', 'powerUp') as any
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain(answers)
  }

  describe('O17O Thanos, the Mad Titan', () => {
    it('odd: puts two +1/+1 counters on Thanos and destroys each other creature with an odd mana value', () => {
      const game = setup()
      powerUp(game, ['odd'])
      expect(game.find('thanos').plusOneCounters).toBe(2)
      // Serra Angel (5) is odd; Hill Giant (4), Grizzly Bears (2), Memnite (0) are even; the Island isn't a creature.
      expect(game.zone(2, 'graveyardCards')).toEqual(['angel'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['giant', 'memnite', 'island']))
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.zone(1, 'battlefieldCards')).toContain('thanos')
    })
    it('even: destroys the creatures with an even mana value (zero included), and not Thanos itself (it is another-creature only)', () => {
      const game = setup()
      powerUp(game, ['even'])
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'memnite']))
      expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['angel', 'island']))
      expect(game.zone(1, 'battlefieldCards')).toContain('thanos')
    })
  })
})

describe("o17p-shades-breath", () => {
  // O17P: Shade's Breath.
  const NAMES = ["Shade's Breath", 'Grizzly Bears', 'Serra Angel', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("O17P Shade's Breath", () => {
    it('each creature you control becomes a black Shade and gains the pump ability until end of turn; opponents\' creatures do not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      game.run("Shade's Breath")
      const bears = game.view(game.find('bears'))
      expect(bears.colors).toEqual(['B'])
      expect(bears.typeLine).toMatch(/Shade/)
      expect(bears.typeLine).not.toMatch(/Bear/)
      expect(game.view(game.find('angel')).colors).toEqual(['B'])
      expect(game.view(game.find('giant')).colors).toEqual(['R'])
      game.act('bears')
      expect(game.view(game.find('bears'))).toMatchObject({ power: 3, toughness: 3 })
      game.act('bears')
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.activate('giant', { seatId: 2 }).ok).toBe(false)
    })
    it('ends with the turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run("Shade's Breath")
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.view(game.find('bears')).colors).toEqual(['G'])
      expect(game.view(game.find('bears')).typeLine).toMatch(/Bear/)
    })
  })
})

describe("o17q-induced-amnesia", () => {
  // O17Q: Induced Amnesia.
  const NAMES = ['Induced Amnesia', 'Grizzly Bears', 'Hill Giant', 'Island', 'Naturalize']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const stock = (game: any) => { for (const seat of game.seats) seat.mainDeck = ['n1', 'n2', 'n3', 'n4', 'n5'].map((id) => ({ ...structuredClone(cards.get('Island')), id: `${id}-${seat.id}`, ownerSeatId: seat.id })) }

  describe('O17Q Induced Amnesia', () => {
    it('the target player exiles their hand face down, draws that many cards, and gets the exiled cards back when it goes to a graveyard', () => {
      const game = familyTable(cards) as any
      stock(game)
      game.put(2, 'Grizzly Bears', 'h1', 'handCards'); game.put(2, 'Hill Giant', 'h2', 'handCards')
      game.enter('Induced Amnesia', 'amnesia')
      game.drain([String(2)])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.zone(2, 'handCards')).toHaveLength(2)
      expect(game.zone(2, 'handCards')).not.toContain('h1')
      // The enchantment is destroyed: the exiled cards return to their owner's hand.
      const naturalize = game.cast('Naturalize', { targetCardId: 'amnesia' }, {}, 2)
      expect(naturalize.ok, naturalize.error).toBe(true)
      game.trigger(naturalize.events ?? [])
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('amnesia')
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.zone(2, 'exileCards')).not.toContain('h1')
    })
    it('with no cards in hand the target player draws none', () => {
      const game = familyTable(cards) as any
      stock(game)
      game.enter('Induced Amnesia', 'amnesia')
      game.drain([String(2)])
      expect(game.zone(2, 'handCards')).toHaveLength(0)
    })
  })
})

describe("o17r-caravan-vigil", () => {
  // O17R: Caravan Vigil.
  const NAMES = ['Caravan Vigil', 'Forest', 'Island', 'Grizzly Bears', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const stock = (game: any) => {
    game.seats[0].mainDeck = ['Island', 'Forest', 'Grizzly Bears'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
  }

  describe('O17R Caravan Vigil', () => {
    it('puts a basic land card from the library into your hand', () => {
      const game = familyTable(cards) as any
      stock(game)
      game.run('Caravan Vigil', {}, {}, ['lib-1'])
      expect(game.zone(1, 'handCards')).toContain('lib-1')
      expect(game.zone(1, 'battlefieldCards')).toHaveLength(0)
    })
    it('without morbid it is not asked about the battlefield', () => {
      const game = familyTable(cards) as any
      stock(game)
      game.run('Caravan Vigil', {}, {}, ['lib-0'])
      expect(game.zone(1, 'handCards')).toContain('lib-0')
    })
    it('with a creature died this turn you may put the land onto the battlefield instead', () => {
      const game = familyTable(cards) as any
      stock(game)
      game.put(2, 'Grizzly Bears', 'bears')
      game.kill('bears')
      game.run('Caravan Vigil', {}, {}, ['battlefield', 'lib-1'])
      expect(game.zone(1, 'battlefieldCards')).toContain('lib-1')
      expect(game.zone(1, 'handCards')).not.toContain('lib-1')
    })
    it('with morbid you may still choose your hand', () => {
      const game = familyTable(cards) as any
      stock(game)
      game.put(2, 'Grizzly Bears', 'bears')
      game.kill('bears')
      game.run('Caravan Vigil', {}, {}, ['hand', 'lib-0'])
      expect(game.zone(1, 'handCards')).toContain('lib-0')
    })
  })
})

describe("o17s-backgrounds", () => {
  // O17S: Cloakwood Hermit; Haunted One (Backgrounds: commander creatures you own have the granted trigger).
  const NAMES = ['Cloakwood Hermit', 'Haunted One', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const withCommander = (background: string) => {
    const game = familyTable(cards) as any
    game.put(1, background, 'background')
    game.put(1, 'Grizzly Bears', 'commander')
    game.seats[0].commanderCard = { id: 'commander' }
    return game
  }
  const endStep = (game: any) => { game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain() }

  describe('O17S Cloakwood Hermit', () => {
    it('at your end step, if a creature card was put into your graveyard this turn, two tapped 1/1 Squirrels', () => {
      const game = withCommander('Cloakwood Hermit')
      game.put(1, 'Hill Giant', 'dead')
      game.kill('dead')
      endStep(game)
      const squirrels = game.tokens(1, 'Squirrel')
      expect(squirrels).toHaveLength(2)
      expect(squirrels.every((token: any) => token.rotation === 90)).toBe(true)
    })
    it('does nothing when no creature card was put into your graveyard, or for a creature that isn\'t your commander', () => {
      const quiet = withCommander('Cloakwood Hermit')
      endStep(quiet)
      expect(quiet.tokens(1, 'Squirrel')).toHaveLength(0)
      const other = familyTable(cards) as any
      other.put(1, 'Cloakwood Hermit', 'background'); other.put(1, 'Grizzly Bears', 'notCommander'); other.put(1, 'Hill Giant', 'dead')
      other.kill('dead')
      endStep(other)
      expect(other.tokens(1, 'Squirrel')).toHaveLength(0)
    })
    it('counts a creature card that left your graveyard again before the end step (the 27,000 step)', () => {
      const game = withCommander('Cloakwood Hermit')
      game.put(1, 'Hill Giant', 'dead')
      game.kill('dead')
      const [gone] = game.seats[0].graveyardCards.splice(game.seats[0].graveyardCards.findIndex((card: any) => card.id === 'dead'), 1)
      game.seats[0].exileCards.push(gone)
      endStep(game)
      expect(game.tokens(1, 'Squirrel')).toHaveLength(2)
    })
    it('a creature card going to an opponent\'s graveyard does not count', () => {
      const game = withCommander('Cloakwood Hermit')
      game.put(2, 'Hill Giant', 'theirs')
      game.kill('theirs')
      endStep(game)
      expect(game.tokens(1, 'Squirrel')).toHaveLength(0)
    })
  })

  describe('O17S Haunted One', () => {
    it('when the commander becomes tapped, it and creatures you control sharing a creature type get +2/+0 and undying', () => {
      const game = withCommander('Haunted One')
      game.put(1, 'Grizzly Bears', 'sameType'); game.put(1, 'Hill Giant', 'otherType'); game.put(2, 'Grizzly Bears', 'theirs')
      game.attack('commander')
      game.drain()
      expect(game.view(game.find('commander'))).toMatchObject({ power: 4, toughness: 2 })
      expect(JSON.stringify(game.view(game.find('commander')).keywords)).toContain('Undying')
      expect(game.view(game.find('sameType'))).toMatchObject({ power: 4 })
      expect(JSON.stringify(game.view(game.find('sameType')).keywords)).toContain('Undying')
      expect(game.view(game.find('otherType')).power).toBe(3)
      expect(game.view(game.find('theirs')).power).toBe(2)
    })
    it('does not trigger for a creature that isn\'t your commander', () => {
      const game = withCommander('Haunted One')
      game.put(1, 'Grizzly Bears', 'plain')
      game.attack('plain')
      game.drain()
      expect(game.view(game.find('commander')).power).toBe(2)
      expect(game.view(game.find('plain')).power).toBe(2)
    })
  })
})

describe("o17t-cultist-of-the-absolute", () => {
  // O17T: Cultist of the Absolute.
  const NAMES = ['Cultist of the Absolute', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Cultist of the Absolute', 'cultist'); game.put(1, 'Grizzly Bears', 'commander'); game.put(1, 'Hill Giant', 'other')
    game.seats[0].commanderCard = { id: 'commander' }
    return game
  }
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('O17T Cultist of the Absolute', () => {
    it('commander creatures you own get +3/+3 and flying and deathtouch; other creatures do not', () => {
      const game = setup()
      expect(game.view(game.find('commander'))).toMatchObject({ power: 5, toughness: 5 })
      expect(keywords(game, 'commander')).toContain('Flying')
      expect(keywords(game, 'commander')).toContain('Deathtouch')
      expect(game.view(game.find('other')).power).toBe(3)
      expect(keywords(game, 'other')).not.toContain('Flying')
    })
    it('gives the commander the upkeep sacrifice: you sacrifice a creature of your choice', () => {
      const game = setup()
      game.trigger([{ type: 'upkeep-begins', seatId: 1, cardId: 'commander' }])
      game.drain(['other'])
      expect(game.zone(1, 'graveyardCards')).toContain('other')
      expect(game.zone(1, 'battlefieldCards')).toContain('commander')
    })
    it('gives the commander "Ward—Pay 3 life": an opponent\'s spell targeting it is countered unless they pay', () => {
      const game = setup()
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'commander' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? [])
      game.drain(['decline'])
      expect(game.find('commander').damageMarked ?? 0).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('the same spell resolves when the opponent pays 3 life', () => {
      const game = setup()
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'commander' }, {}, 2)
      game.trigger(bolt.events ?? [])
      game.drain(['pay'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.find('commander').damageMarked).toBe(3)
    })
  })
})

describe("o17v-martyr-of-sands", () => {
  // O17V: Martyr of Sands.
  const NAMES = ['Martyr of Sands', 'Savannah Lions', 'Serra Angel', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O17V Martyr of Sands', () => {
    it('reveals X white cards from your hand and sacrifices itself to gain three times X life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Martyr of Sands', 'martyr')
      game.put(1, 'Savannah Lions', 'lions', 'handCards'); game.put(1, 'Serra Angel', 'angel', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.find('martyr').enteredTurnNumber = 0
      const result = game.activate('martyr', { xValue: 2, costPayments: [{ cardIds: ['lions', 'angel'] }] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain('martyr')
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['lions', 'angel']))
      expect(game.seats[0].lifeTotal).toBe(26)
    })
    it('cannot reveal a card that is not white or fewer than X cards', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Martyr of Sands', 'martyr')
      game.put(1, 'Savannah Lions', 'lions', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.find('martyr').enteredTurnNumber = 0
      expect(game.activate('martyr', { xValue: 2, costPayments: [{ cardIds: ['lions', 'bears'] }] }).ok).toBe(false)
      expect(game.activate('martyr', { xValue: 2, costPayments: [{ cardIds: ['lions'] }] }).ok).toBe(false)
      expect(game.zone(1, 'battlefieldCards')).toContain('martyr')
    })
  })
})

describe("o17w-warden-of-the-grove", () => {
  // O17W: Warden of the Grove.
  const NAMES = ['Warden of the Grove', 'Grizzly Bears', 'Hill Giant', 'Island', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const endStep = (game: any) => { game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain() }

  describe('O17W Warden of the Grove', () => {
    it('at your end step puts a +1/+1 counter on itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Warden of the Grove', 'warden')
      endStep(game)
      expect(game.find('warden').plusOneCounters).toBe(1)
    })
    it('another nontoken creature entering endures X, X the counters on the Warden: counters on it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Warden of the Grove', 'warden'); game.find('warden').plusOneCounters = 2
      game.enter('Grizzly Bears', 'bears')
      game.drain(['counters'])
      expect(game.find('bears').plusOneCounters).toBe(2)
      expect(game.tokens(1, 'Spirit')).toHaveLength(0)
    })
    it('or an X/X white Spirit token', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Warden of the Grove', 'warden'); game.find('warden').plusOneCounters = 3
      game.enter('Grizzly Bears', 'bears')
      game.drain(['spirit'])
      const spirits = game.tokens(1, 'Spirit')
      expect(spirits).toHaveLength(1)
      expect(game.view(spirits[0])).toMatchObject({ power: 3, toughness: 3 })
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
    })
    it('does nothing with no counters, for a token, for the opponent\'s creature, or for the Warden itself', () => {
      const none = familyTable(cards) as any
      none.put(1, 'Warden of the Grove', 'warden')
      none.enter('Grizzly Bears', 'bears')
      none.drain()
      expect(none.find('bears').plusOneCounters ?? 0).toBe(0)
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Warden of the Grove', 'warden'); theirs.find('warden').plusOneCounters = 2
      theirs.enter('Hill Giant', 'giant', 2)
      theirs.drain()
      expect(theirs.find('giant').plusOneCounters ?? 0).toBe(0)
      const itself = familyTable(cards) as any
      itself.enter('Warden of the Grove', 'warden')
      itself.drain()
      expect(itself.find('warden').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("o17x-rumbling-ruin", () => {
  // O17X: Rumbling Ruin.
  const NAMES = ['Rumbling Ruin', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('O17X Rumbling Ruin', () => {
    it('counts +1/+1 counters on creatures you control; opponents\' creatures with power at most that number can\'t block', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.find('mine').plusOneCounters = 3
      game.put(2, 'Grizzly Bears', 'small'); game.put(2, 'Hill Giant', 'medium'); game.put(2, 'Serra Angel', 'big')
      game.put(2, 'Grizzly Bears', 'counted'); game.find('counted').plusOneCounters = 5 // its counters aren't yours
      game.enter('Rumbling Ruin', 'ruin')
      game.drain()
      expect(keywords(game, 'small')).toContain("Can't block")
      expect(keywords(game, 'medium')).toContain("Can't block") // power 3 <= 3
      expect(keywords(game, 'big')).not.toContain("Can't block") // power 4 > 3
      expect(keywords(game, 'counted')).not.toContain("Can't block") // power 7
      expect(keywords(game, 'mine')).not.toContain("Can't block")
    })
    it('with no counters, creatures with power 0 or less can\'t block, none of these', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'small')
      game.enter('Rumbling Ruin', 'ruin')
      game.drain()
      expect(keywords(game, 'small')).not.toContain("Can't block")
    })
  })
})

describe("o17y-razorlash-transmogrant", () => {
  // O17Y: Razorlash Transmogrant.
  const NAMES = ['Razorlash Transmogrant', 'Island', 'Command Tower', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pool = (game: any, mana: Record<string, number>) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = mana[key] ?? 0 }

  describe('O17Y Razorlash Transmogrant', () => {
    const setup = (nonbasics: number) => {
      const game = familyTable(cards) as any
      game.put(1, 'Razorlash Transmogrant', 'razor', 'graveyardCards')
      for (let index = 0; index < nonbasics; index += 1) game.put(2, 'Command Tower', `tower-${index}`)
      game.put(2, 'Island', 'basic')
      return game
    }
    const activateFromGraveyard = (game: any, mana: Record<string, number>) => {
      pool(game, mana)
      return activateLandAbility(game.seats, game.state, 1, 'razor', 0) as any
    }
    it('returns to the battlefield with a +1/+1 counter for {4}{B}{B}', () => {
      const game = setup(0)
      const result = activateFromGraveyard(game, { black: 2, colorless: 4 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('razor')
      expect(game.find('razor').plusOneCounters).toBe(1)
      expect(game.view(game.find('razor'))).toMatchObject({ power: 4, toughness: 2 })
    })
    it('costs {4} less when an opponent controls four or more nonbasic lands, not with three', () => {
      const cheap = setup(4)
      const paid = activateFromGraveyard(cheap, { black: 2 })
      expect(paid.ok, paid.error).toBe(true)
      const three = setup(3)
      expect(activateFromGraveyard(three, { black: 2 }).ok).toBe(false)
    })
    it('needs one opponent with four nonbasic lands, not two opponents with two each (RV33)', () => {
      const game = setup(2)
      const third = structuredClone(game.seats[1])
      third.battlefieldCards = third.battlefieldCards.map((permanent: any) => ({ ...permanent, id: `${permanent.id}-3` }))
      game.seats.push({ ...third, id: 3, resumeToken: 'seat-3', mainDeck: [] })
      expect(activateFromGraveyard(game, { black: 2 }).ok).toBe(false)
    })
    it('cannot be activated without the mana, and it cannot block', () => {
      const game = setup(0)
      expect(activateFromGraveyard(game, { black: 2, colorless: 3 }).ok).toBe(false)
      const blocker = familyTable(cards) as any
      blocker.put(1, 'Razorlash Transmogrant', 'razor')
      expect(JSON.stringify(blocker.view(blocker.find('razor')).keywords)).toContain("Can't block")
    })
  })
})

describe("o17z-chandras-phoenix", () => {
  // O17Z: Chandra's Phoenix.
  const NAMES = ["Chandra's Phoenix", 'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("O17Z Chandra's Phoenix", () => {
    it('returns to your hand when a red instant you control deals damage to an opponent', () => {
      const game = familyTable(cards) as any
      game.put(1, "Chandra's Phoenix", 'phoenix', 'graveyardCards')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'handCards')).toContain('phoenix')
      expect(game.zone(1, 'graveyardCards')).not.toContain('phoenix')
    })
    it('does not return when the damage is to a creature or to you, or comes from a creature', () => {
      const game = familyTable(cards) as any
      game.put(1, "Chandra's Phoenix", 'phoenix', 'graveyardCards'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Lightning Bolt', { targetCardId: 'bears' })
      game.run('Lightning Bolt', { targetSeatId: 1 })
      expect(game.zone(1, 'handCards')).not.toContain('phoenix')
      game.put(1, 'Hill Giant', 'giant')
      game.attack('giant'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'handCards')).not.toContain('phoenix')
    })
    it('does not trigger from the battlefield or for an opponent\'s red spell', () => {
      const game = familyTable(cards) as any
      game.put(1, "Chandra's Phoenix", 'phoenix', 'graveyardCards')
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain()
      expect(game.zone(1, 'handCards')).not.toContain('phoenix')
    })
  })
})
