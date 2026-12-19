// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { table as makeTable, table } from './support/c3-table'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c16a-authored-spells-counts", () => {
  // C16A: authored instants and sorceries whose blocker was a quantity or a condition.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring',
      'Vitalizing Cascade', 'Cruel Bargain', 'Infernal Contract', 'Prophesied End', 'Debt to the Deathless', "Baki's Curse", 'Visions of Beyond',
      'Flay Essence', 'Storm Seeker', 'Sudden Impact', 'Gaze of Adamaro', "Liliana's Indignation", 'Search Warrant', 'Baleful Stare', 'Withering Gaze',
      'Twisted Justice', 'Devour Flesh', 'Tribute to Hunger', 'Coerced Confession', 'Soul Reap', 'Gleeful Demolition', 'Unified Strike',
      'Wretched Banquet', 'Ray of Enfeeblement', "Kaya's Wrath", 'Thunder Salvo', 'Strongarm Tactics', 'Mountain', 'Soldier of the Pantheon', 'Serra Angel'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const bigLibrary = (copy: any, seats: any[]) => { seats[0].mainDeck = Array.from({ length: 8 }, (_, index) => copy('Island', `lib-${index}`, 1)) }

  describe('C16A life and damage by a count', () => {
    it('Vitalizing Cascade gains X plus 3 life', () => {
      for (const x of [0, 2, 5]) {
        const game = table()
        expect(game.cast('Vitalizing Cascade', {}, { xValue: x }).ok).toBe(true)
        game.resolve()
        expect(game.seats[0].lifeTotal).toBe(23 + x)
      }
    })

    it('Cruel Bargain and Infernal Contract draw four and lose half your life rounded up', () => {
      for (const name of ['Cruel Bargain', 'Infernal Contract']) {
        for (const [life, after] of [[20, 10], [15, 7], [3, 1]] as const) {
          const game = table((copy, seats) => { bigLibrary(copy, seats); seats[0].lifeTotal = life })
          expect(game.cast(name).ok).toBe(true)
          game.resolve()
          expect(game.seats[0].handCards.length, `${name} at ${life}`).toBe(4)
          expect(game.seats[0].lifeTotal).toBe(after)
        }
      }
    })

    it('Debt to the Deathless drains twice X', () => {
      for (const x of [0, 2, 4]) {
        const game = table()
        expect(game.cast('Debt to the Deathless', {}, { xValue: x }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].lifeTotal).toBe(20 - 2 * x)
        expect(game.seats[0].lifeTotal).toBe(20 + 2 * x)
      }
    })

    it("Storm Seeker deals damage equal to the target player's hand size", () => {
      for (const size of [0, 3]) {
        const game = table((copy, seats) => { for (let index = 0; index < size; index += 1) seats[1].handCards.push(copy('Island', `h${index}`, 2)) })
        expect(game.cast('Storm Seeker', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].lifeTotal).toBe(20 - size)
      }
      // It needs a player target.
      expect(table().cast('Storm Seeker', { targetCardId: 'giant-2' }).ok).toBe(false)
    })

    it("Baki's Curse deals 2 damage to each creature for each Aura attached to it", () => {
      const game = table((copy, seats) => {
        seats[1].battlefieldCards.push(copy('Pacifism', 'pacifism-2b', 2, { attachedToCardId: 'giant-2' }),
          copy('Pacifism', 'pacifism-1', 1, { attachedToCardId: 'bears-1' }))
      })
      expect(game.cast("Baki's Curse").ok).toBe(true)
      game.resolve()
      // Hill Giant has two Auras (4 damage, dies); Grizzly Bears has one (2 damage, dies); the unaided bears take none.
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).toContain('bears-2')
      expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'bears-2').damageMarked).toBe(0)
      expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'giant-1').damageMarked).toBe(0)
    })
  })

  describe('C16A conditions', () => {
    it('Prophesied End destroys a creature and its controller draws unless it was attacking', () => {
      let game = table()
      expect(game.cast('Prophesied End', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.seats[1].handCards.length).toBe(1)
      game = table()
      game.state.attackers = [{ cardId: 'giant-2', defenderSeatId: 1 }]
      expect(game.cast('Prophesied End', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.seats[1].handCards.length).toBe(0)
      expect(table().cast('Prophesied End', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Visions of Beyond draws three only when a graveyard has twenty or more cards', () => {
      for (const [owner, count, drawn] of [[2, 19, 1], [2, 20, 3], [1, 20, 3], [1, 5, 1]] as const) {
        const game = table((copy, seats) => {
          bigLibrary(copy, seats)
          seats[owner - 1].graveyardCards = Array.from({ length: count }, (_, index) => copy('Island', `g${index}`, owner))
        })
        expect(game.cast('Visions of Beyond').ok).toBe(true)
        game.resolve()
        expect(game.seats[0].handCards.length).toBe(drawn)
      }
    })

    it('Flay Essence exiles a creature or planeswalker and gains life for its counters', () => {
      let game = table()
      expect(game.cast('Flay Essence', { targetCardId: 'jace-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('jace-2')
      expect(game.seats[1].exileCards.some((card: any) => card.id === 'jace-2')).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(23)
      game = table((_copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').counters = { '+1/+1': 2, charge: 1 } })
      expect(game.cast('Flay Essence', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(23)
      game = table()
      expect(game.cast('Flay Essence', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(table().cast('Flay Essence', { targetCardId: 'forest-2' }).ok).toBe(false)
    })
  })

  describe('C16A hand counts and library counts', () => {
    it('Sudden Impact and Gaze of Adamaro deal damage equal to the target hand size', () => {
      for (const name of ['Sudden Impact', 'Gaze of Adamaro']) {
        for (const size of [0, 4]) {
          const game = table((copy, seats) => { for (let index = 0; index < size; index += 1) seats[1].handCards.push(copy('Island', `h${index}`, 2)) })
          expect(game.cast(name, { targetSeatId: 2 }).ok).toBe(true)
          game.resolve()
          expect(game.seats[1].lifeTotal).toBe(20 - size)
        }
      }
    })

    it("Liliana's Indignation mills X and drains 2 per creature card milled", () => {
      for (const [x, loss] of [[0, 0], [1, 2], [3, 4], [6, 6]] as const) {
        const game = table((copy, seats) => {
          // The top of the library is the end of the array: top to bottom Bears, Island, Giant, Island, Island, Bears.
          seats[0].mainDeck = ['Grizzly Bears', 'Island', 'Island', 'Hill Giant', 'Island', 'Grizzly Bears'].map((name, index) => copy(name, `m${index}`, 1))
        })
        expect(game.cast("Liliana's Indignation", { targetSeatId: 2 }, { xValue: x }).ok).toBe(true)
        game.resolve()
        // The Island already there, the milled cards and the resolved sorcery.
        expect(game.seats[0].graveyardCards.length).toBe(2 + x)
        expect(game.seats[1].lifeTotal).toBe(20 - loss)
      }
    })

    it('Search Warrant gains life equal to the target hand size', () => {
      for (const size of [0, 3]) {
        const game = table((copy, seats) => { for (let index = 0; index < size; index += 1) seats[1].handCards.push(copy('Island', `h${index}`, 2)) })
        expect(game.cast('Search Warrant', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[0].lifeTotal).toBe(20 + size)
      }
    })

    it('Baleful Stare and Withering Gaze draw for each matching land and colored card', () => {
      const cases: [string, string[], number][] = [
        ['Baleful Stare', ['Mountain', 'Hill Giant', 'Island', 'Forest'], 2],
        ['Baleful Stare', ['Island', 'Forest'], 0],
        ['Withering Gaze', ['Forest', 'Grizzly Bears', 'Island', 'Mountain'], 2],
        ['Withering Gaze', ['Island', 'Mountain', 'Hill Giant'], 0],
      ]
      for (const [name, hand, drawn] of cases) {
        const game = table((copy, seats) => {
          bigLibrary(copy, seats)
          hand.forEach((card, index) => seats[1].handCards.push(copy(card, `h${index}`, 2)))
        })
        expect(game.cast(name, { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[0].handCards.length, `${name} ${hand}`).toBe(drawn)
      }
    })

    it('Coerced Confession draws for each creature card the target mills', () => {
      for (const [names, drawn] of [[['Grizzly Bears', 'Island', 'Hill Giant', 'Island', 'Grizzly Bears'], 2], [['Grizzly Bears', 'Island', 'Island', 'Island', 'Island'], 0]] as const) {
        const game = table((copy, seats) => {
          bigLibrary(copy, seats)
          seats[1].mainDeck = names.map((name, index) => copy(name, `m${index}`, 2))
        })
        const cast = game.cast('Coerced Confession', { targetSeatId: 2 }, { hybridManaPayments: ['blue'] })
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        expect(game.seats[1].graveyardCards.length).toBe(5)
        expect(game.seats[0].handCards.length).toBe(drawn)
      }
    })
  })

  describe('C16A sacrifice edicts', () => {
    it('Twisted Justice draws cards equal to the sacrificed creature power', () => {
      for (const [pick, drawn] of [['giant-2', 3], ['bears-2', 2]] as const) {
        const game = table(bigLibrary)
        expect(game.cast('Twisted Justice', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve([pick])
        expect(game.ids(2)).not.toContain(pick)
        expect(game.seats[0].handCards.length).toBe(drawn)
      }
      const none = table((copy, seats) => { bigLibrary(copy, seats); seats[1].battlefieldCards = seats[1].battlefieldCards.filter((card: any) => !/^(bears|giant)/.test(card.id)) })
      expect(none.cast('Twisted Justice', { targetSeatId: 2 }).ok).toBe(true)
      none.resolve()
      expect(none.seats[0].handCards.length).toBe(0)
    })

    it('Devour Flesh gives the target player life equal to the sacrificed toughness', () => {
      for (const [pick, gained] of [['giant-2', 3], ['bears-2', 2]] as const) {
        const game = table()
        expect(game.cast('Devour Flesh', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve([pick])
        expect(game.ids(2)).not.toContain(pick)
        expect(game.seats[1].lifeTotal).toBe(20 + gained)
        expect(game.seats[0].lifeTotal).toBe(20)
      }
    })

    it('Tribute to Hunger gives you life equal to the sacrificed toughness and needs an opponent', () => {
      for (const [pick, gained] of [['giant-2', 3], ['bears-2', 2]] as const) {
        const game = table()
        expect(game.cast('Tribute to Hunger', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve([pick])
        expect(game.ids(2)).not.toContain(pick)
        expect(game.seats[0].lifeTotal).toBe(20 + gained)
      }
      expect(table().cast('Tribute to Hunger', { targetSeatId: 1 }).ok).toBe(false)
    })
  })

  describe('C16A conditional removal and pumps', () => {
    it('Soul Reap costs the controller 3 life only after another black spell this turn', () => {
      let game = table()
      expect(game.cast('Soul Reap', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.seats[1].lifeTotal).toBe(20)
      game = table()
      expect(game.cast('Ray of Enfeeblement', { targetCardId: 'giant-1' }).ok).toBe(true)
      game.resolve()
      expect(game.cast('Soul Reap', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.seats[1].lifeTotal).toBe(17)
      // A green creature is not a legal target.
      expect(table().cast('Soul Reap', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Gleeful Demolition makes three Goblins only if you controlled the artifact', () => {
      let game = table()
      expect(game.cast('Gleeful Demolition', { targetCardId: 'ring-1' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).not.toContain('ring-1')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Phyrexian Goblin').length).toBe(3)
      game = table()
      expect(game.cast('Gleeful Demolition', { targetCardId: 'ring-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('ring-2')
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Phyrexian Goblin').length).toBe(0)
      expect(table().cast('Gleeful Demolition', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Unified Strike exiles an attacker only when its power is at most the Soldier count', () => {
      for (const [soldiers, exiled] of [[2, true], [1, false], [0, false]] as const) {
        const game = table((copy, seats) => {
          for (let index = 0; index < soldiers; index += 1) seats[0].battlefieldCards.push(copy('Soldier of the Pantheon', `soldier-${index}`, 1))
        })
        game.state.attackers = [{ cardId: 'bears-2', defenderSeatId: 1 }]
        expect(game.cast('Unified Strike', { targetCardId: 'bears-2' }).ok).toBe(true)
        game.resolve()
        expect(game.ids(2).includes('bears-2')).toBe(!exiled)
      }
      // A creature that isn't attacking is not a legal target.
      expect(table().cast('Unified Strike', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Wretched Banquet destroys only a creature with the least power', () => {
      let game = table()
      expect(game.cast('Wretched Banquet', { targetCardId: 'bears-1' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      game = table()
      expect(game.cast('Wretched Banquet', { targetCardId: 'giant-1' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('giant-1')
    })

    it('Ray of Enfeeblement gives -4/-1, or -4/-4 to a white creature', () => {
      const game = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)) })
      expect(game.cast('Ray of Enfeeblement', { targetCardId: 'angel-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('angel-2')
      const other = table()
      expect(other.cast('Ray of Enfeeblement', { targetCardId: 'giant-2' }).ok).toBe(true)
      other.resolve()
      expect(other.ids(2)).toContain('giant-2')
      const angel = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)) })
      expect(angel.cast('Ray of Enfeeblement', { targetCardId: 'bears-2' }).ok).toBe(true)
      angel.resolve()
      expect(angel.ids(2)).toContain('bears-2')
    })

    it("Kaya's Wrath destroys every creature and gains life for yours", () => {
      let game = table()
      expect(game.cast("Kaya's Wrath").ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'bears-1' || card.id === 'giant-1')).toBe(false)
      expect(game.ids(2)).not.toContain('giant-2')
      game = table((_copy, seats) => { seats[0].battlefieldCards = seats[0].battlefieldCards.filter((card: any) => !/^(bears|giant)/.test(card.id)) })
      expect(game.cast("Kaya's Wrath").ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.ids(2)).not.toContain('bears-2')
    })

    it('Thunder Salvo deals 2 plus the other spells you cast this turn', () => {
      let game = table()
      expect(game.cast('Thunder Salvo', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2').damageMarked).toBe(2)
      game = table()
      expect(game.cast('Ray of Enfeeblement', { targetCardId: 'bears-1' }).ok).toBe(true)
      expect(game.cast('Thunder Salvo', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
    })

    it('Strongarm Tactics costs 4 life to each player who did not discard a creature card', () => {
      const cases: [string[], string[], number, number][] = [
        [['Island'], ['Grizzly Bears'], 16, 20],
        [['Grizzly Bears'], [], 20, 16],
        [[], ['Island'], 16, 16],
      ]
      for (const [mine, theirs, myLife, theirLife] of cases) {
        const game = table((copy, seats) => {
          mine.forEach((name, index) => seats[0].handCards.push(copy(name, `mine${index}`, 1)))
          theirs.forEach((name, index) => seats[1].handCards.push(copy(name, `theirs${index}`, 2)))
        })
        expect(game.cast('Strongarm Tactics').ok).toBe(true)
        game.resolve()
        expect(game.seats[0].lifeTotal, `${mine}/${theirs}`).toBe(myLife)
        expect(game.seats[1].lifeTotal, `${mine}/${theirs}`).toBe(theirLife)
      }
    })
  })
})

describe("c16b-authored-spells-counts", () => {
  // C16B: authored instants and sorceries whose blocker was a quantity or a condition (second group).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Plains', 'Swamp',
      'Command Tower', 'Serra Angel', 'Air Elemental', 'Storm Crow', 'Bloated Contaminator', 'Craw Wurm',
      'Mysteries of the Deep', 'Rest for the Weary', 'Rupture', 'Peer into the Abyss', 'Weight of Spires', 'Deadly Tempest', 'Corrupt', 'Bring Low',
      'Lightning Dart', 'Swirling Sandstorm', 'Burning Hands', 'Decommission', 'Hexgold Slash', 'Pulse of the Grid', 'Cut Propulsion', 'Wisecrack',
      'Procrastinate', 'Gift of Estates', 'Death Cloud'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const bigLibrary = (copy: any, seats: any[], seat = 0) => { seats[seat].mainDeck = Array.from({ length: 8 }, (_, index) => copy('Island', `lib-${seat}-${index}`, seat + 1)) }
  const landEntered = (game: any, seatId: number) => {
    game.state.turnHistory = { turnNumber: game.state.turnNumber, entries: [{ event: 'entered', seatId, cardId: 'new-land', name: 'Forest',
      typeLine: 'Basic Land — Forest', colors: [], isToken: false }] }
  }
  const damageOn = (game: any, seat: number, id: string) => game.seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)?.damageMarked

  describe('C16B landfall', () => {
    it('Mysteries of the Deep draws three only if a land entered under your control this turn', () => {
      for (const [entered, drawn] of [[null, 2], [1, 3], [2, 2]] as const) {
        const game = table(bigLibrary)
        if (entered) landEntered(game, entered)
        expect(game.cast('Mysteries of the Deep').ok).toBe(true)
        game.resolve()
        expect(game.seats[0].handCards.length).toBe(drawn)
      }
    })

    it('Rest for the Weary gains 4, or 8 after a land entered under your control', () => {
      for (const [entered, gained] of [[null, 4], [1, 8], [2, 4]] as const) {
        const game = table()
        if (entered) landEntered(game, entered)
        expect(game.cast('Rest for the Weary', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].lifeTotal).toBe(20 + gained)
        expect(game.seats[0].lifeTotal).toBe(20)
      }
    })
  })

  describe('C16B sacrifice and board counts', () => {
    it("Rupture deals the sacrificed creature's power to each non-flying creature and each player", () => {
      const flier = (copy: any, seats: any[]) => { seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)) }
      let game = table(flier)
      expect(game.cast('Rupture').ok).toBe(true)
      game.resolve(['giant-1'])
      expect(game.ids(1)).not.toContain('giant-1')
      for (const id of ['bears-1']) expect(game.ids(1)).not.toContain(id)
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).toContain('angel-2')
      expect(damageOn(game, 2, 'angel-2')).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.seats[1].lifeTotal).toBe(17)
      game = table(flier)
      expect(game.cast('Rupture').ok).toBe(true)
      game.resolve(['bears-1'])
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(damageOn(game, 2, 'giant-2')).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[1].lifeTotal).toBe(18)
      // Without a creature to sacrifice nothing is dealt.
      game = table((_copy, seats) => { seats[0].battlefieldCards = seats[0].battlefieldCards.filter((card: any) => !/^(bears|giant)/.test(card.id)) })
      expect(game.cast('Rupture').ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(damageOn(game, 2, 'giant-2')).toBe(0)
    })

    it('Deadly Tempest costs each player one life per creature they lost', () => {
      for (const extra of [0, 1]) {
        const game = table((copy, seats) => { if (extra) seats[0].battlefieldCards.push(copy('Craw Wurm', 'wurm-1', 1)) })
        expect(game.cast('Deadly Tempest').ok).toBe(true)
        game.resolve()
        expect(game.seats[0].lifeTotal).toBe(20 - 2 - extra)
        expect(game.seats[1].lifeTotal).toBe(18)
        expect(game.seats[0].battlefieldCards.some((card: any) => /^(bears|giant|wurm)/.test(card.id))).toBe(false)
      }
    })

    it('Weight of Spires deals damage equal to the nonbasic lands its controller controls', () => {
      for (const [towers, survives] of [[0, true], [2, true], [3, false]] as const) {
        const game = table((copy, seats) => {
          for (let index = 0; index < towers; index += 1) seats[1].battlefieldCards.push(copy('Command Tower', `tower-${index}`, 2))
        })
        expect(game.cast('Weight of Spires', { targetCardId: 'giant-2' }).ok).toBe(true)
        game.resolve()
        expect(game.ids(2).includes('giant-2')).toBe(survives)
        if (survives) expect(damageOn(game, 2, 'giant-2')).toBe(towers)
      }
      // Basic lands do not count and the target must be a creature.
      expect(table().cast('Weight of Spires', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Corrupt deals damage equal to your Swamps and gains that much life', () => {
      for (const swamps of [0, 3]) {
        const game = table((copy, seats) => { for (let index = 0; index < swamps; index += 1) seats[0].battlefieldCards.push(copy('Swamp', `swamp-${index}`, 1)) })
        expect(game.cast('Corrupt', { targetSeatId: 2 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[1].lifeTotal).toBe(20 - swamps)
        expect(game.seats[0].lifeTotal).toBe(20 + swamps)
      }
      const game = table((copy, seats) => { for (let index = 0; index < 3; index += 1) seats[0].battlefieldCards.push(copy('Swamp', `swamp-${index}`, 1)) })
      expect(game.cast('Corrupt', { targetCardId: 'giant-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.seats[0].lifeTotal).toBe(23)
    })

    it('Peer into the Abyss draws half the library and loses half the life, both rounded up', () => {
      for (const [library, life, drawn, left] of [[8, 20, 4, 10], [5, 15, 3, 7]] as const) {
        const game = table((copy, seats) => {
          seats[0].mainDeck = Array.from({ length: library }, (_, index) => copy('Island', `lib-${index}`, 1))
          seats[0].lifeTotal = life
        })
        expect(game.cast('Peer into the Abyss', { targetSeatId: 1 }).ok).toBe(true)
        game.resolve()
        expect(game.seats[0].handCards.length).toBe(drawn)
        expect(game.seats[0].lifeTotal).toBe(left)
      }
      const other = table()
      expect(other.cast('Peer into the Abyss', { targetSeatId: 2 }).ok).toBe(true)
      other.resolve()
      expect(other.seats[1].handCards.length).toBe(2)
      expect(other.seats[1].lifeTotal).toBe(10)
    })
  })

  describe('C16B conditional damage', () => {
    it('Bring Low deals 3 damage, or 5 to a creature with a +1/+1 counter', () => {
      const plain = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)) })
      expect(plain.cast('Bring Low', { targetCardId: 'angel-2' }).ok).toBe(true)
      plain.resolve()
      expect(damageOn(plain, 2, 'angel-2')).toBe(3)
      const counter = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2, { counters: { '+1/+1': 1 } })) })
      expect(counter.cast('Bring Low', { targetCardId: 'angel-2' }).ok).toBe(true)
      counter.resolve()
      expect(counter.ids(2)).not.toContain('angel-2')
      expect(table().cast('Bring Low', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Lightning Dart deals 1 damage, or 4 to a white or blue creature', () => {
      for (const [name, id, dies] of [['Serra Angel', 'angel-2', true], ['Air Elemental', 'air-2', true], ['Hill Giant', 'giant-2', false], ['Grizzly Bears', 'bears-2', false]] as const) {
        const game = table((copy, seats) => {
          if (name === 'Serra Angel' || name === 'Air Elemental') seats[1].battlefieldCards.push(copy(name, id, 2))
        })
        expect(game.cast('Lightning Dart', { targetCardId: id }).ok).toBe(true)
        game.resolve()
        expect(game.ids(2).includes(id), name).toBe(!dies)
        if (!dies) expect(damageOn(game, 2, id)).toBe(1)
      }
    })

    it('Burning Hands deals 2 damage, or 6 to a green permanent', () => {
      const red = table()
      expect(red.cast('Burning Hands', { targetCardId: 'giant-2' }).ok).toBe(true)
      red.resolve()
      expect(damageOn(red, 2, 'giant-2')).toBe(2)
      const green = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Craw Wurm', 'wurm-2', 2)) })
      const bears = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Bloated Contaminator', 'contaminator-2', 2)) })
      expect(bears.cast('Burning Hands', { targetCardId: 'contaminator-2' }).ok).toBe(true)
      bears.resolve()
      expect(bears.ids(2)).not.toContain('contaminator-2')
      expect(green.cast('Burning Hands', { targetCardId: 'wurm-2' }).ok).toBe(true)
      green.resolve()
      expect(green.ids(2)).not.toContain('wurm-2')
      const walker = table((_copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'jace-2').numberCounter = 3 })
      expect(walker.cast('Burning Hands', { targetCardId: 'jace-2' }).ok).toBe(true)
      walker.resolve()
      expect(walker.seats[1].battlefieldCards.find((card: any) => card.id === 'jace-2').numberCounter).toBe(1)
      expect(table().cast('Burning Hands', { targetCardId: 'forest-2' }).ok).toBe(false)
    })

    it('Hexgold Slash deals 2 damage, or 4 to a creature with toxic', () => {
      const toxic = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Bloated Contaminator', 'contaminator-2', 2)) })
      expect(toxic.cast('Hexgold Slash', { targetCardId: 'contaminator-2' }).ok).toBe(true)
      toxic.resolve()
      expect(toxic.ids(2)).not.toContain('contaminator-2')
      const plain = table()
      expect(plain.cast('Hexgold Slash', { targetCardId: 'giant-2' }).ok).toBe(true)
      plain.resolve()
      expect(damageOn(plain, 2, 'giant-2')).toBe(2)
    })

    it('Swirling Sandstorm needs seven cards in your graveyard and spares fliers', () => {
      for (const [graveyard, swept] of [[7, true], [6, false]] as const) {
        const game = table((copy, seats) => {
          seats[0].graveyardCards = Array.from({ length: graveyard }, (_, index) => copy('Island', `g${index}`, 1))
          seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2))
        })
        expect(game.cast('Swirling Sandstorm').ok).toBe(true)
        game.resolve()
        expect(game.ids(2).includes('giant-2')).toBe(!swept)
        expect(game.ids(1).includes('bears-1')).toBe(!swept)
        expect(game.ids(2)).toContain('angel-2')
        expect(damageOn(game, 2, 'angel-2')).toBe(0)
      }
    })

    it('Cut Propulsion makes a creature damage itself, doubled with flying', () => {
      const crow = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Storm Crow', 'crow-2', 2)) })
      expect(crow.cast('Cut Propulsion', { targetCardId: 'crow-2' }).ok).toBe(true)
      crow.resolve()
      expect(crow.ids(2)).not.toContain('crow-2')
      const ground = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Craw Wurm', 'wurm-2', 2)) })
      expect(ground.cast('Cut Propulsion', { targetCardId: 'wurm-2' }).ok).toBe(true)
      ground.resolve()
      expect(ground.ids(2)).not.toContain('wurm-2')
      const giant = table()
      expect(giant.cast('Cut Propulsion', { targetCardId: 'giant-1' }).ok).toBe(true)
      giant.resolve()
      expect(giant.ids(1)).not.toContain('giant-1')
    })

    it('Wisecrack also hits the controller of an attacking creature', () => {
      for (const [attacking, life] of [[true, 18], [false, 20]] as const) {
        const game = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Craw Wurm', 'wurm-2', 2)) })
        if (attacking) game.state.attackers = [{ cardId: 'wurm-2', defenderSeatId: 1 }]
        expect(game.cast('Wisecrack', { targetCardId: 'wurm-2' }).ok).toBe(true)
        game.resolve()
        expect(game.ids(2)).not.toContain('wurm-2')
        expect(game.seats[1].lifeTotal).toBe(life)
      }
    })
  })

  describe('C16B other conditions', () => {
    it('Decommission gains 3 life only with revolt', () => {
      let game = table()
      expect(game.cast('Decommission', { targetCardId: 'ring-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('ring-2')
      expect(game.seats[0].lifeTotal).toBe(20)
      // Destroying your own permanent is a permanent leaving under your control.
      game = table()
      expect(game.cast('Decommission', { targetCardId: 'ring-1' }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(23)
      game = table()
      game.state.permanentLeftBattlefieldTurnBySeatId = { 1: game.state.turnNumber }
      expect(game.cast('Decommission', { targetCardId: 'pacifism-2' }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(table().cast('Decommission', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Pulse of the Grid returns to hand only if an opponent has more cards in hand', () => {
      for (const [theirs, returns] of [[3, true], [1, false]] as const) {
        const game = table((copy, seats) => {
          bigLibrary(copy, seats)
          for (let index = 0; index < theirs; index += 1) seats[1].handCards.push(copy('Island', `h${index}`, 2))
        })
        expect(game.cast('Pulse of the Grid').ok).toBe(true)
        game.resolve()
        expect(game.seats[0].handCards.some((card: any) => card.id === 'Pulse of the Grid-card')).toBe(returns)
        expect(game.seats[0].graveyardCards.some((card: any) => card.id === 'Pulse of the Grid-card')).toBe(!returns)
      }
    })

    it('Procrastinate taps the creature and puts twice X stun counters on it', () => {
      for (const x of [0, 2, 3]) {
        const game = table()
        expect(game.cast('Procrastinate', { targetCardId: 'giant-2' }, { xValue: x }).ok).toBe(true)
        game.resolve()
        const giant = game.seats[1].battlefieldCards.find((card: any) => card.id === 'giant-2')
        expect(giant.tapped ?? giant.rotation === 90).toBeTruthy()
        expect(giant.stunCounters ?? 0).toBe(2 * x)
      }
    })

    it('Gift of Estates searches for up to three Plains only if an opponent has more lands', () => {
      for (const [theirLands, found] of [[2, 3], [0, 0]] as const) {
        const game = table((copy, seats) => {
          seats[0].mainDeck = [...Array.from({ length: 4 }, (_, index) => copy('Plains', `plains-${index}`, 1)), copy('Island', 'island-lib', 1)]
          for (let index = 0; index < theirLands; index += 1) seats[1].battlefieldCards.push(copy('Forest', `extra-forest-${index}`, 2))
        })
        expect(game.cast('Gift of Estates').ok).toBe(true)
        game.resolve()
        expect(game.seats[0].handCards.filter((card: any) => card.name === 'Plains').length).toBe(found)
      }
    })

    it('Death Cloud makes each player lose, discard and sacrifice X of each', () => {
      for (const x of [1, 2]) {
        const game = table((copy, seats) => {
          for (let index = 0; index < 3; index += 1) {
            seats[0].handCards.push(copy('Island', `mine${index}`, 1))
            seats[1].handCards.push(copy('Island', `theirs${index}`, 2))
            seats[0].battlefieldCards.push(copy('Plains', `plains-${index}`, 1))
          }
        })
        expect(game.cast('Death Cloud', {}, { xValue: x }).ok).toBe(true)
        const bears = (seat: number) => `bears-${seat}`
        const picks = x === 1
          ? ['mine0', 'theirs0', bears(1), bears(2), 'forest-1']
          : ['mine0', 'mine1', 'theirs0', 'theirs1', 'forest-1,plains-0', 'forest-2']
        game.resolve(picks)
        expect(game.seats[0].lifeTotal).toBe(20 - x)
        expect(game.seats[1].lifeTotal).toBe(20 - x)
        expect(game.seats[0].handCards.length).toBe(3 - x)
        expect(game.seats[1].handCards.length).toBe(3 - x)
        expect(game.seats[0].battlefieldCards.filter((card: any) => /^(bears|giant)/.test(card.id)).length).toBe(2 - x)
        expect(game.seats[1].battlefieldCards.filter((card: any) => /^(bears|giant)/.test(card.id)).length).toBe(2 - x)
        // Seat 1 has Forest + 3 Plains, seat 2 only a Forest.
        expect(game.seats[0].battlefieldCards.filter((card: any) => card.types?.includes?.('Land') || /Land/.test(card.type_line ?? '')).length).toBe(4 - x)
        expect(game.seats[1].battlefieldCards.filter((card: any) => /Land/.test(card.type_line ?? '')).length).toBe(0)
      }
    })
  })
})

describe("c17c-authored-spells-counters-and-damage", () => {
  // C17C: authored instants and sorceries (spellAbility): counterspells, targeted damage, destruction with a condition,
  // modes and mass effects.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Electrosiphon', 'Mystic Genesis', 'Parallectric Feedback', 'Overwhelming Intellect', 'Ixidor\'s Will', 
      'Word of Undoing', 'Martyr\'s Cry', 'Martial Coup', 'Triumphant Reckoning', 'Spoils of Evil', 'Perilous Predicament',
      'Balance of Power', 'Split the Party', 'Twisted Fates', 'Cut a Deal', 'Death\'s Caress', 'Gloomlance', 'Early Winter', 
      'Meteor Swarm', 'Fell the Mighty',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Alpha Myr', 'Elite Vanguard',
      'Snapcaster Mage', 'Serra Angel', 'Walking Corpse'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  // The opponent casts a creature spell; the returned id is its stack object.
  const opposing = (game: any, name = 'Hill Giant') => {
    expect(game.castAs(2, name).ok).toBe(true)
    return game.state.stack.at(-1).id as string
  }

  describe('C17C counterspells', () => {
    it('Electrosiphon counters a spell and gives energy equal to its mana value', () => {
      const game = table()
      const id = opposing(game)
      const cast = game.cast('Electrosiphon', { stackObjectId: id })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[0].energyCounters).toBe(4)
      expect(game.ids(2, 'graveyardCards')).toContain('Hill Giant-card-2')
      expect(game.ids(2)).not.toContain('Hill Giant-card-2')
    })

    it('Mystic Genesis counters a spell and makes an Ooze with power and toughness equal to its mana value', () => {
      const game = table()
      const id = opposing(game)
      expect(game.cast('Mystic Genesis', { stackObjectId: id }).ok).toBe(true)
      game.resolve()
      const ooze = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Ooze')
      expect(ooze).toBeTruthy()
      expect([characteristics(game, ooze.id).power, characteristics(game, ooze.id).toughness]).toEqual([4, 4])
      expect(game.ids(2)).not.toContain('Hill Giant-card-2')
    })

    it('Parallectric Feedback damages the target spell\'s controller by its mana value', () => {
      const game = table()
      const id = opposing(game)
      expect(game.cast('Parallectric Feedback', { stackObjectId: id }).ok).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('Overwhelming Intellect counters only a creature spell and draws cards equal to its mana value', () => {
      const game = table((copy, seats) => seats[0].mainDeck.push(copy('Island', 'x1', 1), copy('Island', 'x2', 1), copy('Island', 'x3', 1)))
      const id = opposing(game)
      expect(game.cast('Overwhelming Intellect', { stackObjectId: id }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1, 'handCards')).toHaveLength(4)
      expect(game.ids(2)).not.toContain('Hill Giant-card-2')
      const noncreature = table()
      expect(noncreature.castAs(2, 'Sol Ring').ok).toBe(true)
      expect(noncreature.cast('Overwhelming Intellect', { stackObjectId: noncreature.state.stack.at(-1).id }).ok).toBe(false)
    })

    it('Ixidor\'s Will counters a spell unless its controller pays {2} for each Wizard on the battlefield', () => {
      const wizards = () => table((copy, seats) => seats[0].battlefieldCards.push(copy('Snapcaster Mage', 'wiz-1', 1), copy('Snapcaster Mage', 'wiz-2', 1)))
      const declined = wizards()
      expect(declined.cast('Ixidor\'s Will', { stackObjectId: opposing(declined) }).ok).toBe(true)
      declined.resolve(['decline'])
      expect(declined.ids(2)).not.toContain('Hill Giant-card-2')
      const paid = wizards()
      expect(paid.cast('Ixidor\'s Will', { stackObjectId: opposing(paid) }).ok).toBe(true)
      paid.resolve(['pay'])
      expect(paid.ids(2)).toContain('Hill Giant-card-2')
      expect(paid.seats[1].manaCounters.colorless).toBeLessThan(5)
    })
  })

  describe('C17C creature effects', () => {
    it('Word of Undoing returns the creature and the white Auras you own attached to it', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Pacifism', 'pacifism-1', 1, { attachedToCardId: 'giant-2' })))
      const cast = game.cast('Word of Undoing', { targetCardId: 'giant-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(1, 'handCards')).toEqual(['pacifism-1'])
      expect(game.ids(2, 'handCards')).toEqual(['giant-2'])
      expect(game.ids(2, 'handCards')).not.toContain('pacifism-2')
      expect(game.ids(2, 'graveyardCards')).toContain('pacifism-2')
    })

    it('Martyr\'s Cry exiles white creatures and each of their controllers draws a card for each', () => {
      const game = table((copy, seats) => {
        seats[0].battlefieldCards.push(copy('Serra Angel', 'angel-1', 1))
        seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2), copy('Elite Vanguard', 'vanguard-2', 2))
      })
      expect(game.cast('Martyr\'s Cry').ok).toBe(true)
      game.resolve()
      expect(game.ids(1, 'exileCards')).toEqual(['angel-1'])
      expect(game.ids(2, 'exileCards').sort()).toEqual(['angel-2', 'vanguard-2'])
      expect(game.ids(1, 'handCards')).toHaveLength(1)
      expect(game.ids(2, 'handCards')).toHaveLength(2)
      expect(game.ids(2)).toContain('giant-2')
    })

    it('Martial Coup makes X Soldiers and with X of 5 or more destroys all other creatures', () => {
      const small = table()
      expect(small.cast('Martial Coup', {}, { xValue: 2 }).ok).toBe(true)
      small.resolve()
      expect(small.seats[0].battlefieldCards.filter((card: any) => card.name === 'Soldier')).toHaveLength(2)
      expect(small.ids(2)).toContain('giant-2')
      const big = table()
      const cast = big.cast('Martial Coup', {}, { xValue: 5 })
      expect(cast.ok, cast.error).toBe(true)
      big.resolve()
      expect(big.seats[0].battlefieldCards.filter((card: any) => card.name === 'Soldier')).toHaveLength(5)
      expect(big.ids(1)).not.toContain('bears-1')
      expect(big.ids(2)).not.toContain('giant-2')
    })

    it('Triumphant Reckoning returns artifact, enchantment and planeswalker cards, not creatures', () => {
      const game = table((copy, seats) => seats[0].graveyardCards.push(copy('Pacifism', 'dead-pacifism', 1), copy('Sol Ring', 'dead-ring', 1), copy('Grizzly Bears', 'dead-bears', 1)))
      const cast = game.cast('Triumphant Reckoning')
      expect(cast.ok, cast.error).toBe(true)
      // RV42: the returned Aura's controller chooses what it enchants as it enters (303.4f).
      game.resolve(['giant-1'])
      expect(game.ids(1)).toContain('dead-pacifism')
      expect(game.ids(1)).toEqual(expect.arrayContaining(['dead-ring']))
      expect(game.ids(1)).not.toContain('dead-bears')
      expect(game.ids(1, 'graveyardCards')).toContain('dead-bears')
    })

    it('Spoils of Evil adds {C} and gains 1 life for each artifact or creature card in the opponent\'s graveyard', () => {
      const game = table((copy, seats) => {
        seats[1].graveyardCards.push(copy('Grizzly Bears', 'dead-bears', 2), copy('Sol Ring', 'dead-ring', 2))
        seats[0].graveyardCards.push(copy('Grizzly Bears', 'mine', 1))
        seats[0].manaCounters = { white: 0, blue: 0, black: 3, red: 0, green: 0, colorless: 0 }
      })
      expect(game.cast('Spoils of Evil', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[0].manaCounters.colorless).toBe(2)
      expect(table().cast('Spoils of Evil', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Perilous Predicament makes each opponent sacrifice an artifact creature and a nonartifact creature', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Alpha Myr', 'myr-2', 2)))
      expect(game.cast('Perilous Predicament').ok).toBe(true)
      game.resolve(['bears-2'])
      expect(game.ids(2)).not.toContain('myr-2')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).toContain('giant-2')
      expect(game.ids(1)).toContain('bears-1')
    })

    it('Fell the Mighty destroys all creatures with power greater than the target\'s power', () => {
      const game = table()
      expect(game.cast('Fell the Mighty', { targetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).toContain('bears-1')
      expect(game.ids(1)).not.toContain('giant-1')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).toContain('bears-2')
    })

    it('Meteor Swarm divides 8 damage among X target creatures and planeswalkers', () => {
      const game = table((copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'jace-2').numberCounter = 3 })
      const cast = game.cast('Meteor Swarm', { targetCardIds: ['giant-2', 'jace-2'], divisions: [5, 3] }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).not.toContain('jace-2')
      expect(table().cast('Meteor Swarm', { targetCardIds: ['giant-2'], divisions: [8] }, { xValue: 2 }).ok).toBe(false)
    })
  })

  describe('C17C players and conditions', () => {
    it('Balance of Power draws the difference only when the opponent has more cards in hand', () => {
      const more = table((copy, seats) => {
        seats[1].handCards.push(copy('Forest', 'h1', 2), copy('Forest', 'h2', 2), copy('Forest', 'h3', 2))
        seats[0].handCards.push(copy('Forest', 'm1', 1))
        seats[0].mainDeck.push(copy('Island', 'x1', 1), copy('Island', 'x2', 1), copy('Island', 'x3', 1))
      })
      expect(more.cast('Balance of Power', { targetSeatId: 2 }).ok).toBe(true)
      more.resolve()
      expect(more.ids(1, 'handCards')).toHaveLength(3)
      const fewer = table((copy, seats) => seats[0].handCards.push(copy('Forest', 'm1', 1), copy('Forest', 'm2', 1)))
      expect(fewer.cast('Balance of Power', { targetSeatId: 2 }).ok).toBe(true)
      fewer.resolve()
      expect(fewer.ids(1, 'handCards')).toHaveLength(2)
    })

    it('Split the Party returns half of the target player\'s creatures, rounded up, as you choose', () => {
      const game = table((copy, seats) => seats[1].battlefieldCards.push(copy('Walking Corpse', 'corpse-2', 2)))
      expect(game.cast('Split the Party', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve(['giant-2,corpse-2'])
      expect(game.ids(2, 'handCards')).toEqual(['corpse-2', 'giant-2'])
      expect(game.ids(2)).toContain('bears-2')
      expect(game.ids(1)).toContain('giant-1')
    })

    it('Twisted Fates destroys a nonland permanent and puts a +1/+1 counter on each creature the target player controls', () => {
      const game = table()
      expect(game.cast('Twisted Fates', { secondTargetCardId: 'forest-2', targetSeatId: 1 }).ok).toBe(false)
      const cast = game.cast('Twisted Fates', { secondTargetCardId: 'giant-2', targetSeatId: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(characteristics(game, 'bears-1').power).toBe(3)
      expect(characteristics(game, 'giant-1').power).toBe(4)
      expect(characteristics(game, 'bears-2').power).toBe(2)
    })

    it('Cut a Deal has each opponent draw a card, then you draw one for each of them', () => {
      const game = table()
      expect(game.cast('Cut a Deal').ok).toBe(true)
      game.resolve()
      expect(game.ids(2, 'handCards')).toHaveLength(1)
      expect(game.ids(1, 'handCards')).toHaveLength(1)
    })

    it('Death\'s Caress gains life equal to the toughness of a destroyed Human only', () => {
      const human = table((copy, seats) => seats[1].battlefieldCards.push(copy('Elite Vanguard', 'vanguard-2', 2)))
      expect(human.cast('Death\'s Caress', { targetCardId: 'vanguard-2' }).ok).toBe(true)
      human.resolve()
      expect(human.ids(2)).not.toContain('vanguard-2')
      expect(human.seats[0].lifeTotal).toBe(21)
      const other = table()
      expect(other.cast('Death\'s Caress', { targetCardId: 'giant-2' }).ok).toBe(true)
      other.resolve()
      expect(other.ids(2)).not.toContain('giant-2')
      expect(other.seats[0].lifeTotal).toBe(20)
    })

    it('Gloomlance makes the controller of a destroyed green or white creature discard a card', () => {
      const green = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'h1', 2)))
      expect(green.cast('Gloomlance', { targetCardId: 'bears-2' }).ok).toBe(true)
      green.resolve()
      expect(green.ids(2)).not.toContain('bears-2')
      expect(green.ids(2, 'handCards')).toEqual([])
      expect(green.ids(2, 'graveyardCards')).toContain('h1')
      const red = table((copy, seats) => seats[1].handCards.push(copy('Forest', 'h1', 2)))
      expect(red.cast('Gloomlance', { targetCardId: 'giant-2' }).ok).toBe(true)
      red.resolve()
      expect(red.ids(2, 'handCards')).toEqual(['h1'])
    })

    it('Early Winter exiles a creature, or has the target opponent exile an enchantment they control', () => {
      const creature = table()
      expect(creature.cast('Early Winter', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'giant-2' } } }).ok).toBe(true)
      creature.resolve()
      expect(creature.ids(2, 'exileCards')).toEqual(['giant-2'])
      const enchantment = table()
      const cast = enchantment.cast('Early Winter', {}, { modeIndexes: [1], modeTargets: { 1: { targetSeatId: 2 } } })
      expect(cast.ok, cast.error).toBe(true)
      enchantment.resolve()
      expect(enchantment.ids(2, 'exileCards')).toEqual(['pacifism-2'])
      expect(enchantment.cast('Early Winter', {}, { modeIndexes: [1], modeTargets: { 1: { targetSeatId: 1 } } }).ok).toBe(false)
    })

  })
})

describe("c18a-authored-creature-triggers", () => {
  // C18A: authored creatures with a triggered ability (whole imported faces), played through the rules engine.
  const NAMES = ['Reki, the History of Kamigawa', 'Jangling Automaton', 'Fleet Swallower', 'Plague Wight', 'Goblin Javelineer',
    'Soldevi Steam Beast', 'Doomgape', 'Hearthborn Battler', 'Aurora Champion', 'Sickle Dancer', 'Bull-Rush Bruiser',
    'Tilling Treefolk', 'Hoverguard Sweepers', 'Fang Guardian', 'Imaginary Pet', 'Sparring Golem', 'Elvish Berserker',
    'Gang of Elk', 'Rabid Elephant', 'Jungle Wurm', 'Terra Ravager', 'Jace Beleren', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Mountain', 'Plains']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice with `answers` in order (a value, or the first option).
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const attack = (game: any, id: string) => { game.trigger([{ type: 'creature-attacks', cardId: id, seatId: 1, defenderSeatId: 2 }]) }
  const blocked = (game: any, id: string, blockerIds: string[]) => {
    game.state.blockers = blockerIds.map((cardId) => ({ cardId, attackerId: id }))
    game.trigger([{ type: 'creature-becomes-blocked', cardId: id, seatId: 1, defenderSeatId: 2, targetSeatId: 2, blockerCount: blockerIds.length }])
  }
  const power = (game: any, card: any) => game.view(card).power
  const toughness = (game: any, card: any) => game.view(card).toughness

  describe('C18A cast and attack triggers', () => {
    it('Reki draws only for a legendary spell you cast', () => {
      const game = table(cards)
      game.put(1, 'Reki, the History of Kamigawa', 'reki')
      expect(game.cast(1, 'Imaginary Pet', 'pet').ok).toBe(true)
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.cast(1, 'Jace Beleren', 'jace').ok).toBe(true)
      expect(game.state.stack.length).toBe(2)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('Jangling Automaton untaps only the defending player\'s creatures', () => {
      const game = table(cards)
      game.put(1, 'Jangling Automaton', 'auto')
      const mine = game.put(1, 'Grizzly Bears', 'mine'); mine.rotation = 90
      const theirs = game.put(2, 'Grizzly Bears', 'theirs'); theirs.rotation = 90
      attack(game, 'auto')
      drain(game)
      expect(theirs.rotation).toBe(0)
      expect(mine.rotation).toBe(90)
    })

    it('Fleet Swallower mills half the target library, rounded up', () => {
      const game = table(cards)
      game.put(1, 'Fleet Swallower', 'swallower')
      game.seats[1].mainDeck.push(game.put(2, 'Island', 'extra', 'exileCards'))
      game.seats[1].exileCards.length = 0
      expect(game.seats[1].mainDeck.length).toBe(5)
      attack(game, 'swallower')
      drain(game, ['2'])
      expect(game.seats[1].graveyardCards.length).toBe(3)
      expect(game.seats[1].mainDeck.length).toBe(2)
      expect(game.seats[0].graveyardCards.length).toBe(0)
    })
  })

  describe('C18A blocked triggers', () => {
    it('Plague Wight gives each creature blocking it -1/-1, and no other creature', () => {
      const game = table(cards)
      const wight = game.put(1, 'Plague Wight', 'wight')
      const one = game.put(2, 'Grizzly Bears', 'b1')
      const two = game.put(2, 'Grizzly Bears', 'b2')
      const idle = game.put(2, 'Grizzly Bears', 'idle')
      blocked(game, 'wight', ['b1', 'b2'])
      drain(game)
      expect([power(game, one), toughness(game, one), power(game, two)]).toEqual([1, 1, 1])
      expect(power(game, idle)).toBe(2)
      expect(power(game, wight)).toBe(Number(cards.get('Plague Wight').power))
    })

    it('Goblin Javelineer deals 1 damage to a creature blocking it only', () => {
      const game = table(cards)
      game.put(1, 'Goblin Javelineer', 'jav')
      const blocker = game.put(2, 'Grizzly Bears', 'b1')
      const idle = game.put(2, 'Grizzly Bears', 'idle')
      blocked(game, 'jav', ['b1'])
      drain(game)
      expect([blocker.damageMarked, idle.damageMarked]).toEqual([1, 0])
    })

    it.each([
      ['Sparring Golem', 'golem', 3, 1],
      ['Elvish Berserker', 'elf', 3, 1],
      ['Gang of Elk', 'elk', 3, 2],
      ['Rabid Elephant', 'elephant', 3, 2],
    ])('%s gets a bonus for each creature blocking it', (name, id, blockerCount, per) => {
      const game = table(cards)
      const creature = game.put(1, name, id)
      const base = power(game, creature)
      for (let index = 0; index < blockerCount; index += 1) game.put(2, 'Grizzly Bears', `b${index}`)
      blocked(game, id, Array.from({ length: blockerCount }, (_, index) => `b${index}`))
      drain(game)
      expect(power(game, creature)).toBe(base + blockerCount * per)
      expect(toughness(game, creature)).toBe(Number(cards.get(name).toughness) + blockerCount * per)
    })

    it('Jungle Wurm shrinks only for blockers beyond the first', () => {
      const game = table(cards)
      const wurm = game.put(1, 'Jungle Wurm', 'wurm')
      game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Grizzly Bears', 'b2'); game.put(2, 'Grizzly Bears', 'b3')
      blocked(game, 'wurm', ['b1'])
      drain(game)
      expect(power(game, wurm)).toBe(Number(cards.get('Jungle Wurm').power))
      blocked(game, 'wurm', ['b1', 'b2', 'b3'])
      drain(game)
      expect(power(game, wurm)).toBe(Number(cards.get('Jungle Wurm').power) - 2)
    })
  })

  describe('C18A other triggers', () => {
    it('Soldevi Steam Beast gives a target opponent 2 life when it becomes tapped, and regenerates', () => {
      const game = table(cards)
      game.put(1, 'Soldevi Steam Beast', 'beast')
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'beast', seatId: 1 }])
      drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(22)
      expect(game.seats[0].lifeTotal).toBe(20)
      const regenerate = game.activate('beast', { index: 0 })
      expect(regenerate.ok, regenerate.error).toBe(true)
      // Needs {2}: an empty mana pool can't pay.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.activate('beast', { index: 0 }).ok).toBe(false)
    })

    it('Doomgape sacrifices a creature each upkeep and gains life equal to its toughness', () => {
      const game = table(cards)
      game.put(1, 'Doomgape', 'gape')
      game.put(1, 'Hill Giant', 'giant')
      game.trigger([{ type: 'upkeep-begins', cardId: 'gape', seatId: 1 }])
      drain(game, ['giant'])
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('giant')
      expect(game.seats[0].lifeTotal).toBe(20 + Number(cards.get('Hill Giant').toughness))
    })

    it('Hearthborn Battler deals 2 to the opponent only on a second spell of the turn', () => {
      const game = table(cards)
      game.put(1, 'Hearthborn Battler', 'battler')
      game.trigger([{ type: 'spell-cast', seatId: 2, spellNumberThisTurn: 1 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'spell-cast', seatId: 2, spellNumberThisTurn: 2 }])
      drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it.each([
      ['Aurora Champion', 'aurora'],
      ['Sickle Dancer', 'sickle'],
      ['Bull-Rush Bruiser', 'bruiser'],
    ])('%s needs another Warrior when it attacks', (name, id) => {
      const solo = table(cards)
      solo.put(1, name, id)
      solo.put(2, 'Grizzly Bears', 'target')
      attack(solo, id)
      expect(solo.state.stack.length).toBe(0)
      const pair = table(cards)
      const creature = pair.put(1, name, id)
      pair.put(1, name === 'Sickle Dancer' ? 'Bull-Rush Bruiser' : 'Sickle Dancer', 'friend')
      const target = pair.put(2, 'Grizzly Bears', 'target')
      target.rotation = 0
      attack(pair, id)
      expect(pair.state.stack.length).toBe(1)
      drain(pair, ['target'])
      if (name === 'Aurora Champion') expect(target.rotation).toBe(90)
      if (name === 'Sickle Dancer') expect(power(pair, creature)).toBe(Number(cards.get(name).power) + 1)
      if (name === 'Bull-Rush Bruiser') expect(pair.view(creature).keywords).toContain('First Strike')
    })

    it('Terra Ravager gets +X/+0 for the lands defending player controls', () => {
      const game = table(cards)
      const ravager = game.put(1, 'Terra Ravager', 'ravager')
      game.put(1, 'Forest', 'mine')
      game.put(2, 'Forest', 'f1'); game.put(2, 'Island', 'f2')
      attack(game, 'ravager')
      drain(game)
      expect(power(game, ravager)).toBe(Number(cards.get('Terra Ravager').power) + 2)
    })

    it('Imaginary Pet returns to hand at upkeep only with a card in hand', () => {
      const game = table(cards)
      game.put(1, 'Imaginary Pet', 'pet')
      game.trigger([{ type: 'upkeep-begins', cardId: 'pet', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
      game.put(1, 'Island', 'held', 'handCards')
      game.trigger([{ type: 'upkeep-begins', cardId: 'pet', seatId: 1 }])
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('pet')
      expect(game.onBattlefield(1, 'pet')).toBeUndefined()
    })
  })

  describe('C18A enter triggers', () => {
    it('Fang Guardian pumps another creature you control, never itself or an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Fang Guardian', 'guardian')
      const mine = game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger([{ type: 'permanent-entered', cardId: 'guardian', seatId: 1 }])
      const choice = game.state.pendingKeywordChoice
      const offered = (choice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(offered).toEqual(['mine'])
      drain(game)
      expect(power(game, mine)).toBe(4)
    })

    it('Hoverguard Sweepers returns up to two target creatures to their owners\' hands', () => {
      const game = table(cards)
      game.put(1, 'Hoverguard Sweepers', 'sweepers')
      game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Grizzly Bears', 'b2'); game.put(2, 'Grizzly Bears', 'b3')
      game.trigger([{ type: 'permanent-entered', cardId: 'sweepers', seatId: 1 }])
      drain(game, ['b1,b2', 'yes'])
      expect(game.ids(game.seats[1].handCards).sort()).toEqual(['b1', 'b2'])
      expect(game.onBattlefield(2, 'b3')).toBeTruthy()
    })

    it('Tilling Treefolk returns up to two land cards from your graveyard, may decline', () => {
      const game = table(cards)
      game.put(1, 'Tilling Treefolk', 'folk')
      game.put(1, 'Forest', 'l1', 'graveyardCards'); game.put(1, 'Island', 'l2', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'creature-card', 'graveyardCards')
      game.trigger([{ type: 'permanent-entered', cardId: 'folk', seatId: 1 }])
      drain(game, ['l1,l2', 'yes'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['l1', 'l2'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['creature-card'])
      const declined = table(cards)
      declined.put(1, 'Tilling Treefolk', 'folk')
      declined.put(1, 'Forest', 'l1', 'graveyardCards')
      declined.trigger([{ type: 'permanent-entered', cardId: 'folk', seatId: 1 }])
      drain(declined, ['l1', 'no'])
      expect(declined.seats[0].handCards.length).toBe(0)
      expect(declined.seats[0].graveyardCards.length).toBe(1)
    })
  })
})

describe("c19b-authored-creature-abilities", () => {
  // C19B: authored creatures with targeted, X, and cost-bearing activated abilities.
  let cards: Map<string, any>
  const NAMES = ['Deepfire Elemental', 'Gorilla Shaman', 'Plaguebearer', 'Hearth Kami', 'Merfolk Assassin', 'Devout Harpist', 'Miracle Worker',
    'Savaen Elves', 'Royal Herbalist', 'Aurora Griffin', 'Indigo Faerie', 'Master of Arms', 'Silent Assassin',
    'Arc-Slogger', 'Hammer Mage', 'Brass Squire', 'Auriok Windwalker', 'Minamo Sightbender', 'Verdant Outrider', 'Scandalmonger', 'Bonesplitter', 'Benthic Behemoth', 'Grizzly Bears', 'Hill Giant', 'Pacifism', 'Wild Growth', 'Sol Ring', 'Ornithopter', 'Juggernaut', 'Island', 'Forest', 'Mountain']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { ...none, ...mana } }
  // An activation with an X value (the table helper passes none).
  const activateX = (game: any, id: string, targetCardId: string | undefined, x: number | undefined, index = 0) =>
    activateLandAbility(game.seats, game.state, 1, id, index, targetCardId, x) as any
  const finish = (game: any, result: any) => {
    if (result.ok && game.state.stack.length) game.resolve()
    return result
  }
  const run = (game: any, id: string, options: any = {}) => finish(game, game.activate(id, options))

  describe('C19B X abilities that destroy a permanent with mana value X', () => {
    it('Deepfire Elemental pays {X}{X}{1} and destroys an artifact or creature with mana value X', () => {
      const game = table()
      game.put(1, 'Deepfire Elemental', 'src')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Sol Ring', 'ring')
      pool(game, { colorless: 5 })
      // Mana value 4 with X = 2: wrong target; the Grizzly Bears (2) with X = 2 costs {5} and dies.
      expect(finish(game, activateX(game, 'src', 'giant', 2)).ok).toBe(false)
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      const done = finish(game, activateX(game, 'src', 'bears', 2))
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      pool(game, { colorless: 3 })
      expect(finish(game, activateX(game, 'src', 'ring', 1)).ok).toBe(true)
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      // A land isn't an artifact or creature.
      game.put(2, 'Forest', 'forest')
      pool(game, { colorless: 1 })
      expect(finish(game, activateX(game, 'src', 'forest', 0)).ok).toBe(false)
    })

    it('Gorilla Shaman destroys only a noncreature artifact', () => {
      const game = table()
      game.put(1, 'Gorilla Shaman', 'src')
      game.put(2, 'Ornithopter', 'thopter')
      game.put(2, 'Sol Ring', 'ring')
      pool(game, { colorless: 5 })
      expect(finish(game, activateX(game, 'src', 'thopter', 0)).ok).toBe(false)
      const done = finish(game, activateX(game, 'src', 'ring', 1))
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      expect(game.onBattlefield(2, 'thopter')).toBeDefined()
    })

    it('Plaguebearer destroys a nonblack creature with mana value X but not a black one', () => {
      const game = table()
      game.put(1, 'Plaguebearer', 'src')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Plaguebearer', 'black')
      pool(game, { black: 2, colorless: 4 })
      expect(finish(game, activateX(game, 'src', 'black', 2)).ok).toBe(false)
      const done = finish(game, activateX(game, 'src', 'bears', 2))
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(game.seats[0].manaCounters).toMatchObject({ ...none, black: 1, colorless: 0 })
    })

    it('Hearth Kami sacrifices itself to destroy an artifact with mana value X', () => {
      const game = table()
      game.put(1, 'Hearth Kami', 'src')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Grizzly Bears', 'bears')
      pool(game, { colorless: 3 })
      expect(finish(game, activateX(game, 'src', 'bears', 2)).ok).toBe(false)
      expect(game.onBattlefield(1, 'src')).toBeDefined()
      expect(finish(game, activateX(game, 'src', 'ring', 2)).ok).toBe(false)
      const done = finish(game, activateX(game, 'src', 'ring', 1))
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      expect(game.onBattlefield(1, 'src')).toBeUndefined()
    })
  })

  describe('Targeted destroy abilities', () => {
    it('Merfolk Assassin destroys a creature with islandwalk', () => {
      const game = table()
      game.put(1, 'Merfolk Assassin', 'src')
      game.put(2, 'Benthic Behemoth', 'walker')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(run(game, 'src', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.onBattlefield(1, 'src').rotation).toBe(0)
      const done = run(game, 'src', { targetCardId: 'walker' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'walker')).toBeUndefined()
      expect(game.onBattlefield(1, 'src').rotation).not.toBe(0)
    })

    const withAura = (game: any, auraName: string, hostId: string) => {
      const aura = game.put(2, auraName, 'aura')
      aura.attachedToCardId = hostId
      return aura
    }

    it('Devout Harpist destroys an Aura attached to a creature but not one attached to a land', () => {
      const game = table()
      game.put(1, 'Devout Harpist', 'src')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Forest', 'land')
      withAura(game, 'Pacifism', 'giant')
      const landAura = game.put(2, 'Wild Growth', 'land-aura')
      landAura.attachedToCardId = 'land'
      expect(run(game, 'src', { targetCardId: 'land-aura' }).ok).toBe(false)
      expect(game.onBattlefield(2, 'land-aura')).toBeDefined()
      expect(run(game, 'src', { targetCardId: 'giant' }).ok).toBe(false)
      const done = run(game, 'src', { targetCardId: 'aura' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'aura')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
    })

    it('Miracle Worker destroys an Aura only on a creature you control', () => {
      const game = table()
      game.put(1, 'Miracle Worker', 'src')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      withAura(game, 'Pacifism', 'theirs')
      const mineAura = game.put(2, 'Pacifism', 'mine-aura')
      mineAura.attachedToCardId = 'mine'
      expect(run(game, 'src', { targetCardId: 'aura' }).ok).toBe(false)
      expect(game.onBattlefield(2, 'aura')).toBeDefined()
      const done = run(game, 'src', { targetCardId: 'mine-aura' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'mine-aura')).toBeUndefined()
    })

    it('Savaen Elves pays {G}{G} to destroy an Aura attached to a land but not one attached to a creature', () => {
      const game = table()
      game.put(1, 'Savaen Elves', 'src')
      game.put(2, 'Forest', 'land')
      game.put(2, 'Hill Giant', 'giant')
      withAura(game, 'Wild Growth', 'land')
      const creatureAura = game.put(2, 'Pacifism', 'creature-aura')
      creatureAura.attachedToCardId = 'giant'
      pool(game, { green: 2 })
      expect(run(game, 'src', { targetCardId: 'creature-aura' }).ok).toBe(false)
      pool(game, { green: 1 })
      expect(run(game, 'src', { targetCardId: 'aura' }).ok).toBe(false)
      pool(game, { green: 2 })
      const done = run(game, 'src', { targetCardId: 'aura' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'aura')).toBeUndefined()
      expect(game.seats[0].manaCounters.green).toBe(0)
    })
  })

  describe('Other costs and effects', () => {
    it('Royal Herbalist exiles the top card of your library and gains 1 life', () => {
      const game = table()
      game.put(1, 'Royal Herbalist', 'src')
      pool(game, { colorless: 2 })
      const top = game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id
      const before = game.seats[0].mainDeck.length
      const done = run(game, 'src')
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[0].mainDeck.length).toBe(before - 1)
      expect(game.ids(game.seats[0].exileCards)).toContain(top)
      // An empty library can't pay the cost.
      game.seats[0].mainDeck = []
      pool(game, { colorless: 2 })
      expect(run(game, 'src').ok).toBe(false)
      expect(game.seats[0].lifeTotal).toBe(21)
    })

    it('Aurora Griffin makes a permanent white and Indigo Faerie adds blue to it until end of turn', () => {
      const game = table()
      game.put(1, 'Aurora Griffin', 'griffin')
      game.put(1, 'Indigo Faerie', 'faerie')
      game.put(2, 'Hill Giant', 'giant')
      pool(game, { white: 1, blue: 1 })
      expect(game.view(game.onBattlefield(2, 'giant')).colors).toEqual(['R'])
      expect(run(game, 'griffin', { targetCardId: 'giant' }).ok).toBe(true)
      expect(game.view(game.onBattlefield(2, 'giant')).colors).toEqual(['W'])
      expect(run(game, 'faerie', { targetCardId: 'giant' }).ok).toBe(true)
      expect([...game.view(game.onBattlefield(2, 'giant')).colors].sort()).toEqual(['U', 'W'])
      // Each needs its own mana.
      expect(run(game, 'griffin', { targetCardId: 'giant' }).ok).toBe(false)
      expect(run(game, 'faerie', { targetCardId: 'giant' }).ok).toBe(false)
      game.state.continuousEffects = game.state.continuousEffects.filter(() => false)
      expect(game.view(game.onBattlefield(2, 'giant')).colors).toEqual(['R'])
    })

    it('Master of Arms taps only a creature blocking it', () => {
      const game = table()
      game.put(1, 'Master of Arms', 'src')
      game.put(2, 'Hill Giant', 'blocker')
      game.put(2, 'Grizzly Bears', 'other')
      game.state.attackers = [{ cardId: 'src', defenderSeatId: 2 }]
      game.state.blockers = [{ cardId: 'blocker', attackerId: 'src' }]
      pool(game, { white: 1, colorless: 1 })
      expect(run(game, 'src', { targetCardId: 'other' }).ok).toBe(false)
      const done = run(game, 'src', { targetCardId: 'blocker' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'blocker').rotation).not.toBe(0)
      expect(game.onBattlefield(2, 'other').rotation).toBe(0)
    })

    it('Silent Assassin destroys the blocking creature at end of combat, not before', () => {
      const game = table()
      game.put(1, 'Silent Assassin', 'src')
      game.put(2, 'Hill Giant', 'blocker')
      game.put(2, 'Grizzly Bears', 'other')
      game.state.attackers = [{ cardId: 'src', defenderSeatId: 2 }]
      game.state.blockers = [{ cardId: 'blocker', attackerId: 'src' }]
      pool(game, { black: 1, colorless: 3 })
      expect(run(game, 'src', { targetCardId: 'other' }).ok).toBe(false)
      const done = run(game, 'src', { targetCardId: 'blocker' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'blocker')).toBeDefined()
      game.trigger([{ type: 'end-of-combat-step', seatId: 1 }])
      game.resolve()
      expect(game.onBattlefield(2, 'blocker')).toBeUndefined()
      expect(game.onBattlefield(2, 'other')).toBeDefined()
    })
  })

  describe('Damage, discard and Equipment abilities', () => {
    it('Arc-Slogger exiles ten cards to deal 2 damage to any target, and needs the ten cards', () => {
      const game = table()
      game.put(1, 'Arc-Slogger', 'src')
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].mainDeck = Array.from({ length: 12 }, (_, n) => ({ ...structuredClone(cards.get('Island')), id: `lib-${n}`, ownerSeatId: 1 }))
      pool(game, { red: 1 })
      let done = run(game, 'src', { targetCardId: 'giant' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(2)
      expect(game.seats[0].mainDeck.length).toBe(2)
      expect(game.seats[0].exileCards.length).toBe(10)
      pool(game, { red: 1 })
      expect(run(game, 'src', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.seats[0].mainDeck.length).toBe(2)
    })

    it('Hammer Mage discards a card and destroys every artifact with mana value X or less', () => {
      const game = table()
      game.put(1, 'Hammer Mage', 'src')
      game.put(1, 'Island', 'card', 'handCards')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Juggernaut', 'jugg')
      game.put(2, 'Grizzly Bears', 'bears')
      pool(game, { red: 1, colorless: 1 })
      const done = finish(game, activateLandAbility(game.seats, game.state, 1, 'src', 0, undefined, 1, undefined, 'card') as any)
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'ring')).toBeUndefined()
      expect(game.onBattlefield(2, 'jugg')).toBeDefined()
      expect(game.onBattlefield(2, 'bears')).toBeDefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('card')
      // The discard is a cost: with an empty hand it can't be activated.
      game.onBattlefield(1, 'src').rotation = 0
      pool(game, { red: 1, colorless: 4 })
      expect(finish(game, activateX(game, 'src', undefined, 4)).ok).toBe(false)
      expect(game.onBattlefield(2, 'jugg')).toBeDefined()
    })

    it.each(['Brass Squire', 'Auriok Windwalker'])('%s moves an Equipment you control onto a creature you control', (name) => {
      const game = table()
      game.put(1, name, 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Grizzly Bears', 'bears-2')
      game.put(2, 'Hill Giant', 'theirs')
      const equipment = game.put(1, 'Bonesplitter', 'split')
      ;(equipment as any).attachedToCardId = 'bears'
      game.put(2, 'Bonesplitter', 'their-split')
      const attach = (equipmentId: string, creatureId: string) =>
        finish(game, activateLandAbility(game.seats, game.state, 1, 'src', 0, equipmentId, undefined, undefined, undefined, undefined, undefined,
          undefined, undefined, undefined, creatureId) as any)
      // Only your creature and your Equipment are legal targets.
      expect(attach('split', 'theirs').ok).toBe(false)
      expect(attach('their-split', 'bears-2').ok).toBe(false)
      expect(game.onBattlefield(1, 'src').rotation).toBe(0)
      const done = attach('split', 'bears-2')
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'split').attachedToCardId).toBe('bears-2')
      expect(game.onBattlefield(1, 'src').rotation).not.toBe(0)
    })

    it('Minamo Sightbender gives "can\'t be blocked" only to a creature with power X or less', () => {
      const game = table()
      game.put(1, 'Minamo Sightbender', 'src')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      pool(game, { colorless: 2 })
      expect(finish(game, activateX(game, 'src', 'giant', 2)).ok).toBe(false)
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).not.toContain("Can't be blocked")
      const done = finish(game, activateX(game, 'src', 'bears', 2))
      expect(done.ok, done.error).toBe(true)
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain("Can't be blocked")
      expect(game.onBattlefield(1, 'src').rotation).not.toBe(0)
    })

    it('Verdant Outrider can\'t be blocked by creatures with power 2 or less this turn', () => {
      const game = table()
      game.put(1, 'Verdant Outrider', 'src')
      pool(game, { green: 1, colorless: 1 })
      const done = run(game, 'src')
      expect(done.ok, done.error).toBe(true)
      const filters = game.view(game.onBattlefield(1, 'src')).cantBeBlockedByFilters
      expect(filters).toEqual([{ types: ['Creature'], power: { lte: 2 } }])
      pool(game, { green: 1 })
      expect(run(game, 'src').ok).toBe(false)
    })

    it('Scandalmonger lets any player pay {2} at sorcery speed to make a target player discard', () => {
      const game = table()
      game.put(1, 'Scandalmonger', 'src')
      game.put(1, 'Island', 'mine', 'handCards')
      game.put(2, 'Island', 'theirs', 'handCards')
      game.seats[1].manaCounters = { ...none, colorless: 2 }
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const done = finish(game, activateLandAbility(game.seats, game.state, 2, 'src', 0, undefined, undefined, 1) as any)
      expect(done.ok, done.error).toBe(true)
      // The target player chooses the card to discard.
      expect(game.state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1 })
      game.answer(1, { value: 'mine' })
      expect(game.ids(game.seats[0].handCards)).toEqual([])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('mine')
      expect(game.ids(game.seats[1].handCards)).toEqual(['theirs'])
      // Only as a sorcery: not on a turn where the activator isn't active.
      game.state.activeSeatId = 1
      game.seats[1].manaCounters = { ...none, colorless: 2 }
      expect(activateLandAbility(game.seats, game.state, 2, 'src', 0, undefined, undefined, 1) as any).toMatchObject({ ok: false })
    })
  })
})
