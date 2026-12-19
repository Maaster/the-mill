// Consolidated test suite (26 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { ready, block, runTo, attack, dealCombatDamage, finishBlocks, advance, attackAs } from './support/combat-table'
import { setClassLevel } from '../shared/class-level.ts'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'

describe("t5p-waking-the-trolls", () => {
  // T5P: Waking the Trolls.
  const NAMES = ['Waking the Trolls', 'Grizzly Bears', 'Forest', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5P Waking the Trolls', () => {
    it('I destroys target land; II puts a land card from a graveyard onto the battlefield under your control', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Island', 'island'); game.put(2, 'Forest', 'dead', 'graveyardCards')
      game.seats[0].mainDeck = []
      game.run('Waking the Trolls', {}, {}, ['island'])
      expect(game.zone(2, 'graveyardCards')).toContain('island')
      game.step('draw'); game.drain(['dead'])
      expect(game.zone(1, 'battlefieldCards')).toContain('dead')
      expect(game.zone(2, 'graveyardCards')).not.toContain('dead')
    })
    it('III creates Trolls equal to how many fewer lands the chosen opponent controls, none if they control as many', () => {
      const game = familyTable(cards) as any
      for (const id of ['a', 'b', 'c', 'd', 'e']) game.put(1, 'Forest', id)
      game.put(2, 'Island', 'x'); game.put(2, 'Island', 'y')
      game.seats[0].mainDeck = []
      game.run('Waking the Trolls', {}, {}, ['x'])
      game.step('draw'); game.drain()
      game.step('draw'); game.drain()
      // Seat 1 has five lands and takes the Island chapter I destroyed (six); seat 2 has one: five Trolls.
      const trolls = game.tokens(1, 'Troll Warrior')
      expect(trolls).toHaveLength(5)
      expect(game.view(trolls[0])).toMatchObject({ power: 4, toughness: 4 })
      expect(JSON.stringify(game.view(trolls[0]).keywords)).toContain('Trample')
    })
    it('III creates none when the opponent controls at least as many lands', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'a'); for (const id of ['x', 'y', 'z']) game.put(2, 'Island', id)
      game.seats[0].mainDeck = []
      game.run('Waking the Trolls', {}, {}, ['x'])
      game.step('draw'); game.drain()
      game.step('draw'); game.drain()
      expect(game.tokens(1, 'Troll Warrior')).toHaveLength(0)
    })
  })
})

describe("t5q-broadside-bombardiers", () => {
  // T5Q: Broadside Bombardiers.
  const NAMES = ['Broadside Bombardiers', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Mind Stone', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const attacked = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Broadside Bombardiers', 'ship'); ready(game, 'ship')
    game.attack('ship'); game.drain()
    return game
  }

  describe('T5Q Broadside Bombardiers', () => {
    it('deals 2 plus the sacrificed artifact\'s mana value to any target, once the creature attacked', () => {
      const game = attacked()
      game.put(1, 'Sol Ring', 'ring'); game.put(2, 'Hill Giant', 'giant')
      game.act('ship', { targetCardId: 'giant', costPayments: [{ cardIds: ['ring'] }] })
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      // Sol Ring has mana value 1: 3 damage kills the Hill Giant.
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('sacrifices another creature and hits a player for 2 plus its mana value', () => {
      const game = attacked()
      game.put(1, 'Grizzly Bears', 'bears')
      const life = game.seats[1].lifeTotal
      game.act('ship', { targetSeatId: 2, costPayments: [{ cardIds: ['bears'] }] })
      expect(game.seats[1].lifeTotal).toBe(life - 4)
    })
    it('only once each turn, only if it attacked, and not by sacrificing itself', () => {
      const noAttack = familyTable(cards) as any
      noAttack.put(1, 'Broadside Bombardiers', 'ship'); noAttack.put(1, 'Sol Ring', 'ring')
      expect(noAttack.activate('ship', { targetSeatId: 2, costPayments: [{ cardIds: ['ring'] }] }).ok).toBe(false)
      const game = attacked()
      game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Mind Stone', 'stone')
      game.act('ship', { targetSeatId: 2, costPayments: [{ cardIds: ['ring'] }] })
      expect(game.activate('ship', { targetSeatId: 2, costPayments: [{ cardIds: ['stone'] }] }).ok).toBe(false)
      const itself = attacked()
      expect(itself.activate('ship', { targetSeatId: 2, costPayments: [{ cardIds: ['ship'] }] }).ok).toBe(false)
    })
  })
})

describe("t5r-mana-cache", () => {
  // T5R: Mana Cache.
  const NAMES = ['Mana Cache', 'Forest', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5R Mana Cache', () => {
    it('puts a charge counter for each untapped land of the player whose end step it is', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mana Cache', 'cache'); game.put(1, 'Forest', 'f1'); game.put(1, 'Forest', 'f2'); game.put(2, 'Island', 'i1'); game.put(2, 'Island', 'i2'); game.put(2, 'Island', 'i3')
      game.find('f2').rotation = 90
      game.step('postcombatMain'); game.drain()
      expect(game.state.step).toBe('endStep')
      expect(game.find('cache').chargeCounters).toBe(1)
      game.state.activeSeatId = 2; game.state.step = 'postcombatMain'
      game.step('postcombatMain', 2); game.drain()
      expect(game.find('cache').chargeCounters).toBe(4)
    })
    it('lets any player remove a counter for {C} during their own turn before the end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mana Cache', 'cache'); game.find('cache').chargeCounters = 2
      game.state.step = 'precombatMain'; game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.act('cache', { seatId: 2 })
      expect(game.find('cache').chargeCounters).toBe(1)
      // The table fills every pool with 20 before an activation: the {C} went to the activating player, seat 2, not to the enchantment's controller.
      expect(game.seats[1].manaCounters.colorless).toBe(21)
      expect(game.seats[0].manaCounters.colorless).toBe(20)
    })
    it('refuses activation during another player\'s turn and during the end step, and with no counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mana Cache', 'cache'); game.find('cache').chargeCounters = 2
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 2
      expect(game.activate('cache', { seatId: 2 }).ok).toBe(false)
      game.state.prioritySeatId = 1
      game.state.step = 'endStep'
      expect(game.activate('cache', { seatId: 1 }).ok).toBe(false)
      game.state.step = 'precombatMain'
      game.find('cache').chargeCounters = 0
      expect(game.activate('cache', { seatId: 1 }).ok).toBe(false)
    })
  })
})

describe("t5s-athreos-shroud-veiled", () => {
  // T5S: Athreos, Shroud-Veiled.
  const NAMES = ['Athreos, Shroud-Veiled', 'Grizzly Bears', 'Hill Giant', 'Swords to Plowshares', 'Plains', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5S Athreos, Shroud-Veiled', () => {
    it('is not a creature below devotion 7, with the type Enchantment and subtype God', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Athreos, Shroud-Veiled', 'athreos')
      const view = game.view(game.find('athreos'))
      expect(view.typeLine).not.toContain('Creature')
      expect(view.typeLine).toContain('God')
    })
    it('puts a coin counter on another target creature at your end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Athreos, Shroud-Veiled', 'athreos'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      game.step('postcombatMain'); game.drain(['giant'])
      expect(game.find('giant').coinCounters).toBe(1)
      expect(game.find('bears').coinCounters ?? 0).toBe(0)
    })
    it('returns a creature with a coin counter that dies to the battlefield under your control, not one without', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Athreos, Shroud-Veiled', 'athreos'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'plain')
      game.find('giant').coinCounters = 1
      game.kill('plain'); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('plain')
      game.kill('giant'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.zone(2, 'graveyardCards')).not.toContain('giant')
    })
    it('returns a creature with a coin counter that is exiled to the battlefield under your control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Athreos, Shroud-Veiled', 'athreos'); game.put(2, 'Hill Giant', 'giant')
      game.find('giant').coinCounters = 1
      game.run('Swords to Plowshares', { targetCardId: 'giant' })
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.zone(2, 'exileCards')).not.toContain('giant')
    })
  })
})

describe("t5t-the-motherlode", () => {
  // T5T: The Motherlode, Excavator.
  const NAMES = ['The Motherlode, Excavator', 'Command Tower', 'Reliquary Tower', 'Island', 'Grizzly Bears', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5T The Motherlode, Excavator', () => {
    it('gets energy equal to the nonbasic lands the chosen opponent controls when it enters', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Command Tower', 'tower'); game.put(2, 'Reliquary Tower', 'rtower'); game.put(2, 'Island', 'island'); game.put(1, 'Command Tower', 'mine')
      game.enter('The Motherlode, Excavator', 'lode'); game.drain()
      expect(game.seats[0].energyCounters).toBe(2)
    })
    it('pays four energy on attack to destroy a nonbasic land the defending player controls, and its creatures without flying cannot block', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Motherlode, Excavator', 'lode'); ready(game, 'lode')
      game.put(2, 'Command Tower', 'tower'); game.put(2, 'Island', 'island'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Command Tower', 'mine')
      game.seats[0].energyCounters = 5
      game.attack('lode'); game.drain(['yes', 'tower'])
      expect(game.seats[0].energyCounters).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('tower')
      expect(game.zone(2, 'battlefieldCards')).toContain('island')
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toContain("Can't block")
      expect(JSON.stringify(game.view(game.find('angel')).keywords)).not.toContain("Can't block")
    })
    it('does nothing when declined or with fewer than four energy', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Motherlode, Excavator', 'lode'); ready(game, 'lode'); game.put(2, 'Command Tower', 'tower')
      game.seats[0].energyCounters = 3
      game.attack('lode'); game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('tower')
      expect(game.seats[0].energyCounters).toBe(3)
      const declined = familyTable(cards) as any
      declined.put(1, 'The Motherlode, Excavator', 'lode'); ready(declined, 'lode'); declined.put(2, 'Command Tower', 'tower')
      declined.seats[0].energyCounters = 6
      declined.attack('lode'); declined.drain(['no'])
      expect(declined.zone(2, 'battlefieldCards')).toContain('tower')
      expect(declined.seats[0].energyCounters).toBe(6)
    })
  })
})

describe("t5u-omnath-locus-of-the-void", () => {
  // T5U: Omnath, Locus of the Void.
  const NAMES = ['Omnath, Locus of the Void', 'Forest', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pool = (game: any, seat: number, colors: Record<string, number>) => {
    game.seats[seat - 1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...colors }
  }

  describe('T5U Omnath, Locus of the Void', () => {
    it('gets +1/+1 for each unspent mana you have, not for an opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Omnath, Locus of the Void', 'omnath')
      pool(game, 1, { red: 2, colorless: 1 }); pool(game, 2, { green: 5 })
      expect(game.view(game.find('omnath'))).toMatchObject({ power: 9, toughness: 9 })
      pool(game, 1, {})
      expect(game.view(game.find('omnath'))).toMatchObject({ power: 6, toughness: 6 })
    })
    it('adds {C}{C} whenever a land enters under your control, not an opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Omnath, Locus of the Void', 'omnath')
      pool(game, 1, {})
      game.enter('Forest', 'forest'); game.drain()
      expect(game.seats[0].manaCounters.colorless).toBe(2)
      game.enter('Forest', 'theirs', 2); game.drain()
      expect(game.seats[0].manaCounters.colorless).toBe(2)
    })
    it('turns unspent mana colorless instead of losing it when the step ends', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Omnath, Locus of the Void', 'omnath')
      pool(game, 1, { red: 3 })
      game.step('precombatMain')
      expect(game.seats[0].manaCounters.red).toBe(0)
      expect(game.seats[0].manaCounters.colorless).toBe(3)
    })
  })
})

describe("t5v-pollywog-symbiote", () => {
  // T5V: Pollywog Symbiote.
  const NAMES = ['Pollywog Symbiote', 'Gemrazer', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pool = (game: any, colors: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...colors } }

  describe('T5V Pollywog Symbiote', () => {
    it('makes a creature spell with mutate cost {1} less and draws then discards when it is cast', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pollywog Symbiote', 'frog')
      for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
      pool(game, { green: 1, colorless: 2 })
      const hand = game.seats[0].handCards.length; const deck = game.seats[0].mainDeck.length
      const cast = game.castRaw(1, 'Gemrazer', 'gemrazer', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      // Gemrazer ({3}{G}) was cast for {2}{G}; it drew an Island and discarded it (the cast card is not taken from the hand by the table).
      expect(game.seats[0].handCards.length).toBe(hand)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(1)
      expect(game.seats[0].mainDeck).toHaveLength(deck - 1)
    })
    it('gives no discount and no loot to a creature spell without mutate', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pollywog Symbiote', 'frog')
      for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
      pool(game, { green: 1 })
      expect(game.castRaw(1, 'Grizzly Bears', 'bears', {}, {}).ok).toBe(false)
      pool(game, { green: 1, colorless: 1 })
      const hand = game.seats[0].handCards.length; const deck = game.seats[0].mainDeck.length
      const cast = game.castRaw(1, 'Grizzly Bears', 'bears', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(0)
      expect(game.seats[0].mainDeck).toHaveLength(deck)
    })
  })
})

describe("t5w-vengeful-ancestor", () => {
  // T5W: Vengeful Ancestor.
  const NAMES = ['Vengeful Ancestor', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5W Vengeful Ancestor', () => {
    it('goads a target creature when it enters', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.enter('Vengeful Ancestor', 'ancestor'); game.drain(['bears'])
      expect((game.find('bears').goadedBySeatIds ?? [])).toContain(1)
    })
    it('goads a target creature when it attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vengeful Ancestor', 'ancestor'); ready(game, 'ancestor'); game.put(2, 'Hill Giant', 'giant')
      game.attack('ancestor'); game.drain(['giant'])
      expect((game.find('giant').goadedBySeatIds ?? [])).toContain(1)
    })
    it('deals 1 damage to the controller of a goaded creature that attacks (one for each goaded attacker)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vengeful Ancestor', 'ancestor'); game.put(2, 'Grizzly Bears', 'goaded'); game.put(2, 'Hill Giant', 'free')
      game.find('goaded').goadedBySeatIds = [1]
      const life = game.seats[1].lifeTotal
      game.attackAs(2, 'goaded', 'free'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 1)
    })
    it('deals no damage for a creature that is not goaded', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vengeful Ancestor', 'ancestor'); game.put(2, 'Hill Giant', 'free')
      const life = game.seats[1].lifeTotal
      game.attackAs(2, 'free'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life)
    })
  })
})

describe("t5x-within-range", () => {
  // T5X: Within Range.
  const NAMES = ['Within Range', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5X Within Range', () => {
    it('creates two 1/1 red Warriors when it enters', () => {
      const game = familyTable(cards) as any
      game.enter('Within Range', 'range'); game.drain()
      expect(game.tokens(1, 'Warrior')).toHaveLength(2)
      expect(game.view(game.tokens(1, 'Warrior')[0])).toMatchObject({ power: 1, toughness: 1 })
    })
    it('makes each opponent lose life equal to the creatures attacking them when you attack', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Within Range', 'range'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); game.put(1, 'Grizzly Bears', 'idle')
      const life = game.seats[1].lifeTotal
      game.attack('a', 'b'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 2)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('does nothing when the opponent has no attacker, and for an opponent\'s attack', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Within Range', 'range'); game.put(2, 'Grizzly Bears', 'theirs')
      game.attackAs(2, 'theirs'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("t6b-cast-and-experience", () => {
  // T6A: Kalemne, Disciple of Iroas. T6B: Imminent Doom; Obscura Ascendancy; Mizzix of the Izmagnus; Kelsien, the Plague.
  const NAMES = ['Kalemne, Disciple of Iroas', 'Imminent Doom', 'Obscura Ascendancy', 'Mizzix of the Izmagnus', 'Kelsien, the Plague', 'Grizzly Bears', 'Hill Giant',
    'Serra Angel', 'Shivan Dragon', 'Lightning Bolt', 'Shock', 'Opt', 'Divination', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T6A Kalemne, Disciple of Iroas', () => {
    it('gets +1/+1 for each experience counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kalemne, Disciple of Iroas', 'kalemne')
      expect(game.view(game.find('kalemne'))).toMatchObject({ power: 3, toughness: 3 })
      game.seats[0].experienceCounters = 2
      expect(game.view(game.find('kalemne'))).toMatchObject({ power: 5, toughness: 5 })
    })
    it('gets an experience counter for a creature spell with mana value 5 or greater, not a smaller one or a noncreature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kalemne, Disciple of Iroas', 'kalemne')
      game.run('Grizzly Bears')
      expect(game.seats[0].experienceCounters ?? 0).toBe(0)
      game.run('Divination')
      expect(game.seats[0].experienceCounters ?? 0).toBe(0)
      game.run('Shivan Dragon')
      expect(game.seats[0].experienceCounters).toBe(1)
    })
    it('does not count an opponent\'s big creature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kalemne, Disciple of Iroas', 'kalemne')
      game.state.activeSeatId = 2
      const result = game.cast('Shivan Dragon', {}, {}, 2)
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[0].experienceCounters ?? 0).toBe(0)
    })
  })

  describe('T6B Imminent Doom', () => {
    it('enters with a doom counter', () => {
      const game = familyTable(cards) as any
      game.run('Imminent Doom')
      expect(game.find('Imminent Doom-spell').doomCounters).toBe(1)
    })
    it('deals damage equal to the mana value to any target, then gets a doom counter, only when the mana value equals the counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Imminent Doom', 'doom'); game.find('doom').doomCounters = 1
      game.run('Divination') // mana value 3, one counter: nothing
      expect(game.find('doom').doomCounters).toBe(1)
      const before = game.seats[1].lifeTotal
      game.run('Lightning Bolt', { targetSeatId: 2 }) // mana value 1 = one doom counter
      expect(game.find('doom').doomCounters).toBe(2)
      expect(game.seats[1].lifeTotal + game.seats[0].lifeTotal).toBe(before + 20 - 4) // Lightning Bolt's 3 plus 1 from the trigger
     
    })
  })

  describe('T6B Obscura Ascendancy', () => {
    it('puts a soul counter and makes a 2/2 flying Spirit when the mana value is 1 plus the soul counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Obscura Ascendancy', 'asc')
      game.run('Divination') // mana value 3, 0 counters: nothing
      expect(game.tokens(1, 'Spirit')).toHaveLength(0)
      game.run('Opt') // mana value 1
      expect(game.find('asc').soulCounters).toBe(1)
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)
    })
    it('gives Spirits +3/+3 with five or more soul counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Obscura Ascendancy', 'asc'); game.find('asc').soulCounters = 4
      game.run('Divination'); // mana value 3 is not 5
      expect(game.find('asc').soulCounters).toBe(4)
      game.put(1, 'Serra Angel', 'angel')
      game.find('asc').soulCounters = 5
      game.enter('Grizzly Bears', 'bears')
      expect(game.view(game.find('angel')).power).toBe(4)
    })
  })

  describe('T6B Mizzix of the Izmagnus', () => {
    it('gets an experience counter for an instant or sorcery with mana value above the experience counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mizzix of the Izmagnus', 'mizzix')
      game.run('Opt')
      expect(game.seats[0].experienceCounters).toBe(1)
      game.run('Opt') // 1 is not greater than 1
      expect(game.seats[0].experienceCounters).toBe(1)
      game.run('Divination')
      expect(game.seats[0].experienceCounters).toBe(2)
    })
    it('does not count a creature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mizzix of the Izmagnus', 'mizzix')
      game.run('Grizzly Bears')
      expect(game.seats[0].experienceCounters ?? 0).toBe(0)
    })
  })

  describe('T6B Kelsien, the Plague', () => {
    it('gets +1/+1 for each experience counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kelsien, the Plague', 'kelsien'); game.seats[0].experienceCounters = 3
      expect(game.view(game.find('kelsien'))).toMatchObject({ power: 5, toughness: 5 })
    })
    it('pings a creature you don\'t control and gives an experience counter when it dies this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kelsien, the Plague', 'kelsien'); game.put(2, 'Grizzly Bears', 'bears')
      game.find('bears').damageMarked = 1
      game.act('kelsien', { targetCardId: 'bears' })
      expect(game.seats[0].experienceCounters ?? 0).toBe(1)
    })
    it('gives nothing when the creature survives, and can\'t target your own creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kelsien, the Plague', 'kelsien'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'mine')
      game.act('kelsien', { targetCardId: 'giant' })
      expect(game.seats[0].experienceCounters ?? 0).toBe(0)
      game.find('kelsien').tapped = false
      expect(game.activate('kelsien', { targetCardId: 'mine' }).ok).toBe(false)
    })
  })
})

describe("t6c-attack-tokens-and-growth", () => {
  // T6C: Puppet Master, String Puller. T6D: Otharri, Suns' Glory; Comforting Counsel.
  const NAMES = ['Puppet Master, String Puller', "Otharri, Suns' Glory", 'Comforting Counsel', 'Grizzly Bears', 'Hill Giant', 'Revitalize', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T6C Puppet Master, String Puller', () => {
    it('goads a creature an opponent controls when you attack, and it can\'t block this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Puppet Master, String Puller', 'puppet'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.attack('bears')
      game.drain()
      expect(game.find('giant').goadedBySeatIds).toContain(1)
      expect(game.view(game.find('giant')).keywords ?? []).toContain("Can't block")
    })
    it('creates a Treasure when a goaded creature deals combat damage to an opponent, not for an ungoaded one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Puppet Master, String Puller', 'puppet'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(0)
      // A creature you control that an opponent goaded deals combat damage to that opponent.
      const other = familyTable(cards) as any
      other.put(1, 'Puppet Master, String Puller', 'puppet'); other.put(1, 'Hill Giant', 'giant'); other.find('giant').goadedBySeatIds = [2]
      other.attack('giant'); other.drain(); other.dealCombatDamage(); other.drain()
      expect(other.tokens(1, 'Treasure')).toHaveLength(1)
    })
  })

  describe("T6D Otharri, Suns' Glory", () => {
    it('gets an experience counter on attack, then a tapped and attacking Rebel for each experience counter', () => {
      const game = familyTable(cards) as any
      game.put(1, "Otharri, Suns' Glory", 'otharri'); game.seats[0].experienceCounters = 1
      game.attack('otharri'); game.drain()
      expect(game.seats[0].experienceCounters).toBe(2)
      const rebels = game.tokens(1, 'Rebel')
      expect(rebels).toHaveLength(2)
      expect(game.state.attackers.map((attacker: any) => attacker.cardId)).toEqual(expect.arrayContaining(rebels.map((rebel: any) => rebel.id)))
      expect(rebels.every((rebel: any) => rebel.rotation === 90)).toBe(true)
    })
    it('returns from the graveyard to the battlefield tapped by tapping an untapped Rebel', () => {
      const game = familyTable(cards) as any
      game.put(1, "Otharri, Suns' Glory", 'otharri', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('otharri', { seatId: 1 }).ok).toBe(false)
      const rebel = game.enter('Grizzly Bears', 'rebelish'); rebel.type_line = 'Creature — Rebel'; rebel.typeLine = rebel.type_line
      expect(game.activate('otharri', { seatId: 1, costPayments: [{ cardIds: [] }] }).ok).toBe(false)
      game.act('otharri', { costPayments: [{ cardIds: ['rebelish'] }] })
      expect(game.zone(1, 'battlefieldCards')).toContain('otharri')
      expect(game.find('otharri').rotation).toBe(90)
    })
  })

  describe('T6D Comforting Counsel', () => {
    it('puts a growth counter on each life gain and gives creatures you control +3/+3 at five', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Comforting Counsel', 'counsel'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      game.run('Revitalize')
      expect(game.find('counsel').growthCounters).toBe(1)
      expect(game.view(game.find('mine')).power).toBe(2)
      game.find('counsel').growthCounters = 5
      expect(game.view(game.find('mine'))).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(game.find('theirs')).power).toBe(3)
    })
  })
})

describe("t6e-misc", () => {
  // T6E Five-Alarm Fire; T6F Valleymaker; T6G Thrull Champion; T6H Risona, Asari Commander and Summon: Knights of Round; T6I Golbez, Crystal Collector and Meren of Clan Nel Toth.
  const NAMES = ['Five-Alarm Fire', 'Valleymaker', 'Thrull Champion', 'Risona, Asari Commander', 'Summon: Knights of Round', 'Golbez, Crystal Collector', 'Meren of Clan Nel Toth',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Mountain', 'Forest', 'Island', 'Sol Ring', 'Mind Stone', 'Basal Thrull', 'Arcane Signet', 'Wall of Omens']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T6E Five-Alarm Fire', () => {
    it('gets a blaze counter for each creature of yours that deals combat damage, and five of them shoot 5 damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Five-Alarm Fire', 'fire'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.attack('bears', 'giant'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.find('fire').blazeCounters).toBe(2)
      const refused = game.activate('fire', { targetSeatId: 2 })
      expect(refused.ok).toBe(false)
      game.find('fire').blazeCounters = 5
      const life = game.seats[1].lifeTotal
      game.act('fire', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(life - 5)
      expect(game.find('fire').blazeCounters ?? 0).toBe(0)
    })
    it('gets no counter when a creature an opponent controls deals combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Five-Alarm Fire', 'fire'); game.put(2, 'Grizzly Bears', 'theirs')
      game.attackAs(2, 'theirs'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.find('fire').blazeCounters ?? 0).toBe(0)
    })
  })

  describe('T6F Valleymaker', () => {
    it('sacrifices a Mountain to deal 3 damage to a creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Valleymaker', 'maker'); game.put(1, 'Mountain', 'mountain'); game.put(2, 'Hill Giant', 'giant')
      game.act('maker', { targetCardId: 'giant', index: 0, costPayments: [{ cardIds: ['mountain'] }] })
      expect(game.zone(1, 'graveyardCards')).toContain('mountain')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('refuses the Mountain ability with a Forest as the sacrifice', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Valleymaker', 'maker'); game.put(1, 'Forest', 'forest'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('maker', { targetCardId: 'giant', index: 0, costPayments: [{ cardIds: ['forest'] }] }).ok).toBe(false)
    })
    it('sacrifices a Forest so a chosen player adds {G}{G}{G}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Valleymaker', 'maker'); game.put(1, 'Forest', 'forest')
      for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      const activated = game.activate('maker', { index: 1, costPayments: [{ cardIds: ['forest'] }] })
      expect(activated.ok, activated.error).toBe(true)
      // A mana ability resolves at once (605.3b): the choice is asked right away.
      expect(game.state.pendingKeywordChoice.decision.type).toBe('choosePlayer')
      game.answer(1, { value: '2' }); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('forest')
      expect(game.seats[1].manaCounters.green).toBe(23) // the table gives every pool 20 first; the opponent got {G}{G}{G} more
    })
  })

  describe('T6G Thrull Champion', () => {
    it('gives every Thrull creature +1/+1, its own too, and not other creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Thrull Champion', 'champion'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('champion'))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2, toughness: 2 })
  })
    it('taps to gain control of a Thrull for as long as you control it, not of another creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Thrull Champion', 'champion'); game.put(2, 'Basal Thrull', 'thrull'); game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('champion', { targetCardId: 'bears' }).ok).toBe(false)
      game.act('champion', { targetCardId: 'thrull' })
      expect(game.zone(1, 'battlefieldCards')).toContain('thrull')
      game.kill('champion'); game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('thrull')
    })
  })

  describe('T6H Risona, Asari Commander', () => {
    it('puts an indestructible counter on itself on combat damage to a player, only when it has none, and loses one when you are dealt combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Risona, Asari Commander', 'risona')
      game.attack('risona'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.find('risona').indestructibleCounters).toBe(1)
      game.state.step = 'cleanup'; game.endTurn?.()
      const second = familyTable(cards) as any
      second.put(1, 'Risona, Asari Commander', 'risona'); second.find('risona').indestructibleCounters = 1
      second.put(2, 'Grizzly Bears', 'theirs')
      second.attackAs(2, 'theirs'); second.drain(); second.dealCombatDamage(); second.drain()
      expect(second.find('risona').indestructibleCounters ?? 0).toBe(0)
    })
    it('does not add a second counter when it already has one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Risona, Asari Commander', 'risona'); game.find('risona').indestructibleCounters = 1
      game.attack('risona'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.find('risona').indestructibleCounters).toBe(1)
    })
  })

  describe('T6H Summon: Knights of Round', () => {
    const id = 'Summon: Knights of Round-spell'
    it('makes three Knights as it enters (chapter I) and three more on the next chapter', () => {
      const game = familyTable(cards) as any
      game.run('Summon: Knights of Round')
      expect(game.tokens(1, 'Knight')).toHaveLength(3)
      game.step('draw'); game.drain()
      expect(game.tokens(1, 'Knight')).toHaveLength(6)
    })
    it('chapter V gives other creatures you control +2/+2 and an indestructible counter, not the Saga or an opponent\'s creature', () => {
      const game = familyTable(cards) as any
      game.run('Summon: Knights of Round')
      game.find(id).counters = { ...(game.find(id).counters ?? {}), lore: 4 }; game.find(id).loreCounters = 4
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      game.step('draw'); game.drain()
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.find('bears').indestructibleCounters).toBe(1)
      expect(game.view(game.find('theirs')).power).toBe(3)
      expect(game.find('theirs').indestructibleCounters ?? 0).toBe(0)
    })
  })

  describe('T6I Golbez, Crystal Collector', () => {
    it('surveils 1 when an artifact you control enters, not one an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Golbez, Crystal Collector', 'golbez')
      for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
      const deck = game.zone(1, 'mainDeck').length
      game.enter('Sol Ring', 'ring')
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(game.zone(1, 'mainDeck')).toHaveLength(deck)
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Golbez, Crystal Collector', 'golbez')
      theirs.enter('Sol Ring', 'ring', 2)
      expect(theirs.state.stack).toHaveLength(0)
    })
    it('returns a creature card to your hand at your end step with four artifacts, and drains for its power with eight', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Golbez, Crystal Collector', 'golbez'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      for (const id of ['a1', 'a2', 'a3']) game.put(1, 'Sol Ring', id)
      game.step('postcombatMain'); game.drain()
      expect(game.zone(1, 'handCards')).not.toContain('angel')
      game.put(1, 'Sol Ring', 'a4')
      const life = game.seats[1].lifeTotal
      game.step('postcombatMain'); game.drain(['angel'])
      expect(game.zone(1, 'handCards')).toContain('angel')
      expect(game.seats[1].lifeTotal).toBe(life)
    })
    it('makes each opponent lose life equal to the returned card\'s power with eight artifacts', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Golbez, Crystal Collector', 'golbez'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      for (const id of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8']) game.put(1, 'Sol Ring', id)
      const life = game.seats[1].lifeTotal
      game.step('postcombatMain'); game.drain(['angel'])
      expect(game.zone(1, 'handCards')).toContain('angel')
      expect(game.seats[1].lifeTotal).toBe(life - 4)
    })
  })

  describe('T6I Meren of Clan Nel Toth', () => {
    it('gets an experience counter when another creature you control dies, not when it dies itself or an opponent\'s dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Meren of Clan Nel Toth', 'meren'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      game.kill('theirs'); game.drain()
      expect(game.seats[0].experienceCounters ?? 0).toBe(0)
      game.kill('bears'); game.drain()
      expect(game.seats[0].experienceCounters).toBe(1)
    })
    it('returns the chosen creature card to the battlefield when its mana value is at most the experience counters, else to your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Meren of Clan Nel Toth', 'meren'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.seats[0].experienceCounters = 2
      game.step('postcombatMain'); game.drain(['bears'])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      game.step('postcombatMain'); game.drain(['angel'])
      expect(game.zone(1, 'handCards')).toContain('angel')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('angel')
    })
  })
})

describe("t6j-anya-merciless-angel", () => {
  // T6J: Anya, Merciless Angel (the player filter `lifeBelowHalfStarting`).
  const NAMES = ['Anya, Merciless Angel', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T6J Anya, Merciless Angel', () => {
    it('is a plain 4/4 while no opponent is below half their starting life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Anya, Merciless Angel', 'anya')
      game.seats[1].startingLifeTotal = 40; game.seats[1].lifeTotal = 20
      expect(game.view(game.find('anya'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.find('anya')).keywords ?? []).not.toContain('Indestructible')
    })
    it('gets +3/+3 and indestructible while an opponent has less than half their starting life, but not at exactly half', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Anya, Merciless Angel', 'anya')
      game.seats[1].startingLifeTotal = 40; game.seats[1].lifeTotal = 19
      expect(game.view(game.find('anya'))).toMatchObject({ power: 7, toughness: 7 })
      expect(game.view(game.find('anya')).keywords).toContain('Indestructible')
    })
    it('does not count your own low life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Anya, Merciless Angel', 'anya')
      game.seats[0].startingLifeTotal = 40; game.seats[0].lifeTotal = 5
      game.seats[1].startingLifeTotal = 40; game.seats[1].lifeTotal = 40
      expect(game.view(game.find('anya'))).toMatchObject({ power: 4, toughness: 4 })
    })
  })
})

describe("t6k-gideon-and-minthara", () => {
  // T6K: Gideon the Oathless (the loyalty kind of the abilityActivated trigger). T6L: Minthara, Merciless Soul.
  const NAMES = ['Gideon the Oathless', 'Minthara, Merciless Soul', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Jace Beleren', 'Llanowar Elves', 'Island', 'Opt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T6K Gideon the Oathless', () => {
    it('deals 1 damage to a player whose creature enters, not to its own controller', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gideon the Oathless', 'gideon')
      const life = game.seats[1].lifeTotal
      game.enter('Grizzly Bears', 'theirs', 2); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 1)
      const mine = game.seats[0].lifeTotal
      game.enter('Grizzly Bears', 'mine'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(mine)
    })
    it('deals 1 damage to an opponent who activates a loyalty ability, not for another ability or for your own', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gideon the Oathless', 'gideon'); game.put(2, 'Jace Beleren', 'jace'); game.put(1, 'Jace Beleren', 'mine'); game.put(2, 'Llanowar Elves', 'elves')
      game.find('jace').numberCounter = 3; game.find('mine').numberCounter = 3
      game.state.step = 'precombatMain'; game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const life = game.seats[1].lifeTotal
      const result = game.activate('jace', { seatId: 2, index: 0 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 1)
      const after = game.seats[1].lifeTotal
      const other = game.activate('elves', { seatId: 2, index: 0 })
      game.trigger(other.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(after)
    })
    it('counters a spell of an opponent that targets it unless they discard a card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gideon the Oathless', 'gideon')
      game.state.activeSeatId = 2; game.state.step = 'precombatMain'
      game.put(2, 'Island', 'discardMe', 'handCards')
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'gideon' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain(['decline'])
      expect(game.find('gideon').damageMarked ?? 0).toBe(0)
    })
  })

  describe('T6L Minthara, Merciless Soul', () => {
    it('gives creatures you control +1/+0 for each experience counter, not an opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Minthara, Merciless Soul', 'minthara'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs')
      game.seats[0].experienceCounters = 2
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 2 })
      expect(game.view(game.find('minthara')).power).toBe(4)
      expect(game.view(game.find('theirs')).power).toBe(2)
    })
    it('gets an experience counter at your end step if a permanent you controlled left the battlefield this turn, not otherwise', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Minthara, Merciless Soul', 'minthara'); game.put(1, 'Grizzly Bears', 'bears')
      game.step('postcombatMain'); game.drain()
      expect(game.seats[0].experienceCounters ?? 0).toBe(0)
      const second = familyTable(cards) as any
      second.put(1, 'Minthara, Merciless Soul', 'minthara'); second.put(1, 'Grizzly Bears', 'bears')
      second.kill('bears'); second.drain()
      second.step('postcombatMain'); second.drain()
      expect(second.seats[0].experienceCounters).toBe(1)
    })
    it('counters an opponent\'s targeting spell unless they pay {X} for X experience counters', () => {
      const cast = (answer: string, red: number) => {
        const game = familyTable(cards) as any
        game.put(1, 'Minthara, Merciless Soul', 'minthara'); game.seats[0].experienceCounters = 1
        game.state.activeSeatId = 2; game.state.step = 'precombatMain'
        const bolt = game.cast('Lightning Bolt', { targetCardId: 'minthara' }, {}, 2)
        expect(bolt.ok, bolt.error).toBe(true)
        for (const color of Object.keys(game.seats[1].manaCounters)) game.seats[1].manaCounters[color] = 0
        game.seats[1].manaCounters.red = red
        game.trigger(bolt.events ?? []); game.drain([answer])
        return game
      }
      expect(cast('decline', 1).zone(1, 'battlefieldCards')).toContain('minthara') // the Bolt was countered
      expect(cast('pay', 1).zone(1, 'graveyardCards')).toContain('minthara') // the Bolt resolved and killed the 2/2
    })
  })
})

describe("t6m-tephraderm", () => {
  // T6M: Tephraderm.
  const NAMES = ['Tephraderm', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T6M Tephraderm', () => {
    it('deals back to a creature that deals damage to it that much damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tephraderm', 'dermis'); game.put(2, 'Hill Giant', 'giant')
      game.attackAs(2, 'giant'); game.drain()
      runTo(game, 'declareBlockers'); block(game, 'dermis', 'giant', 1)
      game.dealCombatDamage()
      // Hill Giant dealt 3 damage to Tephraderm: its trigger is on the stack (the Giant's own 3 toughness is already spent by Tephraderm's combat damage).
      expect(game.stacked('dermis')).toBe(1)
      game.drain()
      expect(game.find('dermis').damageMarked).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('deals the damage of a spell back to the spell\'s controller', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tephraderm', 'dermis')
      game.state.activeSeatId = 2
      const life = game.seats[1].lifeTotal
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'dermis' }, {}, 2)
      expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain()
      expect(game.find('dermis').damageMarked).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(life - 3)
    })
    it('does not hurt the spell\'s controller when the spell hits something else', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tephraderm', 'dermis'); game.put(2, 'Grizzly Bears', 'bears')
      const life = game.seats[1].lifeTotal
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'bears' }, {}, 2)
      game.trigger(bolt.events ?? []); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life)
    })
  })
})

describe("t6n-gollum-riddle-master", () => {
  // T6N: Gollum, Riddle Master.
  const NAMES = ['Gollum, Riddle Master', 'Grizzly Bears', 'Lightning Bolt', 'Opt', 'Divination', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const cast = (game: any, name: string, answers: string[] = [], targets: any = {}) => {
    game.state.activeSeatId = 2
    const result = game.cast(name, targets, {}, 2)
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain(answers)
  }

  describe('T6N Gollum, Riddle Master', () => {
    it('asks odd or even as it enters and remembers the answer', () => {
      const game = familyTable(cards) as any
      const result = game.cast('Gollum, Riddle Master')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(['Even'])
      expect(game.find('Gollum, Riddle Master-spell').chosenOption).toBe('Even')
    })
    const gollum = (quality: string) => {
      const game = familyTable(cards) as any
      game.put(1, 'Gollum, Riddle Master', 'gollum'); game.find('gollum').chosenOption = quality
      for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Island', id, 'mainDeck')
      return game
    }
    it('triggers on an opponent\'s spell of the chosen quality, each mode once, and not on the other quality', () => {
      const game = gollum('Odd')
      cast(game, 'Divination') // mana value 3 is odd: the first mode, a +1/+1 counter
      expect(game.find('gollum').plusOneCounters ?? game.find('gollum').counters?.['+1/+1']).toBe(1)
      cast(game, 'Opt', ['1']) // mana value 1 is odd: the second mode, the drain (the first is taken)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(22)
      const before = game.seats[0].handCards.length
      cast(game, 'Lightning Bolt', [], { targetSeatId: 1 }) // mana value 1: the last mode, a card
      expect(game.seats[0].handCards.length).toBe(before + 1)
    })
    it('ignores a spell of the other quality and your own spells', () => {
      const game = gollum('Even')
      cast(game, 'Opt') // mana value 1 is odd
      expect(game.find('gollum').plusOneCounters ?? 0).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(20)
      const mine = game.castRaw(1, 'Divination', 'mine', {}, {})
      game.trigger(mine.events ?? []); game.drain()
      expect(game.find('gollum').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("t6o-talion-the-kindly-lord", () => {
  // T6O: Talion, the Kindly Lord (an entry choice of ten words, one trigger per number).
  const NAMES = ['Talion, the Kindly Lord', 'Serra Angel', 'Hill Giant', 'Opt', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = (chosen: string) => {
    const game = familyTable(cards) as any
    game.put(1, 'Talion, the Kindly Lord', 'talion'); game.find('talion').chosenOption = chosen
    for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
    return game
  }
  const cast = (game: any, name: string, targets: any = {}, seatId = 2) => {
    game.state.activeSeatId = seatId
    const result = game.cast(name, targets, {}, seatId)
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain()
  }

  describe('T6O Talion, the Kindly Lord', () => {
    it('asks for a number from One to Ten as it enters', () => {
      const game = familyTable(cards) as any
      const result = game.cast('Talion, the Kindly Lord')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      expect(game.state.pendingKeywordChoice.decision.options).toHaveLength(10)
      game.drain(['Seven'])
      expect(game.find('Talion, the Kindly Lord-spell').chosenOption).toBe('Seven')
    })
    it('makes the caster lose 2 life and draws you a card for a spell with the chosen mana value, power or toughness', () => {
      const game = setup('One')
      const hand = game.seats[0].handCards.length
      cast(game, 'Opt') // mana value 1
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      const power = setup('Four')
      cast(power, 'Serra Angel') // mana value 5 but power and toughness 4
      expect(power.seats[1].lifeTotal).toBe(18)
    })
    it('does nothing for another number or for your own spell', () => {
      const game = setup('Nine')
      cast(game, 'Hill Giant')
      cast(game, 'Opt')
      expect(game.seats[1].lifeTotal).toBe(20)
      const mine = setup('One')
      cast(mine, 'Opt', {}, 1)
      expect(mine.seats[1].lifeTotal).toBe(20)
      expect(mine.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("t6p-eradicator-valkyrie", () => {
  // T6P: Eradicator Valkyrie.
  const NAMES = ['Eradicator Valkyrie', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T6P Eradicator Valkyrie', () => {
    it('has flying, lifelink and hexproof from planeswalkers', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eradicator Valkyrie', 'valkyrie')
      expect(JSON.stringify(game.view(game.find('valkyrie')).keywords)).toMatch(/Flying.*Lifelink|Lifelink.*Flying/s)
      expect(JSON.stringify(game.view(game.find('valkyrie')).keywords).toLowerCase()).toContain('hexproof from') // the qualifier is read from the Oracle text
    })
    it('after it attacked: sacrifice a creature so each opponent sacrifices a creature or planeswalker of their choice', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eradicator Valkyrie', 'valkyrie'); game.put(1, 'Grizzly Bears', 'fodder'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Jace Beleren', 'jace')
      game.attack('valkyrie'); game.drain()
      game.state.step = 'postcombatMain'
      game.act('valkyrie', { index: 0, costPayments: [{ cardIds: ['fodder'] }] }, ['jace'])
      expect(game.zone(1, 'graveyardCards')).toContain('fodder')
      expect(game.zone(2, 'graveyardCards')).toContain('jace')
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
    })
    it('can\'t be activated before it attacked, nor twice in a turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eradicator Valkyrie', 'valkyrie'); game.put(1, 'Grizzly Bears', 'fodder'); game.put(1, 'Grizzly Bears', 'fodder2'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('valkyrie', { index: 0, costPayments: [{ cardIds: ['fodder'] }] }).ok).toBe(false)
      game.attack('valkyrie'); game.drain()
      game.state.step = 'postcombatMain'
      game.act('valkyrie', { index: 0, costPayments: [{ cardIds: ['fodder'] }] })
      expect(game.activate('valkyrie', { index: 0, costPayments: [{ cardIds: ['fodder2'] }] }).ok).toBe(false)
    })
  })
})

describe("t6q-tavern-scoundrel", () => {
  // T6Q: Tavern Scoundrel (the trigger family `coinFlipWon`).
  const NAMES = ['Tavern Scoundrel', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const flipEvent = (seatId: number, won: boolean) => ({ type: 'coin-flipped', seatId, won, flips: [won] })

  describe('T6Q Tavern Scoundrel', () => {
    it('creates two Treasure tokens when you win a coin flip, not when you lose or an opponent wins', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tavern Scoundrel', 'scoundrel')
      game.trigger([flipEvent(1, false)]); game.drain()
      game.trigger([flipEvent(2, true)]); game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(0)
      game.trigger([flipEvent(1, true)]); game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(2)
    })
    it('flips a coin for {1}, {T} and sacrificing another permanent, and cannot sacrifice itself', () => {
      const outcomes = new Set<number>()
      for (let run = 0; run < 24; run += 1) {
        const game = familyTable(cards) as any
        game.put(1, 'Tavern Scoundrel', 'scoundrel'); game.put(1, 'Grizzly Bears', 'fodder')
        expect(game.activate('scoundrel', { costPayments: [{ cardIds: ['scoundrel'] }] }).ok).toBe(false)
        const result = game.activate('scoundrel', { costPayments: [{ cardIds: ['fodder'] }] })
        expect(result.ok, result.error).toBe(true)
        expect(game.zone(1, 'graveyardCards')).toContain('fodder')
        game.trigger(result.events ?? []); game.drain()
        // A won flip makes two Treasures (the trigger), a lost one none.
        outcomes.add(game.tokens(1, 'Treasure').length)
      }
      expect([...outcomes].sort()).toEqual([0, 2])
    })
  })
})

describe("t6r-koll-the-forgemaster", () => {
  // T6R: Koll, the Forgemaster.
  const NAMES = ['Koll, the Forgemaster', 'Grizzly Bears', 'Hill Giant', 'Pacifism', 'Bonesplitter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T6R Koll, the Forgemaster', () => {
    it('returns another nontoken creature you control to its owner\'s hand when it dies enchanted or equipped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Koll, the Forgemaster', 'koll'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Pacifism', 'aura'); game.find('aura').attachedToCardId = 'bears'
      game.kill('bears'); game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bears')
    })
    it('does the same for an equipped creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Koll, the Forgemaster', 'koll'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Bonesplitter', 'sword'); game.find('sword').attachedToCardId = 'bears'
      game.kill('bears'); game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')
    })
    it('leaves a plain creature, Koll itself and an opponent\'s creature in the graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Koll, the Forgemaster', 'koll'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Pacifism', 'aura'); game.find('aura').attachedToCardId = 'giant'
      game.put(1, 'Pacifism', 'kollaura'); game.find('kollaura').attachedToCardId = 'koll'
      game.kill('bears'); game.kill('giant'); game.kill('koll'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['bears', 'koll']))
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('gives +1/+1 to an enchanted or equipped creature token you control only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Koll, the Forgemaster', 'koll'); game.put(1, 'Grizzly Bears', 'plain'); game.find('plain').isToken = true
      game.put(1, 'Grizzly Bears', 'dressedToken'); game.find('dressedToken').isToken = true
      game.put(1, 'Bonesplitter', 'sword'); game.find('sword').attachedToCardId = 'dressedToken'
      game.put(1, 'Grizzly Bears', 'dressedCard'); game.put(1, 'Pacifism', 'aura'); game.find('aura').attachedToCardId = 'dressedCard'
      expect(game.view(game.find('plain')).power).toBe(2)
      expect(game.view(game.find('dressedToken')).power).toBe(3) // 2 and +1 from Koll (the raw attachment doesn't apply Bonesplitter's own bonus)
      expect(game.view(game.find('dressedCard')).power).toBe(2)
    })
  })
})

describe("t6s-rapid-augmenter", () => {
  // T6S: Rapid Augmenter (the object filter `basePowerIs`, the enters trigger's `cast: 'notCast'`).
  const NAMES = ['Rapid Augmenter', 'Grizzly Bears', 'Elvish Mystic', 'Llanowar Elves', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('T6S Rapid Augmenter', () => {
    it('gives another creature you control with base power 1 haste as it enters, not one with another power or an opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rapid Augmenter', 'augmenter')
      game.enter('Elvish Mystic', 'elf'); game.drain()
      expect(keywords(game, 'elf')).toContain('Haste')
      game.enter('Grizzly Bears', 'bears'); game.drain()
      expect(keywords(game, 'bears')).not.toContain('Haste')
      game.enter('Llanowar Elves', 'theirs', 2); game.drain()
      expect(keywords(game, 'theirs')).not.toContain('Haste')
    })
    it('gets a +1/+1 counter and can\'t be blocked when another creature enters without being cast, not when it was cast', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rapid Augmenter', 'augmenter')
      game.enter('Grizzly Bears', 'bears'); game.drain()
      expect(game.find('augmenter').plusOneCounters ?? game.find('augmenter').counters?.['+1/+1']).toBe(1)
      expect(keywords(game, 'augmenter')).toContain("Can't be blocked")
      const second = familyTable(cards) as any
      second.put(1, 'Rapid Augmenter', 'augmenter')
      second.run('Grizzly Bears')
      expect(second.find('augmenter').plusOneCounters ?? 0).toBe(0)
      expect(keywords(second, 'augmenter')).not.toContain("Can't be blocked")
    })
    it('ignores a creature an opponent controls entering without a cast', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rapid Augmenter', 'augmenter')
      game.enter('Grizzly Bears', 'theirs', 2); game.drain()
      expect(game.find('augmenter').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("t7a-classes", () => {
  // T7A: Bandit's Talent, Does Machines, Cool but Rude (Class levels as in A2F).
  const NAMES = ["Bandit's Talent", 'Does Machines', 'Cool but Rude', 'Island', 'Grizzly Bears', 'Mountain', 'Shock', 'Hill Giant', 'Sol Ring', 'Mind Stone']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 12 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const hand = (game: any, seatId: number, ...names: string[]) => names.map((name, index) => {
    const card = { ...structuredClone(cards.get(name)), id: `h${seatId}-${index}-${name}`, ownerSeatId: seatId, rotation: 0, damageMarked: 0, x: 0, y: 0 }
    game.seats[seatId - 1].handCards.push(card)
    return card.id
  })
  const levelUp = (game: any, id: string, index: number) => {
    game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1; game.state.stack = []
    const result = game.activate(id, { index }); expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain()
  }

  describe("T7A Bandit's Talent", () => {
    it('the opponent discards a nonland card instead of two cards, or two cards when they choose none', () => {
      const game = table()
      const [land, spell, extra] = hand(game, 2, 'Mountain', 'Grizzly Bears', 'Island')
      game.run("Bandit's Talent", {}, {}, [spell])
      expect(game.seats[1].graveyardCards.map((c: any) => c.id)).toEqual([spell])
      expect(game.seats[1].handCards).toHaveLength(2)
      const other = table()
      const [otherLand, , otherExtra] = hand(other, 2, 'Mountain', 'Grizzly Bears', 'Island')
      other.run("Bandit's Talent", {}, {}, [otherLand, otherExtra])
      expect(other.seats[1].handCards).toHaveLength(1)
      expect(other.seats[1].graveyardCards).toHaveLength(2)
      void land; void extra
    })
    it('level 2: an opponent with one or fewer cards in hand loses 2 life at their upkeep; level 1 does not', () => {
      const game = table()
      game.run("Bandit's Talent")
      const id = "Bandit's Talent-spell"
      const upkeep = () => { game.state.step = 'upkeep'; game.state.activeSeatId = 2; game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }]); game.drain() }
      upkeep()
      expect(game.seats[1].lifeTotal).toBe(20)
      levelUp(game, id, 0)
      hand(game, 2, 'Mountain', 'Island')
      upkeep()
      expect(game.seats[1].lifeTotal).toBe(20)
      game.seats[1].handCards.pop()
      upkeep()
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('level 3: draws an additional card for each opponent with one or fewer cards in hand', () => {
      const game = table()
      game.run("Bandit's Talent")
      const id = "Bandit's Talent-spell"
      levelUp(game, id, 0); levelUp(game, id, 1)
      const draw = () => { game.state.step = 'draw'; game.state.activeSeatId = 1; game.trigger([{ type: 'draw-step-begins', seatId: 1 }]); game.drain() }
      const before = game.seats[0].handCards.length
      draw()
      expect(game.seats[0].handCards.length).toBe(before + 1)
      hand(game, 2, 'Mountain', 'Island')
      const again = game.seats[0].handCards.length
      draw()
      expect(game.seats[0].handCards.length).toBe(again)
    })
  })

  describe('T7A Does Machines', () => {
    it('enters: mills two, draws two, discards two', () => {
      const game = table()
      hand(game, 1, 'Mountain')
      game.run('Does Machines', {}, {}, [])
      expect(game.seats[0].graveyardCards.length).toBeGreaterThanOrEqual(4)
      expect(game.seats[0].mainDeck).toHaveLength(8)
    })
    it('level 2 returns up to two artifact cards from the graveyard; level 3 animates an artifact at the beginning of combat', () => {
      const game = table()
      game.run('Does Machines')
      const id = 'Does Machines-spell'
      const rock = hand(game, 1, 'Sol Ring', 'Mind Stone')
      for (const cardId of rock) { const index = game.seats[0].handCards.findIndex((c: any) => c.id === cardId); game.seats[0].graveyardCards.push(game.seats[0].handCards.splice(index, 1)[0]) }
      const handBefore = game.seats[0].handCards.length
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1; game.state.stack = []
      const result = game.activate(id, { index: 0 }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain([rock])
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
    })
  })

  describe('T7A Does Machines level 3', () => {
    it('puts three +1/+1 counters on a target artifact at the beginning of combat; a noncreature one becomes a 0/0 Robot; not before level 3', () => {
      const game = table()
      game.run('Does Machines')
      const ring = game.put(1, 'Sol Ring', 'ring')
      const combat = (answers: any[] = ['ring']) => { game.state.step = 'beginningOfCombat'; game.state.activeSeatId = 1; game.trigger([{ type: 'beginning-of-combat', seatId: 1 }]); game.drain(answers) }
      combat([])
      expect(ring.plusOneCounters ?? 0).toBe(0)
      setClassLevel(game.find('Does Machines-spell'), 3)
      combat()
      expect(ring.plusOneCounters).toBe(3)
      const view = game.view(ring)
      expect(view.types ?? view.typeLine).toBeTruthy()
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(JSON.stringify(view)).toContain('Robot')
    })
  })

  describe('T7A Cool but Rude', () => {
    it('level 2: each discard deals 2 damage to each opponent; level 1 does not', () => {
      const game = table()
      game.run('Cool but Rude')
      hand(game, 1, 'Mountain')
      game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'x', cardName: 'Mountain' }]); game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
      levelUp(game, 'Cool but Rude-spell', 0)
      game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'x', cardName: 'Mountain' }]); game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('level 3: searches for a card, then discards a card at random', () => {
      const game = table()
      game.run('Cool but Rude')
      levelUp(game, 'Cool but Rude-spell', 0)
      const handBefore = game.seats[0].handCards.length
      const libBefore = game.seats[0].mainDeck.length
      levelUp(game, 'Cool but Rude-spell', 1)
      expect(game.seats[0].mainDeck.length).toBe(libBefore - 1)
      expect(game.seats[0].handCards.length).toBe(handBefore)
      expect(game.seats[0].graveyardCards.length).toBe(1)
    })
    it('level 1: whenever you attack, you may discard a card; if you do, draw a card (declining does nothing)', () => {
      const game = table()
      game.run('Cool but Rude'); game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').enteredTurnNumber = 0
      const [discard] = hand(game, 1, 'Mountain')
      const before = game.seats[0].handCards.length
      game.attack('bears'); game.drain([discard])
      expect(game.seats[0].graveyardCards.map((c: any) => c.id)).toContain(discard)
      expect(game.seats[0].handCards.map((c: any) => c.id)).not.toContain(discard)
      expect(game.seats[0].handCards.length).toBe(before)
      const declined = table()
      declined.run('Cool but Rude'); declined.put(1, 'Grizzly Bears', 'bears'); declined.find('bears').enteredTurnNumber = 0
      const [kept] = hand(declined, 1, 'Mountain')
      const count = declined.seats[0].handCards.length
      declined.attack('bears'); declined.drain(['decline'])
      expect(declined.seats[0].handCards.map((c: any) => c.id)).toContain(kept)
      expect(declined.seats[0].handCards.length).toBe(count)
    })
  })
})

describe("t7b-static-and-trigger-names", () => {
  // T7B: Private Eye, Martha Jones, Kodama of the Center Tree, Phage the Untouchable, Helix Pinnacle.
  const NAMES = ['Private Eye', 'Martha Jones', 'Kodama of the Center Tree', 'Phage the Untouchable', 'Helix Pinnacle', 'Divination', 'Island', 'Grizzly Bears', 'Hill Giant',
    'Ghost Council of Orzhova', 'Hunted Lammasu', 'Kami of Old Stone', 'Wall of Omens', 'Reanimate', 'Clue Token Source', 'Axebane Stag']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES.filter((name) => name !== 'Clue Token Source')) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 12 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const kw = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('T7B Private Eye', () => {
    it('gives other Detectives you control +1/+1 (not itself, not an opponent\'s)', () => {
      const game = table()
      game.put(1, 'Private Eye', 'eye')
      game.put(1, 'Private Eye', 'eye2')
      game.put(2, 'Private Eye', 'theirs')
      expect([game.view(game.find('eye')).power, game.view(game.find('eye2')).power]).toEqual([4, 4])
      expect(game.view(game.find('theirs')).power).toBe(3)
    })
    it('the second card drawn each turn makes a target Detective unblockable; the first does not', () => {
      const game = table()
      game.put(1, 'Private Eye', 'eye')
      game.put(2, 'Private Eye', 'other')
      game.run('Divination', {}, {}, ['other'])
      expect(kw(game, 'other')).toContain("Can't be blocked")
      expect(kw(game, 'eye')).not.toContain("Can't be blocked")
      // a single draw is not the second card
      const one = table(); one.put(1, 'Private Eye', 'eye')
      one.run('Wall of Omens')
      expect(kw(one, 'eye')).not.toContain("Can't be blocked")
    })
  })

  describe('T7B Martha Jones', () => {
    it('investigates as it enters, and a sacrificed Clue makes her and one other creature unblockable', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Martha Jones')
      const clues = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Clue')
      expect(clues).toHaveLength(1)
      const act = game.activate(clues[0].id, { index: 0 }); expect(act.ok, act.error).toBe(true)
      game.trigger(act.events ?? []); game.drain(['bears'])
      expect(kw(game, 'bears')).toContain("Can't be blocked")
      expect(kw(game, 'Martha Jones-spell')).toContain("Can't be blocked")
    })
    it('sacrificing a Clue that is also a creature triggers once', () => {
      const game = table()
      game.put(1, 'Martha Jones', 'martha'); game.run('Martha Jones')
      const clue = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Clue')
      Object.assign(clue, { type_line: 'Token Artifact Creature — Clue', power: '1', toughness: '1' })
      const sacrificed: any = sacrificePermanentForRules(game.seats, game.state, clue.id)
      expect(sacrificed.event.type).toBe('creature-died')
      game.trigger([sacrificed.event])
      expect(game.state.stack.filter((object: any) => object.sourceCardId === 'martha')).toHaveLength(1)
    })
    it('a Clue an opponent sacrifices does nothing', () => {
      const game = table()
      game.put(1, 'Martha Jones', 'martha')
      game.trigger([{ type: 'permanent-sacrificed', seatId: 2, cardId: 'x', cardName: 'Clue', subtypes: ['Clue'] }]); game.drain()
      expect(kw(game, 'martha')).not.toContain("Can't be blocked")
    })
  })

  describe('T7B Kodama of the Center Tree', () => {
    it('is as big as the Spirits you control', () => {
      const game = table()
      game.put(1, 'Kodama of the Center Tree', 'kodama')
      expect(game.view(game.find('kodama')).power).toBe(1)
      game.put(1, 'Kami of Old Stone', 'kami')
      game.put(2, 'Kami of Old Stone', 'theirs')
      expect([game.view(game.find('kodama')).power, game.view(game.find('kodama')).toughness]).toEqual([2, 2])
    })
    it('soulshift X: when it dies, returns a Spirit card with mana value X or less (X counts the Spirits you control)', () => {
      const game = table()
      game.put(1, 'Kodama of the Center Tree', 'kodama')
      game.put(1, 'Kami of Old Stone', 'kami')
      game.put(1, 'Kami of Old Stone', 'kami2')
      game.put(1, 'Ghost Council of Orzhova', 'council', 'graveyardCards').cmc = 3
      game.put(1, 'Kami of Old Stone', 'smallKami', 'graveyardCards').cmc = 2
      game.kill('kodama')
      game.drain()
      expect(game.ids(game.seats[0].handCards)).toContain('smallKami')
      expect(game.ids(game.seats[0].handCards)).not.toContain('council')
    })
  })

  describe('T7B Phage the Untouchable', () => {
    it('cast from the hand it stays; put onto the battlefield from the graveyard, or cast from elsewhere, you lose the game', () => {
      const cast = table()
      cast.run('Phage the Untouchable')
      expect(cast.seats[0].pendingLossReason).toBeUndefined()
      const dropped = table()
      const phage = dropped.put(1, 'Phage the Untouchable', 'phage', 'graveyardCards')
      dropped.seats[0].graveyardCards.splice(0, 1); dropped.seats[0].battlefieldCards.push(phage)
      dropped.trigger([{ type: 'permanent-entered', cardId: 'phage', seatId: 1, enteredFromZone: 'graveyard' }]); dropped.drain()
      expect(dropped.seats[0].pendingLossReason ?? dropped.seats[0].isEliminated).toBeTruthy()
    })
    it('combat damage destroys a creature it damages and makes a damaged player lose the game', () => {
      const game = table()
      game.put(1, 'Phage the Untouchable', 'phage'); ready(game, 'phage')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'phage'); runTo(game, 'declareBlockers')
      block(game, 'giant', 'phage')
      finishBlocks(game); dealCombatDamage(game); game.drain()
      expect(game.find('giant')).toBeUndefined()
      const open = table()
      open.put(1, 'Phage the Untouchable', 'phage'); ready(open, 'phage')
      attack(open, 'phage'); finishBlocks(open); dealCombatDamage(open); open.drain()
      expect(open.seats[1].pendingLossReason ?? open.seats[1].isEliminated).toBeTruthy()
      expect(open.seats[0].pendingLossReason).toBeUndefined()
    })
  })

  describe('T7B Helix Pinnacle', () => {
    it('{X} puts X tower counters on it; at 100 or more on your upkeep you win, at 99 you do not', () => {
      const game = table()
      game.run('Helix Pinnacle')
      const id = 'Helix Pinnacle-spell'
      const act = game.activate(id, { index: 0, xValue: 3 }); expect(act.ok, act.error).toBe(true)
      game.trigger(act.events ?? []); game.drain()
      expect(game.find(id).counters?.tower ?? game.find(id).towerCounters).toBe(3)
      // the upkeep of the Pinnacle's controller: seat 2 owns another one, driven through the real turn steps
      const other = table()
      const pin = other.put(2, 'Helix Pinnacle', 'pin'); pin.counters = { tower: 99 }
      const toUpkeep = () => { advance(other, 'postcombatMain'); other.drain(); runTo(other, 'upkeep'); expect(other.state.activeSeatId).toBe(2); other.drain() }
      toUpkeep()
      expect(other.state.gameOver).toBeFalsy()
      const again = table()
      const pin2 = again.put(2, 'Helix Pinnacle', 'pin'); pin2.counters = { tower: 100 }
      advance(again, 'postcombatMain'); again.drain(); runTo(again, 'upkeep'); again.drain()
      expect(again.state.gameOver).toBe(true)
      expect(again.state.winnerSeatId).toBe(2)
    })
  })
})

describe("t7c-counters-and-tokens", () => {
  // T7C: Woolly Razorback, Trade Caravan, Rosie Cotton of South Lane.
  const NAMES = ['Woolly Razorback', 'Trade Caravan', 'Rosie Cotton of South Lane', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Raise the Alarm']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const blockWith = (game: any, blockerId: string, attackerId: string, seatId: number) => {
    const result: any = declareBlocker(game.seats, game.state, seatId, blockerId, attackerId)
    expect(result.ok, result.error).toBe(true)
    Object.assign(game.state, result.turnState ?? {})
    game.trigger(result.events ?? [])
  }
  const counters = (card: any, kind: string) => getCounterAmount(card, kind)

  describe('T7C Woolly Razorback', () => {
    it('enters with three ice counters: it has defender and deals no combat damage; a block removes one counter at a time', () => {
      const game = table()
      game.run('Woolly Razorback')
      const razor = game.find('Woolly Razorback-spell')
      expect(counters(razor, 'ice')).toBe(3)
      expect(JSON.stringify(game.view(razor).keywords)).toContain('Defender')
      game.put(2, 'Grizzly Bears', 'bears'); game.find('bears').enteredTurnNumber = 0
      attackAs(game, 2, 'bears')
      runTo(game, 'declareBlockers')
      blockWith(game, 'Woolly Razorback-spell', 'bears', 1)
      finishBlocks(game); game.drain()
      expect(counters(razor, 'ice')).toBe(2)
      dealCombatDamage(game); game.drain()
      expect(game.find('bears')).toBeTruthy()
      expect(razor.damageMarked).toBe(2)
    })
    it('with no ice counter left it loses defender and deals its combat damage', () => {
      const game = table()
      game.put(1, 'Woolly Razorback', 'razor'); 
      game.put(2, 'Grizzly Bears', 'bears'); game.find('bears').enteredTurnNumber = 0
      expect(JSON.stringify(game.view(game.find('razor')).keywords ?? [])).not.toContain('Defender')
      attackAs(game, 2, 'bears')
      runTo(game, 'declareBlockers')
      blockWith(game, 'razor', 'bears', 1)
      finishBlocks(game); game.drain(); dealCombatDamage(game); game.drain()
      expect(game.find('bears')).toBeUndefined()
    })
  })

  describe('T7C Trade Caravan', () => {
    it('gets a currency counter in your upkeep, and two of them untap a basic land during an opponent\'s upkeep only', () => {
      const game = table()
      game.put(1, 'Trade Caravan', 'caravan'); adjustPermanentCounter(game.find('caravan'), 'currency', 2)
      const land = game.put(1, 'Forest', 'forest'); land.rotation = 90
      const early = game.activate('caravan', { index: 0, targetCardId: 'forest' })
      expect(early.ok).toBe(false)
      advance(game, 'postcombatMain'); game.drain(); runTo(game, 'upkeep')
      expect(game.state.activeSeatId).toBe(2)
      game.state.prioritySeatId = 1
      const done = game.activate('caravan', { index: 0, targetCardId: 'forest' }); expect(done.ok, done.error).toBe(true)
      game.trigger(done.events ?? []); game.drain()
      expect(land.rotation).toBe(0)
      expect(counters(game.find('caravan'), 'currency')).toBe(0)
      land.rotation = 90
      expect(game.activate('caravan', { index: 0, targetCardId: 'forest' }).ok).toBe(false)
    })
    it('puts a currency counter on itself at the beginning of your upkeep', () => {
      const game = table()
      game.put(2, 'Trade Caravan', 'caravan')
      advance(game, 'postcombatMain'); game.drain(); runTo(game, 'upkeep'); game.drain()
      expect(game.state.activeSeatId).toBe(2)
      expect(counters(game.find('caravan'), 'currency')).toBe(1)
      game.put(1, 'Trade Caravan', 'mine')
      expect(counters(game.find('mine'), 'currency')).toBe(0)
    })
  })

  describe('T7C Rosie Cotton of South Lane', () => {
    it('makes a Food as it enters and puts a +1/+1 counter on another creature of yours for it; a token an opponent creates does nothing', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Rosie Cotton of South Lane', {}, {}, [])
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Food')).toHaveLength(1)
      expect(counters(game.find('bears'), '+1/+1')).toBe(1)
      const rosie = game.find('Rosie Cotton of South Lane-spell')
      expect(counters(rosie, '+1/+1')).toBe(0)
      game.run('Raise the Alarm')
      expect(game.tokens(1, 'Soldier')).toHaveLength(2)
      const after = counters(game.find('bears'), '+1/+1')
      expect(after).toBe(3)
      expect(counters(rosie, '+1/+1')).toBe(0)
    })
  })
})

describe("t7d-counters-sagas-and-exile", () => {
  // T7D: Chance Encounter, Summon: Leviathan, Summon: Valefor.
  const NAMES = ['Chance Encounter', 'Summon: Leviathan', 'Summon: Valefor', 'Grizzly Bears', 'Hill Giant', 'Island', 'Wall of Omens', 'Cancel', 'Lord of Atlantis', 'Man-o\'-War', 'Serra Angel',
    'Ghoulcaller\'s Chant', 'Dread Wanderer', 'Clue Source']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES.filter((name) => name !== 'Clue Source')) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 12 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const flip = (seatId: number, won: boolean) => ({ type: 'coin-flipped', seatId, won, flips: [won] })
  const counters = (card: any, kind: string) => getCounterAmount(card, kind)

  describe('T7D Chance Encounter', () => {
    it('a won coin flip of yours adds a luck counter; a lost flip or an opponent\'s win does not', () => {
      const game = table()
      game.put(1, 'Chance Encounter', 'ce')
      game.trigger([flip(1, true)]); game.drain()
      game.trigger([flip(1, false)]); game.drain()
      game.trigger([flip(2, true)]); game.drain()
      expect(counters(game.find('ce'), 'luck')).toBe(1)
    })
    it('at your upkeep with ten or more luck counters you win; with nine you do not', () => {
      const nine = table()
      const pin = nine.put(2, 'Chance Encounter', 'ce'); adjustPermanentCounter(pin, 'luck', 9)
      advance(nine, 'postcombatMain'); nine.drain(); runTo(nine, 'upkeep'); nine.drain()
      expect(nine.state.activeSeatId).toBe(2)
      expect(nine.state.gameOver).toBeFalsy()
      const ten = table()
      const ce = ten.put(2, 'Chance Encounter', 'ce'); adjustPermanentCounter(ce, 'luck', 10)
      advance(ten, 'postcombatMain'); ten.drain(); runTo(ten, 'upkeep'); ten.drain()
      expect(ten.state.gameOver).toBe(true)
      expect(ten.state.winnerSeatId).toBe(2)
    })
  })

  describe('T7D Summon: Leviathan', () => {
    it('chapter I returns each creature that is not a Kraken, Leviathan, Merfolk, Octopus or Serpent (any controller)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Lord of Atlantis', 'lord'); game.put(1, "Man-o'-War", 'mow')
      game.run('Summon: Leviathan')
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(2, 'handCards')).toContain('giant')
      expect(game.zone(2, 'handCards')).not.toContain('lord')
      expect(game.find('lord')).toBeTruthy()
      expect(game.find('Summon: Leviathan-spell')).toBeTruthy()
    })
    it('chapter II: until end of turn, a Kraken, Leviathan, Merfolk, Octopus or Serpent attacking draws a card; another creature attacking does not', () => {
      const game = table()
      game.run('Summon: Leviathan')
      game.put(1, 'Lord of Atlantis', 'lord'); game.put(1, 'Grizzly Bears', 'bears')
      game.find('lord').enteredTurnNumber = 0; game.find('bears').enteredTurnNumber = 0
      game.step('draw'); game.drain()
      const hand = game.seats[0].handCards.length
      attack(game, 'bears'); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
      const other = table()
      other.run('Summon: Leviathan')
      other.put(1, 'Lord of Atlantis', 'lord'); other.find('lord').enteredTurnNumber = 0
      other.step('draw'); other.drain()
      const before = other.seats[0].handCards.length
      attack(other, 'lord'); other.drain()
      expect(other.seats[0].handCards.length).toBe(before + 1)
    })
  })

  describe('T7D Summon: Valefor', () => {
    it('chapter I: each opponent returns a creature with the greatest mana value among their creatures', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears').cmc = 2
      game.put(2, 'Serra Angel', 'angel').cmc = 5
      game.put(2, 'Hill Giant', 'giant').cmc = 5
      game.put(1, 'Hill Giant', 'mine').cmc = 7
      game.run('Summon: Valefor', {}, {}, ['giant'])
      expect(game.zone(2, 'handCards')).toEqual(['giant'])
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('angel')).toBeTruthy()
      expect(game.find('mine')).toBeTruthy()
      const single = table()
      single.put(2, 'Grizzly Bears', 'bears').cmc = 2
      single.put(2, 'Serra Angel', 'angel').cmc = 5
      single.run('Summon: Valefor')
      expect(single.zone(2, 'handCards')).toEqual(['angel'])
    })
    it('chapter II: taps up to one target creature and puts a stun counter on it', () => {
      const game = table()
      game.run('Summon: Valefor', {}, {}, [])
      game.put(2, 'Grizzly Bears', 'bears')
      game.step('draw'); game.drain([['bears']])
      expect(getCounterAmount(game.find('bears'), 'stun')).toBe(1)
      expect(game.find('bears').rotation).toBe(90)
    })
  })
})

describe("t7e-exile-and-steal", () => {
  // T7E: Lumbering Battlement, Brainstealer Dragon.
  const NAMES = ['Lumbering Battlement', 'Brainstealer Dragon', 'Grizzly Bears', 'Hill Giant', 'Island', 'Raise the Alarm', 'Control Magic', 'Sol Ring', 'Mind Control']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }

  describe('T7E Lumbering Battlement', () => {
    it('exiles the chosen other nontoken creatures you control (tokens and opposing creatures are not offered); it gets +2/+2 for each; they return when it leaves', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Raise the Alarm')
      game.put(1, 'Lumbering Battlement', 'battlement')
      game.trigger([{ type: 'permanent-entered', cardId: 'battlement', seatId: 1, ownerSeatId: 1, cardName: 'Lumbering Battlement', sourceZone: 'hand' }])
      game.resolve()
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((o: any) => o.id)
      expect(options.sort()).toEqual(['bears', 'giant'])
      game.drain([['bears', 'giant']])
      expect(game.zone(1, 'exileCards').sort()).toEqual(['bears', 'giant'])
      expect(game.tokens(1, 'Soldier')).toHaveLength(2)
      expect(game.find('theirs')).toBeTruthy()
      const view = game.view(game.find('battlement'))
      expect([view.power, view.toughness]).toEqual([8, 9])
      game.kill('battlement'); game.drain()
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('giant')).toBeTruthy()
    })
    it('RV36S: exiles nothing when it left the battlefield before the enter trigger resolved (610.3c)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Lumbering Battlement', 'battlement')
      game.trigger([{ type: 'permanent-entered', cardId: 'battlement', seatId: 1, ownerSeatId: 1, cardName: 'Lumbering Battlement', sourceZone: 'hand' }])
      game.kill('battlement')
      expect(game.find('battlement')).toBeUndefined()
      game.drain([['bears', 'giant']])
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('giant')).toBeTruthy()
      expect(game.zone(1, 'exileCards')).toEqual([])
    })
    it('may exile none: it stays 4/5', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Lumbering Battlement', 'battlement')
      game.trigger([{ type: 'permanent-entered', cardId: 'battlement', seatId: 1, ownerSeatId: 1, cardName: 'Lumbering Battlement', sourceZone: 'hand' }])
      game.drain([[]])
      expect(game.find('bears')).toBeTruthy()
      expect([game.view(game.find('battlement')).power, game.view(game.find('battlement')).toughness]).toEqual([4, 5])
    })
  })

  describe('T7E Brainstealer Dragon', () => {
    it('at your end step exiles the top card of each opponent\'s library, playable by you with mana of any color', () => {
      const game = table()
      game.put(1, 'Brainstealer Dragon', 'dragon')
      const top = game.seats[1].mainDeck[game.seats[1].mainDeck.length - 1].id
      game.step('postcombatMain'); game.drain()
      const exiled = [...game.seats[0].exileCards, ...game.seats[1].exileCards]
      expect(game.ids(exiled)).toEqual([top])
      expect(exiled[0].landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', anyColorMana: true })
      expect(exiled[0].ownerSeatId).toBe(2)
      expect(game.seats[1].mainDeck).toHaveLength(5)
      expect(game.seats[0].mainDeck).toHaveLength(6)
    })
    it('a nonland permanent an opponent owns that enters under your control costs its owner life equal to its mana value; your own and lands do not', () => {
      const game = table()
      game.put(1, 'Brainstealer Dragon', 'dragon')
      const stolen = game.put(1, 'Hill Giant', 'stolen'); stolen.ownerSeatId = 2; stolen.cmc = 4
      game.trigger([{ type: 'permanent-entered', cardId: 'stolen', seatId: 1, ownerSeatId: 2, cardName: 'Hill Giant', sourceZone: 'battlefield' }]); game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].lifeTotal).toBe(20)
      const mine = game.put(1, 'Grizzly Bears', 'mine'); mine.cmc = 2
      game.trigger([{ type: 'permanent-entered', cardId: 'mine', seatId: 1, ownerSeatId: 1, cardName: 'Grizzly Bears', sourceZone: 'hand' }]); game.drain()
      const land = game.put(1, 'Island', 'land'); land.ownerSeatId = 2
      game.trigger([{ type: 'permanent-entered', cardId: 'land', seatId: 1, ownerSeatId: 2, cardName: 'Island', sourceZone: 'battlefield' }]); game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })
})
