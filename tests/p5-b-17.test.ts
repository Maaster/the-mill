// Consolidated test suite (13 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { millForRules } from '../server/rules-state/rules-mill.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { resolvePendingKeywordChoice, activateLandAbility } from '../server/rules-engine.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { ready, advance } from './support/combat-table'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'

describe("b5c-target-groups", () => {
  const NAMES = ['Pull Through the Weft', "Gaea's Blessing", 'Rite of Renewal', 'Cathartic Parting', 'Mutiny', 'Breaking of the Fellowship',
    'The Fall of Kroog', 'Betrayal at the Vault', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Mountain', 'Sol Ring', 'Shock', 'Pacifism',
    'Craw Wurm', 'Llanowar Elves']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B5C Pull Through the Weft', () => {
    it('returns up to two nonland permanent cards to hand and up to two lands to the battlefield tapped', () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Grizzly Bears', 'bears'], ['Sol Ring', 'ring'], ['Shock', 'shock'], ['Forest', 'f1'], ['Mountain', 'm1'], ['Forest', 'f2']]) game.put(1, name, id, 'graveyardCards')
      const result = game.cast('Pull Through the Weft', { targetGroups: [{ cardIds: ['bears', 'ring'] }, { cardIds: ['f1', 'm1'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(5)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['bears', 'ring']))
      expect(game.find('f1').rotation).toBe(90)
      expect(game.find('m1').rotation).toBe(90)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['shock', 'f2']))
    })
    it('refuses a land in the nonland group, an instant, and three cards in a group of up to two', () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Grizzly Bears', 'bears'], ['Shock', 'shock'], ['Forest', 'f1'], ['Forest', 'f2'], ['Forest', 'f3']]) game.put(1, name, id, 'graveyardCards')
      expect(game.cast('Pull Through the Weft', { targetGroups: [{ cardIds: ['f1'] }, { cardIds: [] }] }).ok).toBe(false)
      expect(game.cast('Pull Through the Weft', { targetGroups: [{ cardIds: ['shock'] }, { cardIds: [] }] }).ok).toBe(false)
      expect(game.cast('Pull Through the Weft', { targetGroups: [{ cardIds: [] }, { cardIds: ['f1', 'f2', 'f3'] }] }).ok).toBe(false)
    })
    it('still does what it can when one group target left the graveyard (608.2b)', () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Grizzly Bears', 'bears'], ['Forest', 'f1']]) game.put(1, name, id, 'graveyardCards')
      const result = game.cast('Pull Through the Weft', { targetGroups: [{ cardIds: ['bears'] }, { cardIds: ['f1'] }] })
      expect(result.ok, result.error).toBe(true)
      const graveyard = game.seats[0].graveyardCards
      game.seats[0].exileCards.push(...graveyard.splice(graveyard.findIndex((card: any) => card.id === 'bears'), 1))
      game.drain()
      expect(game.find('f1').rotation).toBe(90)
      expect(game.zone(1, 'exileCards')).toContain('bears')
    })
  })

  describe("B5C Gaea's Blessing", () => {
    it("shuffles up to three target cards from the target player's graveyard into their library and draws a card", () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Grizzly Bears', 'g1'], ['Hill Giant', 'g2'], ['Shock', 'g3'], ['Forest', 'g4']]) game.put(2, name, id, 'graveyardCards')
      game.put(1, 'Forest', 'top', 'mainDeck')
      const hand = game.zone(1, 'handCards').length
      const deck = game.zone(2, 'mainDeck').length
      const result = game.cast("Gaea's Blessing", { targetGroups: [{ seatId: 2 }, { cardIds: ['g1', 'g2', 'g3'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(2)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(['g4'])
      expect(game.zone(2, 'mainDeck').length).toBe(deck + 3)
      expect(game.zone(1, 'handCards').length).toBe(hand + 1 - 1 + 1)
    })
    it("refuses a card from another player's graveyard and four cards", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      for (const id of ['a', 'b', 'c', 'd']) game.put(2, 'Forest', id, 'graveyardCards')
      expect(game.cast("Gaea's Blessing", { targetGroups: [{ seatId: 2 }, { cardIds: ['mine'] }] }).ok).toBe(false)
      expect(game.cast("Gaea's Blessing", { targetGroups: [{ seatId: 2 }, { cardIds: ['a', 'b', 'c', 'd'] }] }).ok).toBe(false)
    })
    it('shuffles your graveyard into your library when milled from your library', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      game.put(1, "Gaea's Blessing", 'blessing', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'old', 'graveyardCards')
      game.put(1, 'Shock', 'old2', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      const events: any[] = []
      millForRules(game.seats, game.seats[0], 1, events)
      game.trigger(events)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual([])
      expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['blessing', 'old', 'old2']))
      expect(game.zone(2, 'graveyardCards')).toEqual(['theirs'])
    })
  })

  describe('B5C Rite of Renewal', () => {
    it('returns two permanent cards, shuffles four of the target player\'s cards into their library, and exiles itself', () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Grizzly Bears', 'bears'], ['Forest', 'forest'], ['Shock', 'shock']]) game.put(1, name, id, 'graveyardCards')
      for (const id of ['o1', 'o2', 'o3', 'o4', 'o5']) game.put(2, 'Shock', id, 'graveyardCards')
      const result = game.cast('Rite of Renewal', { targetGroups: [{ cardIds: ['bears', 'forest'] }, { seatId: 2 }, { cardIds: ['o1', 'o2', 'o3', 'o4'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(4)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['bears', 'forest']))
      expect(game.zone(2, 'graveyardCards')).toEqual(['o5'])
      expect(game.zone(1, 'exileCards')).toContain('Rite of Renewal-spell')
      expect(game.zone(1, 'graveyardCards')).toEqual(['shock'])
    })
    it('refuses an instant card in the permanent group and five cards to shuffle', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shock', 'shock', 'graveyardCards')
      for (const id of ['o1', 'o2', 'o3', 'o4', 'o5']) game.put(2, 'Shock', id, 'graveyardCards')
      expect(game.cast('Rite of Renewal', { targetGroups: [{ cardIds: ['shock'] }, { seatId: 2 }, { cardIds: [] }] }).ok).toBe(false)
      expect(game.cast('Rite of Renewal', { targetGroups: [{ cardIds: [] }, { seatId: 2 }, { cardIds: ['o1', 'o2', 'o3', 'o4', 'o5'] }] }).ok).toBe(false)
    })
  })

  describe('B5C Cathartic Parting', () => {
    it("shuffles an opponent's artifact into its owner's library and, if you choose, up to four of your graveyard cards", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring')
      for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) game.put(1, 'Shock', id, 'graveyardCards')
      const result = game.cast('Cathartic Parting', { targetGroups: [{ cardId: 'ring' }, { cardIds: ['c1', 'c2', 'c3', 'c4'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(2)
      game.drain(['yes'])
      expect(game.zone(2, 'mainDeck')).toContain('ring')
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['c5', 'Cathartic Parting-spell']))
      expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['c1', 'c2', 'c3', 'c4']))
    })
    it('may decline the graveyard cards; refuses your own artifact', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Sol Ring', 'myRing')
      game.put(1, 'Shock', 'c1', 'graveyardCards')
      expect(game.cast('Cathartic Parting', { targetGroups: [{ cardId: 'myRing' }, { cardIds: [] }] }).ok).toBe(false)
      const result = game.cast('Cathartic Parting', { targetGroups: [{ cardId: 'ring' }, { cardIds: ['c1'] }] })
      expect(result.ok, result.error).toBe(true)
      game.drain(['no'])
      expect(game.zone(1, 'graveyardCards')).toContain('c1')
      expect(game.zone(2, 'mainDeck')).toContain('ring')
    })
  })

  describe('B5C Mutiny and Breaking of the Fellowship', () => {
    for (const name of ['Mutiny', 'Breaking of the Fellowship']) {
      it(`${name}: one opposing creature deals damage equal to its power to another creature that player controls`, () => {
        const game = familyTable(cards) as any
        game.put(2, 'Craw Wurm', 'wurm')
        game.put(2, 'Hill Giant', 'giant')
        game.put(1, 'Grizzly Bears', 'mine')
        expect(game.cast(name, { targetGroups: [{ cardId: 'wurm' }, { cardId: 'mine' }] }).ok).toBe(false)
        expect(game.cast(name, { targetGroups: [{ cardId: 'wurm' }, { cardId: 'wurm' }] }).ok).toBe(false)
        expect(game.cast(name, { targetGroups: [{ cardId: 'mine' }, { cardId: 'mine' }] }).ok).toBe(false)
        const result = game.cast(name, { targetGroups: [{ cardId: 'wurm' }, { cardId: 'giant' }] })
        expect(result.ok, result.error).toBe(true)
        expect(spent(game)).toBe(name === 'Mutiny' ? 1 : 2)
        game.drain(name === 'Mutiny' ? [] : [])
        expect(game.zone(2, 'graveyardCards')).toContain('giant')
        expect(game.find('wurm')).toBeTruthy()
        expect(game.state.ringLevelsBySeatId?.[1] ?? 0).toBe(name === 'Mutiny' ? 0 : 1)
      })
    }
    it('does nothing when the damage source left the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Craw Wurm', 'wurm')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Mutiny', { targetGroups: [{ cardId: 'wurm' }, { cardId: 'giant' }] }).ok).toBe(true)
      game.kill('wurm')
      game.drain()
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
    })
  })

  describe('B5C The Fall of Kroog', () => {
    it("destroys a land that opponent controls, deals 3 damage to them and 1 to each of their creatures", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Forest', 'land')
      game.put(2, 'Llanowar Elves', 'elf')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Llanowar Elves', 'myElf')
      game.put(1, 'Forest', 'myLand')
      const life = game.seats[1].lifeTotal
      expect(game.cast('The Fall of Kroog', { targetGroups: [{ seatId: 2 }, { cardId: 'myLand' }] }).ok).toBe(false)
      expect(game.cast('The Fall of Kroog', { targetGroups: [{ seatId: 1 }, { cardId: 'myLand' }] }).ok).toBe(false)
      const result = game.cast('The Fall of Kroog', { targetGroups: [{ seatId: 2 }, { cardId: 'land' }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(6)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['land', 'elf']))
      expect(game.seats[1].lifeTotal).toBe(life - 3)
      expect(game.find('giant').damageMarked).toBe(1)
      expect(game.find('myElf')).toBeTruthy()
    })
  })

  describe('B5C Betrayal at the Vault', () => {
    it('your creature deals damage equal to its power to each of two other target creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(2, 'Hill Giant', 'g1')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(1, 'Llanowar Elves', 'elf')
      expect(game.cast('Betrayal at the Vault', { targetGroups: [{ cardId: 'wurm' }, { cardIds: ['g1'] }] }).ok).toBe(false)
      expect(game.cast('Betrayal at the Vault', { targetGroups: [{ cardId: 'wurm' }, { cardIds: ['g1', 'wurm'] }] }).ok).toBe(false)
      expect(game.cast('Betrayal at the Vault', { targetGroups: [{ cardId: 'g1' }, { cardIds: ['b1', 'elf'] }] }).ok).toBe(false)
      const result = game.cast('Betrayal at the Vault', { targetGroups: [{ cardId: 'wurm' }, { cardIds: ['g1', 'elf'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(6)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('g1')
      expect(game.zone(1, 'graveyardCards')).toContain('elf')
      expect(game.find('b1')).toBeTruthy()
    })
    it('the other target still takes the damage when one became illegal (608.2b)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(2, 'Hill Giant', 'g1')
      game.put(2, 'Grizzly Bears', 'b1')
      expect(game.cast('Betrayal at the Vault', { targetGroups: [{ cardId: 'wurm' }, { cardIds: ['g1', 'b1'] }] }).ok).toBe(true)
      game.kill('g1')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('b1')
    })
  })
})

describe("b5d-paired-and-counted", () => {
  const NAMES = ['Reasonable Doubt', 'Epic Fight', 'Soul-Shackled Zombie', 'Protector of the Wastes', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm',
    'Shock', 'Sol Ring', 'Pacifism', 'Forest', 'Opt']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const suspected = (game: any, id: string) => (game.state.continuousEffects ?? []).some((effect: any) => effect.designation === 'suspected' && effect.targetCardId === id)
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B5D Reasonable Doubt', () => {
    const opposingSpell = (game: any) => {
      game.mana()
      const spell = game.put(2, 'Opt', 'div', 'handCards')
      const cast = game.castRaw(2, 'Opt', spell.id, {})
      expect(cast.ok, cast.error).toBe(true)
      return game.state.stack.at(-1).id
    }
    it('counters target spell unless its controller pays {2} and suspects up to one target creature', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      const stackId = opposingSpell(game)
      game.mana()
      const result = game.castRaw(1, 'Reasonable Doubt', 'doubt', { stackObjectId: stackId, secondTargetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(2)
      for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('div')
      expect(suspected(game, 'bears')).toBe(true)
    })
    it('suspects nothing when no creature is chosen; the spell stays when its controller pays', () => {
      const game = familyTable(cards) as any
      const stackId = opposingSpell(game)
      game.mana()
      const result = game.castRaw(1, 'Reasonable Doubt', 'doubt', { stackObjectId: stackId })
      expect(result.ok, result.error).toBe(true)
      game.mana()
      game.drain(['pay'])
      expect(game.zone(2, 'graveyardCards')).toContain('div')
      expect(game.zone(2, 'handCards').length).toBeGreaterThanOrEqual(2)
    })
    it('still suspects the creature when the spell left the stack (608.2b); refuses a creature as the spell target', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.castRaw(1, 'Reasonable Doubt', 'doubt0', { secondTargetCardId: 'bears' }).ok).toBe(false)
      const stackId = opposingSpell(game)
      game.mana()
      expect(game.castRaw(1, 'Reasonable Doubt', 'doubt', { stackObjectId: stackId, secondTargetCardId: 'bears' }).ok).toBe(true)
      const doubt = game.state.stack.pop()
      game.state.stack.pop()
      game.state.stack.push(doubt)
      game.drain()
      expect(suspected(game, 'bears')).toBe(true)
    })
  })

  describe('B5D Epic Fight', () => {
    it('both modes: doubles a creature, then your creature fights an opposing one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const result = game.cast('Epic Fight', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'bears' }, 1: { targetCardId: 'bears', secondTargetCardId: 'giant' } } })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.view(game.find('bears')).power).toBe(4)
      expect(game.find('bears').damageMarked).toBe(3)
    })
    it('one mode alone; refuses a fight with your own creature as the second', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'mine')
      expect(game.cast('Epic Fight', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'bears', secondTargetCardId: 'mine' } } }).ok).toBe(false)
      expect(game.cast('Epic Fight', {}, { modeIndexes: [] }).ok).toBe(false)
      game.run('Epic Fight', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'mine' } } })
      expect(game.view(game.find('mine')).power).toBe(6)
      expect(game.view(game.find('mine')).toughness).toBe(6)
    })
  })

  describe('B5D Soul-Shackled Zombie', () => {
    it('exiles two cards from one graveyard; a creature card among them drains each opponent for 2', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'gy1', 'graveyardCards')
      game.put(2, 'Shock', 'gy2', 'graveyardCards')
      const life = [game.seats[0].lifeTotal, game.seats[1].lifeTotal]
      game.run('Soul-Shackled Zombie', {}, {}, [['gy1', 'gy2']])
      expect(spent(game)).toBe(4)
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['gy1', 'gy2']))
      expect(game.seats[1].lifeTotal).toBe(life[1] - 2)
      expect(game.seats[0].lifeTotal).toBe(life[0] + 2)
    })
    it('no creature card exiled: no life change', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Shock', 'gy2', 'graveyardCards')
      game.put(2, 'Forest', 'gy3', 'graveyardCards')
      const life = game.seats[1].lifeTotal
      game.run('Soul-Shackled Zombie', {}, {}, [['gy2', 'gy3']])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['gy2', 'gy3']))
      expect(game.seats[1].lifeTotal).toBe(life)
    })
  })

  describe('B5D Protector of the Wastes', () => {
    it('on entering exiles up to two artifacts and/or enchantments controlled by different players', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'theirRing')
      game.put(2, 'Pacifism', 'theirPacifism')
      game.put(1, 'Sol Ring', 'myRing')
      game.run('Protector of the Wastes', {}, {}, [['theirRing', 'myRing']])
      expect(spent(game)).toBe(6)
      expect(game.zone(2, 'exileCards')).toContain('theirRing')
      expect(game.zone(1, 'exileCards')).toContain('myRing')
      expect(game.find('theirPacifism')).toBeTruthy()
    })
    it('refuses two targets of one controller; becoming monstrous triggers it again ({4}{W})', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Protector of the Wastes', 'protector')
      game.put(2, 'Sol Ring', 'r1')
      game.put(2, 'Pacifism', 'p1')
      game.mana()
      const before = spent(game)
      const activated = game.activate('protector')
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect((resolvePendingKeywordChoice as any)(game.seats, game.state, 1, { cardIds: ['r1', 'p1'], values: ['r1', 'p1'] }).ok).toBe(false)
      game.drain([['r1']])
      expect(spent(game) - before).toBe(5)
      expect(game.view(game.find('protector')).power).toBe(8)
      expect(game.zone(2, 'exileCards')).toContain('r1')
      expect(game.find('p1')).toBeTruthy()
    })
  })
})

describe("b5e-groups-and-modes", () => {
  const NAMES = ['Loamcrafter Faun', 'Behold the Sinister Six!', 'Relive the Past', 'Sway of Illusion', 'Reign of Chaos', 'Compel Brutality',
    "Nissa's Judgment", 'Cannibalize', 'Incriminate', 'Terrific Team-Up', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Forest', 'Mountain', 'Plains',
    'Island', 'Sol Ring', 'Pacifism', 'Seal of Fire', 'Shock', 'Savannah Lions', 'Merfolk Looter', 'Liliana Vess', 'Llanowar Elves', 'Phyrexian Walker']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B5E Loamcrafter Faun', () => {
    it('discarding two lands returns up to two nonland permanent cards', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'l1', 'handCards')
      game.put(1, 'Mountain', 'l2', 'handCards')
      for (const [name, id] of [['Grizzly Bears', 'g1'], ['Sol Ring', 'g2'], ['Hill Giant', 'g3'], ['Forest', 'g4']]) game.put(1, name, id, 'graveyardCards')
      game.run('Loamcrafter Faun', {}, {}, [['l1', 'l2'], ['g1', 'g2']])
      expect(spent(game)).toBe(3)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['l1', 'l2', 'g3', 'g4']))
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
    })
    it('discarding one land allows one card; discarding none returns nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'l1', 'handCards')
      for (const [name, id] of [['Grizzly Bears', 'g1'], ['Sol Ring', 'g2']]) game.put(1, name, id, 'graveyardCards')
      game.run('Loamcrafter Faun', {}, {}, [['l1'], ['g1']])
      expect(game.zone(1, 'handCards')).toContain('g1')
      expect(game.zone(1, 'graveyardCards')).toContain('g2')
      const other = familyTable(cards) as any
      other.put(1, 'Forest', 'l1', 'handCards')
      other.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      other.run('Loamcrafter Faun', {}, {}, [[]])
      expect(other.zone(1, 'handCards')).toContain('l1')
      expect(other.zone(1, 'graveyardCards')).toEqual(['g1'])
    })
  })

  describe('B5E Behold the Sinister Six!', () => {
    it('returns creature cards with different names; refuses two with the same name', () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Grizzly Bears', 'b1'], ['Grizzly Bears', 'b2'], ['Hill Giant', 'h1'], ['Craw Wurm', 'w1'], ['Sol Ring', 'r1']]) game.put(1, name, id, 'graveyardCards')
      expect(game.cast('Behold the Sinister Six!', { targetCardIds: ['b1', 'b2'] }).ok).toBe(false)
      expect(game.cast('Behold the Sinister Six!', { targetCardIds: ['r1'] }).ok).toBe(false)
      game.run('Behold the Sinister Six!', { targetCardIds: ['b1', 'h1', 'w1'] })
      expect(spent(game)).toBe(7)
      for (const id of ['b1', 'h1', 'w1']) expect(game.find(id)).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['b2', 'r1']))
    })
  })

  describe('B5E Relive the Past', () => {
    it('returns an artifact, a land and a non-Aura enchantment as 5/5 Elemental creatures', () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Sol Ring', 'art'], ['Forest', 'land'], ['Seal of Fire', 'ench'], ['Pacifism', 'aura']]) game.put(1, name, id, 'graveyardCards')
      expect(game.cast('Relive the Past', { targetCardId: 'art', secondTargetCardId: 'land', thirdTargetCardId: 'aura' }).ok).toBe(false)
      game.run('Relive the Past', { targetCardId: 'art', secondTargetCardId: 'land', thirdTargetCardId: 'ench' })
      expect(spent(game)).toBe(7)
      for (const id of ['art', 'land', 'ench']) {
        const view = game.view(game.find(id))
        expect(view.power).toBe(5)
        expect(view.toughness).toBe(5)
        expect(view.typeLine ?? view.type_line).toMatch(/Creature/)
        expect(view.typeLine ?? view.type_line).toMatch(/Elemental/)
      }
      expect(game.zone(1, 'graveyardCards')).toContain('aura')
    })
    it('up to one of each: only a land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'land', 'graveyardCards')
      game.run('Relive the Past', { secondTargetCardId: 'land' })
      expect(game.view(game.find('land')).power).toBe(5)
    })
  })

  describe('B5E Sway of Illusion', () => {
    it('any number of target creatures become one chosen color until end of turn; draw a card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(2, 'Savannah Lions', 'l1')
      game.put(1, 'Forest', 'top', 'mainDeck')
      const hand = game.zone(1, 'handCards').length
      game.run('Sway of Illusion', { targetCardIds: ['b1', 'l1'] }, {}, ['blue'])
      expect(spent(game)).toBe(2)
      expect(game.view(game.find('b1')).colors).toEqual(['U'])
      expect(game.view(game.find('l1')).colors).toEqual(['U'])
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      game.step('endStep', 1)
      expect(game.view(game.find('b1')).colors).toEqual(['G'])
    })
  })

  describe('B5E Reign of Chaos', () => {
    it('destroys target Plains and target white creature; the other still goes when one is gone (608.2b)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Plains', 'plains')
      game.put(2, 'Savannah Lions', 'lions')
      game.put(2, 'Island', 'island')
      game.put(2, 'Merfolk Looter', 'looter')
      expect(game.cast('Reign of Chaos', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'island', secondTargetCardId: 'lions' } } }).ok).toBe(false)
      expect(game.cast('Reign of Chaos', { targetCardId: 'plains', secondTargetCardId: 'looter' }, { modeIndexes: [0] }).ok).toBe(false)
      game.run('Reign of Chaos', { targetCardId: 'plains', secondTargetCardId: 'lions' }, { modeIndexes: [0] })
      expect(spent(game)).toBe(4)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['plains', 'lions']))
      const result = game.cast('Reign of Chaos', { targetCardId: 'island', secondTargetCardId: 'looter' }, { modeIndexes: [1] })
      expect(result.ok, result.error).toBe(true)
      game.kill('looter')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('island')
    })
  })

  describe('B5E Compel Brutality', () => {
    it('your creature deals damage equal to its power to an opposing creature or planeswalker', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'mine')
      expect(game.cast('Compel Brutality', { targetCardId: 'wurm', secondTargetCardId: 'mine' }, { modeIndexes: [0] }).ok).toBe(false)
      game.run('Compel Brutality', { targetCardId: 'wurm', secondTargetCardId: 'giant' }, { modeIndexes: [0] })
      expect(spent(game)).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.find('wurm').damageMarked ?? 0).toBe(0)
    })
    it('your planeswalker deals damage equal to its loyalty', () => {
      const game = familyTable(cards) as any
      const walker = game.put(1, 'Liliana Vess', 'lili')
      walker.counters = { ...(walker.counters ?? {}), loyalty: 5 }
      walker.loyalty = 5
      game.put(2, 'Craw Wurm', 'wurm')
      expect(game.cast('Compel Brutality', { targetCardId: 'wurm', secondTargetCardId: 'lili' }, { modeIndexes: [1] }).ok).toBe(false)
      game.put(2, 'Hill Giant', 'giant')
      game.run('Compel Brutality', { targetCardId: 'lili', secondTargetCardId: 'giant' }, { modeIndexes: [1] })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      const low = familyTable(cards) as any
      const small = low.put(1, 'Liliana Vess', 'lili')
      small.counters = { ...(small.counters ?? {}), loyalty: 2 }
      small.loyalty = 2
      low.put(2, 'Hill Giant', 'giant')
      low.run('Compel Brutality', { targetCardId: 'lili', secondTargetCardId: 'giant' }, { modeIndexes: [1] })
      expect(low.find('giant').damageMarked).toBe(2)
    })
  })

  describe("B5E Nissa's Judgment", () => {
    it('support 2, then each creature you control with a +1/+1 counter deals damage equal to its power to the target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Llanowar Elves', 'e1')
      game.put(1, 'Savannah Lions', 'plain')
      game.put(2, 'Craw Wurm', 'wurm')
      expect(game.cast("Nissa's Judgment", { targetGroups: [{ cardIds: ['b1'] }, { cardId: 'plain' }] }).ok).toBe(false)
      game.run("Nissa's Judgment", { targetGroups: [{ cardIds: ['b1', 'e1'] }, { cardId: 'wurm' }] })
      expect(spent(game)).toBe(5)
      expect(getCounterAmount(game.find('b1'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('plain'), '+1/+1')).toBe(0)
      expect(game.zone(2, 'graveyardCards')).toContain('wurm')
    })
    it('with no creature chosen it only supports', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(2, 'Craw Wurm', 'wurm')
      game.run("Nissa's Judgment", { targetGroups: [{ cardIds: ['b1'] }, null] })
      expect(getCounterAmount(game.find('b1'), '+1/+1')).toBe(1)
      expect(game.find('wurm').damageMarked ?? 0).toBe(0)
    })
  })

  describe('B5E Cannibalize and Incriminate', () => {
    it('Cannibalize exiles one of two creatures of one player and puts two counters on the other', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'h1')
      game.put(1, 'Savannah Lions', 'mine')
      expect(game.cast('Cannibalize', { targetGroups: [{ cardId: 'b1' }, { cardId: 'mine' }] }).ok).toBe(false)
      game.run('Cannibalize', { targetGroups: [{ cardId: 'b1' }, { cardId: 'h1' }] }, {}, [['h1']])
      expect(spent(game)).toBe(2)
      expect(game.zone(2, 'exileCards')).toContain('h1')
      expect(getCounterAmount(game.find('b1'), '+1/+1')).toBe(2)
    })
    it("Incriminate: that player sacrifices one of them of their choice", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'h1')
      game.put(1, 'Savannah Lions', 'mine')
      expect(game.cast('Incriminate', { targetGroups: [{ cardId: 'mine' }, { cardId: 'h1' }] }).ok).toBe(false)
      const result = game.cast('Incriminate', { targetGroups: [{ cardId: 'b1' }, { cardId: 'h1' }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(2)
      game.resolve()
      expect(game.choice().chooserSeatId).toBe(2)
      game.drain([['h1']])
      expect(game.zone(2, 'graveyardCards')).toContain('h1')
      expect(game.find('b1')).toBeTruthy()
    })
  })

  describe('B5E Terrific Team-Up', () => {
    it('two of your creatures get +1/+0 and each deal damage to an opposing creature; {2} less with a mana value 4 permanent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Llanowar Elves', 'e1')
      game.put(2, 'Craw Wurm', 'wurm')
      game.run('Terrific Team-Up', { targetGroups: [{ cardIds: ['b1', 'e1'] }, { cardId: 'wurm' }] })
      expect(spent(game)).toBe(4)
      expect(game.view(game.find('b1')).power).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('wurm')
      const cheap = familyTable(cards) as any
      cheap.put(1, 'Phyrexian Walker', 'zero')
      cheap.put(1, 'Grizzly Bears', 'giant')
      cheap.put(2, 'Savannah Lions', 'bears')
      expect(cheap.cast('Terrific Team-Up', { targetGroups: [{ cardIds: [] }, { cardId: 'bears' }] }).ok).toBe(false)
      cheap.run('Terrific Team-Up', { targetGroups: [{ cardIds: ['giant'] }, { cardId: 'bears' }] })
      expect(spent(cheap)).toBe(4)
      expect(cheap.zone(2, 'graveyardCards')).toContain('bears')
    })
    it('costs {2} less when you control a permanent with mana value 4 or greater', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Terrific Team-Up', { targetGroups: [{ cardIds: ['wurm'] }, { cardId: 'bears' }] })
      expect(spent(game)).toBe(2)
    })
  })
})

describe("b5f-activated-target-groups", () => {
  const NAMES = ['Leech Bonder', 'Djinn of Infinite Deceits', "Planeswalker's Scorn", 'Shapesharer', 'Denethor, Stone Seer', 'Grizzly Bears', 'Hill Giant',
    'Craw Wurm', 'Sol Ring', 'Forest', 'Isamaru, Hound of Konda', 'Llanowar Elves', 'Savannah Lions']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId = 1) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const activate = (game: any, cardId: string, groups: any, seatId = 1) => {
    game.mana()
    const before = pool(game, seatId)
    const result: any = (activateLandAbility as any)(game.seats, game.state, seatId, cardId, 0, ...Array(25).fill(undefined), groups)
    return { ...result, paid: before - pool(game, seatId) }
  }

  describe('B5F Leech Bonder', () => {
    it('enters with two -1/-1 counters; {U}, {Q}: moves a counter from one creature onto a second', () => {
      const game = familyTable(cards) as any
      game.run('Leech Bonder')
      const bonder = game.find('Leech Bonder-spell')
      expect(getCounterAmount(bonder, '-1/-1')).toBe(2)
      game.put(2, 'Hill Giant', 'giant')
      expect(activate(game, bonder.id, [{ cardId: bonder.id }, { cardId: 'giant' }]).ok).toBe(false)
      bonder.rotation = 90
      // 302.6: not in the turn it came under your control ({Q}, RV45S); on your next turn it can.
      expect(activate(game, bonder.id, [{ cardId: bonder.id }, { cardId: 'giant' }]).ok).toBe(false)
      game.state.turnNumber += 2
      game.state.cardsEnteredOrChangedControlThisTurn = []
      expect(activate(game, bonder.id, [{ cardId: bonder.id }, { cardId: bonder.id }]).ok).toBe(false)
      const result = activate(game, bonder.id, [{ cardId: bonder.id }, { cardId: 'giant' }])
      expect(result.ok, result.error).toBe(true)
      expect(result.paid).toBe(1)
      expect(bonder.rotation ?? 0).toBe(0)
      game.drain()
      expect(getCounterAmount(bonder, '-1/-1')).toBe(1)
      expect(getCounterAmount(game.find('giant'), '-1/-1')).toBe(1)
    })
  })

  describe('B5F Djinn of Infinite Deceits', () => {
    it('exchanges control of two nonlegendary creatures; not a legendary one, not during combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Djinn of Infinite Deceits', 'djinn')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.put(2, 'Isamaru, Hound of Konda', 'legend')
      expect(activate(game, 'djinn', [{ cardId: 'mine' }, { cardId: 'legend' }]).ok).toBe(false)
      game.state.step = 'declareAttackers'
      expect(activate(game, 'djinn', [{ cardId: 'mine' }, { cardId: 'theirs' }]).ok).toBe(false)
      game.state.step = 'main1'
      const result = activate(game, 'djinn', [{ cardId: 'mine' }, { cardId: 'theirs' }])
      expect(result.ok, result.error).toBe(true)
      expect(game.find('djinn').rotation).toBe(90)
      game.drain()
      expect(game.seatOf('mine')).toBe(2)
      expect(game.seatOf('theirs')).toBe(1)
    })
  })

  describe("B5F Planeswalker's Scorn", () => {
    it('target opponent reveals a random card; target creature gets -X/-X for its mana value', () => {
      const game = familyTable(cards) as any
      game.put(1, "Planeswalker's Scorn", 'scorn')
      game.seats[1].handCards = []
      game.put(2, 'Grizzly Bears', 'revealedCard', 'handCards')
      game.put(2, 'Craw Wurm', 'wurm')
      expect(activate(game, 'scorn', [{ seatId: 1 }, { cardId: 'wurm' }]).ok).toBe(false)
      const result = activate(game, 'scorn', [{ seatId: 2 }, { cardId: 'wurm' }])
      expect(result.ok, result.error).toBe(true)
      expect(result.paid).toBe(4)
      game.drain()
      expect(game.view(game.find('wurm')).power).toBe(4)
      expect(game.view(game.find('wurm')).toughness).toBe(2)
      game.step('endStep', 1)
      expect(game.view(game.find('wurm')).power).toBe(6)
    })
    it('only as a sorcery', () => {
      const game = familyTable(cards) as any
      game.put(1, "Planeswalker's Scorn", 'scorn')
      game.put(2, 'Craw Wurm', 'wurm')
      game.state.step = 'declareAttackers'
      expect(activate(game, 'scorn', [{ seatId: 2 }, { cardId: 'wurm' }]).ok).toBe(false)
    })
  })

  describe('B5F Shapesharer', () => {
    it('target Shapeshifter becomes a copy of target creature until your next turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shapesharer', 'sharer')
      game.put(2, 'Craw Wurm', 'wurm')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(activate(game, 'sharer', [{ cardId: 'bears' }, { cardId: 'wurm' }]).ok).toBe(false)
      const result = activate(game, 'sharer', [{ cardId: 'sharer' }, { cardId: 'wurm' }])
      expect(result.ok, result.error).toBe(true)
      expect(result.paid).toBe(3)
      game.drain()
      expect(game.view(game.find('sharer')).name).toBe('Craw Wurm')
      game.step('endStep', 1)
      expect(game.view(game.find('sharer')).name).toBe('Craw Wurm')
    })
  })

  describe('B5F Denethor, Stone Seer', () => {
    it('{3}{R}, {T}, sacrifice: target player becomes the monarch and Denethor deals 3 damage to any target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Denethor, Stone Seer', 'denethor')
      game.put(2, 'Hill Giant', 'giant')
      const result = activate(game, 'denethor', [{ seatId: 1 }, { cardId: 'giant' }])
      expect(result.ok, result.error).toBe(true)
      expect(result.paid).toBe(4)
      expect(game.zone(1, 'graveyardCards')).toContain('denethor')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.state.monarchSeatId).toBe(1)
    })
    it('the any target may be a player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Denethor, Stone Seer', 'denethor')
      const life = game.seats[1].lifeTotal
      const result = activate(game, 'denethor', [{ seatId: 2 }, { seatId: 2 }])
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 3)
      expect(game.state.monarchSeatId).toBe(2)
    })
    it('scries 2 when it enters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'top1', 'mainDeck')
      game.put(1, 'Forest', 'top2', 'mainDeck')
      const result = game.cast('Denethor, Stone Seer')
      expect(result.ok, result.error).toBe(true)
      game.drain()
      game.trigger([{ type: 'permanent-entered', cardId: 'Denethor, Stone Seer-spell', seatId: 1, ownerSeatId: 1 }])
      expect(game.state.stack.length + (game.seats[0].pendingInspection ? 1 : 0)).toBeGreaterThan(0)
      game.drain()
    })
  })
})

describe("b5g-trigger-target-groups", () => {
  const NAMES = ['Loaming Shaman', 'Drakuseth, Maw of Flames', 'Filigree Vector', 'Capricious Efreet', "Kitsune, Dragon's Daughter",
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Forest', 'Shock', 'Llanowar Elves', 'Savannah Lions', 'Isamaru, Hound of Konda', 'Pacifism', 'Ornithopter']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const toChoice = (game: any) => {
    for (let guard = 0; guard < 20 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
  }
  // Answer the pending choices one at a time (a list for a counted choice), resolving the stack between them.
  const answer = (game: any, ...answers: any[]) => {
    for (const next of answers) {
      toChoice(game)
      const choice = game.state.pendingKeywordChoice
      expect(choice, `no choice for ${JSON.stringify(next)}`).toBeTruthy()
      if (Array.isArray(next)) game.answer(choice.chooserSeatId, { values: next, cardIds: next })
      else game.answer(choice.chooserSeatId, { value: next })
    }
  }
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B5G Loaming Shaman', () => {
    it("target player shuffles any number of target cards from their graveyard into their library", () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Grizzly Bears', 'g1'], ['Shock', 'g2'], ['Forest', 'g3']]) game.put(2, name, id, 'graveyardCards')
      game.put(1, 'Shock', 'mine', 'graveyardCards')
      const result = game.cast('Loaming Shaman')
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(3)
      answer(game, 'seat:2')
      toChoice(game)
      expect(game.offered()).not.toContain('mine')
      expect(game.offered()).toEqual(expect.arrayContaining(['g1', 'g2', 'g3']))
      answer(game, ['g1', 'g2'])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(['g3'])
      expect(game.zone(2, 'mainDeck')).toEqual(expect.arrayContaining(['g1', 'g2']))
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
    })
  })

  describe('B5G Drakuseth, Maw of Flames', () => {
    it('deals 4 damage to any target and 3 damage to each of up to two other targets', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Drakuseth, Maw of Flames', 'drake')
      ready(game, 'drake')
      game.put(2, 'Craw Wurm', 'wurm')
      game.put(2, 'Grizzly Bears', 'bears')
      const life = game.seats[1].lifeTotal
      game.attack('drake')
      answer(game, 'seat:2', 'wurm')
      expect(game.offered()).not.toContain('wurm')
      answer(game, 'bears')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 4)
      expect(game.find('wurm').damageMarked).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })
    it('up to two other targets: none chosen', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Drakuseth, Maw of Flames', 'drake')
      ready(game, 'drake')
      game.put(2, 'Craw Wurm', 'wurm')
      game.attack('drake')
      answer(game, 'wurm', 'decline')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('wurm')
    })
  })

  describe('B5G Filigree Vector', () => {
    it('puts a +1/+1 counter on each of any number of creatures and a charge counter on each of any number of artifacts', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'h1')
      game.put(1, 'Sol Ring', 'ring')
      const result = game.cast('Filigree Vector')
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(4)
      answer(game, ['b1', 'h1'], ['ring'])
      game.drain()
      expect(getCounterAmount(game.find('b1'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('h1'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('ring'), 'charge')).toBe(1)
    })
    it('{1}, {T}, sacrifice another artifact: proliferate', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Filigree Vector', 'vector')
      game.put(1, 'Sol Ring', 'ring')
      const bears = game.put(1, 'Grizzly Bears', 'b1')
      bears.counters = { '+1/+1': 1 }
      game.mana()
      const refused: any = (activateLandAbility as any)(game.seats, game.state, 1, 'vector', 0, ...Array(23).fill(undefined), [{ cardIds: ['vector'] }])
      expect(refused.ok).toBe(false)
      game.mana()
      const before = spent(game)
      const result: any = (activateLandAbility as any)(game.seats, game.state, 1, 'vector', 0, ...Array(23).fill(undefined), [{ cardIds: ['ring'] }])
      expect(result.ok, result.error).toBe(true)
      expect(spent(game) - before).toBe(1)
      expect(game.find('vector').rotation).toBe(90)
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      game.drain([['b1']])
      expect(getCounterAmount(game.find('b1'), '+1/+1')).toBe(2)
    })
  })

  describe('B5G Capricious Efreet', () => {
    it('destroys one of its targets at random at the beginning of your upkeep', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Capricious Efreet', 'efreet')
      game.put(1, 'Sol Ring', 'mine')
      game.put(2, 'Hill Giant', 't1')
      game.put(2, 'Pacifism', 't2')
      game.put(2, 'Forest', 'land')
      game.step('untap', 1)
      answer(game, 'mine')
      toChoice(game)
      expect(game.offered()).not.toContain('land')
      answer(game, ['t1', 't2'])
      game.drain()
      const gone = ['mine', 't1', 't2'].filter((id) => !game.find(id))
      expect(gone.length).toBe(1)
    })
    it('with only your own permanent chosen, that one is destroyed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Capricious Efreet', 'efreet')
      game.step('untap', 1)
      answer(game, 'efreet')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('efreet')
    })
  })

  describe("B5G Kitsune, Dragon's Daughter", () => {
    it('may exchange control of two other creatures controlled by different players', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(1, 'Llanowar Elves', 'mine2')
      game.put(2, 'Hill Giant', 'theirs')
      const result = game.cast("Kitsune, Dragon's Daughter")
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(6)
      answer(game, 'mine')
      toChoice(game)
      expect(game.offered()).not.toContain('mine2')
      expect(game.offered()).not.toContain("Kitsune, Dragon's Daughter-spell")
      answer(game, 'theirs')
      game.drain(['yes'])
      expect(game.seatOf('mine')).toBe(2)
      expect(game.seatOf('theirs')).toBe(1)
    })
    it('on combat damage to a player; may decline', () => {
      const game = familyTable(cards) as any
      game.put(1, "Kitsune, Dragon's Daughter", 'kitsune')
      ready(game, 'kitsune')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.attack('kitsune')
      game.dealCombatDamage()
      answer(game, 'mine', 'theirs')
      game.drain(['no'])
      expect(game.seatOf('mine')).toBe(1)
    })
  })
})

describe("b5h-modes-and-pairs", () => {
  const NAMES = ["Rivals' Duel", 'Clash of the Eikons', 'Pyrrhic Strike', "Kozilek's Command", 'Hullbreaker Horror', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm',
    'Sol Ring', 'Forest', 'Shock', 'Llanowar Elves', 'Savannah Lions', 'Pacifism', 'History of Benalia', 'Opt', 'Runeclaw Bear']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe("B5H Rivals' Duel", () => {
    it('two creatures that share no creature types fight; refuses two that share one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Runeclaw Bear', 'bear2')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast("Rivals' Duel", { targetGroups: [{ cardId: 'bear' }, { cardId: 'bear2' }] }).ok).toBe(false)
      expect(game.cast("Rivals' Duel", { targetGroups: [{ cardId: 'bear' }, { cardId: 'bear' }] }).ok).toBe(false)
      game.run("Rivals' Duel", { targetGroups: [{ cardId: 'bear' }, { cardId: 'giant' }] })
      expect(spent(game)).toBe(4)
      expect(game.zone(1, 'graveyardCards')).toContain('bear')
      expect(game.find('giant').damageMarked).toBe(2)
    })
  })

  describe('B5H Clash of the Eikons', () => {
    it('fights and moves lore counters on your Sagas (one or more modes)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(2, 'Grizzly Bears', 'bears')
      const saga = game.put(1, 'History of Benalia', 'saga')
      saga.loreCounters = 2
      game.run('Clash of the Eikons', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'wurm', secondTargetCardId: 'bears' }, 1: { targetCardId: 'saga' } } })
      expect(spent(game)).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(getCounterAmount(game.find('saga'), 'lore')).toBe(1)
      expect(game.tokens(1, 'Knight').length).toBe(0)
    })
    it('puts a lore counter (the chapter triggers); refuses an opponent\'s Saga and no mode', () => {
      const game = familyTable(cards) as any
      game.put(1, 'History of Benalia', 'saga').loreCounters = 1
      game.put(2, 'History of Benalia', 'theirs').loreCounters = 1
      expect(game.cast('Clash of the Eikons', {}, { modeIndexes: [2], modeTargets: { 2: { targetCardId: 'theirs' } } }).ok).toBe(false)
      expect(game.cast('Clash of the Eikons', {}, { modeIndexes: [] }).ok).toBe(false)
      game.run('Clash of the Eikons', {}, { modeIndexes: [2], modeTargets: { 2: { targetCardId: 'saga' } } })
      expect(getCounterAmount(game.find('saga'), 'lore')).toBe(2)
    })
  })

  describe('B5H Pyrrhic Strike', () => {
    it('without the blight: one mode only', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Pyrrhic Strike', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'ring' }, 1: { targetCardId: 'giant' } } }).ok).toBe(false)
      game.run('Pyrrhic Strike', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'ring' } } })
      expect(spent(game)).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      expect(game.find('giant')).toBeTruthy()
    })
    it('with blight 2 paid: both modes, and only both', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'mine')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'small')
      const paid = { costs: { optional: ['blight'], payments: [{ cardIds: ['mine'] }] } }
      expect(game.cast('Pyrrhic Strike', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'ring' } }, ...paid }).ok).toBe(false)
      expect(game.cast('Pyrrhic Strike', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'ring' }, 1: { targetCardId: 'small' } }, ...paid }).ok).toBe(false)
      game.run('Pyrrhic Strike', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'ring' }, 1: { targetCardId: 'giant' } }, ...paid })
      expect(getCounterAmount(game.find('mine'), '-1/-1')).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['ring', 'giant']))
    })
  })

  describe("B5H Kozilek's Command", () => {
    it('X = 2: target player creates two Spawn, and exile a creature with mana value 2 or less', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast("Kozilek's Command", {}, { xValue: 2, modeIndexes: [0, 2], modeTargets: { 0: { targetSeatId: 1 }, 2: { targetCardId: 'giant' } } }).ok).toBe(false)
      expect(game.cast("Kozilek's Command", {}, { xValue: 2, modeIndexes: [0], modeTargets: { 0: { targetSeatId: 1 } } }).ok).toBe(false)
      game.run("Kozilek's Command", {}, { xValue: 2, modeIndexes: [0, 2], modeTargets: { 0: { targetSeatId: 1 }, 2: { targetCardId: 'bears' } } })
      expect(spent(game)).toBe(4)
      expect(game.tokens(1, 'Eldrazi Spawn').length).toBe(2)
      expect(game.zone(2, 'exileCards')).toContain('bears')
    })
    it('X = 2: target player scries 2 and draws; exile up to two cards from graveyards', () => {
      const game = familyTable(cards) as any
      for (const id of ['d1', 'd2', 'd3']) game.put(2, 'Forest', id, 'mainDeck')
      for (const id of ['g1', 'g2', 'g3']) game.put(2, 'Shock', id, 'graveyardCards')
      const hand = game.zone(2, 'handCards').length
      expect(game.cast("Kozilek's Command", {}, { xValue: 2, modeIndexes: [1, 3], modeTargets: { 1: { targetSeatId: 2 }, 3: { targetCardIds: ['g1', 'g2', 'g3'] } } }).ok).toBe(false)
      game.run("Kozilek's Command", {}, { xValue: 2, modeIndexes: [1, 3], modeTargets: { 1: { targetSeatId: 2 }, 3: { targetCardIds: ['g1', 'g2'] } } })
      expect(game.zone(2, 'handCards').length).toBe(hand + 1)
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
      expect(game.zone(2, 'graveyardCards')).toEqual(['g3'])
    })
  })

  describe('B5H Hullbreaker Horror', () => {
    it("can't be countered; whenever you cast a spell, may return target nonland permanent", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hullbreaker Horror', 'horror')
      game.put(2, 'Hill Giant', 'giant')
      game.run('Opt', {}, {}, ['1', 'giant'])
      expect(game.zone(2, 'handCards')).toContain('giant')
    })
    it('may choose no mode', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hullbreaker Horror', 'horror')
      game.put(2, 'Hill Giant', 'giant')
      game.run('Opt', {}, {}, ['2'])
      expect(game.find('giant')).toBeTruthy()
    })
    it('returns a spell an opponent controls to its owner\'s hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hullbreaker Horror', 'horror')
      game.mana()
      const theirs = game.put(2, 'Shock', 'shock', 'handCards')
      expect(game.castRaw(2, 'Shock', theirs.id, { targetSeatId: 1 }).ok).toBe(true)
      const shockOnStack = game.state.stack.at(-1).id
      const result = game.cast('Opt')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain(['0', shockOnStack])
      expect(game.zone(2, 'handCards')).toContain('shock')
    })
  })
})

describe("b5i-mode-second-player", () => {
  const NAMES = ['Lorehold Command', 'Special Move', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Forest', 'Opt']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B5I Lorehold Command', () => {
    it('3 damage to a creature and target player gains 3 life; a Spirit token', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].lifeTotal = 30
      game.run('Lorehold Command', {}, { modeIndexes: [0, 2], modeTargets: { 2: { targetCardId: 'giant', secondTargetSeatId: 1 } } })
      expect(spent(game)).toBe(5)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[0].lifeTotal).toBe(33)
      expect(game.tokens(1, 'Spirit').length).toBe(1)
      expect(game.view(game.tokens(1, 'Spirit')[0]).power).toBe(3)
    })
    it('3 damage to a player and the same player may gain 3; the pump and the sacrifice-and-draw', () => {
      const game = familyTable(cards) as any
      const life = game.seats[1].lifeTotal
      game.run('Lorehold Command', {}, { modeIndexes: [2, 1], modeTargets: { 2: { targetSeatId: 2, secondTargetSeatId: 2 } } })
      expect(game.seats[1].lifeTotal).toBe(life)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sol Ring', 'ring')
      for (const id of ['d1', 'd2']) game.put(1, 'Forest', id, 'mainDeck')
      const hand = game.zone(1, 'handCards').length
      game.run('Lorehold Command', {}, { modeIndexes: [1, 3] }, [['ring']])
      expect(game.view(game.find('bears')).power).toBe(3)
      expect(game.view(game.find('bears')).keywords).toEqual(expect.arrayContaining(['Indestructible', 'Haste']))
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      expect(game.zone(1, 'handCards').length).toBe(hand + 2)
    })
    it('refuses a creature as the player target, and one mode', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Lorehold Command', {}, { modeIndexes: [0, 2], modeTargets: { 2: { targetCardId: 'giant', secondTargetCardId: 'giant' } } }).ok).toBe(false)
      expect(game.cast('Lorehold Command', {}, { modeIndexes: [0] }).ok).toBe(false)
    })
  })

  describe('B5I Special Move', () => {
    it('Foot Toss at a player then sacrifice; Jump Kick an artifact', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(2, 'Sol Ring', 'ring')
      const life = game.seats[1].lifeTotal
      game.run('Special Move', {}, { modeIndexes: [0, 2], modeTargets: { 0: { targetCardId: 'ring' }, 2: { targetCardId: 'wurm', secondTargetSeatId: 2 } } })
      expect(spent(game)).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(life - 6)
      expect(game.zone(1, 'graveyardCards')).toContain('wurm')
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
    })
    it('Foot Toss at a creature; the creature is still sacrificed when its target is gone (608.2b)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Sol Ring', 'ring')
      expect(game.cast('Special Move', {}, { modeIndexes: [0, 2], modeTargets: { 0: { targetCardId: 'ring' }, 2: { targetCardId: 'wurm', secondTargetCardId: 'wurm' } } }).ok).toBe(false)
      expect(game.cast('Special Move', {}, { modeIndexes: [0, 2], modeTargets: { 0: { targetCardId: 'ring' }, 2: { targetCardId: 'wurm', secondTargetCardId: 'giant' } } }).ok).toBe(true)
      game.kill('giant')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('wurm')
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
    })
    it('Dash Attack only on an attacking or blocking creature you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Sol Ring', 'ring')
      expect(game.cast('Special Move', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'ring' }, 1: { targetCardId: 'bears' } } }).ok).toBe(false)
      ready(game, 'bears')
      game.attack('bears')
      game.run('Special Move', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'ring' }, 1: { targetCardId: 'bears' } } })
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(2)
    })
  })
})

describe("b5j-modes-different-players", () => {
  const NAMES = ['Vindictive Lich', 'Balor', 'Shadrix Silverquill', 'Mikey & Mona, Mutant Sitters', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest', 'Shock']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)
  const toChoice = (game: any) => {
    for (let guard = 0; guard < 20 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
  }
  const answer = (game: any, ...answers: any[]) => {
    for (const next of answers) {
      toChoice(game)
      const choice = game.state.pendingKeywordChoice
      expect(choice, `no choice for ${JSON.stringify(next)}`).toBeTruthy()
      if (Array.isArray(next) || choice.decision?.type === 'chooseObjects') game.answer(choice.chooserSeatId, { values: [next].flat(), cardIds: [next].flat() })
      else game.answer(choice.chooserSeatId, { value: next })
    }
  }
  const labels = (game: any) => (game.choice()?.decision?.options ?? []).map((option: any) => option.name ?? option.label)

  describe('B5J Vindictive Lich', () => {
    it('dies: with one opponent only one mode can be chosen (each mode targets a different player)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vindictive Lich', 'lich')
      game.put(2, 'Grizzly Bears', 'bears')
      const life = game.seats[1].lifeTotal
      game.kill('lich')
      toChoice(game)
      expect(labels(game)).toEqual(['Target opponent sacrifices a creature of their choice.', 'Target opponent discards two cards.', 'Target opponent loses 5 life.'])
      answer(game, '2', '2')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 5)
      expect(game.find('bears')).toBeTruthy()
    })
    it('the sacrifice mode: the opponent sacrifices a creature of their choice', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vindictive Lich', 'lich')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.kill('lich')
      answer(game, '0', '2')
      toChoice(game)
      expect(game.choice().chooserSeatId).toBe(2)
      game.drain([['giant']])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.find('bears')).toBeTruthy()
    })
  })

  describe('B5J Balor', () => {
    it('attacks: target opponent draws three and discards three at random', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Balor', 'balor')
      ready(game, 'balor')
      game.seats[1].handCards = []
      for (const id of ['d1', 'd2', 'd3']) game.put(2, 'Forest', id, 'mainDeck')
      game.attack('balor')
      answer(game, '0', '2')
      game.drain()
      expect(game.zone(2, 'handCards').length).toBe(0)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['d1', 'd2', 'd3']))
    })
    it('dies: damage equal to the cards in their hand; the artifact mode sacrifices a nontoken artifact', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Balor', 'balor')
      game.seats[1].handCards = []
      for (const id of ['h1', 'h2']) game.put(2, 'Forest', id, 'handCards')
      const life = game.seats[1].lifeTotal
      game.kill('balor')
      answer(game, '2', '2')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 2)
      const other = familyTable(cards) as any
      other.put(1, 'Balor', 'balor')
      other.put(2, 'Sol Ring', 'ring')
      other.kill('balor')
      answer(other, '1', '2')
      other.drain()
      expect(other.zone(2, 'graveyardCards')).toContain('ring')
    })
  })

  describe('B5J Shadrix Silverquill', () => {
    it('may choose two modes, each targeting a different player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shadrix Silverquill', 'shadrix')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Forest', 'top', 'mainDeck')
      const life = game.seats[0].lifeTotal
      game.runTo('beginningOfCombat')
      toChoice(game)
      expect(labels(game).length).toBe(4)
      expect(labels(game)).toContain('Choose no mode')
      // Inkling + draw: the token for the opponent, the card and the life loss for you.
      answer(game, '0', 'seat:2')
      toChoice(game)
      expect(game.offered()).not.toContain('seat:2')
      answer(game, 'seat:1')
      game.drain()
      expect(game.tokens(2, 'Inkling').length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(life - 1)
      expect(game.zone(1, 'handCards')).toContain('top')
    })
    it('the counters mode: the target player puts a +1/+1 counter on each creature they control; or no mode', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shadrix Silverquill', 'shadrix')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'b2')
      game.runTo('beginningOfCombat')
      answer(game, '2', 'seat:1', 'seat:2')
      game.drain()
      expect(getCounterAmount(game.find('b1'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('b2'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('shadrix'), '+1/+1')).toBe(0)
      const none = familyTable(cards) as any
      none.put(1, 'Shadrix Silverquill', 'shadrix')
      none.runTo('beginningOfCombat')
      answer(none, '3')
      none.drain()
      expect(none.tokens(1, 'Inkling').length + none.tokens(2, 'Inkling').length).toBe(0)
    })
  })

  describe('B5J Mikey & Mona, Mutant Sitters', () => {
    it('one or both: you put two counters on your creature, the opponent returns a card from their graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Forest', 'land', 'graveyardCards')
      game.put(2, 'Shock', 'shock', 'graveyardCards')
      const result = game.cast('Mikey & Mona, Mutant Sitters')
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(3)
      toChoice(game)
      expect(labels(game).length).toBe(3)
      answer(game, '2', 'seat:1', 'seat:2', ['mine'])
      game.drain()
      expect(getCounterAmount(game.find('mine'), '+1/+1')).toBe(2)
      expect(game.zone(2, 'handCards')).toContain('land')
      expect(game.zone(2, 'graveyardCards')).toContain('shock')
    })
    it('one mode alone', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'theirs')
      game.cast('Mikey & Mona, Mutant Sitters')
      answer(game, '0', '2')
      game.drain()
      expect(getCounterAmount(game.find('theirs'), '+1/+1')).toBe(2)
    })
  })
})

describe("b5k-groups-and-pairs", () => {
  const NAMES = ["Katara's Reversal", 'Spinning Wheel Kick', "Tidus, Yuna's Guardian", 'Rysorian Badger', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm',
    'Sol Ring', 'Forest', 'Shock', 'Opt', 'Llanowar Elves', 'Savannah Lions', 'Liliana Vess']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)
  const toChoice = (game: any) => {
    for (let guard = 0; guard < 20 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
  }
  const answer = (game: any, ...answers: any[]) => {
    for (const next of answers) {
      toChoice(game)
      const choice = game.state.pendingKeywordChoice
      expect(choice, `no choice for ${JSON.stringify(next)}`).toBeTruthy()
      if (Array.isArray(next) || choice.decision?.type === 'chooseObjects') game.answer(choice.chooserSeatId, { values: [next].flat(), cardIds: [next].flat() })
      else game.answer(choice.chooserSeatId, { value: next })
    }
  }

  describe("B5K Katara's Reversal", () => {
    it('counters two spells and untaps two permanents', () => {
      const game = familyTable(cards) as any
      game.mana()
      const shock = game.put(2, 'Shock', 's1', 'handCards')
      expect(game.castRaw(2, 'Shock', shock.id, { targetSeatId: 1 }).ok).toBe(true)
      const opt = game.put(2, 'Opt', 'o1', 'handCards')
      expect(game.castRaw(2, 'Opt', opt.id, {}).ok).toBe(true)
      const ids = game.state.stack.map((item: any) => item.id)
      game.put(1, 'Sol Ring', 'ring').rotation = 90
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      game.put(1, 'Forest', 'land').rotation = 90
      const life = game.seats[0].lifeTotal
      expect(game.cast("Katara's Reversal", { targetGroups: [{ stackObjectIds: ids }, { cardIds: ['land'] }] }).ok).toBe(false)
      const result = game.cast("Katara's Reversal", { targetGroups: [{ stackObjectIds: ids }, { cardIds: ['ring', 'bears'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(4)
      game.drain()
      expect(game.state.stack.length).toBe(0)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['s1', 'o1']))
      expect(game.seats[0].lifeTotal).toBe(life)
      expect(game.find('ring').rotation ?? 0).toBe(0)
      expect(game.find('bears').rotation ?? 0).toBe(0)
      expect(game.find('land').rotation).toBe(90)
    })
    it('refuses five spells', () => {
      const game = familyTable(cards) as any
      expect(game.cast("Katara's Reversal", { targetGroups: [{ stackObjectIds: ['a', 'b', 'c', 'd', 'e'] }, { cardIds: [] }] }).ok).toBe(false)
    })
  })

  describe('B5K Spinning Wheel Kick', () => {
    it('X = 2: your creature deals damage equal to its power to each of two targets ({X}{X}{G}{G})', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Savannah Lions', 'l1')
      game.put(2, 'Craw Wurm', 'wurm')
      expect(game.cast('Spinning Wheel Kick', { targetGroups: [{ cardId: 'giant' }, { cardIds: ['b1'] }] }, { xValue: 2 }).ok).toBe(false)
      expect(game.cast('Spinning Wheel Kick', { targetGroups: [{ cardId: 'b1' }, { cardIds: ['l1', 'wurm'] }] }, { xValue: 2 }).ok).toBe(false)
      game.run('Spinning Wheel Kick', { targetGroups: [{ cardId: 'giant' }, { cardIds: ['b1', 'wurm'] }] }, { xValue: 2 })
      expect(spent(game)).toBe(6)
      expect(game.zone(2, 'graveyardCards')).toContain('b1')
      expect(game.find('wurm').damageMarked).toBe(3)
      expect(game.find('l1')).toBeTruthy()
    })
  })

  describe("B5K Tidus, Yuna's Guardian", () => {
    it('may move a counter between two of your creatures at the beginning of combat', () => {
      const game = familyTable(cards) as any
      game.put(1, "Tidus, Yuna's Guardian", 'tidus')
      game.put(1, 'Grizzly Bears', 'from').counters = { '+1/+1': 2 }
      game.put(1, 'Llanowar Elves', 'to')
      game.put(2, 'Hill Giant', 'theirs')
      game.runTo('beginningOfCombat')
      toChoice(game)
      expect(game.offered()).not.toContain('theirs')
      answer(game, 'from', 'to')
      game.drain(['yes'])
      expect(getCounterAmount(game.find('from'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('to'), '+1/+1')).toBe(1)
    })
    it('Cheer: draws and proliferates once each turn when creatures with counters deal combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, "Tidus, Yuna's Guardian", 'tidus')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.counters = { '+1/+1': 1 }
      ready(game, 'bears')
      for (const id of ['d1', 'd2']) game.put(1, 'Forest', id, 'mainDeck')
      const hand = game.zone(1, 'handCards').length
      game.attack('bears')
      game.dealCombatDamage()
      game.drain(['yes', ['bears']])
      expect(game.zone(1, 'handCards').length).toBe(hand + 1)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(2)
    })
  })

  describe('B5K Rysorian Badger', () => {
    it("unblocked: may exile up to two creature cards from defending player's graveyard, gain 1 life each, and deal no combat damage", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rysorian Badger', 'badger')
      ready(game, 'badger')
      for (const [name, id] of [['Grizzly Bears', 'g1'], ['Hill Giant', 'g2'], ['Shock', 'g3']]) game.put(2, name, id, 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      const life = [game.seats[0].lifeTotal, game.seats[1].lifeTotal]
      game.attack('badger')
      game.pass(1); game.pass(2)
      toChoice(game)
      expect(game.offered()).not.toContain('mine')
      expect(game.offered()).not.toContain('g3')
      answer(game, ['g1', 'g2'])
      game.drain(['yes'])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
      expect(game.seats[0].lifeTotal).toBe(life[0] + 2)
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life[1])
    })
  })

  describe('B5K Rysorian Badger declined', () => {
    it('declining: nothing exiled and the Badger deals its combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rysorian Badger', 'badger')
      ready(game, 'badger')
      game.put(2, 'Grizzly Bears', 'g1', 'graveyardCards')
      const life = game.seats[1].lifeTotal
      game.attack('badger')
      game.pass(1); game.pass(2)
      answer(game, ['g1'])
      game.drain(['no'])
      game.dealCombatDamage()
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('g1')
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
  })
})

describe("b5l-quandrix-command", () => {
  const NAMES = ['Quandrix Command', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest', 'Shock', 'Liliana Vess']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B5L Quandrix Command', () => {
    it('counters on a creature, and target player shuffles up to three cards from their graveyard into their library', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      for (const id of ['g1', 'g2', 'g3', 'g4']) game.put(2, 'Shock', id, 'graveyardCards')
      game.put(1, 'Shock', 'mine', 'graveyardCards')
      const deck = game.zone(2, 'mainDeck').length
      expect(game.cast('Quandrix Command', {}, { modeIndexes: [2, 3], modeTargets: { 2: { targetCardId: 'bears' }, 3: { targetGroups: [{ seatId: 2 }, { cardIds: ['mine'] }] } } }).ok).toBe(false)
      expect(game.cast('Quandrix Command', {}, { modeIndexes: [2, 3], modeTargets: { 2: { targetCardId: 'bears' }, 3: { targetGroups: [{ seatId: 2 }, { cardIds: ['g1', 'g2', 'g3', 'g4'] }] } } }).ok).toBe(false)
      game.run('Quandrix Command', {}, { modeIndexes: [2, 3], modeTargets: { 2: { targetCardId: 'bears' }, 3: { targetGroups: [{ seatId: 2 }, { cardIds: ['g1', 'g2', 'g3'] }] } } })
      expect(spent(game)).toBe(3)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toEqual(['g4'])
      expect(game.zone(2, 'mainDeck').length).toBe(deck + 3)
    })
    it('returns a planeswalker and counters an artifact spell', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Liliana Vess', 'lili')
      game.mana()
      const ring = game.put(1, 'Sol Ring', 'ring', 'handCards')
      expect(game.castRaw(1, 'Sol Ring', ring.id, {}).ok).toBe(true)
      const stackId = game.state.stack.at(-1).id
      game.run('Quandrix Command', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'lili' }, 1: { stackObjectId: stackId } } })
      expect(game.zone(2, 'handCards')).toContain('lili')
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
    })
  })
})

describe("b5m-rise-from-the-wreck", () => {
  const NAMES = ['Rise from the Wreck', 'Grizzly Bears', 'Hill Giant', 'Ornery Tumblewagg', 'Voyager Glidecar', 'Sol Ring', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B5M Rise from the Wreck', () => {
    it('returns a creature card, a Mount card, a Vehicle card and a creature card with no abilities', () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Hill Giant', 'creature'], ['Ornery Tumblewagg', 'mount'], ['Voyager Glidecar', 'vehicle'], ['Grizzly Bears', 'vanilla'], ['Llanowar Elves', 'elves'], ['Sol Ring', 'ring']]) {
        game.put(1, name, id, 'graveyardCards')
      }
      expect(game.cast('Rise from the Wreck', { targetGroups: [null, { cardId: 'ring' }, null, null] }).ok).toBe(false)
      expect(game.cast('Rise from the Wreck', { targetGroups: [null, null, null, { cardId: 'elves' }] }).ok).toBe(false)
      game.run('Rise from the Wreck', { targetGroups: [{ cardId: 'creature' }, { cardId: 'mount' }, { cardId: 'vehicle' }, { cardId: 'vanilla' }] })
      expect(spent(game)).toBe(3)
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['creature', 'mount', 'vehicle', 'vanilla']))
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['elves', 'ring']))
    })
    it('up to one of each: only a Vehicle; the others still return when one left (608.2b)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Voyager Glidecar', 'vehicle', 'graveyardCards')
      game.put(1, 'Hill Giant', 'creature', 'graveyardCards')
      game.run('Rise from the Wreck', { targetGroups: [null, null, { cardId: 'vehicle' }, null] })
      expect(game.zone(1, 'handCards')).toContain('vehicle')
      expect(game.zone(1, 'graveyardCards')).toContain('creature')
    })
  })
})

describe("b5n-domineering-will", () => {
  const NAMES = ['Domineering Will', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B5N Domineering Will', () => {
    it('target player gains control of up to three nonattacking creatures until end of turn, untapped, blocking if able', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1').rotation = 90
      game.put(1, 'Hill Giant', 'h1')
      game.put(2, 'Craw Wurm', 'w1')
      game.put(2, 'Llanowar Elves', 'e1')
      expect(game.cast('Domineering Will', { targetGroups: [{ seatId: 2 }, { cardIds: ['b1', 'h1', 'w1', 'e1'] }] }).ok).toBe(false)
      game.run('Domineering Will', { targetGroups: [{ seatId: 2 }, { cardIds: ['b1', 'h1'] }] })
      expect(spent(game)).toBe(4)
      expect(game.seatOf('b1')).toBe(2)
      expect(game.seatOf('h1')).toBe(2)
      expect(game.find('b1').rotation ?? 0).toBe(0)
      expect(game.find('b1').mustBlockTurnNumber ?? game.find('b1').mustBlock).toBeTruthy()
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.seatOf('b1')).toBe(1)
      expect(game.seatOf('h1')).toBe(1)
    })
    it('refuses an attacking creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'b1')
      game.find('b1').enteredTurnNumber = -1
      game.attack('b1')
      expect(game.cast('Domineering Will', { targetGroups: [{ seatId: 2 }, { cardIds: ['b1'] }] }).ok).toBe(false)
    })
  })
})

describe("b6b-library-search-rules", () => {
  // B6B: "<players> can't search libraries [this turn]" (Shadow of Doubt, Stranglehold).
  const NAMES = ['Shadow of Doubt', 'Stranglehold', 'Mana Severance', 'Fblthp, Knows the Way', 'Island', 'Forest', 'Plains', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    for (const seat of [1, 2]) { game.seats[seat - 1].mainDeck = []; for (let i = 0; i < 4; i++) game.put(seat, 'Forest', `f${seat}-${i}`, 'mainDeck') }
    return game
  }
  const searches = (game: any, seatId: number) => {
    game.state.activeSeatId = seatId
    game.state.step = 'precombatMain'
    const cast = game.cast('Mana Severance', {}, {}, seatId)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    const searching = Boolean(game.seats[seatId - 1].pendingLandcycling)
    game.seats[seatId - 1].pendingLandcycling = null
    return searching
  }

  describe('B6B Shadow of Doubt', () => {
    it('stops every player from searching libraries this turn and draws a card; the turn after, searches work again', () => {
      const game = table()
      const cast = game.cast('Shadow of Doubt', {}, { hybridManaPayments: ['blue', 'black'] }, 1)
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      expect(searches(game, 1)).toBe(false)
      expect(searches(game, 2)).toBe(false)
      advance(game, 'cleanup', 1)
      expect(searches(game, 2)).toBe(true)
    })
    it('pays its hybrid cost with blue or black and is refused without either', () => {
      const game = table()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 }
      const black = game.castRaw(1, 'Shadow of Doubt', 'doubt-b', {}, { hybridManaPayments: ['black', 'black'] })
      expect(black.ok, black.error).toBe(true)
      expect(game.seats[0].manaCounters.black).toBe(0)
      const poor = table()
      poor.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 0 }
      expect(poor.castRaw(1, 'Shadow of Doubt', 'doubt-r', {}, { hybridManaPayments: ['red', 'red'] }).ok).toBe(false)
    })
  })

  describe('B6B Stranglehold', () => {
    it('stops only your opponents from searching libraries', () => {
      const game = table()
      game.put(1, 'Stranglehold', 'hold')
      expect(searches(game, 2)).toBe(false)
      expect(searches(game, 1)).toBe(true)
    })
    it('an opponent\'s extra turn is skipped, yours is not', () => {
      const game = table()
      game.put(1, 'Stranglehold', 'hold')
      game.state.extraTurnSeatIds = [2]
      advance(game, 'cleanup', 2)
      expect(game.state.activeSeatId).toBe(1)
      const mine = table()
      mine.put(1, 'Stranglehold', 'hold')
      mine.state.extraTurnSeatIds = [1]
      advance(mine, 'cleanup', 1)
      expect(mine.state.activeSeatId).toBe(1)
    })
  })

  describe('B6B Fblthp, Knows the Way', () => {
    const library = (game: any) => {
      game.seats[0].mainDeck = ['Forest', 'Forest', 'Island', 'Grizzly Bears', 'Plains'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
    }
    it('pays {X}{G}{G} and searches for up to X basic land cards with different names; its power is its domain count', () => {
      const game = table()
      library(game)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 2 }
      const cast = game.castRaw(1, 'Fblthp, Knows the Way', 'fblthp', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
      game.resolve()
      game.trigger([])
      for (let guard = 0; guard < 5 && game.state.stack.length && !game.seats[0].pendingLandcycling; guard += 1) game.resolve()
      const pending = game.seats[0].pendingLandcycling
      expect(pending).toBeTruthy()
      expect([...pending.candidateCardIds].sort()).toEqual(['lib-0', 'lib-1', 'lib-2', 'lib-4'])
      expect(resolveLandcycling(game.seats[0], 'lib-0', () => 0, false, game.state, game.seats).ok).toBe(true)
      // The other Forest has the same name.
      expect([...game.seats[0].pendingLandcycling.candidateCardIds].sort()).toEqual(['lib-2', 'lib-4'])
      expect(resolveLandcycling(game.seats[0], 'lib-2', () => 0, false, game.state, game.seats).ok).toBe(true)
      expect(game.seats[0].pendingLandcycling ?? null).toBe(null)
      expect(game.zone(1, 'handCards').sort()).toEqual(['lib-0', 'lib-2'])
      // Domain: no lands, then a Forest and an Island (and a second Forest).
      const fblthp = game.find('fblthp')
      expect(game.view(fblthp).power).toBe(0)
      game.put(1, 'Forest', 'land-1'); game.put(1, 'Forest', 'land-2'); game.put(1, 'Island', 'land-3')
      expect(game.view(fblthp).power).toBe(2)
      expect(game.view(fblthp).toughness).toBe(2)
    })
    it('with X = 0 it finds nothing', () => {
      const game = table()
      library(game)
      const cast = game.castRaw(1, 'Fblthp, Knows the Way', 'fblthp', {}, { xValue: 0 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual([])
      expect(game.seats[0].mainDeck).toHaveLength(5)
    })
  })
})
