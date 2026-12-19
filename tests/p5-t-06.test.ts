// Consolidated test suite (13 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { attackPlaneswalkerAs, block, runTo } from './support/combat-table'
import { resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { matchesPutIntoGraveyardCards } from '../server/rules-state.mjs'
import { markMilledEntries } from '../server/rules-state/graveyard-entries.mjs'

describe("t8n-delaying-shield", () => {
  // T8N: Delaying Shield.
  const NAMES = ['Delaying Shield', 'Grizzly Bears', 'Lightning Bolt', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const shield = (game: any) => game.find('shield')

  describe('T8N Delaying Shield', () => {
    it('turns damage dealt to you into delay counters instead', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Delaying Shield', 'shield')
      const life = game.seats[0].lifeTotal
      game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life)
      expect(shield(game).delayCounters).toBe(3)
    })
    it('does not stop damage dealt to other players or creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Delaying Shield', 'shield'); game.put(1, 'Grizzly Bears', 'bears')
      const life = game.seats[1].lifeTotal
      game.cast('Lightning Bolt', { targetSeatId: 2 }, {}, 1); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 3)
      game.cast('Lightning Bolt', { targetCardId: 'bears' }, {}, 2); game.drain()
      expect(shield(game).delayCounters ?? 0).toBe(0)
    })
    it('at your upkeep removes all delay counters and you lose 1 life for each unless you pay {1}{W}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Delaying Shield', 'shield'); shield(game).delayCounters = 3
      const life = game.seats[0].lifeTotal
      game.step('untap', 1); game.mana(); game.drain(['pay', 'decline', 'decline'])
      expect(shield(game).delayCounters ?? 0).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(life - 2)
    })
    it('with no counters nothing is asked, and the opponent\'s upkeep does nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Delaying Shield', 'shield'); shield(game).delayCounters = 2
      game.step('untap', 2); game.drain()
      expect(shield(game).delayCounters).toBe(2)
      const life = game.seats[0].lifeTotal
      shield(game).delayCounters = 0
      game.step('untap', 1); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life)
    })
  })
})

describe("t8o-emergence-auras", () => {
  // T8O: Crackling Emergence; Harmonious Emergence.
  const NAMES = ['Crackling Emergence', 'Harmonious Emergence', 'Forest', 'Mountain', 'Murder', 'Lightning Bolt', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const auraOf = (game: any, name: string) => game.seats[0].battlefieldCards.find((card: any) => card.name === name)
  const kws = (game: any, id: string) => [...(game.view(game.find(id)).keywords ?? [])]

  describe('T8O Emergence Auras', () => {
    for (const [name, power, toughness, color, keywords] of [['Crackling Emergence', 3, 3, 'R', ['Haste']], ['Harmonious Emergence', 4, 5, 'G', ['Vigilance', 'Haste']]] as const) {
      it(`${name}: makes the land a ${power}/${toughness} Spirit creature that is still a land`, () => {
        const game = familyTable(cards) as any
        game.put(1, 'Forest', 'forest')
        game.run(name, { targetCardId: 'forest' })
        const view = game.view(game.find('forest'))
        expect(view).toMatchObject({ power, toughness })
        expect(view.typeLine).toMatch(/Land/); expect(view.typeLine).toMatch(/Creature/); expect(view.typeLine).toMatch(/Spirit/)
        expect(view.colors).toEqual([color])
        for (const keyword of keywords) expect(kws(game, 'forest')).toContain(keyword)
      })
      it(`${name}: if the land would be destroyed, sacrifices the Aura instead and the land is indestructible this turn`, () => {
        const game = familyTable(cards) as any
        game.put(1, 'Forest', 'forest')
        game.run(name, { targetCardId: 'forest' })
        game.run('Murder', { targetCardId: 'forest' })
        expect(game.seatOf('forest')).toBe(1)
        expect(auraOf(game, name)).toBeUndefined()
        expect(game.zone(1, 'graveyardCards').some((id: string) => id.startsWith(name))).toBe(true)
        expect(kws(game, 'forest')).toContain('Indestructible')
        // Without the Aura it is just a land again.
        expect(game.view(game.find('forest')).typeLine).not.toMatch(/Creature/)
        game.step('endStep', 1); game.drain(); game.step('cleanup', 1)
        expect(kws(game, 'forest')).not.toContain('Indestructible')
      })
    }
    it('Crackling Emergence: lethal damage also sacrifices the Aura instead, and the land survives', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'forest')
      game.run('Crackling Emergence', { targetCardId: 'forest' })
      game.run('Lightning Bolt', { targetCardId: 'forest' })
      expect(game.seatOf('forest')).toBe(1)
      expect(auraOf(game, 'Crackling Emergence')).toBeUndefined()
      expect(kws(game, 'forest')).toContain('Indestructible')
    })
    it('can enchant only a land you control', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Forest', 'theirs'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Crackling Emergence', { targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.cast('Crackling Emergence', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("t8p-rampant-frogantua", () => {
  // T8P: Rampant Frogantua.
  const NAMES = ['Rampant Frogantua', 'Grizzly Bears', 'Forest', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T8P Rampant Frogantua', () => {
    it('gets +10/+10 for each player who has lost the game', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rampant Frogantua', 'frog')
      expect(game.view(game.find('frog'))).toMatchObject({ power: 3, toughness: 3 })
      game.seats[1].isEliminated = true
      expect(game.view(game.find('frog'))).toMatchObject({ power: 13, toughness: 13 })
    })
    it('combat damage: may mill that many cards and put the lands among them onto the battlefield tapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rampant Frogantua', 'frog')
      game.seats[0].mainDeck.length = 0
      game.put(1, 'Forest', 'deep', 'mainDeck'); game.put(1, 'Grizzly Bears', 'topbears', 'mainDeck'); game.put(1, 'Forest', 'f1', 'mainDeck'); game.put(1, 'Mountain', 'm1', 'mainDeck')
      game.attack('frog'); game.drain(); game.dealCombatDamage(); game.drain(['yes', ['f1', 'm1']])
      // 3 damage: the top three cards (the library's top is its last card): the Mountain, a Forest and the Bears.
      const onField = game.seats[0].battlefieldCards.map((card: any) => card.id)
      expect(onField).toEqual(expect.arrayContaining(['f1', 'm1']))
      expect(game.find('f1').rotation).toBe(90)
      expect(game.zone(1, 'graveyardCards')).toContain('topbears')
      expect(game.zone(1, 'mainDeck')).toEqual(['deep'])
    })
    it('does nothing when you decline', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rampant Frogantua', 'frog')
      const library = game.seats[0].mainDeck.length
      game.attack('frog'); game.drain(); game.dealCombatDamage(); game.drain(['no'])
      expect(game.seats[0].mainDeck.length).toBe(library)
    })
  })
})

describe("t8q-curators-ward", () => {
  // T8Q: Curator's Ward.
  const NAMES = ["Curator's Ward", 'Grizzly Bears', 'Sol Ring', 'Isamaru, Hound of Konda', 'Murder', 'Disenchant', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const enchant = (game: any, id: string) => { const result = game.cast("Curator's Ward", { targetCardId: id }); expect(result.ok, result.error).toBe(true); game.drain() }

  describe("T8Q Curator's Ward", () => {
    it('gives hexproof, so an opponent can\'t target the enchanted permanent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); enchant(game, 'bears')
      expect(kws(game, 'bears')).toContain('Hexproof')
      expect(game.cast('Murder', { targetCardId: 'bears' }, {}, 2).ok).toBe(false)
    })
    for (const [name, id] of [['Sol Ring', 'ring'], ['Isamaru, Hound of Konda', 'isamaru']] as const) {
      it(`draws two cards when the enchanted historic permanent (${name}) leaves the battlefield`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, id); enchant(game, id)
        const hand = game.seats[0].handCards.length
        if (name === 'Sol Ring') game.run('Disenchant', { targetCardId: id })
        else game.run('Shock', { targetCardId: id })
        expect(game.seats[0].handCards.length).toBe(hand + 2)
      })
    }
    it('draws nothing when a nonhistoric permanent leaves', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); enchant(game, 'bears')
      const hand = game.seats[0].handCards.length
      game.run('Shock', { targetCardId: 'bears' })
      expect(game.seatOf('bears')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(hand)
    })
  })
  const kws = (game: any, id: string) => [...(game.view(game.find(id)).keywords ?? [])]
})

describe("t8r-zur-eternal-schemer", () => {
  // T8R: Zur, Eternal Schemer.
  const NAMES = ['Zur, Eternal Schemer', 'Grizzly Bears', 'Oblivion Ring', 'Pacifism', 'Wall of Omens', 'Sol Ring', 'Zur\'s Weirding']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const kws = (game: any, id: string) => [...(game.view(game.find(id)).keywords ?? [])]

  describe('T8R Zur, Eternal Schemer', () => {
    it('turns a non-Aura enchantment you control into a creature with base power and toughness equal to its mana value, for good', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Zur, Eternal Schemer', 'zur'); game.put(1, 'Oblivion Ring', 'ring')
      game.act('zur', { index: 0, targetCardId: 'ring' })
      const view = game.view(game.find('ring'))
      expect(view).toMatchObject({ power: 3, toughness: 3 })
      expect(view.typeLine).toMatch(/Enchantment/); expect(view.typeLine).toMatch(/Creature/)
      game.step('endStep', 1); game.drain(); game.step('cleanup', 1)
      expect(game.view(game.find('ring'))).toMatchObject({ power: 3, toughness: 3 })
    })
    it('gives your enchantment creatures deathtouch, lifelink and hexproof, but not other creatures or the opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Zur, Eternal Schemer', 'zur'); game.put(1, 'Oblivion Ring', 'ring'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Oblivion Ring', 'theirs')
      game.act('zur', { index: 0, targetCardId: 'ring' })
      for (const keyword of ['Deathtouch', 'Lifelink', 'Hexproof']) expect(kws(game, 'ring')).toContain(keyword)
      expect(kws(game, 'bears')).not.toContain('Lifelink')
      expect(kws(game, 'theirs')).not.toContain('Lifelink')
    })
    it('refuses an Aura, a nonenchantment, or an enchantment you don\'t control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Zur, Eternal Schemer', 'zur'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Oblivion Ring', 'theirs'); game.put(1, 'Sol Ring', 'sol')
      game.put(1, 'Pacifism', 'pacifism')
      expect(game.activate('zur', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
      expect(game.activate('zur', { index: 0, targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.activate('zur', { index: 0, targetCardId: 'sol' }).ok).toBe(false)
      expect(game.activate('zur', { index: 0, targetCardId: 'pacifism' }).ok).toBe(false)
    })
  })
})

describe("t8s-you-find-some-prisoners", () => {
  // T8S: You Find Some Prisoners.
  const NAMES = ['You Find Some Prisoners', 'Grizzly Bears', 'Sol Ring', 'Mountain', 'Island', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T8S You Find Some Prisoners', () => {
    it('Break Their Chains destroys target artifact', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Grizzly Bears', 'bears')
      const result = game.cast('You Find Some Prisoners', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'ring' } } })
      expect(result.ok, result.error).toBe(true); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      expect(game.cast('You Find Some Prisoners', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'bears' } } }).ok).toBe(false)
    })
    it('Interrogate Them exiles the top three cards of an opponent\'s library; you may play one of them until the end of your next turn with mana of any color', () => {
      const game = familyTable(cards) as any
      game.seats[1].mainDeck.length = 0
      for (const [id, name] of [['bottom', 'Island'], ['c1', 'Mountain'], ['c2', 'Hill Giant'], ['c3', 'Sol Ring']]) game.put(2, name, id, 'mainDeck')
      const result = game.cast('You Find Some Prisoners', {}, { modeIndexes: [1], modeTargets: { 1: { targetSeatId: 2 } } })
      expect(result.ok, result.error).toBe(true); game.drain(['c2'])
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).toEqual(['bottom'])
      expect(game.seats[1].exileCards.map((card: any) => card.id).sort()).toEqual(['c1', 'c2', 'c3'])
      const chosen = game.seats[1].exileCards.find((card: any) => card.id === 'c2')
      expect(chosen.landImpulsePermission).toMatchObject({ kind: 'play', duration: 'endOfNextTurn', anyColorMana: true, controllerSeatId: 1 })
      for (const id of ['c1', 'c3']) expect(game.seats[1].exileCards.find((card: any) => card.id === id).landImpulsePermission).toBeFalsy()
    })
  })
})

describe("t8t-haytham-kenway", () => {
  // T8T: Haytham Kenway.
  const NAMES = ['Haytham Kenway', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Knight of Meadowgrain', 'Mari, the Killing Quill', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T8T Haytham Kenway', () => {
    it('gives other Knights you control +2/+2 and protection from Assassins, not other creatures or himself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Haytham Kenway', 'haytham'); game.put(1, 'Knight of Meadowgrain', 'knight'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Knight of Meadowgrain', 'theirs')
      expect(game.view(game.find('knight'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.find('haytham'))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(game.find('theirs'))).toMatchObject({ power: 2, toughness: 2 })
      expect([...game.view(game.find('knight')).keywords]).toContain('Protection from Assassins')
      expect([...game.view(game.find('haytham')).keywords]).toContain('Protection from Assassins')
    })
    it('exiles up to one target creature an opponent controls until Haytham leaves the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      game.run('Haytham Kenway', {}, {}, [['giant']])
      expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(game.seatOf('angel')).toBe(2)
      game.kill('Haytham Kenway-spell'); game.drain()
      expect(game.seatOf('giant')).toBe(2)
    })
    it('may choose no creature', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.run('Haytham Kenway', {}, {}, [[]])
      expect(game.seatOf('giant')).toBe(2)
    })
  })
})

describe("t8u-haphazard-bombardment", () => {
  // T8U: Haphazard Bombardment.
  const NAMES = ['Haphazard Bombardment', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Pacifism', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const aims = (game: any) => game.seats[1].battlefieldCards.filter((card: any) => card.aimCounters > 0).map((card: any) => card.id)

  describe('T8U Haphazard Bombardment', () => {
    it('puts an aim counter on four nonenchantment permanents you don\'t control', () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Grizzly Bears', 'a'], ['Hill Giant', 'b'], ['Serra Angel', 'c'], ['Sol Ring', 'd'], ['Mountain', 'e']]) game.put(2, name, id)
      game.put(2, 'Pacifism', 'ench'); game.put(1, 'Grizzly Bears', 'mine')
      game.run('Haphazard Bombardment', {}, {}, [['a', 'b', 'c', 'd']])
      expect(aims(game).sort()).toEqual(['a', 'b', 'c', 'd'])
      expect(game.find('mine').aimCounters ?? 0).toBe(0)
      expect(game.find('ench').aimCounters ?? 0).toBe(0)
    })
    it('puts counters on as many as there are when there are fewer than four', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      game.run('Haphazard Bombardment', {}, {}, [['a', 'b']])
      expect(aims(game).sort()).toEqual(['a', 'b'])
    })
    it('at your end step destroys one permanent with an aim counter at random when two or more have one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Haphazard Bombardment', 'bombard')
      game.put(2, 'Grizzly Bears', 'a').aimCounters = 1; game.put(2, 'Hill Giant', 'b').aimCounters = 1; game.put(2, 'Serra Angel', 'c')
      game.step('postcombatMain', 1); game.drain()
      expect(game.seats[1].battlefieldCards.length).toBe(2)
      expect(game.seatOf('c')).toBe(2)
      expect(aims(game).length).toBe(1)
    })
    it('does nothing with only one aim counter, or at an opponent\'s end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Haphazard Bombardment', 'bombard')
      game.put(2, 'Grizzly Bears', 'a').aimCounters = 1
      game.step('postcombatMain', 1); game.drain()
      expect(game.seatOf('a')).toBe(2)
      game.find('a').aimCounters = 1; game.put(2, 'Hill Giant', 'b').aimCounters = 1
      game.step('postcombatMain', 2); game.drain()
      expect(game.seats[1].battlefieldCards.length).toBe(2)
    })
  })
})

describe("t8v-eye-of-singularity", () => {
  // T8V: Eye of Singularity.
  const NAMES = ['Eye of Singularity', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Mountain', 'Command Tower']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T8V Eye of Singularity', () => {
    it('as it enters, destroys every permanent with the same name as another permanent, any controller, except basic lands', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears1'); game.put(2, 'Grizzly Bears', 'bears2'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Sol Ring', 'ring1'); game.put(2, 'Sol Ring', 'ring2')
      game.put(1, 'Mountain', 'm1'); game.put(2, 'Mountain', 'm2'); game.put(1, 'Command Tower', 'ct1'); game.put(2, 'Command Tower', 'ct2')
      game.run('Eye of Singularity')
      for (const id of ['bears1', 'bears2', 'ring1', 'ring2', 'ct1', 'ct2']) expect(game.seatOf(id), id).toBeUndefined()
      for (const id of ['giant', 'm1', 'm2']) expect(game.seatOf(id), id).toBeDefined()
    })
    it('whenever a permanent other than a basic land enters, destroys all other permanents with that name', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eye of Singularity', 'eye'); game.put(2, 'Grizzly Bears', 'old1'); game.put(1, 'Grizzly Bears', 'old2'); game.put(2, 'Hill Giant', 'other')
      game.enter('Grizzly Bears', 'new', 1); game.drain()
      expect(game.seatOf('old1')).toBeUndefined(); expect(game.seatOf('old2')).toBeUndefined()
      expect(game.seatOf('new')).toBe(1); expect(game.seatOf('other')).toBe(2)
    })
    it('a basic land entering destroys nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Eye of Singularity', 'eye'); game.put(2, 'Mountain', 'm1')
      game.enter('Mountain', 'm2', 1); game.drain()
      expect(game.seatOf('m1')).toBe(2); expect(game.seatOf('m2')).toBe(1)
    })
  })
})

describe("t8w-akiri-fearless-voyager", () => {
  // T8W: Akiri, Fearless Voyager.
  const NAMES = ['Akiri, Fearless Voyager', 'Grizzly Bears', 'Hill Giant', 'Bonesplitter', 'Plains', 'Jace Beleren']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const equip = (game: any, equipmentId: string, creatureId: string) => {
    const equipment = game.find(equipmentId); equipment.attachedToCardId = creatureId
  }
  const kws = (game: any, id: string) => [...(game.view(game.find(id)).keywords ?? [])]

  describe('T8W Akiri, Fearless Voyager', () => {
    it('unattaches an Equipment from a creature you control, taps that creature and gives it indestructible until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Akiri, Fearless Voyager', 'akiri'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Bonesplitter', 'bone')
      equip(game, 'bone', 'bears')
      game.act('akiri', { index: 0 }, [['bone']])
      expect(game.find('bone').attachedToCardId).toBeUndefined()
      expect(game.seatOf('bone')).toBe(1)
      expect(game.find('bears').rotation).toBe(90)
      expect(kws(game, 'bears')).toContain('Indestructible')
      expect(kws(game, 'akiri')).not.toContain('Indestructible')
    })
    it('does nothing if you choose no Equipment', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Akiri, Fearless Voyager', 'akiri'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Bonesplitter', 'bone')
      equip(game, 'bone', 'bears')
      game.act('akiri', { index: 0 }, [[]])
      expect(game.find('bone').attachedToCardId).toBe('bears')
      expect(game.find('bears').rotation ?? 0).toBe(0)
    })
    it('can\'t unattach an Equipment from a creature an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Akiri, Fearless Voyager', 'akiri'); game.put(2, 'Grizzly Bears', 'theirs'); game.put(1, 'Bonesplitter', 'bone')
      equip(game, 'bone', 'theirs')
      game.act('akiri', { index: 0 })
      expect(game.find('bone').attachedToCardId).toBe('theirs')
    })
    it('draws a card when you attack with an equipped creature, not with an unequipped one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Akiri, Fearless Voyager', 'akiri'); game.put(1, 'Bonesplitter', 'bone')
      const hand = game.seats[0].handCards.length
      game.attack('giant'); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
      const other = familyTable(cards) as any
      other.put(1, 'Grizzly Bears', 'bears'); other.put(1, 'Akiri, Fearless Voyager', 'akiri'); other.put(1, 'Bonesplitter', 'bone'); equip(other, 'bone', 'bears')
      const before = other.seats[0].handCards.length
      other.attack('bears'); other.drain()
      expect(other.seats[0].handCards.length).toBe(before + 1)
    })
    it('triggers once for each player attacked with equipped creatures, and not when the equipped creature attacks only a planeswalker', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Akiri, Fearless Voyager', 'akiri'); game.put(1, 'Bonesplitter', 'bone'); equip(game, 'bone', 'bears')
      const before = game.seats[0].handCards.length
      game.trigger([
        { type: 'attackers-declared-one-target', seatId: 1, attackerCardIds: ['bears'], defenderSeatId: 2, targetSeatId: 2 },
        { type: 'attackers-declared-one-target', seatId: 1, attackerCardIds: ['bears'], defenderSeatId: 3, targetSeatId: 3 }])
      game.drain()
      expect(game.seats[0].handCards.length).toBe(before + 2)
      const walker = familyTable(cards) as any
      walker.put(1, 'Grizzly Bears', 'bears'); walker.put(1, 'Akiri, Fearless Voyager', 'akiri'); walker.put(1, 'Bonesplitter', 'bone'); equip(walker, 'bone', 'bears')
      walker.put(2, 'Jace Beleren', 'jace')
      const hand = walker.seats[0].handCards.length
      attackPlaneswalkerAs(walker, 1, 'bears', 'jace'); walker.drain()
      expect(walker.seats[0].handCards.length).toBe(hand)
    })
  })
})

describe("t8x-turf-war", () => {
  // T8X: Turf War.
  const NAMES = ['Turf War', 'Grizzly Bears', 'Hill Giant', 'Mountain', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T8X Turf War', () => {
    it('puts a contested counter on a target land of each player as it enters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mountain', 'mine'); game.put(1, 'Forest', 'mine2'); game.put(2, 'Island', 'theirs'); game.put(2, 'Forest', 'theirs2')
      game.run('Turf War', {}, {}, [['mine', 'theirs']])
      expect(game.find('mine').contestedCounters).toBe(1); expect(game.find('theirs').contestedCounters).toBe(1)
      expect(game.find('mine2').contestedCounters ?? 0).toBe(0); expect(game.find('theirs2').contestedCounters ?? 0).toBe(0)
    })
    it('needs a target land for each player who controls one (there is no "up to")', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mountain', 'mine'); game.put(1, 'Forest', 'mine2'); game.put(2, 'Island', 'theirs'); game.put(2, 'Forest', 'theirs2')
      const cast = game.cast('Turf War'); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      for (let guard = 0; guard < 5 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice).toBeTruthy()
      const refused: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, { values: ['mine'], cardIds: ['mine'] })
      expect(refused.ok).toBe(false)
      expect(game.find('mine').contestedCounters ?? 0).toBe(0)
    })
    it('a creature dealing combat damage to a player with contested lands gives its controller one of them, untapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Turf War', 'war'); game.put(2, 'Island', 'theirs').contestedCounters = 1; game.find('theirs').rotation = 90
      game.put(2, 'Forest', 'plain'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.seatOf('theirs')).toBe(1)
      expect(game.find('theirs').rotation ?? 0).toBe(0)
      expect(game.seatOf('plain')).toBe(2)
    })
    it('with several contested lands its controller chooses which one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Turf War', 'war'); game.put(2, 'Island', 'a').contestedCounters = 1; game.put(2, 'Forest', 'b').contestedCounters = 1; game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears'); game.drain(); game.dealCombatDamage(); game.drain(['b'])
      expect(game.seatOf('b')).toBe(1); expect(game.seatOf('a')).toBe(2)
    })
    it('works for an opponent\'s creature hitting you too, and does nothing when the player has no contested land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Turf War', 'war'); game.put(1, 'Mountain', 'mine').contestedCounters = 1; game.put(2, 'Hill Giant', 'giant')
      game.attackAs(2, 'giant'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.seatOf('mine')).toBe(2)
      const other = familyTable(cards) as any
      other.put(1, 'Turf War', 'war'); other.put(2, 'Island', 'theirs'); other.put(1, 'Grizzly Bears', 'bears')
      other.attack('bears'); other.drain(); other.dealCombatDamage(); other.drain()
      expect(other.seatOf('theirs')).toBe(2)
    })
  })
})

describe("t8y-tolsimir-midnights-light", () => {
  // T8Y: Tolsimir, Midnight's Light.
  const NAMES = ["Tolsimir, Midnight's Light", 'Grizzly Bears', 'Hill Giant', 'Savannah Lions']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("T8Y Tolsimir, Midnight's Light", () => {
    it('creates Voja Fenstalker, a legendary 5/5 Wolf with trample', () => {
      const game = familyTable(cards) as any
      game.run("Tolsimir, Midnight's Light")
      const voja = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Voja Fenstalker')
      expect(voja).toBeTruthy()
      expect(game.view(voja)).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(voja).typeLine).toMatch(/Legendary.*Wolf/)
      expect([...(game.view(voja).keywords ?? [])]).toContain('Trample')
    })
    it('when Tolsimir and a Wolf attack, the chosen creature an opponent controls must block that Wolf', () => {
      const game = familyTable(cards) as any
      game.put(1, "Tolsimir, Midnight's Light", 'tolsimir'); game.put(1, 'Hill Giant', 'wolfy'); game.find('wolfy').type_line = 'Creature — Wolf'
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Savannah Lions', 'lions')
      game.attack('tolsimir', 'wolfy'); game.drain(['bears'])
      const requirements = game.state.provokeBlockRequirements ?? []
      expect(requirements.some((item: any) => item.attackerCardId === 'wolfy' && item.blockerCardId === 'bears')).toBe(true)
      expect(requirements.some((item: any) => item.blockerCardId === 'lions')).toBe(false)
    })
    it('does nothing when Tolsimir did not attack, or for a creature that is not a Wolf', () => {
      const game = familyTable(cards) as any
      game.put(1, "Tolsimir, Midnight's Light", 'tolsimir'); game.put(1, 'Hill Giant', 'wolfy'); game.find('wolfy').type_line = 'Creature — Wolf'; game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'bears')
      game.attack('wolfy'); game.drain()
      expect((game.state.provokeBlockRequirements ?? []).length).toBe(0)
      const other = familyTable(cards) as any
      other.put(1, "Tolsimir, Midnight's Light", 'tolsimir'); other.put(1, 'Grizzly Bears', 'mine'); other.put(2, 'Grizzly Bears', 'bears')
      other.attack('tolsimir', 'mine'); other.drain()
      expect((other.state.provokeBlockRequirements ?? []).length).toBe(0)
    })
    it('counts only attacks in the current combat: Tolsimir attacked in an earlier combat phase does not count', () => {
      const game = familyTable(cards) as any
      game.put(1, "Tolsimir, Midnight's Light", 'tolsimir'); game.put(1, 'Hill Giant', 'wolfy'); game.find('wolfy').type_line = 'Creature — Wolf'
      game.put(2, 'Grizzly Bears', 'bears')
      game.attack('tolsimir'); game.drain()
      runTo(game, 'endOfCombat'); game.drain()
      game.state.additionalCombatPhasesPending = 1
      game.attack('wolfy'); game.drain()
      expect(game.state.attackers.map((item: any) => item.cardId)).toEqual(['wolfy'])
      expect((game.state.provokeBlockRequirements ?? []).length).toBe(0)
    })
  })
})

describe("t8z-screeching-scorchbeast", () => {
  // T8Z: Screeching Scorchbeast.
  const NAMES = ['Screeching Scorchbeast', 'Mind Sculpt', 'Thought Scour', 'Grizzly Bears', 'Mountain', 'Forest', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const zombies = (game: any, seatId = 1) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === 'Zombie Mutant')
  const stack = (game: any, names: string[]) => { game.seats[1].mainDeck.length = 0; for (const [index, name] of names.entries()) game.put(2, name, `lib-${index}`, 'mainDeck') }

  describe('T8Z Screeching Scorchbeast', () => {
    it('whenever nonland cards are milled, you may create that many 2/2 Zombie Mutant tokens', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Screeching Scorchbeast', 'beast')
      stack(game, ['Forest', 'Mountain', 'Grizzly Bears', 'Hill Giant', 'Grizzly Bears', 'Mountain', 'Hill Giant', 'Forest', 'Mountain', 'Forest'])
      // The top seven are the last seven: Mountain, Forest... recompute: the cards milled are known below.
      const top = game.seats[1].mainDeck.slice(-7)
      const nonland = top.filter((card: any) => !/Land/.test(card.type_line ?? '')).length
      const result = game.cast('Mind Sculpt', { targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(['yes'])
      expect(zombies(game)).toHaveLength(nonland)
      expect(game.view(zombies(game)[0])).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(zombies(game)[0]).typeLine).toMatch(/Zombie Mutant/)
    })
    it('you may decline, and nothing happens when only lands are milled', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Screeching Scorchbeast', 'beast')
      stack(game, ['Grizzly Bears', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest'])
      const result = game.cast('Mind Sculpt', { targetSeatId: 2 })
      game.trigger(result.events ?? []); game.drain()
      expect(zombies(game)).toHaveLength(0)
      const declined = familyTable(cards) as any
      declined.put(1, 'Screeching Scorchbeast', 'beast'); stack(declined, ['Hill Giant', 'Hill Giant', 'Hill Giant', 'Hill Giant', 'Hill Giant', 'Hill Giant', 'Hill Giant', 'Hill Giant'])
      const again = declined.cast('Mind Sculpt', { targetSeatId: 2 })
      declined.trigger(again.events ?? []); declined.drain(['no'])
      expect(zombies(declined)).toHaveLength(0)
    })
    it('works for your own library too, but only once each turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Screeching Scorchbeast', 'beast')
      game.seats[0].mainDeck.length = 0
      for (let index = 0; index < 8; index += 1) game.put(1, 'Hill Giant', `mine-${index}`, 'mainDeck')
      const first = game.cast('Thought Scour', { targetSeatId: 1 }); game.trigger(first.events ?? []); game.drain(['yes'])
      const after = zombies(game).length
      expect(after).toBe(2)
      const second = game.cast('Thought Scour', { targetSeatId: 1 }); game.trigger(second.events ?? []); game.drain()
      expect(zombies(game).length).toBe(after)
    })
    it('whenever it attacks, each player gets two rad counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Screeching Scorchbeast', 'beast'); game.find('beast').enteredTurnNumber = 0
      game.attack('beast'); game.drain()
      expect(game.seats[0].radCounters).toBe(2)
      expect(game.seats[1].radCounters).toBe(2)
    })
    it('RV36S: declining the choice does not use up the once-each-turn limit', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Screeching Scorchbeast', 'beast')
      game.seats[0].mainDeck.length = 0
      for (let index = 0; index < 8; index += 1) game.put(1, 'Hill Giant', `mine-${index}`, 'mainDeck')
      const first = game.cast('Thought Scour', { targetSeatId: 1 }); game.trigger(first.events ?? []); game.drain(['no'])
      expect(zombies(game)).toHaveLength(0)
      const second = game.cast('Thought Scour', { targetSeatId: 1 }); game.trigger(second.events ?? []); game.drain(['yes'])
      expect(zombies(game)).toHaveLength(2)
    })
    it('RV36S: counts the nonland cards the mill put there, also one that left the graveyard before the choice', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Screeching Scorchbeast', 'beast')
      game.seats[0].mainDeck.length = 0
      for (let index = 0; index < 8; index += 1) game.put(1, 'Hill Giant', `mine-${index}`, 'mainDeck')
      const cast = game.cast('Thought Scour', { targetSeatId: 1 }); game.trigger(cast.events ?? [])
      // Thought Scour mills two; resolve it, leaving the Scorchbeast trigger on the stack.
      game.resolve()
      expect(game.state.stack.length).toBeGreaterThan(0)
      const gone = game.seats[0].graveyardCards.find((card: any) => card.id === 'mine-7')
      expect(gone).toBeDefined()
      game.seats[0].graveyardCards = game.seats[0].graveyardCards.filter((card: any) => card.id !== 'mine-7')
      game.seats[0].exileCards.push(gone)
      game.drain(['yes'])
      expect(zombies(game)).toHaveLength(2)
    })
    it('RV36S: a library card put into a graveyard by something other than a mill (a surveil) does not match the mill trigger', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'moved', 'graveyardCards')
      const owner = { controllerSeatId: 1, sourceCardId: 'beast' }
      const filter = { fromLibrary: true, milled: true, where: { not: { types: ['Land'] } } }
      const entry = { type: 'cards-put-into-graveyard', seatId: 1, cardIds: ['moved'], fromLibraryCardIds: ['moved'] }
      expect(matchesPutIntoGraveyardCards(game.seats, game.state, owner, filter, entry)).toBe(false)
      // The same entry, reported together with the mill that put it there.
      const milledEntry = { ...entry }
      markMilledEntries([{ type: 'cards-milled', seatId: 1, cardIds: ['moved'] }, milledEntry])
      expect(matchesPutIntoGraveyardCards(game.seats, game.state, owner, filter, milledEntry)).toBe(true)
    })
  })
})
