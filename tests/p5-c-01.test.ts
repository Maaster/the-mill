// Consolidated test suite (10 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { table as makeTable } from './support/c3-table'
import { resolveLandcycling, resolveInspection } from '../server/table/library-actions.mjs'
import { activateLandAbility, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { getCardSpellDefinition, getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { deriveCardCharacteristics, hasKeyword } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'

describe("c10b-authored-permanents", () => {
  // C10B: authored definitions for permanents with one blocking family (a second target, a land search into hand, counters moved onto a creature).
  let cards: Map<string, any>
  const NAMES = ['Path to the World Tree', 'Black Panther, Wakandan King', 'Grizzly Bears', 'Island', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  // The shared table helper has no second target, so this calls the rules engine with it.
  const activateTwo = (game: any, cardId: string, targetCardId?: string, secondTargetCardId?: string, targetSeatId?: number) =>
    activateLandAbility(game.seats, game.state, 1, cardId, 0, targetCardId, undefined, targetSeatId, undefined, undefined, undefined,
      undefined, undefined, undefined, secondTargetCardId) as any

  describe('C10B permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Path to the World Tree', { green: 8 }], ['Black Panther, Wakandan King', { green: 8, white: 8 }]] as const) {
        const game = table()
        const casted = game.cast(1, name, 'card')
        expect(casted?.ok, `${name}: ${casted?.error}`).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Path to the World Tree', () => {
    it('searches for a basic land card into your hand when it enters', () => {
      const game = table()
      game.put(1, 'Path to the World Tree', 'path')
      game.put(1, 'Forest', 'forest', 'mainDeck')
      game.trigger([{ type: 'permanent-entered', cardId: 'path', seatId: 1 }])
      expect(game.resolve()).toMatchObject({ pendingLibrarySearch: true })
      // Only a basic land card is a legal choice.
      const bear = game.put(1, 'Grizzly Bears', 'library-bear', 'mainDeck')
      expect(resolveLandcycling(game.seats[0], bear.id, Math.random, false, game.state, game.seats).ok).toBe(false)
      expect(resolveLandcycling(game.seats[0], 'forest', Math.random, false, game.state, game.seats).ok).toBe(true)
      expect(game.ids(game.seats[0].handCards)).toContain('forest')
    })
    it('sacrifices for life, cards, an opponent drain, damage and a Bear token', () => {
      const game = table()
      game.put(1, 'Path to the World Tree', 'path')
      game.put(2, 'Grizzly Bears', 'theirs')
      const activated = activateTwo(game, 'path', undefined, 'theirs', 2)
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'path')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('theirs')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Bear')).toHaveLength(1)
    })
  })

  describe('Black Panther, Wakandan King', () => {
    it('puts a +1/+1 counter on a land you control when a creature you control enters', () => {
      const game = table()
      game.put(1, 'Black Panther, Wakandan King', 'panther')
      game.put(1, 'Island', 'land')
      game.put(1, 'Grizzly Bears', 'bear')
      game.trigger([{ type: 'permanent-entered', cardId: 'bear', seatId: 1 }])
      expect(game.state.stack).toHaveLength(1)
      game.answer(1, { value: 'land' })
      game.resolve()
      expect(game.onBattlefield(1, 'land').plusOneCounters).toBe(1)
    })
    it("ignores an opponent's creature entering", () => {
      const game = table()
      game.put(1, 'Black Panther, Wakandan King', 'panther')
      game.put(1, 'Island', 'land')
      game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack).toHaveLength(0)
    })
    it('moves the land counters onto a creature, then gains that much life and draws a card', () => {
      const game = table()
      game.put(1, 'Black Panther, Wakandan King', 'panther')
      const land = game.put(1, 'Island', 'land')
      land.plusOneCounters = 3
      game.put(1, 'Grizzly Bears', 'bear')
      const activated = activateTwo(game, 'panther', 'land', 'bear')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'land').plusOneCounters ?? 0).toBe(0)
      expect(game.onBattlefield(1, 'bear').plusOneCounters).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[0].handCards).toHaveLength(1)
    })
    it('gains nothing when the land has no counters', () => {
      const game = table()
      game.put(1, 'Black Panther, Wakandan King', 'panther')
      game.put(1, 'Island', 'land')
      game.put(1, 'Grizzly Bears', 'bear')
      activateTwo(game, 'panther', 'land', 'bear')
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[0].handCards).toHaveLength(0)
    })
  })
})

describe("c11a-authored-spells", () => {
  // C11A: authored instants and sorceries (spellAbility, as AS2): edicts, searches, graveyard returns, damage and mills.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Smallpox', 'Map the Frontier', 'Unlicensed Disintegration', 'Replenish', "Chandra's Revolution",
      "Rakdos's Return", 'Maddening Cacophony', 'Deadly Plot', "Mordenkainen's Polymorph", 'Incite Rebellion', 'Wreck and Rebuild',
      "Hapatra's Mark", 'Walking Corpse', 'Serra Angel', 'Second Harvest',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Glorious Anthem'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const find = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)

  describe('C11A authored spells', () => {
    it('Smallpox makes each player lose 1 life, discard, sacrifice a creature and then a land', () => {
      const game = table((copy, seats) => {
        seats[0].handCards.push(copy('Forest', 'h1', 1))
        seats[1].handCards.push(copy('Forest', 'h2', 2))
      })
      const cast = game.cast('Smallpox')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['h1', 'h2', 'bears-1', 'bears-2', 'forest-1', 'forest-2'])
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.ids(1, 'handCards')).toEqual([])
      expect(game.ids(2, 'handCards')).toEqual([])
      expect(game.ids(1, 'graveyardCards')).toContain('h1')
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(1)).not.toContain('forest-1')
      expect(game.ids(2)).not.toContain('forest-2')
      expect(game.ids(2)).toContain('giant-2')
    })

    it('Map the Frontier puts up to two basic lands onto the battlefield tapped', () => {
      const game = table()
      const cast = game.cast('Map the Frontier')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['deck-1-1', 'deck-1-2'])
      const fetched = game.seats[0].battlefieldCards.filter((card: any) => /^deck-1-/.test(card.id))
      expect(fetched.length).toBe(2)
      expect(fetched.every((card: any) => card.rotation === 90)).toBe(true)
    })

    it('Unlicensed Disintegration destroys a creature and deals 3 to its controller only with an artifact', () => {
      const withArtifact = table()
      const cast = withArtifact.cast('Unlicensed Disintegration', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      withArtifact.resolve()
      expect(withArtifact.ids(2)).not.toContain('giant-2')
      expect(withArtifact.seats[1].lifeTotal).toBe(17)
      const without = table((copy, seats) => { seats[0].battlefieldCards = seats[0].battlefieldCards.filter((card: any) => card.id !== 'ring-1') })
      expect(without.cast('Unlicensed Disintegration', { targetCardId: 'giant-2' }).ok).toBe(true)
      without.resolve()
      expect(without.ids(2)).not.toContain('giant-2')
      expect(without.seats[1].lifeTotal).toBe(20)
      expect(withArtifact.cast('Unlicensed Disintegration', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Replenish returns every enchantment card from your graveyard to the battlefield', () => {
      const game = table((copy, seats) => seats[0].graveyardCards.push(copy('Glorious Anthem', 'anthem-g', 1), copy('Grizzly Bears', 'bears-g', 1)))
      const cast = game.cast('Replenish')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('anthem-g')
      expect(game.ids(1)).not.toContain('bears-g')
      expect(game.ids(1, 'graveyardCards')).toContain('bears-g')
    })

    it("Chandra's Revolution deals 4 damage to a creature and keeps a tapped land from untapping", () => {
      const game = table()
      const cast = game.cast("Chandra's Revolution", { targetCardId: 'giant-2', secondTargetCardId: 'forest-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      const forest = find(game, 2, 'forest-2')
      expect(forest.rotation).toBe(90)
      expect(JSON.stringify(forest)).toMatch(/untap/i)
      expect(game.cast("Chandra's Revolution", { targetCardId: 'forest-2', secondTargetCardId: 'forest-1' }).ok).toBe(false)
      expect(game.cast("Chandra's Revolution", { targetCardId: 'giant-1', secondTargetCardId: 'bears-1' }).ok).toBe(false)
    })

    it("Rakdos's Return damages an opponent or planeswalker for X and its controller discards X", () => {
      const game = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'h1', 2), copy('Forest', 'h2', 2), copy('Forest', 'h3', 2)))
      const cast = game.cast("Rakdos's Return", { targetSeatId: 2 }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.ids(2, 'handCards').length).toBe(1)
      const walker = table((copy, seats) => {
        seats[1].handCards.push(copy('Forest', 'h1', 2), copy('Forest', 'h2', 2))
        seats[1].battlefieldCards.find((card: any) => card.id === 'jace-2').numberCounter = 3
      })
      expect(walker.cast("Rakdos's Return", { targetCardId: 'jace-2' }, { xValue: 1 }).ok).toBe(true)
      walker.resolve()
      expect(find(walker, 2, 'jace-2').numberCounter).toBe(2)
      expect(walker.ids(2, 'handCards').length).toBe(1)
      expect(walker.seats[1].lifeTotal).toBe(20)
      // BF2: any planeswalker, your own too; not yourself.
      expect(table().cast("Rakdos's Return", { targetSeatId: 1 }, { xValue: 1 }).ok).toBe(false)
      expect(walker.cast("Rakdos's Return", { targetCardId: 'jace-1' }, { xValue: 1 }).ok).toBe(true)
    })

    it('Maddening Cacophony mills eight, or half the library rounded up when kicked', () => {
      const deck = (copy: any, seats: any[]) => { seats[1].mainDeck = Array.from({ length: 11 }, (_, index) => copy('Island', `d2-${index}`, 2)) }
      const plain = table(deck)
      expect(plain.cast('Maddening Cacophony').ok).toBe(true)
      plain.resolve()
      expect(plain.seats[1].mainDeck.length).toBe(3)
      expect(plain.seats[1].graveyardCards.length).toBe(9)
      const kicked = table(deck)
      const cast = kicked.cast('Maddening Cacophony', {}, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      kicked.resolve()
      expect(kicked.seats[1].mainDeck.length).toBe(5)
      expect(kicked.seats[0].mainDeck.length).toBe(3)
    })

    it('Deadly Plot destroys a creature or planeswalker, or returns a Zombie tapped', () => {
      const destroy = table()
      expect(destroy.cast('Deadly Plot', { targetCardId: 'jace-2' }, { modeIndexes: [0] }).ok).toBe(true)
      destroy.resolve()
      expect(destroy.ids(2)).not.toContain('jace-2')
      expect(destroy.cast('Deadly Plot', { targetCardId: 'forest-2' }, { modeIndexes: [0] }).ok).toBe(false)
      const zombie = table((copy, seats) => seats[0].graveyardCards.push(copy('Walking Corpse', 'zombie-g', 1), copy('Grizzly Bears', 'bears-g', 1)))
      expect(zombie.cast('Deadly Plot', { targetCardId: 'bears-g' }, { modeIndexes: [1] }).ok).toBe(false)
      const cast = zombie.cast('Deadly Plot', { targetCardId: 'zombie-g' }, { modeIndexes: [1] })
      expect(cast.ok, cast.error).toBe(true)
      zombie.resolve()
      expect(find(zombie, 1, 'zombie-g').rotation).toBe(90)
    })

    it("Mordenkainen's Polymorph makes a creature a 4/4 flying Dragon until end of turn", () => {
      const game = table()
      const cast = game.cast("Mordenkainen's Polymorph", { targetCardId: 'bears-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const derived: any = deriveCardCharacteristics(find(game, 2, 'bears-2'), game.state.continuousEffects, game.seats, game.state)
      expect(derived.power).toBe(4)
      expect(derived.toughness).toBe(4)
      expect(derived.typeLine).toMatch(/Dragon/)
      expect(derived.typeLine).not.toMatch(/Bear/)
      expect(derived.keywords).toContain('Flying')
      expect(game.cast("Mordenkainen's Polymorph", { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Incite Rebellion damages each player and their creatures by their creature count', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)))
      const cast = game.cast('Incite Rebellion')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // Seat 1 controls 2 creatures (Bears 2/2, Giant 3/3), seat 2 controls 3 (Bears, Giant, Angel 4/4).
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(1)).toContain('giant-1')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).toContain('angel-2')
    })

    it('Wreck and Rebuild destroys an artifact or mills and returns a land tapped, and has flashback', () => {
      const destroy = table()
      expect(destroy.cast('Wreck and Rebuild', { targetCardId: 'ring-2' }, { modeIndexes: [0] }).ok).toBe(true)
      destroy.resolve()
      expect(destroy.ids(2)).not.toContain('ring-2')
      expect(destroy.cast('Wreck and Rebuild', { targetCardId: 'giant-2' }, { modeIndexes: [0] }).ok).toBe(false)
      const mill = table()
      expect(mill.cast('Wreck and Rebuild', {}, { modeIndexes: [1] }).ok).toBe(true)
      mill.resolve(['grave-1'])
      expect(mill.ids(1)).toContain('grave-1')
      expect(find(mill, 1, 'grave-1').rotation).toBe(90)
      expect(mill.seats[0].mainDeck.length).toBe(0)
      expect(getCardSpellDefinition(mill.copy('Wreck and Rebuild', 'w', 1)).flashbackCost).toBeTruthy()
    })

    it("Hapatra's Mark gives hexproof and removes all -1/-1 counters", () => {
      const game = table((copy, seats) => { seats[0].battlefieldCards.find((card: any) => card.id === 'giant-1').counters = { '-1/-1': 2 } })
      const cast = game.cast("Hapatra's Mark", { targetCardId: 'giant-1' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(find(game, 1, 'giant-1').counters?.['-1/-1'] ?? 0).toBe(0)
      const derived: any = deriveCardCharacteristics(find(game, 1, 'giant-1'), game.state.continuousEffects, game.seats, game.state)
      expect(derived.keywords).toContain('Hexproof')
      expect(game.cast("Hapatra's Mark", { targetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Second Harvest copies each token you control once, and no nontoken or opponent token', () => {
      const game = table((copy, seats) => {
        seats[0].battlefieldCards.push(copy('Grizzly Bears', 'token-1', 1, { isToken: true }), copy('Hill Giant', 'token-2', 1, { isToken: true }))
        seats[1].battlefieldCards.push(copy('Grizzly Bears', 'token-3', 2, { isToken: true }))
      })
      const before = game.seats[0].battlefieldCards.length
      const beforeOpponent = game.seats[1].battlefieldCards.length
      const cast = game.cast('Second Harvest')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const tokens = game.seats[0].battlefieldCards.filter((card: any) => card.isToken === true)
      expect(game.seats[0].battlefieldCards.length).toBe(before + 2)
      expect(tokens.map((card: any) => card.name).sort()).toEqual(['Grizzly Bears', 'Grizzly Bears', 'Hill Giant', 'Hill Giant'])
      expect(game.seats[1].battlefieldCards.length).toBe(beforeOpponent)
    })
  })
})

describe("c11b-authored-spells", () => {
  // C11B: authored instants and sorceries (spellAbility, as AS2): exile and destroy, offerings and modes.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Declaration in Stone', 'Banishing Slash', 'Sylvan Offering', 'Benevolent Offering', 'Intellectual Offering',
      'Burning of Xinye', 'When We Were Young', 'Seedling Charm', 'Seize Opportunity', 'Prismari Command', 'Steal the Show', 'Machinate', 'Worldly Counsel', 'Lightning Bolt', 'Counterspell',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Glorious Anthem', 'Llanowar Elves'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const find = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C11B authored spells', () => {
    it('Declaration in Stone exiles every creature with the name and the controller investigates per nontoken', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears-2b', 2), copy('Grizzly Bears', 'bears-2t', 2, { isToken: true })))
      const cast = game.cast('Declaration in Stone', { targetCardId: 'bears-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(named(game, 2, 'Grizzly Bears')).toHaveLength(0)
      expect(game.ids(2, 'exileCards')).toEqual(['bears-2', 'bears-2b'])
      expect(named(game, 1, 'Grizzly Bears')).toHaveLength(1)
      expect(named(game, 2, 'Clue')).toHaveLength(2)
      expect(named(game, 1, 'Clue')).toHaveLength(0)
      expect(game.cast('Declaration in Stone', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Banishing Slash destroys a tapped creature, artifact or enchantment and may make a Samurai', () => {
      const game = table((copy, seats) => {
        seats[0].battlefieldCards.push(copy('Glorious Anthem', 'anthem-1', 1))
        seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').rotation = 90
      })
      expect(game.cast('Banishing Slash', { targetCardIds: ['bears-2'] }).ok).toBe(false)
      const cast = game.cast('Banishing Slash', { targetCardIds: ['giant-2'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      const samurai = named(game, 1, 'Samurai')
      expect(samurai).toHaveLength(1)
      const noEnchantment = table()
      expect(noEnchantment.cast('Banishing Slash', { targetCardIds: ['ring-2'] }).ok).toBe(true)
      noEnchantment.resolve()
      expect(noEnchantment.ids(2)).not.toContain('ring-2')
      expect(named(noEnchantment, 1, 'Samurai')).toHaveLength(0)
      const noTarget = table((copy, seats) => seats[0].battlefieldCards.push(copy('Glorious Anthem', 'anthem-1', 1)))
      expect(noTarget.cast('Banishing Slash', { targetCardIds: [] }).ok).toBe(true)
      noTarget.resolve()
      expect(named(noTarget, 1, 'Samurai')).toHaveLength(1)
    })

    it('Sylvan Offering gives you and the chosen opponent an X/X Treefolk and X Elf Warriors', () => {
      const game = table()
      const cast = game.cast('Sylvan Offering', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      for (const seat of [1, 2]) {
        expect(named(game, seat, 'Treefolk')).toHaveLength(1)
        expect(named(game, seat, 'Elf Warrior')).toHaveLength(2)
      }
      expect(named(game, 2, 'Treefolk')[0].power).toBe(2)
    })

    it('Benevolent Offering makes three Spirits each, then each player gains 2 life per creature', () => {
      const game = table()
      const cast = game.cast('Benevolent Offering')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(named(game, 1, 'Spirit')).toHaveLength(3)
      expect(named(game, 2, 'Spirit')).toHaveLength(3)
      expect(game.seats[0].lifeTotal).toBe(30)
      expect(game.seats[1].lifeTotal).toBe(30)
    })

    it('Intellectual Offering draws three each and untaps nonland permanents only', () => {
      const game = table((copy, seats) => {
        for (const [seat, ids] of [[0, ['ring-1', 'forest-1']], [1, ['bears-2', 'forest-2']]] as const) {
          for (const id of ids) seats[seat].battlefieldCards.find((card: any) => card.id === id).rotation = 90
        }
      })
      const cast = game.cast('Intellectual Offering')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1, 'handCards')).toHaveLength(3)
      expect(game.ids(2, 'handCards')).toHaveLength(3)
      expect(find(game, 1, 'ring-1').rotation).toBe(0)
      expect(find(game, 1, 'forest-1').rotation).toBe(90)
      expect(find(game, 2, 'bears-2').rotation).toBe(0)
      expect(find(game, 2, 'forest-2').rotation).toBe(90)
    })

    it('Burning of Xinye makes each player destroy four lands, then damages every creature', () => {
      const lands = (copy: any, seats: any[]) => seats.forEach((seat, index) => seat.battlefieldCards.push(
        ...[1, 2, 3, 4].map((n) => copy('Forest', `extra-${index + 1}-${n}`, index + 1))))
      const game = table(lands)
      const cast = game.cast('Burning of Xinye', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['extra-1-1,extra-1-2,extra-1-3,extra-1-4', 'forest-2,extra-2-1,extra-2-2,extra-2-3'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Forest').map((card: any) => card.id)).toEqual(['forest-1'])
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Forest').map((card: any) => card.id)).toEqual(['extra-2-4'])
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).toContain('jace-2')
      expect(table().cast('Burning of Xinye', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('When We Were Young pumps up to two creatures and adds lifelink with an artifact and an enchantment', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.push(copy('Glorious Anthem', 'anthem-1', 1)))
      const cast = game.cast('When We Were Young', { targetCardIds: ['bears-1', 'giant-1'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const pumps = game.state.continuousEffects.filter((effect: any) => effect.operation?.type === 'modifyPowerToughness' && effect.duration === 'untilEndOfTurn')
      expect(pumps.map((effect: any) => effect.targetCardId).sort()).toEqual(['bears-1', 'giant-1'])
      expect(JSON.stringify(game.state.continuousEffects).match(/Lifelink/g)?.length).toBe(2)
      const bare = table()
      expect(bare.cast('When We Were Young', { targetCardIds: ['bears-1'] }).ok).toBe(true)
      bare.resolve()
      expect(JSON.stringify(bare.state.continuousEffects)).not.toMatch(/Lifelink/)
      expect(bare.cast('When We Were Young', { targetCardIds: ['forest-1'] }).ok).toBe(false)
    })

    it('Seedling Charm has an Aura, a regenerate and a trample mode', () => {
      const aura = table()
      expect(aura.cast('Seedling Charm', { targetCardId: 'pacifism-2' }, { modeIndexes: [0] }).ok).toBe(true)
      aura.resolve()
      expect(aura.ids(2)).not.toContain('pacifism-2')
      expect(aura.ids(2, 'handCards')).toContain('pacifism-2')
      const loose = table((copy, seats) => seats[0].battlefieldCards.push(copy('Pacifism', 'land-aura', 1, { attachedToCardId: 'forest-1' })))
      expect(loose.cast('Seedling Charm', { targetCardId: 'land-aura' }, { modeIndexes: [0] }).ok).toBe(false)
      const regen = table((copy, seats) => seats[0].battlefieldCards.push(copy('Llanowar Elves', 'elves-1', 1)))
      expect(regen.cast('Seedling Charm', { targetCardId: 'elves-1' }, { modeIndexes: [1] }).ok).toBe(true)
      expect(regen.cast('Seedling Charm', { targetCardId: 'giant-1' }, { modeIndexes: [1] }).ok).toBe(false)
      const trample = table()
      expect(trample.cast('Seedling Charm', { targetCardId: 'giant-1' }, { modeIndexes: [2] }).ok).toBe(true)
      trample.resolve()
      expect(JSON.stringify(trample.state.continuousEffects)).toMatch(/Trample/)
    })

    it('Seize Opportunity exiles the top two cards to play, or pumps up to two creatures', () => {
      const exile = table()
      const cast = exile.cast('Seize Opportunity', {}, { modeIndexes: [0] })
      expect(cast.ok, cast.error).toBe(true)
      exile.resolve()
      expect(exile.ids(1, 'exileCards')).toHaveLength(2)
      expect(exile.seats[0].mainDeck).toHaveLength(1)
      const pump = table()
      const pumped = pump.cast('Seize Opportunity', { targetCardIds: ['bears-1', 'giant-1'] }, { modeIndexes: [1] })
      expect(pumped.ok, pumped.error).toBe(true)
      pump.resolve()
      const effects = pump.state.continuousEffects.filter((effect: any) => effect.operation?.type === 'modifyPowerToughness' && effect.duration === 'untilEndOfTurn')
      expect(effects.map((effect: any) => effect.targetCardId).sort()).toEqual(['bears-1', 'giant-1'])
      expect(effects[0].operation).toMatchObject({ power: 2, toughness: 1 })
      expect(pump.cast('Seize Opportunity', { targetCardIds: ['forest-1'] }, { modeIndexes: [1] }).ok).toBe(false)
    })

    it('Prismari Command does the two chosen modes', () => {
      const game = table()
      const cast = game.cast('Prismari Command', {}, { modeIndexes: [0, 3], modeTargets: { 0: { targetSeatId: 2 }, 3: { targetCardId: 'ring-2' } } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.ids(2)).not.toContain('ring-2')
      const cards = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'h1', 1), copy('Forest', 'h2', 1)))
      const second = cards.cast('Prismari Command', {}, { modeIndexes: [1, 2], modeTargets: { 1: { targetSeatId: 1 }, 2: { targetSeatId: 2 } } })
      expect(second.ok, second.error).toBe(true)
      cards.resolve(['h1', 'h2'])
      expect(cards.seats[0].handCards).toHaveLength(2)
      expect(cards.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(named(cards, 2, 'Treasure')).toHaveLength(1)
      expect(cards.cast('Prismari Command', {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 2 } } }).ok).toBe(false)
      expect(cards.cast('Prismari Command', {}, { modeIndexes: [0, 3], modeTargets: { 0: { targetSeatId: 2 }, 3: { targetCardId: 'giant-2' } } }).ok).toBe(false)
    })

    it('Steal the Show discards and draws any number, and burns for the instants and sorceries in your graveyard', () => {
      const game = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'h1', 1), copy('Forest', 'h2', 1)))
      const cast = game.cast('Steal the Show', {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 1 } } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['h1'])
      expect(game.ids(1, 'graveyardCards')).toContain('h1')
      expect(game.seats[0].handCards.length).toBeGreaterThanOrEqual(2)
      const burn = table((copy, seats) => seats[0].graveyardCards.push(copy('Lightning Bolt', 'bolt-g', 1), copy('Counterspell', 'counter-g', 1)))
      const both = burn.cast('Steal the Show', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'giant-2' } } })
      expect(both.ok, both.error).toBe(true)
      burn.resolve()
      expect(burn.ids(2)).toContain('giant-2')
      expect(find(burn, 2, 'giant-2').damageMarked).toBe(2)
      expect(burn.cast('Steal the Show', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'forest-2' } } }).ok).toBe(false)
      expect(burn.cast('Steal the Show', {}, { modeIndexes: [] }).ok).toBe(false)
    })

    it('Machinate and Worldly Counsel look at as many cards as artifacts and basic land types', () => {
      const deck = (copy: any, seats: any[]) => { seats[0].mainDeck = [1, 2, 3, 4, 5].map((n) => copy('Island', `top-${n}`, 1)) }
      const take = (game: any, placements: string[]) => {
        expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
        expect(game.state.pendingInspectionSeatId).toBe(1)
        expect(game.seats[0].pendingInspectionCount).toBe(placements.length)
        const kept = resolveInspection(game.seats[0], placements, [...placements.keys()].reverse()) as any
        expect(kept.ok, kept.error).toBe(true)
      }
      // One artifact (Sol Ring): look at one card. With a Bonesplitter too: two cards.
      const one = table(deck)
      expect(one.cast('Machinate').ok).toBe(true)
      take(one, ['hand'])
      expect(one.ids(1, 'handCards')).toEqual(['top-5'])
      const two = table((copy, seats) => { deck(copy, seats); seats[0].battlefieldCards.push(copy('Bonesplitter', 'splitter-1', 1)) })
      expect(two.cast('Machinate').ok).toBe(true)
      take(two, ['bottom', 'hand'])
      expect(two.ids(1, 'handCards')).toHaveLength(1)
      expect(two.seats[0].mainDeck).toHaveLength(5 - 1)
      // Forest only: one basic land type. With an Island too: two.
      const forest = table(deck)
      expect(forest.cast('Worldly Counsel').ok).toBe(true)
      take(forest, ['hand'])
      const both = table((copy, seats) => { deck(copy, seats); seats[0].battlefieldCards.push(copy('Island', 'island-1', 1)) })
      expect(both.cast('Worldly Counsel').ok).toBe(true)
      take(both, ['hand', 'bottom'])
      expect(both.ids(1, 'handCards')).toHaveLength(1)
    })
  })
})

describe("c11c-authored-spells", () => {
  // C11C: authored instants and sorceries (spellAbility, as AS2): hands and graveyards, control and players.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Grip of Phyresis', 'Thought Distortion', 'Dreams of Steel and Oil', 'Check for Traps', 'Extract the Truth', 'Hate Mirage', "Outlaws' Fury", 'Spry and Mighty', 'Wild Shape', 'Concussive Bolt', 'Brineborn Cutthroat',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Glorious Anthem', 'Short Sword',
      'Lightning Bolt', 'Counterspell', 'Llanowar Elves', 'Serra Angel', 'Wall of Omens'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const find = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const hand = (...entries: [string, string][]) => (copy: any, seats: any[]) => seats[1].handCards.push(...entries.map(([name, id]) => copy(name, id, 2)))

  describe('C11C authored spells', () => {
    it('Grip of Phyresis gains control of an Equipment and attaches it to a new Germ', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Short Sword', 'sword-2', 2, { attachedToCardId: 'giant-2' })))
      const cast = game.cast('Grip of Phyresis', { targetCardId: 'sword-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(find(game, 1, 'sword-2')).toBeTruthy()
      expect(find(game, 2, 'sword-2')).toBeUndefined()
      const germ = named(game, 1, 'Phyrexian Germ')[0]
      expect(germ).toBeTruthy()
      expect(find(game, 1, 'sword-2').attachedToCardId).toBe(germ.id)
      expect(game.cast('Grip of Phyresis', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it("Thought Distortion exiles the opponent's noncreature, nonland cards from hand and graveyard, and can't be countered", () => {
      const game = table((copy, seats) => {
        hand(['Lightning Bolt', 'bolt-h'], ['Grizzly Bears', 'bears-h'], ['Forest', 'forest-h'])(copy, seats)
        seats[1].graveyardCards.push(copy('Counterspell', 'counter-g', 2), copy('Hill Giant', 'giant-g', 2))
      })
      const cast = game.cast('Thought Distortion', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(cast.stackObject?.cardSnapshot?.cantBeCountered).toBe(true)
      game.resolve()
      expect(game.ids(2, 'exileCards')).toEqual(['bolt-h', 'counter-g'])
      expect(game.ids(2, 'handCards')).toEqual(['bears-h', 'forest-h'])
      expect(game.ids(2, 'graveyardCards')).toEqual(['giant-g', 'grave-2'].sort())
      expect(game.cast('Thought Distortion', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Dreams of Steel and Oil exiles an artifact or creature card from their hand and from their graveyard', () => {
      const game = table((copy, seats) => {
        hand(['Lightning Bolt', 'bolt-h'], ['Grizzly Bears', 'bears-h'], ['Sol Ring', 'ring-h'])(copy, seats)
        seats[1].graveyardCards.push(copy('Hill Giant', 'giant-g', 2), copy('Counterspell', 'counter-g', 2))
      })
      const cast = game.cast('Dreams of Steel and Oil', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['bears-h', 'giant-g'])
      expect(game.ids(2, 'exileCards')).toEqual(['bears-h', 'giant-g'])
      expect(game.ids(2, 'handCards')).toEqual(['bolt-h', 'ring-h'])
      expect(game.ids(2, 'graveyardCards')).toEqual(['counter-g', 'grave-2'])
      expect(game.cast('Dreams of Steel and Oil', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Check for Traps costs them 1 life for an instant or flash card, and you 1 life for anything else', () => {
      const instant = table(hand(['Lightning Bolt', 'bolt-h'], ['Forest', 'forest-h']))
      expect(instant.cast('Check for Traps', { targetSeatId: 2 }).ok).toBe(true)
      instant.resolve(['bolt-h'])
      expect(instant.ids(2, 'exileCards')).toEqual(['bolt-h'])
      expect(instant.seats[1].lifeTotal).toBe(19)
      expect(instant.seats[0].lifeTotal).toBe(20)
      const other = table(hand(['Grizzly Bears', 'bears-h']))
      expect(other.cast('Check for Traps', { targetSeatId: 2 }).ok).toBe(true)
      other.resolve(['bears-h'])
      expect(other.seats[1].lifeTotal).toBe(20)
      expect(other.seats[0].lifeTotal).toBe(19)
      const flash = table((copy, seats) => seats[1].handCards.push(copy('Wall of Omens', 'wall-h', 2, { keywords: ['Flash'] })))
      expect(flash.cast('Check for Traps', { targetSeatId: 2 }).ok).toBe(true)
      flash.resolve(['wall-h'])
      expect(flash.seats[1].lifeTotal).toBe(19)
      expect(flash.cast('Check for Traps', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Extract the Truth makes them discard a chosen permanent card, or sacrifice an enchantment', () => {
      const discard = table(hand(['Lightning Bolt', 'bolt-h'], ['Grizzly Bears', 'bears-h']))
      const cast = discard.cast('Extract the Truth', { targetSeatId: 2 }, { modeIndexes: [0] })
      expect(cast.ok, cast.error).toBe(true)
      discard.resolve(['bears-h'])
      expect(discard.ids(2, 'handCards')).toEqual(['bolt-h'])
      expect(discard.ids(2, 'graveyardCards')).toContain('bears-h')
      const sacrifice = table((copy, seats) => seats[1].battlefieldCards.push(copy('Glorious Anthem', 'anthem-2', 2)))
      const second = sacrifice.cast('Extract the Truth', { targetSeatId: 2 }, { modeIndexes: [1] })
      expect(second.ok, second.error).toBe(true)
      sacrifice.resolve(['anthem-2'])
      expect(sacrifice.ids(2)).not.toContain('anthem-2')
      expect(sacrifice.ids(2, 'graveyardCards')).toContain('anthem-2')
      expect(sacrifice.cast('Extract the Truth', { targetSeatId: 1 }, { modeIndexes: [1] }).ok).toBe(false)
    })

    it('Hate Mirage copies up to two creatures you do not control with hasty tokens exiled at the end step', () => {
      const game = table()
      const cast = game.cast('Hate Mirage', { targetCardIds: ['bears-2', 'giant-2'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const copies = game.seats[0].battlefieldCards.filter((card: any) => card.isToken === true)
      expect(copies.map((card: any) => card.name).sort()).toEqual(['Grizzly Bears', 'Hill Giant'])
      expect(JSON.stringify(game.state)).toMatch(/Haste/)
      expect(game.ids(2)).toContain('bears-2')
      expect(game.cast('Hate Mirage', { targetCardIds: ['bears-1'] }).ok).toBe(false)
      const none = table()
      expect(none.cast('Hate Mirage', { targetCardIds: [] }).ok).toBe(true)
      none.resolve()
      expect(none.seats[0].battlefieldCards.filter((card: any) => card.isToken === true)).toHaveLength(0)
    })

    it("Outlaws' Fury pumps your creatures and exiles a card to play only with an outlaw", () => {
      const plain = table()
      expect(plain.cast("Outlaws' Fury").ok).toBe(true)
      plain.resolve()
      const pumps = plain.state.continuousEffects.filter((effect: any) => effect.operation?.type === 'modifyPowerToughness' && effect.duration === 'untilEndOfTurn')
      expect(pumps.map((effect: any) => effect.targetCardId).sort()).toEqual(['bears-1', 'giant-1'])
      expect(plain.ids(1, 'exileCards')).toHaveLength(0)
      const outlaw = table((copy, seats) => seats[0].battlefieldCards.push(copy('Brineborn Cutthroat', 'pirate-1', 1)))
      expect(outlaw.cast("Outlaws' Fury").ok).toBe(true)
      outlaw.resolve()
      expect(outlaw.ids(1, 'exileCards')).toHaveLength(1)
      expect(outlaw.seats[0].mainDeck).toHaveLength(2)
    })

    it('Spry and Mighty draws and pumps by the difference of the two chosen powers', () => {
      const game = table()
      const cast = game.cast('Spry and Mighty')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['bears-1', 'giant-1'])
      expect(game.ids(1, 'handCards')).toHaveLength(1)
      const pumps = game.state.continuousEffects.filter((effect: any) => effect.operation?.type === 'modifyPowerToughness' && effect.duration === 'untilEndOfTurn')
      expect(pumps.map((effect: any) => effect.targetCardId).sort()).toEqual(['bears-1', 'giant-1'])
      expect(pumps[0].operation).toMatchObject({ power: 1, toughness: 1 })
      expect(JSON.stringify(game.state.continuousEffects).match(/Trample/g)?.length).toBe(2)
    })

    it('Wild Shape makes your creature a Turtle, Spider or Elephant with its base size and ability', () => {
      const shapes: [number, string, number, number, string][] = [[0, 'Turtle', 1, 3, 'Hexproof'], [1, 'Spider', 1, 5, 'Reach'], [2, 'Elephant', 3, 3, 'Trample']]
      for (const [mode, type, power, toughness, keyword] of shapes) {
        const game = table()
        const cast = game.cast('Wild Shape', { targetCardId: 'giant-1' }, { modeIndexes: [mode] })
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        const derived: any = deriveCardCharacteristics(find(game, 1, 'giant-1'), game.state.continuousEffects, game.seats, game.state)
        expect(derived.typeLine).toMatch(new RegExp(type))
        expect(derived.typeLine).not.toMatch(/Giant/)
        expect([derived.power, derived.toughness]).toEqual([power, toughness])
        expect(derived.keywords).toContain(keyword)
      }
      expect(table().cast('Wild Shape', { targetCardId: 'giant-2' }, { modeIndexes: [0] }).ok).toBe(false)
    })

    it('Concussive Bolt deals 4 damage, and with metalcraft the creatures of that player cannot block', () => {
      const plain = table()
      expect(plain.cast('Concussive Bolt', { targetSeatId: 2 }).ok).toBe(true)
      plain.resolve()
      expect(plain.seats[1].lifeTotal).toBe(16)
      expect(JSON.stringify(plain.state.continuousEffects)).not.toMatch(/block/)
      const metal = table((copy, seats) => {
        seats[0].battlefieldCards.push(copy('Bonesplitter', 'sp-1', 1), copy('Bonesplitter', 'sp-2', 1))
        seats[1].battlefieldCards.find((card: any) => card.id === 'jace-2').numberCounter = 3
      })
      expect(metal.cast('Concussive Bolt', { targetCardId: 'jace-2' }).ok).toBe(true)
      metal.resolve()
      const blocked = metal.state.continuousEffects.filter((effect: any) => /block/.test(JSON.stringify(effect)))
      expect(blocked.map((effect: any) => effect.targetCardId).sort()).toEqual(['bears-2', 'giant-2'])
      expect(metal.cast('Concussive Bolt', { targetCardId: 'bears-2' }).ok).toBe(false)
    })
  })
})

describe("c11d-authored-spells", () => {
  // C11D: authored instants and sorceries (spellAbility, as AS2): control, graveyard returns, tutors and attachments.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Word of Seizing', 'Necromantic Summons', 'Illicit Shipment', 'Inventory Management',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Lightning Bolt', 'Counterspell', 'Opt'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const find = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)

  describe('C11D authored spells', () => {
    it('Word of Seizing untaps a permanent, steals it until end of turn with haste, and has split second', () => {
      const game = table((copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').rotation = 90 })
      const cast = game.cast('Word of Seizing', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      expect(cast.stackObject?.cardSnapshot?.keywords).toContain('Split second')
      const bolt = game.castAs(2, 'Lightning Bolt', { targetSeatId: 1 })
      expect(bolt.ok).toBe(false)
      game.resolve()
      expect(find(game, 1, 'giant-2')).toBeTruthy()
      expect(find(game, 2, 'giant-2')).toBeUndefined()
      expect(find(game, 1, 'giant-2').rotation).toBe(0)
      expect(JSON.stringify(game.state.continuousEffects)).toMatch(/Haste/)
      const land = table()
      expect(land.cast('Word of Seizing', { targetCardId: 'forest-2' }).ok).toBe(true)
      land.resolve()
      expect(find(land, 1, 'forest-2')).toBeTruthy()
    })

    it('Necromantic Summons returns a creature card from any graveyard under your control, with counters at spell mastery', () => {
      const plain = table((copy, seats) => seats[1].graveyardCards.push(copy('Hill Giant', 'giant-g', 2)))
      expect(plain.cast('Necromantic Summons', { targetCardId: 'giant-g' }).ok).toBe(true)
      plain.resolve()
      expect(find(plain, 1, 'giant-g')).toBeTruthy()
      expect(find(plain, 1, 'giant-g').plusOneCounters ?? 0).toBe(0)
      const mastery = table((copy, seats) => {
        seats[1].graveyardCards.push(copy('Hill Giant', 'giant-g', 2))
        seats[0].graveyardCards.push(copy('Lightning Bolt', 'bolt-g', 1), copy('Opt', 'opt-g', 1))
      })
      expect(mastery.cast('Necromantic Summons', { targetCardId: 'giant-g' }).ok).toBe(true)
      mastery.resolve()
      expect(find(mastery, 1, 'giant-g')).toBeTruthy()
      expect(find(mastery, 1, 'giant-g').plusOneCounters).toBe(2)
      expect(mastery.cast('Necromantic Summons', { targetCardId: 'grave-2' }).ok).toBe(false)
      expect(mastery.cast('Necromantic Summons', { targetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Illicit Shipment searches for any card, and casualty 3 copies it for a power 3 sacrifice', () => {
      const game = table((copy, seats) => { seats[0].mainDeck.push(copy('Sol Ring', 'ring-deck', 1)) })
      expect(game.cast('Illicit Shipment').ok).toBe(true)
      game.resolve(['ring-deck'])
      expect(game.ids(1, 'handCards')).toEqual(['ring-deck'])
      const copied = table((copy, seats) => { seats[0].mainDeck.push(copy('Sol Ring', 'ring-deck', 1), copy('Forest', 'forest-deck', 1)) })
      const cast = copied.cast('Illicit Shipment', {}, { casualtySacrificeCardId: 'giant-1' })
      expect(cast.ok, cast.error).toBe(true)
      copied.resolve(['ring-deck', 'forest-deck'])
      expect(copied.ids(1)).not.toContain('giant-1')
      expect(copied.ids(1, 'handCards')).toEqual(['forest-deck', 'ring-deck'])
      expect(table().cast('Illicit Shipment', {}, { casualtySacrificeCardId: 'bears-1' }).ok).toBe(false)
    })

    it('Inventory Management attaches your Equipment to a creature you choose, and has split second', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.push(copy('Bonesplitter', 'splitter-1', 1, { attachedToCardId: 'bears-1' })))
      const cast = game.cast('Inventory Management')
      expect(cast.ok, cast.error).toBe(true)
      expect(cast.stackObject?.cardSnapshot?.keywords).toContain('Split second')
      game.resolve(['giant-1'])
      expect(find(game, 1, 'splitter-1').attachedToCardId).toBe('giant-1')
    })
  })
})

describe("c12a-authored-spells", () => {
  // C12A: authored instants and sorceries (spellAbility, as AS2): counters that move the spell, a bounce-self sorcery and a reanimation.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Remand', 'Memory Lapse', 'Hinder', 'Pulse of the Tangle', 'Footsteps of the Goryo',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Dark Ritual', 'Serra Angel', 'Rune Snag', 'Heat Shimmer', 'Multiversal Recruitment', 'Rite of Replication',
      'Lofty Denial', 'Undying Evil', 'Quick Draw', 'Slave of Bolas', 'Syphon Flesh', 'Bear Cub'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)

  describe('C12A authored spells', () => {
    it('Remand counters a spell, returns it to its owner\'s hand and draws a card', () => {
      const game = table()
      expect(game.castAs(2, 'Dark Ritual').ok).toBe(true)
      const cast = game.cast('Remand', { stackObjectId: game.state.stack[0].id })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2, 'handCards')).toEqual(['Dark Ritual-card-2'])
      expect(game.ids(2, 'graveyardCards')).toEqual(['grave-2'])
      expect(game.ids(1, 'handCards')).toHaveLength(1)
      expect(game.state.stack).toEqual([])
      expect(game.cast('Remand', { stackObjectId: 'nothing' }).ok).toBe(false)
    })

    it('Memory Lapse puts the countered spell on top of its owner\'s library', () => {
      const game = table()
      expect(game.castAs(2, 'Dark Ritual').ok).toBe(true)
      expect(game.cast('Memory Lapse', { stackObjectId: game.state.stack[0].id }).ok).toBe(true)
      game.resolve()
      expect(game.seats[1].mainDeck.at(-1).id).toBe('Dark Ritual-card-2')
      expect(game.seats[1].mainDeck).toHaveLength(4)
      expect(game.ids(2, 'graveyardCards')).toEqual(['grave-2'])
      expect(game.ids(1, 'handCards')).toEqual([])
    })

    it('Hinder lets you choose the top or the bottom of the owner\'s library', () => {
      const top = table()
      expect(top.castAs(2, 'Dark Ritual').ok).toBe(true)
      expect(top.cast('Hinder', { stackObjectId: top.state.stack[0].id }).ok).toBe(true)
      top.resolve(['top'])
      expect(top.seats[1].mainDeck.at(-1).id).toBe('Dark Ritual-card-2')
      const bottom = table()
      expect(bottom.castAs(2, 'Dark Ritual').ok).toBe(true)
      expect(bottom.cast('Hinder', { stackObjectId: bottom.state.stack[0].id }).ok).toBe(true)
      bottom.resolve(['bottom'])
      expect(bottom.seats[1].mainDeck[0].id).toBe('Dark Ritual-card-2')
      expect(bottom.seats[1].mainDeck.at(-1).id).not.toBe('Dark Ritual-card-2')
      expect(bottom.ids(2, 'graveyardCards')).toEqual(['grave-2'])
    })

    it('Pulse of the Tangle makes a Beast and returns to hand only if an opponent controls more creatures', () => {
      const fewer = table()
      expect(fewer.cast('Pulse of the Tangle').ok).toBe(true)
      fewer.resolve()
      expect(fewer.seats[0].battlefieldCards.filter((card: any) => card.name === 'Beast')).toHaveLength(1)
      expect(fewer.ids(1, 'handCards')).toEqual([])
      expect(fewer.ids(1, 'graveyardCards')).toContain('Pulse of the Tangle-card')
      const more = table((copy, seats) => seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears-2b', 2), copy('Grizzly Bears', 'bears-2c', 2)))
      expect(more.cast('Pulse of the Tangle').ok).toBe(true)
      more.resolve()
      expect(more.seats[0].battlefieldCards.filter((card: any) => card.name === 'Beast')).toHaveLength(1)
      expect(more.ids(1, 'handCards')).toEqual(['Pulse of the Tangle-card'])
    })

    it('Footsteps of the Goryo returns a creature from your graveyard and sacrifices it at the next end step', () => {
      const game = table((copy, seats) => {
        seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead-bears', 1))
        seats[1].graveyardCards.push(copy('Hill Giant', 'dead-giant', 2))
      })
      const cast = game.cast('Footsteps of the Goryo', { targetCardId: 'dead-bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const returned = game.seats[0].battlefieldCards.find((card: any) => card.id === 'dead-bears')
      expect(returned).toBeTruthy()
      expect(returned.sacrificeAtNextEndStepTurnNumber).toBe(2)
      expect(game.ids(1, 'graveyardCards')).not.toContain('dead-bears')
      expect(game.cast('Footsteps of the Goryo', { targetCardId: 'dead-giant' }).ok).toBe(false)
      expect(game.cast('Footsteps of the Goryo', { targetCardId: 'bears-1' }).ok).toBe(false)
    })

    const characteristics = (game: any, id: string) => {
      const card = game.seats.flatMap((seat: any) => seat.battlefieldCards).find((candidate: any) => candidate.id === id)
      return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
    }
    const strangers = (game: any, seat: number) => game.seats[seat - 1].battlefieldCards.filter((card: any) => !/^[a-z]+-\d+$/.test(card.id))

    it('Lofty Denial asks {1}, or {4} while you control a creature with flying', () => {
      // Seat 2 has exactly two mana: it pays {1} but not {4}.
      const plain = table((copy, seats) => { seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } })
      expect(plain.castAs(2, 'Sol Ring').ok).toBe(true)
      expect(plain.cast('Lofty Denial', { stackObjectId: plain.state.stack[0].id }).ok).toBe(true)
      plain.resolve(['pay'])
      expect(plain.ids(2, 'graveyardCards')).toEqual(['grave-2'])
      expect(plain.ids(2)).toContain('Sol Ring-card-2')
      expect(plain.seats[1].manaCounters.colorless).toBe(1)
      const flying = table((copy, seats) => {
        seats[0].battlefieldCards.push(copy('Serra Angel', 'angel-1', 1))
        seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      })
      expect(flying.castAs(2, 'Sol Ring').ok).toBe(true)
      expect(flying.cast('Lofty Denial', { stackObjectId: flying.state.stack[0].id }).ok).toBe(true)
      // The price is {4}: the opponent has {2}, so paying is refused and declining counters the spell.
      resolveTopOfStack(flying.seats, flying.state, getBattlefieldTriggeredAbilities)
      expect(flying.state.pendingKeywordChoice.decision).toMatchObject({ type: 'payCost', mana: { generic: 4 }, canPay: false })
      flying.resolve(['decline'])
      expect(flying.ids(2, 'graveyardCards')).toEqual(['Sol Ring-card-2', 'grave-2'].sort())
      expect(flying.seats[1].manaCounters.colorless).toBe(2)
      const declined = table()
      expect(declined.castAs(2, 'Sol Ring').ok).toBe(true)
      expect(declined.cast('Lofty Denial', { stackObjectId: declined.state.stack[0].id }).ok).toBe(true)
      declined.resolve(['decline'])
      expect(declined.ids(2, 'graveyardCards')).toEqual(['Sol Ring-card-2', 'grave-2'].sort())
    })

    it('Rune Snag adds {2} for each Rune Snag in each graveyard', () => {
      const afford = (snags: number) => table((copy, seats) => {
        seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
        for (let index = 0; index < snags; index += 1) seats[index % 2].graveyardCards.push(copy('Rune Snag', `snag-${index}`, index % 2 + 1))
      })
      const cheap = afford(1)
      expect(cheap.castAs(2, 'Sol Ring').ok).toBe(true)
      expect(cheap.cast('Rune Snag', { stackObjectId: cheap.state.stack[0].id }).ok).toBe(true)
      cheap.resolve(['pay'])
      expect(cheap.seats[1].manaCounters.colorless).toBe(0)
      expect(cheap.ids(2)).toContain('Sol Ring-card-2')
      expect(cheap.ids(2, 'graveyardCards')).toEqual(['grave-2'])
      // Two Rune Snags (one in each graveyard) raise the price to {6}: four mana can't pay, so the spell is countered.
      const dear = afford(2)
      expect(dear.castAs(2, 'Sol Ring').ok).toBe(true)
      expect(dear.cast('Rune Snag', { stackObjectId: dear.state.stack[0].id }).ok).toBe(true)
      dear.resolve(['decline'])
      expect(dear.ids(2, 'graveyardCards')).toContain('Sol Ring-card-2')
      expect(dear.seats[1].manaCounters.colorless).toBe(4)
    })

    it('Heat Shimmer makes a hasty token copy that is exiled at the end step', () => {
      const game = table()
      const cast = game.cast('Heat Shimmer', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const token = strangers(game, 1)[0]
      expect(token.name).toBe('Hill Giant')
      expect(hasKeyword(characteristics(game, token.id), 'Haste')).toBe(true)
      expect(JSON.stringify(token)).toMatch(/exile/i)
      expect(game.ids(2)).toContain('giant-2')
      expect(game.cast('Heat Shimmer', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Multiversal Recruitment copies a creature you control and has flashback', () => {
      const game = table()
      expect(game.cast('Multiversal Recruitment', { targetCardId: 'giant-2' }).ok).toBe(false)
      const cast = game.cast('Multiversal Recruitment', { targetCardId: 'giant-1' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(strangers(game, 1).map((card: any) => card.name)).toEqual(['Hill Giant'])
      expect(game.ids(1, 'graveyardCards')).toContain('Multiversal Recruitment-card')
      expect(getCardSpellDefinition(game.copy('Multiversal Recruitment', 'x', 1))?.flashbackCost).toEqual({ generic: 5, blue: 2 })
    })

    it('Rite of Replication makes one token, or five when kicked', () => {
      const one = table()
      expect(one.cast('Rite of Replication', { targetCardId: 'bears-2' }).ok).toBe(true)
      one.resolve()
      expect(strangers(one, 1)).toHaveLength(1)
      const five = table()
      const kicked = five.cast('Rite of Replication', { targetCardId: 'bears-2' }, { costs: { optional: ['kicker'] } })
      expect(kicked.ok, kicked.error).toBe(true)
      five.resolve()
      expect(strangers(five, 1)).toHaveLength(5)
      expect(five.cast('Rite of Replication', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Undying Evil gives undying until end of turn', () => {
      const game = table()
      expect(game.cast('Undying Evil', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      expect(hasKeyword(characteristics(game, 'bears-1'), 'Undying')).toBe(true)
      expect(hasKeyword(characteristics(game, 'giant-1'), 'Undying')).toBe(false)
      expect(game.cast('Undying Evil', { targetCardId: 'forest-1' }).ok).toBe(false)
    })

    it('Quick Draw pumps your creature and strips first strike and double strike from the opponent\'s', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Bear Cub', 'cub-2', 2, { keywords: ['First strike', 'Double strike'] })))
      const quick = game.cast('Quick Draw', { targetCardId: 'bears-1', secondTargetSeatId: 2 })
      expect(quick.ok, quick.error).toBe(true)
      game.resolve()
      expect(characteristics(game, 'bears-1').power).toBe(3)
      expect(hasKeyword(characteristics(game, 'bears-1'), 'First strike')).toBe(true)
      expect(hasKeyword(characteristics(game, 'cub-2'), 'First strike')).toBe(false)
      expect(hasKeyword(characteristics(game, 'cub-2'), 'Double strike')).toBe(false)
      expect(game.cast('Quick Draw', { targetCardId: 'bears-2', secondTargetSeatId: 2 }).ok).toBe(false)
    })

    it('Slave of Bolas steals a creature permanently, untaps it and sacrifices it at the next end step', () => {
      const game = table((copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').rotation = 90 })
      const slave = game.cast('Slave of Bolas', { targetCardId: 'giant-2' }, { hybridManaPayments: ['blue'] })
      expect(slave.ok, slave.error).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('giant-2')
      expect(game.ids(2)).not.toContain('giant-2')
      const stolen = game.seats[0].battlefieldCards.find((card: any) => card.id === 'giant-2')
      expect(stolen.rotation).toBe(0)
      expect(stolen.sacrificeAtNextEndStepTurnNumber).toBe(2)
      expect(hasKeyword(characteristics(game, 'giant-2'), 'Haste')).toBe(true)
      expect(game.cast('Slave of Bolas', { targetCardId: 'jace-2' }, { hybridManaPayments: ['blue'] }).ok).toBe(false)
    })

    it('Syphon Flesh makes each other player sacrifice a creature and gives you a Zombie for each', () => {
      const game = table()
      expect(game.cast('Syphon Flesh').ok).toBe(true)
      game.resolve(['bears-2'])
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).toContain('giant-2')
      expect(game.ids(1)).toContain('bears-1')
      const zombies = strangers(game, 1)
      expect(zombies).toHaveLength(1)
      expect(zombies[0].name).toBe('Zombie')
    })
  })
})

describe("c12b-authored-spells", () => {
  // C12B: authored instants and sorceries (spellAbility, as AS2): fights, charms, reanimation and searches.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Dragonclaw Strike', 'Witherbloom Charm', 'Okiba Salvage', 'Storm of Souls', 'Ruin in Their Wake',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Wastes', 'Smuggler\'s Copter',
      'Serra Angel', 'Sweep Away', 'Deem Inferior', 'Essence Vortex', 'Reviving Vapors', 'Eiganjo Uprising', 'Tempt with Vengeance', 'Tempt with Glory'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const characteristics = (game: any, id: string) => {
    const card = game.seats.flatMap((seat: any) => seat.battlefieldCards).find((candidate: any) => candidate.id === id)
    return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
  }
  const colors = { hybridManaPayments: ['green', 'blue', 'red'] }

  describe('C12B authored spells', () => {
    it('Dragonclaw Strike doubles your creature, then it fights up to one creature an opponent controls', () => {
      const fights = table()
      const cast = fights.cast('Dragonclaw Strike', { targetCardId: 'bears-1', secondTargetCardId: 'giant-2' }, colors)
      expect(cast.ok, cast.error).toBe(true)
      fights.resolve()
      expect(characteristics(fights, 'bears-1').power).toBe(4)
      expect(characteristics(fights, 'bears-1').toughness).toBe(4)
      // The doubled 4/4 kills the 3/3 Giant and survives its 3 damage.
      expect(fights.ids(2)).not.toContain('giant-2')
      expect(fights.ids(1)).toContain('bears-1')
      const alone = table()
      expect(alone.cast('Dragonclaw Strike', { targetCardId: 'giant-1' }, colors).ok).toBe(true)
      alone.resolve()
      expect(characteristics(alone, 'giant-1').power).toBe(6)
      expect(alone.ids(2)).toContain('giant-2')
      expect(table().cast('Dragonclaw Strike', { targetCardId: 'giant-2' }, colors).ok).toBe(false)
      expect(table().cast('Dragonclaw Strike', { targetCardId: 'bears-1', secondTargetCardId: 'giant-1' }, colors).ok).toBe(false)
    })

    it('Witherbloom Charm sacrifices to draw two, gains 5 life, or destroys a cheap nonland permanent', () => {
      const draws = table()
      expect(draws.cast('Witherbloom Charm', {}, { modeIndexes: [0] }).ok).toBe(true)
      draws.resolve(['forest-1'])
      expect(draws.ids(1)).not.toContain('forest-1')
      expect(draws.ids(1, 'handCards')).toHaveLength(2)
      const declines = table()
      expect(declines.cast('Witherbloom Charm', {}, { modeIndexes: [0] }).ok).toBe(true)
      resolveTopOfStack(declines.seats, declines.state, getBattlefieldTriggeredAbilities)
      expect(resolvePendingKeywordChoice(declines.seats, declines.state, 1, { cardIds: [] }).ok).toBe(true)
      declines.resolve()
      expect(declines.ids(1, 'handCards')).toHaveLength(0)
      expect(declines.ids(1)).toContain('forest-1')
      const life = table()
      expect(life.cast('Witherbloom Charm', {}, { modeIndexes: [1] }).ok).toBe(true)
      life.resolve()
      expect(life.seats[0].lifeTotal).toBe(25)
      const destroys = table()
      expect(destroys.cast('Witherbloom Charm', { targetCardId: 'ring-2' }, { modeIndexes: [2] }).ok).toBe(true)
      destroys.resolve()
      expect(destroys.ids(2)).not.toContain('ring-2')
      expect(table().cast('Witherbloom Charm', { targetCardId: 'giant-2' }, { modeIndexes: [2] }).ok).toBe(false)
      expect(table().cast('Witherbloom Charm', { targetCardId: 'forest-2' }, { modeIndexes: [2] }).ok).toBe(false)
    })

    it('Okiba Salvage returns a creature or Vehicle card, with two counters if you control an artifact and an enchantment', () => {
      const plain = table((copy, seats) => seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead-bears', 1)))
      expect(plain.cast('Okiba Salvage', { targetCardId: 'dead-bears' }).ok).toBe(true)
      plain.resolve()
      expect(plain.seats[0].battlefieldCards.find((card: any) => card.id === 'dead-bears').plusOneCounters ?? 0).toBe(0)
      const boosted = table((copy, seats) => {
        seats[0].graveyardCards.push(copy('Smuggler\'s Copter', 'dead-copter', 1))
        seats[0].battlefieldCards.push(copy('Pacifism', 'pacifism-1', 1, { attachedToCardId: 'giant-2' }))
      })
      expect(boosted.cast('Okiba Salvage', { targetCardId: 'dead-copter' }).ok).toBe(true)
      boosted.resolve()
      expect(boosted.seats[0].battlefieldCards.find((card: any) => card.id === 'dead-copter').plusOneCounters).toBe(2)
      expect(table().cast('Okiba Salvage', { targetCardId: 'grave-1' }).ok).toBe(false)
    })

    it('Storm of Souls returns every creature card as a 1/1 Spirit with flying and exiles itself', () => {
      const game = table((copy, seats) => seats[0].graveyardCards.push(copy('Hill Giant', 'dead-giant', 1), copy('Serra Angel', 'dead-angel', 1)))
      expect(game.cast('Storm of Souls').ok).toBe(true)
      game.resolve()
      for (const id of ['dead-giant', 'dead-angel']) {
        const returned = characteristics(game, id)
        expect([returned.power, returned.toughness]).toEqual([1, 1])
        expect(hasKeyword(returned, 'Flying')).toBe(true)
        expect(returned.typeLine).toMatch(/Spirit/)
      }
      expect(game.ids(1, 'graveyardCards')).toEqual(['grave-1'])
      expect(game.ids(1, 'exileCards')).toEqual(['Storm of Souls-card'])
    })

    it('Ruin in Their Wake puts the land into your hand, or onto the battlefield tapped with a Wastes', () => {
      const hand = table()
      expect(hand.cast('Ruin in Their Wake').ok).toBe(true)
      hand.resolve()
      expect(hand.ids(1, 'handCards')).toHaveLength(1)
      const wastes = table((copy, seats) => seats[0].battlefieldCards.push(copy('Wastes', 'wastes-1', 1)))
      expect(wastes.cast('Ruin in Their Wake').ok).toBe(true)
      wastes.resolve(['yes'])
      expect(wastes.ids(1, 'handCards')).toHaveLength(0)
      expect(wastes.seats[0].battlefieldCards.filter((card: any) => card.name === 'Island')).toHaveLength(1)
      // "You may": declining puts it into the hand.
      const declined = table((copy, seats) => seats[0].battlefieldCards.push(copy('Wastes', 'wastes-1', 1)))
      expect(declined.cast('Ruin in Their Wake').ok).toBe(true)
      declined.resolve(['no'])
      expect(declined.ids(1, 'handCards')).toHaveLength(1)
    })

    it('Sweep Away returns a creature to hand, or an attacking one to the top of its owner\'s library if you choose', () => {
      const plain = table()
      expect(plain.cast('Sweep Away', { targetCardId: 'giant-2' }).ok).toBe(true)
      plain.resolve()
      expect(plain.ids(2, 'handCards')).toEqual(['giant-2'])
      const attacking = () => table((copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').rotation = 90 })
      const top = attacking()
      top.state.attackers = [{ cardId: 'giant-2' }]
      expect(top.cast('Sweep Away', { targetCardId: 'giant-2' }).ok).toBe(true)
      top.resolve(['top'])
      expect(top.seats[1].mainDeck.at(-1).id).toBe('giant-2')
      expect(top.ids(2, 'handCards')).toEqual([])
      const hand = attacking()
      hand.state.attackers = [{ cardId: 'giant-2' }]
      expect(hand.cast('Sweep Away', { targetCardId: 'giant-2' }).ok).toBe(true)
      hand.resolve(['hand'])
      expect(hand.ids(2, 'handCards')).toEqual(['giant-2'])
      expect(table().cast('Sweep Away', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Deem Inferior lets the owner put the permanent second from the top or on the bottom', () => {
      const second = table()
      expect(second.cast('Deem Inferior', { targetCardId: 'giant-2' }).ok).toBe(true)
      second.resolve(['second'])
      expect(second.seats[1].mainDeck.at(-2).id).toBe('giant-2')
      const bottom = table()
      expect(bottom.cast('Deem Inferior', { targetCardId: 'giant-2' }).ok).toBe(true)
      bottom.resolve(['bottom'])
      expect(bottom.seats[1].mainDeck[0].id).toBe('giant-2')
      expect(bottom.ids(2)).not.toContain('giant-2')
      expect(table().cast('Deem Inferior', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Essence Vortex destroys the creature unless its controller pays life equal to its toughness', () => {
      const pays = table()
      expect(pays.cast('Essence Vortex', { targetCardId: 'giant-2' }).ok).toBe(true)
      pays.resolve(['pay'])
      expect(pays.seats[1].lifeTotal).toBe(17)
      expect(pays.ids(2)).toContain('giant-2')
      const declines = table()
      expect(declines.cast('Essence Vortex', { targetCardId: 'giant-2' }).ok).toBe(true)
      declines.resolve(['decline'])
      expect(declines.seats[1].lifeTotal).toBe(20)
      expect(declines.ids(2)).not.toContain('giant-2')
      const broke = table((copy, seats) => { seats[1].lifeTotal = 2 })
      expect(broke.cast('Essence Vortex', { targetCardId: 'giant-2' }).ok).toBe(true)
      broke.resolve()
      expect(broke.ids(2)).not.toContain('giant-2')
      expect(broke.seats[1].lifeTotal).toBe(2)
      expect(table().cast('Essence Vortex', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Reviving Vapors takes one of the top three into your hand, gains its mana value and mills the rest', () => {
      const game = table((copy, seats) => seats[0].mainDeck.push(copy('Grizzly Bears', 'lib-bears', 1), copy('Hill Giant', 'lib-giant', 1), copy('Sol Ring', 'lib-ring', 1)))
      expect(game.cast('Reviving Vapors').ok).toBe(true)
      game.resolve(['lib-giant'])
      expect(game.ids(1, 'handCards')).toEqual(['lib-giant'])
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.ids(1, 'graveyardCards')).toEqual(['Reviving Vapors-card', 'grave-1', 'lib-bears', 'lib-ring'])
      expect(game.seats[0].mainDeck).toHaveLength(3)
    })

    const tokensOf = (game: any, seat: number) => game.seats[seat - 1].battlefieldCards.filter((card: any) => !/^[a-z]+-\d+$/.test(card.id))

    it('Eiganjo Uprising makes X Samurai with menace and haste for you and X minus one for each opponent', () => {
      const game = table()
      expect(game.cast('Eiganjo Uprising', {}, { xValue: 3 }).ok).toBe(true)
      game.resolve()
      expect(tokensOf(game, 1)).toHaveLength(3)
      expect(tokensOf(game, 2)).toHaveLength(2)
      const mine = characteristics(game, tokensOf(game, 1)[0].id)
      expect(hasKeyword(mine, 'Menace') && hasKeyword(mine, 'Haste') && hasKeyword(mine, 'Vigilance')).toBe(true)
      const theirs = characteristics(game, tokensOf(game, 2)[0].id)
      expect(hasKeyword(theirs, 'Vigilance')).toBe(true)
      expect(hasKeyword(theirs, 'Menace')).toBe(false)
      expect(theirs.typeLine).toMatch(/Samurai/)
      const none = table()
      expect(none.cast('Eiganjo Uprising', {}, { xValue: 0 }).ok).toBe(true)
      none.resolve()
      expect(tokensOf(none, 1)).toHaveLength(0)
      expect(tokensOf(none, 2)).toHaveLength(0)
    })

    it('Tempt with Vengeance gives you X more Elementals for each opponent who takes the offer', () => {
      const takes = table()
      expect(takes.cast('Tempt with Vengeance', {}, { xValue: 2 }).ok).toBe(true)
      takes.resolve(['yes'])
      expect(tokensOf(takes, 1)).toHaveLength(4)
      expect(tokensOf(takes, 2)).toHaveLength(2)
      const declines = table()
      expect(declines.cast('Tempt with Vengeance', {}, { xValue: 2 }).ok).toBe(true)
      declines.resolve(['no'])
      expect(tokensOf(declines, 1)).toHaveLength(2)
      expect(tokensOf(declines, 2)).toHaveLength(0)
      expect(hasKeyword(characteristics(declines, tokensOf(declines, 1)[0].id), 'Haste')).toBe(true)
    })

    it('Tempt with Glory puts counters on your creatures, again for each opponent who also takes them', () => {
      const takes = table()
      expect(takes.cast('Tempt with Glory').ok).toBe(true)
      takes.resolve(['yes'])
      const counters = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id).plusOneCounters ?? 0
      expect([counters(takes, 'bears-1'), counters(takes, 'giant-1'), counters(takes, 'bears-2'), counters(takes, 'jace-1')]).toEqual([2, 2, 1, 0])
      const declines = table()
      expect(declines.cast('Tempt with Glory').ok).toBe(true)
      declines.resolve(['no'])
      expect([counters(declines, 'bears-1'), counters(declines, 'bears-2'), counters(declines, 'giant-2')]).toEqual([1, 0, 0])
    })
  })
})

describe("c14a-authored-spells", () => {
  // C14A: authored instants and sorceries (spellAbility, as AS2): pumps, copies, modes and discard.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Enter the Avatar State', 'Electroduplicate', 'Scout the City', 'Skull Raid', 'Incendiary Command',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Serra Angel', 'Ancient Tomb'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const characteristics = (game: any, id: string) => {
    const card = game.seats.flatMap((seat: any) => seat.battlefieldCards).find((candidate: any) => candidate.id === id)
    return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
  }
  const strangers = (game: any, seat: number) => game.seats[seat - 1].battlefieldCards.filter((card: any) => !/^[a-z]+-\d+$/.test(card.id))

  describe('C14A authored spells', () => {
    it('Enter the Avatar State makes your creature an Avatar with four keywords until end of turn', () => {
      const game = table()
      expect(game.cast('Enter the Avatar State', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      const changed = characteristics(game, 'bears-1')
      expect(changed.typeLine).toMatch(/Avatar/)
      expect(changed.typeLine).toMatch(/Bear/)
      for (const keyword of ['Flying', 'First strike', 'Lifelink', 'Hexproof']) expect(hasKeyword(changed, keyword)).toBe(true)
      expect(table().cast('Enter the Avatar State', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Electroduplicate makes a hasty token copy that is sacrificed at the end step, and has flashback', () => {
      const game = table()
      const cast = game.cast('Electroduplicate', { targetCardId: 'giant-1' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const token = strangers(game, 1)[0]
      expect(token.name).toBe('Hill Giant')
      expect(hasKeyword(characteristics(game, token.id), 'Haste')).toBe(true)
      expect(token.sacrificeAtNextEndStepTurnNumber).toBe(2)
      expect(getCardSpellDefinition(game.copy('Electroduplicate', 'x', 1))?.flashbackCost).toEqual({ generic: 2, red: 2 })
      expect(table().cast('Electroduplicate', { targetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Scout the City mills three and takes a permanent card among them, or destroys a creature with flying', () => {
      const game = table()
      const cast = game.cast('Scout the City', {}, { modeIndexes: [0] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['deck-1-1'])
      expect(game.ids(1, 'handCards')).toEqual(['deck-1-1'])
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['deck-1-2', 'deck-1-3', 'Scout the City-card']))
      expect(game.seats[0].mainDeck).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(23)
      const flyer = table((copy, seats) => seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)))
      expect(flyer.cast('Scout the City', { targetCardId: 'giant-2' }, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'giant-2' } } }).ok).toBe(false)
      expect(flyer.cast('Scout the City', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'angel-2' } } }).ok).toBe(true)
      flyer.resolve()
      expect(flyer.ids(2)).not.toContain('angel-2')
    })

    it('Skull Raid makes the opponent discard two and draws the difference when they had fewer', () => {
      const full = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'h1', 2), copy('Forest', 'h2', 2), copy('Forest', 'h3', 2)))
      expect(full.cast('Skull Raid', { targetSeatId: 2 }).ok).toBe(true)
      full.resolve()
      expect(full.seats[1].handCards).toHaveLength(1)
      expect(full.ids(1, 'handCards')).toHaveLength(0)
      const one = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'h1', 2)))
      expect(one.cast('Skull Raid', { targetSeatId: 2 }).ok).toBe(true)
      one.resolve()
      expect(one.seats[1].handCards).toHaveLength(0)
      expect(one.ids(1, 'handCards')).toHaveLength(1)
      expect(getCardSpellDefinition(one.copy('Skull Raid', 'x', 1))?.foretellCost).toEqual({ generic: 1, black: 1 })
      expect(table().cast('Skull Raid', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Incendiary Command does the two chosen modes', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Ancient Tomb', 'tomb-2', 2)))
      const cast = game.cast('Incendiary Command', {}, { modeIndexes: [1, 2], modeTargets: { 2: { targetCardId: 'tomb-2' } } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).not.toContain('tomb-2')
      expect(game.ids(2)).toContain('giant-2')
      const burn = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'h1', 1), copy('Forest', 'h2', 1)))
      const second = burn.cast('Incendiary Command', {}, { modeIndexes: [0, 3], modeTargets: { 0: { targetSeatId: 2 } } })
      expect(second.ok, second.error).toBe(true)
      burn.resolve()
      expect(burn.seats[1].lifeTotal).toBe(16)
      expect(burn.seats[0].handCards).toHaveLength(2)
      expect(burn.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(burn.cast('Incendiary Command', {}, { modeIndexes: [2, 3], modeTargets: { 2: { targetCardId: 'forest-2' } } }).ok).toBe(false)
    })
  })
})

describe("c14b-authored-spells", () => {
  // C14B: authored instants and sorceries (spellAbility, as AS2): modes, dice, regeneration, search and X spells.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Secret Identity', 'Winterthorn Blessing', 'Dark Dabbling', 'Nissa\'s Pilgrimage', 'Let\'s Play a Game',
      'Myrkul\'s Edict', 'Will of the Sultai', 'Mishra\'s Command', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island',
      'Bonesplitter', 'Pacifism', 'Sol Ring', 'Serra Angel', 'Lightning Bolt', 'Counterspell', 'Llanowar Elves'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const characteristics = (game: any, id: string) => {
    const card = game.seats.flatMap((seat: any) => seat.battlefieldCards).find((candidate: any) => candidate.id === id)
    return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
  }
  const find = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)

  describe('C14B authored spells', () => {
    it('Secret Identity makes your creature a 1/1 Citizen with hexproof or a 3/4 Hero with flying and vigilance', () => {
      const game = table()
      expect(game.cast('Secret Identity', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'giant-1' } } }).ok).toBe(true)
      game.resolve()
      const small = characteristics(game, 'giant-1')
      expect([small.power, small.toughness]).toEqual([1, 1])
      expect(small.typeLine).toMatch(/Citizen/)
      expect(hasKeyword(small, 'Hexproof')).toBe(true)
      const hero = table()
      expect(hero.cast('Secret Identity', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'bears-1' } } }).ok).toBe(true)
      hero.resolve()
      const big = characteristics(hero, 'bears-1')
      expect([big.power, big.toughness]).toEqual([3, 4])
      expect(big.typeLine).toMatch(/Hero/)
      expect(hasKeyword(big, 'Flying') && hasKeyword(big, 'Vigilance')).toBe(true)
      expect(table().cast('Secret Identity', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'bears-2' } } }).ok).toBe(false)
    })

    it('Winterthorn Blessing puts a counter on your creature, taps theirs and keeps it tapped; flashback', () => {
      const game = table()
      const cast = game.cast('Winterthorn Blessing', { targetCardId: 'bears-1', secondTargetCardId: 'bears-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(characteristics(game, 'bears-1').power).toBe(3)
      expect(find(game, 2, 'bears-2').rotation).toBe(90)
      expect(JSON.stringify(find(game, 2, 'bears-2'))).toMatch(/untap/i)
      expect(getCardSpellDefinition(game.copy('Winterthorn Blessing', 'x', 1))?.flashbackCost).toEqual({ generic: 1, green: 1, blue: 1 })
      expect(table().cast('Winterthorn Blessing', { targetCardId: 'bears-2' }).ok).toBe(false)
      expect(table().cast('Winterthorn Blessing', {}).ok).toBe(true)
    })

    it('Dark Dabbling regenerates a creature and draws; spell mastery also regenerates your other creatures', () => {
      const game = table()
      expect(game.cast('Dark Dabbling', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      expect(find(game, 1, 'bears-1').regenerationShields).toBe(1)
      expect(find(game, 1, 'giant-1').regenerationShields ?? 0).toBe(0)
      expect(game.ids(1, 'handCards')).toHaveLength(1)
      const mastery = table((copy, seats) => seats[0].graveyardCards.push(copy('Lightning Bolt', 'bolt-g', 1), copy('Counterspell', 'counter-g', 1)))
      expect(mastery.cast('Dark Dabbling', { targetCardId: 'bears-1' }).ok).toBe(true)
      mastery.resolve()
      expect(find(mastery, 1, 'bears-1').regenerationShields).toBe(1)
      expect(find(mastery, 1, 'giant-1').regenerationShields).toBe(1)
      expect(find(mastery, 2, 'bears-2')?.regenerationShields ?? 0).toBe(0)
      expect(table().cast('Dark Dabbling', { targetCardId: 'jace-1' }).ok).toBe(false)
    })

    it('Nissa\'s Pilgrimage puts one Forest onto the battlefield tapped and the other into your hand', () => {
      const forests = (copy: any, seats: any[]) => seats[0].mainDeck.push(copy('Forest', 'f1', 1), copy('Forest', 'f2', 1), copy('Forest', 'f3', 1), copy('Island', 'isl', 1))
      const game = table(forests)
      expect(game.cast('Nissa\'s Pilgrimage').ok).toBe(true)
      game.resolve(['f1', 'f2'])
      expect(game.ids(1)).toContain('f1')
      expect(find(game, 1, 'f1').rotation).toBe(90)
      expect(game.ids(1, 'handCards')).toEqual(['f2'])
      expect(game.ids(1, 'mainDeck')).not.toContain('f1')
      const mastery = table((copy, seats) => {
        forests(copy, seats)
        seats[0].graveyardCards.push(copy('Lightning Bolt', 'bolt-g', 1), copy('Counterspell', 'counter-g', 1))
      })
      expect(mastery.cast('Nissa\'s Pilgrimage').ok).toBe(true)
      mastery.resolve(['f1', 'f2', 'f3'])
      expect(mastery.ids(1)).toContain('f1')
      expect(mastery.ids(1, 'handCards')).toEqual(['f2', 'f3'])
    })

    it('Let\'s Play a Game chooses one mode, and the opponent loses 3 life with the drain mode', () => {
      const game = table()
      expect(game.cast('Let\'s Play a Game', {}, { modeIndexes: [2] }).ok).toBe(true)
      game.resolve()
      expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([23, 17])
      const shrink = table()
      expect(shrink.cast('Let\'s Play a Game', {}, { modeIndexes: [0] }).ok).toBe(true)
      shrink.resolve()
      expect(characteristics(shrink, 'bears-2').power).toBe(1)
      expect(characteristics(shrink, 'bears-1').power).toBe(2)
      const discard = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'h1', 2), copy('Forest', 'h2', 2), copy('Forest', 'h3', 2)))
      expect(discard.cast('Let\'s Play a Game', {}, { modeIndexes: [1] }).ok).toBe(true)
      discard.resolve()
      expect(discard.seats[1].handCards).toHaveLength(1)
      expect(table().cast('Let\'s Play a Game', {}, { modeIndexes: [0, 1] }).ok).toBe(false)
      const full = table((copy, seats) => seats[0].graveyardCards.push(copy('Lightning Bolt', 'bolt-g', 1), copy('Forest', 'land-g', 1), copy('Hill Giant', 'giant-g', 1),
        copy('Sol Ring', 'ring-g', 1), copy('Jace Beleren', 'jace-g', 1)))
      expect(full.cast('Let\'s Play a Game', {}, { modeIndexes: [0, 1] }).ok).toBe(true)
    })

    it('Myrkul\'s Edict makes an opponent sacrifice a creature', () => {
      const game = table()
      expect(game.cast('Myrkul\'s Edict').ok).toBe(true)
      game.resolve()
      const lost = ['bears-2', 'giant-2'].filter((id) => !game.ids(2).includes(id))
      // 1-19: one creature (the opponent has two); 20: the one with the greatest power.
      expect(lost).toHaveLength(1)
      expect(game.ids(1)).toEqual(expect.arrayContaining(['bears-1', 'giant-1']))
    })

    it('Will of the Sultai mills three and returns your lands, or puts a counter for each land and gives trample', () => {
      const game = table((copy, seats) => seats[0].graveyardCards.push(copy('Forest', 'land-g', 1), copy('Hill Giant', 'giant-g', 1)))
      const cast = game.cast('Will of the Sultai', {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 2 } } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[1].mainDeck).toHaveLength(0)
      expect(game.ids(1)).toContain('land-g')
      expect(find(game, 1, 'land-g').rotation).toBe(90)
      expect(game.ids(1, 'graveyardCards')).toContain('giant-g')
      const counters = table()
      expect(counters.cast('Will of the Sultai', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'bears-1' } } }).ok).toBe(true)
      counters.resolve()
      expect(characteristics(counters, 'bears-1').power).toBe(3)
      expect(hasKeyword(characteristics(counters, 'bears-1'), 'Trample')).toBe(true)
      expect(table().cast('Will of the Sultai', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetSeatId: 2 }, 1: { targetCardId: 'bears-1' } } }).ok).toBe(false)
    })

    it('Mishra\'s Command deals X damage and gives +X/+0 and haste', () => {
      const game = table()
      const cast = game.cast('Mishra\'s Command', {}, { xValue: 3, modeIndexes: [1, 3],
        modeTargets: { 1: { targetCardId: 'giant-2' }, 3: { targetCardId: 'bears-1' } } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(characteristics(game, 'bears-1').power).toBe(5)
      expect(hasKeyword(characteristics(game, 'bears-1'), 'Haste')).toBe(true)
      const walker = table((_copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'jace-2').numberCounter = 3 })
      expect(walker.cast('Mishra\'s Command', {}, { xValue: 2, modeIndexes: [2, 0], modeTargets: { 2: { targetCardId: 'jace-2' }, 0: { targetSeatId: 1 } } }).ok).toBe(true)
      walker.resolve()
      expect(find(walker, 2, 'jace-2').numberCounter).toBe(1)
      expect(table().cast('Mishra\'s Command', {}, { xValue: 2, modeIndexes: [2, 3], modeTargets: { 2: { targetCardId: 'giant-2' }, 3: { targetCardId: 'bears-1' } } }).ok).toBe(false)
    })
  })
})

describe("c14c-authored-spells", () => {
  // C14C: authored instants and sorceries (spellAbility, as AS2): kicker, escalate, tempting offers, library looks and modes.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Expel the Unworthy', 'Galadriel\'s Dismissal', 'Legion\'s End', 'Last Stand', 'Consult the Star Charts',
      'You Meet in a Tavern', 'Grub\'s Command', 'Collective Defiance', 'Kamahl\'s Will', 'Tempt with Bunnies',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp', 'Mountain', 'Plains', 'Bonesplitter', 'Pacifism', 'Sol Ring',
      'Serra Angel', 'Goblin Piker', 'Llanowar Elves'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const characteristics = (game: any, id: string) => {
    const card = game.seats.flatMap((seat: any) => seat.battlefieldCards).find((candidate: any) => candidate.id === id)
    return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
  }
  const find = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C14C authored spells', () => {
    it('Expel the Unworthy exiles a creature with mana value 3 or less (any when kicked) and its controller gains that much life', () => {
      const game = table()
      const cast = game.cast('Expel the Unworthy', { targetCardId: 'bears-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2, 'exileCards')).toContain('bears-2')
      expect(game.seats[1].lifeTotal).toBe(22)
      expect(table().cast('Expel the Unworthy', { targetCardId: 'giant-2' }).ok).toBe(false)
      const kicked = table()
      const second = kicked.cast('Expel the Unworthy', { secondTargetCardId: 'giant-2' }, { costs: { optional: ['kicker'] } })
      expect(second.ok, second.error).toBe(true)
      kicked.resolve()
      expect(kicked.ids(2)).not.toContain('giant-2')
      expect(kicked.seats[1].lifeTotal).toBe(24)
    })

    it('Galadriel\'s Dismissal phases out a creature, or every creature a player controls when kicked', () => {
      const phasedIds = (game: any, seat: number) => (game.seats[seat - 1].phasedOutPermanentGroups ?? []).flatMap((group: any) => group.cards.map((entry: any) => entry.card.id)).sort()
      const game = table()
      expect(game.cast('Galadriel\'s Dismissal', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(phasedIds(game, 2)).toEqual(['bears-2'])
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).toContain('giant-2')
      const kicked = table()
      const cast = kicked.cast('Galadriel\'s Dismissal', { secondTargetSeatId: 2 }, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      kicked.resolve()
      expect(phasedIds(kicked, 2)).toEqual(expect.arrayContaining(['bears-2', 'giant-2']))
      expect(kicked.ids(2)).not.toContain('giant-2')
      expect(kicked.ids(1)).toContain('bears-1')
      expect(table().cast('Galadriel\'s Dismissal', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Legion\'s End exiles the creature and its namesakes, then every card with that name from their hand and graveyard', () => {
      const game = table((copy, seats) => {
        seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears-2b', 2))
        seats[1].handCards.push(copy('Grizzly Bears', 'bears-hand', 2), copy('Forest', 'forest-hand', 2))
        seats[1].graveyardCards.push(copy('Grizzly Bears', 'bears-grave', 2))
      })
      const cast = game.cast('Legion\'s End', { targetCardId: 'bears-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).not.toContain('bears-2b')
      expect(game.ids(2)).toContain('giant-2')
      expect(game.ids(2, 'handCards')).toEqual(['forest-hand'])
      expect(game.ids(2, 'graveyardCards')).toEqual(['grave-2'])
      expect(game.ids(2, 'exileCards')).toEqual(['bears-2', 'bears-2b', 'bears-grave', 'bears-hand'])
      expect(table().cast('Legion\'s End', { targetCardId: 'giant-2' }).ok).toBe(false)
      expect(table().cast('Legion\'s End', { targetCardId: 'bears-1' }).ok).toBe(false)
    })

    it('Last Stand counts each basic land type', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.push(copy('Swamp', 's1', 1), copy('Swamp', 's2', 1), copy('Mountain', 'm1', 1),
        copy('Forest', 'f1', 1), copy('Plains', 'p1', 1), copy('Plains', 'p2', 1), copy('Island', 'i1', 1)))
      seatsHand(game)
      const cast = game.cast('Last Stand', { targetSeatId: 2, secondTargetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(find(game, 2, 'giant-2').damageMarked).toBe(1)
      // Two Forests (the table's and f1) make two Saprolings.
      expect(named(game, 1, 'Saproling')).toHaveLength(2)
      expect(table().cast('Last Stand', { targetSeatId: 1, secondTargetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Consult the Star Charts takes one card of the top X, or two when kicked, and puts the rest on the bottom', () => {
      const deck = (copy: any, seats: any[]) => seats[0].battlefieldCards.push(copy('Forest', 'fa', 1), copy('Forest', 'fb', 1), copy('Forest', 'fc', 1)) && seats[0].mainDeck.push(...[1, 2, 3, 4, 5].map((index) => copy('Island', `d${index}`, 1)))
      const game = table(deck)
      expect(game.cast('Consult the Star Charts').ok).toBe(true)
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.seats[0].mainDeck).toHaveLength(7)
      const kicked = table(deck)
      expect(kicked.cast('Consult the Star Charts', {}, { costs: { optional: ['kicker'] } }).ok).toBe(true)
      kicked.resolve(['d5,d4'])
      expect(kicked.ids(1, 'handCards')).toEqual(['d4', 'd5'])
      expect(kicked.seats[0].mainDeck).toHaveLength(6)
    })

    it('You Meet in a Tavern takes creature cards from the top five, or gives +2/+2', () => {
      const game = table((copy, seats) => seats[0].mainDeck.push(copy('Island', 'd1', 1), copy('Grizzly Bears', 'c1', 1), copy('Island', 'd2', 1),
        copy('Hill Giant', 'c2', 1), copy('Island', 'd3', 1)))
      expect(game.cast('You Meet in a Tavern', {}, { modeIndexes: [0] }).ok).toBe(true)
      game.resolve(['c1,c2'])
      expect(game.ids(1, 'handCards')).toEqual(['c1', 'c2'])
      const brawl = table()
      expect(brawl.cast('You Meet in a Tavern', {}, { modeIndexes: [1] }).ok).toBe(true)
      brawl.resolve()
      expect([characteristics(brawl, 'bears-1').power, characteristics(brawl, 'giant-1').toughness]).toEqual([4, 5])
      expect(characteristics(brawl, 'bears-2').power).toBe(2)
      expect(table().cast('You Meet in a Tavern', {}, { modeIndexes: [0, 1] }).ok).toBe(false)
    })

    it('Grub\'s Command does two chosen modes', () => {
      const game = table((copy, seats) => seats[0].battlefieldCards.push(copy('Goblin Piker', 'piker-1', 1)))
      const cast = game.cast('Grub\'s Command', {}, { modeIndexes: [0, 2], modeTargets: { 0: { targetCardId: 'piker-1' }, 2: { targetCardId: 'giant-2' } } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(named(game, 1, 'Goblin Piker')).toHaveLength(2)
      expect(game.ids(2)).not.toContain('giant-2')
      const pump = table((copy, seats) => seats[1].mainDeck.push(copy('Goblin Piker', 'g1', 2), copy('Island', 'i1', 2), copy('Goblin Piker', 'g2', 2)))
      const second = pump.cast('Grub\'s Command', {}, { modeIndexes: [1, 3], modeTargets: { 1: { targetSeatId: 1 }, 3: { targetSeatId: 2 } } })
      expect(second.ok, second.error).toBe(true)
      pump.resolve()
      expect(characteristics(pump, 'bears-1').power).toBe(3)
      expect(hasKeyword(characteristics(pump, 'bears-1'), 'Haste')).toBe(true)
      expect(pump.ids(2, 'handCards')).toEqual(['g1', 'g2'])
      expect(pump.ids(2, 'graveyardCards')).toContain('i1')
      expect(table().cast('Grub\'s Command', {}, { modeIndexes: [0, 2], modeTargets: { 0: { targetCardId: 'giant-1' }, 2: { targetCardId: 'giant-2' } } }).ok).toBe(false)
    })

    it('Collective Defiance does each chosen mode and charges escalate per extra mode', () => {
      const game = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'h1', 1)))
      const cast = game.cast('Collective Defiance', {}, { modeIndexes: [0, 1, 2], modeTargets: { 0: { targetSeatId: 1 }, 1: { targetCardId: 'giant-2' }, 2: { targetSeatId: 2 } } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.ids(1, 'graveyardCards')).toContain('h1')
      expect(game.seats[0].handCards).toHaveLength(1)
      const poor = table((_copy, seats) => { seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 1 } })
      expect(poor.cast('Collective Defiance', {}, { modeIndexes: [1, 2], modeTargets: { 1: { targetCardId: 'giant-2' }, 2: { targetSeatId: 2 } } }).ok).toBe(false)
      expect(table().cast('Collective Defiance', {}, { modeIndexes: [2], modeTargets: { 2: { targetSeatId: 1 } } }).ok).toBe(false)
    })

    it('Kamahl\'s Will animates your lands, or has each of your creatures deal damage; both only with a commander', () => {
      const game = table()
      expect(game.cast('Kamahl\'s Will', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardIds: ['forest-1'] } } }).ok).toBe(true)
      game.resolve()
      const land = characteristics(game, 'forest-1')
      expect(land.typeLine).toMatch(/Land/)
      expect(land.typeLine).toMatch(/Creature/)
      expect(land.typeLine).toMatch(/Elemental/)
      expect([land.power, land.toughness]).toEqual([1, 1])
      for (const keyword of ['Vigilance', 'Indestructible', 'Haste']) expect(hasKeyword(land, keyword)).toBe(true)
      const bite = table()
      expect(bite.cast('Kamahl\'s Will', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'giant-2' } } }).ok).toBe(true)
      bite.resolve()
      // Grizzly Bears (2) and Hill Giant (3) deal 5 to the 3/3 Hill Giant.
      expect(bite.ids(2)).not.toContain('giant-2')
      expect(table().cast('Kamahl\'s Will', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardIds: ['forest-1'] }, 1: { targetCardId: 'giant-2' } } }).ok).toBe(false)
      expect(table().cast('Kamahl\'s Will', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'giant-1' } } }).ok).toBe(false)
      const commander = table((_copy, seats) => { seats[0].commanderCard = seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1') })
      expect(commander.cast('Kamahl\'s Will', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardIds: ['forest-1'] }, 1: { targetCardId: 'giant-2' } } }).ok).toBe(true)
    })

    it('Tempt with Bunnies gives you a card and a Rabbit, and again for each opponent who accepts', () => {
      const game = table()
      expect(game.cast('Tempt with Bunnies').ok).toBe(true)
      game.resolve(['yes'])
      expect(named(game, 1, 'Rabbit')).toHaveLength(2)
      expect(named(game, 2, 'Rabbit')).toHaveLength(1)
      expect(game.ids(1, 'handCards')).toHaveLength(2)
      expect(game.ids(2, 'handCards')).toHaveLength(1)
      const declined = table()
      expect(declined.cast('Tempt with Bunnies').ok).toBe(true)
      declined.resolve(['no'])
      expect(named(declined, 1, 'Rabbit')).toHaveLength(1)
      expect(named(declined, 2, 'Rabbit')).toHaveLength(0)
      expect(declined.ids(1, 'handCards')).toHaveLength(1)
      expect(getCardSpellDefinition(declined.copy('Tempt with Bunnies', 'x', 1))?.manaCost).toEqual({ generic: 2, white: 1 })
    })
  })

  function seatsHand(game: any) {
    game.seats[0].handCards.push(...[1, 2, 3].map((index) => ({ ...structuredClone(game.seats[0].mainDeck[0]), id: `hand-${index}` })))
  }
})
