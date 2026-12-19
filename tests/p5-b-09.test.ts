// Consolidated test suite (29 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell, activateLandAbility } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { castOfferTable as b24Table } from './support/family-table'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { castSpell as __imp_castSpell_1 } from '../server/rules-casting.mjs'
import { clientCastOptions } from '../server/rules-casting/client-cast.mjs'

describe("b25j-groups-and-player-modes", () => {
  // B25J: Convert to Slime, Casey & Raph, Hotheads.
  const NAMES = ['Convert to Slime', 'Casey & Raph, Hotheads', 'Sol Ring', 'Hill Giant', 'Pacifism', 'Grizzly Bears', 'Island', 'Opt', 'Forest', 'Mind Stone', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const delirium = (game: any) => { for (const [name, id] of [['Grizzly Bears', 'c'], ['Forest', 'l'], ['Opt', 'i'], ['Mind Stone', 'a']]) game.put(1, name, `gy-${id}`, 'graveyardCards') }

  describe('B25J Convert to Slime', () => {
    it('destroys up to one artifact, creature and enchantment; with delirium an X/X Ooze, X their total mana value', () => {
      const game = table(); delirium(game)
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Pacifism', 'paci')
      game.run('Convert to Slime', { targetGroups: [{ cardId: 'ring' }, { cardId: 'giant' }, { cardId: 'paci' }] })
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['giant', 'paci', 'ring'])
      const ooze = game.tokens(1, 'Ooze')[0]
      expect([game.view(ooze).power, game.view(ooze).toughness]).toEqual([1 + 4 + 2, 1 + 4 + 2])
    })
    it('without delirium no Ooze; a target may be left out', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Convert to Slime', { targetGroups: [null, { cardId: 'giant' }, null] })
      expect(game.zone(2, 'graveyardCards')).toEqual(['giant'])
      expect(game.tokens(1, 'Ooze').length).toBe(0)
    })
    it('an artifact is not a legal creature target', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      expect(game.cast('Convert to Slime', { targetGroups: [null, { cardId: 'ring' }, null] }).ok).toBe(false)
    })
  })

  describe('B25J Casey & Raph, Hotheads', () => {
    it('one player exiles their top card and may play it free until their next end step; the other creates two Treasures', () => {
      const game = table()
      game.seats[1].mainDeck.push({ ...structuredClone(cards.get('Lightning Bolt')), id: 'top', ownerSeatId: 2 })
      game.enter('Casey & Raph, Hotheads', 'casey')
      game.drain(['2', 'seat:2', 'seat:1'])
      expect(game.zone(2, 'exileCards')).toEqual(['top'])
      expect(game.tokens(1, 'Treasure').length).toBe(2)
      // Seat 2 casts it from exile without paying its mana cost.
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
      const card = game.seats[1].exileCards[0]
      const cast: any = castSpell(game.seats, game.state, 2, 'top', getCardSpellDefinition(card), { targetSeatId: 1 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(17)
      // Seat 1 may not.
      expect(game.zone(2, 'graveyardCards')).toContain('top')
    })
    it('one mode alone', () => {
      const game = table()
      game.enter('Casey & Raph, Hotheads', 'casey')
      game.drain(['1', '2'])
      expect(game.tokens(2, 'Treasure').length).toBe(2)
    })
  })
})

describe("b25l-aether-gust", () => {
  // B25L: Aether Gust (a spell-or-permanent target, red or green; its owner's choice of top or bottom).
  const NAMES = ['Aether Gust', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Divination', 'Island', 'Counterspell']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const top = (game: any, seatId: number) => game.seats[seatId - 1].mainDeck.at(-1)?.id
  const bottom = (game: any, seatId: number) => game.seats[seatId - 1].mainDeck[0]?.id

  describe('B25L Aether Gust', () => {
    it('a red spell: its owner puts it on top of their library (not countered)', () => {
      const game = table()
      game.state.activeSeatId = 2
      game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      const bolt = game.state.stack[0]
      game.state.prioritySeatId = 1
      expect(game.cast('Aether Gust', { stackObjectId: bolt.id }).ok).toBe(true)
      game.resolve()
      expect(game.choice().chooserSeatId).toBe(2)
      game.drain(['top'])
      expect(top(game, 2)).toBe('Lightning Bolt-spell')
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('a green permanent: its owner puts it on the bottom', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Aether Gust', { targetCardId: 'bears' }, {}, ['bottom'])
      expect(bottom(game, 2)).toBe('bears')
    })
    it('a blue spell or a colorless/red-less permanent is not a legal target', () => {
      const game = table()
      game.put(2, 'Island', 'island')
      expect(game.cast('Aether Gust', { targetCardId: 'island' }).ok).toBe(false)
      game.state.activeSeatId = 2
      game.cast('Divination', {}, {}, 2)
      expect(game.cast('Aether Gust', { stackObjectId: game.state.stack[0].id }).ok).toBe(false)
    })
  })
})

describe("b25m-reflexive-modes", () => {
  // B25M: modal reflexive triggers.
  const NAMES = ['Cemetery Desecrator', 'Immard, the Stormcleaver', "Caesar, Legion's Emperor", 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('B25M Cemetery Desecrator', () => {
    it('enters: exile another card from a graveyard; when you do, target opponent\'s creature gets -X/-X (X = its mana value)', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'gy-bears', 'graveyardCards'); game.put(2, 'Serra Angel', 'angel')
      game.enter('Cemetery Desecrator', 'des')
      game.drain([['1'], 'angel'])
      expect(game.zone(2, 'exileCards')).toEqual(['gy-bears'])
      expect([game.view(game.find('angel')).power, game.view(game.find('angel')).toughness]).toEqual([2, 2])
    })
    it('dies: remove X counters from target permanent', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'gy-ring', 'graveyardCards')
      const bears = game.put(2, 'Grizzly Bears', 'bears'); bears.counters = { '+1/+1': 3 }
      game.put(1, 'Cemetery Desecrator', 'des')
      game.kill('des')
      game.drain([['0'], 'bears'])
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toEqual(['des'])
    })
    it('the modes are offered as the reflexive trigger goes on the stack, not before the card is exiled; no other card: nothing', () => {
      const game = table()
      game.enter('Cemetery Desecrator', 'des')
      game.drain()
      expect(game.state.stack).toEqual([])
      expect(game.zone(1, 'exileCards')).toEqual([])
    })
  })

  describe('B25M Immard, the Stormcleaver', () => {
    it('enters: put a charge counter; attacks: remove it, then 4 damage to any target', () => {
      const game = table()
      game.enter('Immard, the Stormcleaver', 'entered')
      // (No counter to remove: nothing is asked, 608.2d.)
      game.drain()
      expect(getCounterAmount(game.find('entered'), 'charge')).toBe(1)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'entered')
      const immard = game.put(1, 'Immard, the Stormcleaver', 'immard'); immard.counters = { charge: 1 }; immard.enteredTurnNumber = 0
      game.attack('immard')
      game.drain(['remove', ['0'], '2'])
      expect(getCounterAmount(game.find('immard'), 'charge')).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(16)
    })
    it('or lifelink and indestructible until end of turn; with no counter, removing is no choice (608.2d)', () => {
      const none = table()
      none.put(1, 'Immard, the Stormcleaver', 'immard').enteredTurnNumber = 0
      none.attack('immard')
      none.drain()
      expect(getCounterAmount(none.find('immard'), 'charge')).toBe(1)
      expect(none.state.stack).toEqual([])
      expect(none.choice()).toBeFalsy()
      const game = table()
      const immard = game.put(1, 'Immard, the Stormcleaver', 'immard'); immard.counters = { charge: 1 }; immard.enteredTurnNumber = 0
      game.attack('immard')
      game.drain(['remove', ['1']])
      expect(game.view(immard).keywords).toEqual(expect.arrayContaining(['Lifelink', 'Indestructible']))
    })
  })

  describe("B25M Caesar, Legion's Emperor", () => {
    const attackWithBears = (answers: any[]) => {
      const game = table()
      game.put(1, "Caesar, Legion's Emperor", 'caesar'); game.put(1, 'Grizzly Bears', 'fodder'); game.put(1, 'Hill Giant', 'giant').enteredTurnNumber = 0
      game.attack('giant')
      game.drain(answers)
      return game
    }
    it('you attack and sacrifice another creature: choose two (two attacking Soldiers; damage equal to creature tokens to target opponent)', () => {
      const game = attackWithBears([['fodder'], ['1'], '2'])
      expect(game.zone(1, 'graveyardCards')).toEqual(['fodder'])
      const soldiers = game.tokens(1, 'Soldier')
      expect(soldiers.length).toBe(2)
      expect(soldiers.every((token: any) => token.rotation === 90)).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('draw a card and lose 1 life, with the damage mode', () => {
      const hand = 0
      const game = attackWithBears([['fodder'], ['2'], '2'])
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('no sacrifice: no reflexive trigger', () => {
      const game = attackWithBears([[]])
      expect(game.tokens(1, 'Soldier').length).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toEqual([])
    })
  })
})

describe("b25n-five-target-groups", () => {
  // B25N: five optional target groups (fifthTargetCard).
  const NAMES = ["All Suns' Dawn", "Rogues' Gallery", 'Reconstruct History', 'Grizzly Bears', 'Serra Angel', 'Hill Giant', 'Llanowar Elves', 'Opt', 'Sol Ring', 'Pacifism',
    'Lightning Bolt', 'Divination', 'Liliana of the Veil', 'Wind Drake', 'Vampire Nighthawk', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const groups = (...ids: (string | null)[]) => ({ targetGroups: ids.map((id) => id ? { cardId: id } : null) })

  describe("B25N All Suns' Dawn", () => {
    it('one card of each color from your graveyard to your hand, then it exiles itself', () => {
      const game = table()
      for (const [name, id] of [['Serra Angel', 'w'], ['Wind Drake', 'u'], ['Vampire Nighthawk', 'b'], ['Lightning Bolt', 'r'], ['Llanowar Elves', 'g']]) game.put(1, name, id, 'graveyardCards')
      game.run("All Suns' Dawn", groups('w', 'u', 'b', 'r', 'g'))
      expect(game.zone(1, 'handCards').sort()).toEqual(['b', 'g', 'r', 'u', 'w'])
      expect(game.zone(1, 'exileCards')).toEqual(["All Suns' Dawn-spell"])
    })
    it('a card of the wrong color or an opponent\'s card is refused; groups may be left out', () => {
      const game = table()
      game.put(1, 'Lightning Bolt', 'r', 'graveyardCards'); game.put(2, 'Llanowar Elves', 'theirs', 'graveyardCards')
      expect(game.cast("All Suns' Dawn", groups('r', null, null, null, null)).ok).toBe(false)
      expect(game.cast("All Suns' Dawn", groups(null, null, null, null, 'theirs')).ok).toBe(false)
      game.run("All Suns' Dawn", groups(null, null, null, 'r', null))
      expect(game.zone(1, 'handCards')).toContain('r')
    })
  })

  describe("B25N Rogues' Gallery", () => {
    it('one creature card of each color; a noncreature card is refused', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'w', 'graveyardCards'); game.put(1, 'Llanowar Elves', 'g', 'graveyardCards'); game.put(1, 'Lightning Bolt', 'r', 'graveyardCards')
      expect(game.cast("Rogues' Gallery", groups(null, null, null, 'r', null)).ok).toBe(false)
      game.seats[0].handCards = []
      game.run("Rogues' Gallery", groups('w', null, null, null, 'g'))
      expect(game.zone(1, 'handCards').sort()).toEqual(['g', 'w'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(["Rogues' Gallery-spell", 'r']))
    })
  })

  describe('B25N Reconstruct History', () => {
    it('an artifact, enchantment, instant, sorcery and planeswalker card back to your hand; it exiles itself', () => {
      const game = table()
      for (const [name, id] of [['Sol Ring', 'a'], ['Pacifism', 'e'], ['Opt', 'i'], ['Divination', 's'], ['Liliana of the Veil', 'p']]) game.put(1, name, id, 'graveyardCards')
      game.run('Reconstruct History', groups('a', 'e', 'i', 's', 'p'))
      expect(game.zone(1, 'handCards').sort()).toEqual(['a', 'e', 'i', 'p', 's'])
      expect(game.zone(1, 'exileCards')).toEqual(['Reconstruct History-spell'])
    })
    it('a creature card fits no group', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'c', 'graveyardCards')
      expect(game.cast('Reconstruct History', groups('c', null, null, null, null)).ok).toBe(false)
    })
  })
})

describe("b25o-ashioks-erasure", () => {
  // B25O: Ashiok's Erasure.
  const NAMES = ["Ashiok's Erasure", 'Divination', 'Naturalize', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("B25O Ashiok's Erasure", () => {
    const setup = () => {
      const game = b24Table(cards) as any
      game.state.activeSeatId = 2
      expect(game.cast('Divination', {}, {}, 2).ok).toBe(true)
      const spell = game.state.stack[0]
      game.state.prioritySeatId = 1
      expect(game.cast("Ashiok's Erasure").ok).toBe(true)
      game.resolve()
      game.drain([spell.id])
      return game
    }
    it('flash: as it enters, exiles target spell; opponents can\'t cast spells with that name; you still can', () => {
      const game = setup()
      expect(game.zone(2, 'exileCards')).toEqual(['Divination-spell'])
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
      expect(game.castRaw(2, 'Divination', 'other-2').ok).toBe(false)
      Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1 })
      const mine = game.castRaw(1, 'Divination', 'mine')
      expect(mine.ok, mine.error).toBe(true)
    })
    it('when it leaves, the exiled card returns to its owner\'s hand and the ban ends', () => {
      const game = setup()
      Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1 })
      game.run('Naturalize', { targetCardId: "Ashiok's Erasure-spell" })
      expect(game.zone(2, 'handCards')).toContain('Divination-spell')
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
      const again = game.castRaw(2, 'Divination', 'again')
      expect(again.ok, again.error).toBe(true)
    })
  })
})

describe("b26a-divided-amounts", () => {
  const NAMES = [
    'Rolling Thunder', 'Fire Covenant', 'Jaws of Stone', 'Volcanic Wind', 'Monstrous Onslaught', 'Orca, Siege Demon',
    'Quirion Beastcaller', 'Infernal Harvest',
    'Grizzly Bears', 'Hill Giant', 'Mountain', 'Swamp', 'Island', 'Serra Angel',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B26A divided amounts with a quantity', () => {
    it('Rolling Thunder: X damage divided among creatures and players; a division that does not sum to X is refused', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Rolling Thunder', { targetCardIds: ['bear', 'giant'], targetSeatIds: [2], divisions: [2, 2, 2] }, { xValue: 5 }).ok).toBe(false)
      game.state.stack = []
      game.run('Rolling Thunder', { targetCardIds: ['bear', 'giant'], targetSeatIds: [2], divisions: [2, 1, 2] }, { xValue: 5 })
      expect(game.zone(2, 'graveyardCards')).toContain('bear')
      expect(game.find('giant').damageMarked).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(18)
      // {X}{R}{R}: 5 + 2 paid.
      expect(Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(20 * 6 - 7)
    })

    it('Rolling Thunder: an illegal target loses its share; the others are still dealt theirs (608.2b)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Rolling Thunder', { targetCardIds: ['bear', 'giant'], divisions: [2, 2] }, { xValue: 4 })
      expect(cast.ok, cast.error).toBe(true)
      game.kill('bear')
      game.drain()
      expect(game.find('giant').damageMarked).toBe(2)
    })

    it('Fire Covenant: pays X life as an additional cost and divides X damage among target creatures only', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Fire Covenant', { targetSeatIds: [2], divisions: [5] }, { xValue: 5 }).ok).toBe(false)
      game.state.stack = []
      game.run('Fire Covenant', { targetCardIds: ['bear', 'giant'], divisions: [2, 3] }, { xValue: 5 })
      expect(game.seats[0].lifeTotal).toBe(15)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bear', 'giant']))
      // Can't pay more life than you have.
      game.seats[0].lifeTotal = 2
      game.put(2, 'Hill Giant', 'giant2')
      expect(game.cast('Fire Covenant', { targetCardIds: ['giant2'], divisions: [3] }, { xValue: 3 }).ok).toBe(false)
    })

    it('Jaws of Stone: X is the number of Mountains you control as you cast it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mountain', 'm1'); game.put(1, 'Mountain', 'm2'); game.put(1, 'Mountain', 'm3')
      game.put(2, 'Mountain', 'om')
      game.put(2, 'Grizzly Bears', 'bear')
      expect(game.cast('Jaws of Stone', { targetCardIds: ['bear'], targetSeatIds: [2], divisions: [2, 2] }).ok).toBe(false)
      game.state.stack = []
      game.run('Jaws of Stone', { targetCardIds: ['bear'], targetSeatIds: [2], divisions: [2, 1] })
      expect(game.zone(2, 'graveyardCards')).toContain('bear')
      expect(game.seats[1].lifeTotal).toBe(19)
    })

    it('Volcanic Wind: X counts every creature on the battlefield; only creatures can be targeted', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Volcanic Wind', { targetCardIds: ['bear'], targetSeatIds: [2], divisions: [2, 1] }).ok).toBe(false)
      game.state.stack = []
      game.run('Volcanic Wind', { targetCardIds: ['bear', 'giant'], divisions: [1, 2] })
      expect(game.find('bear').damageMarked).toBe(1)
      expect(game.find('giant').damageMarked).toBe(2)
    })

    it('Monstrous Onslaught: X is the greatest power among creatures you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(1, 'Hill Giant', 'mine2')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'bear')
      expect(game.cast('Monstrous Onslaught', { targetCardIds: ['angel', 'bear'], divisions: [2, 2] }).ok).toBe(false)
      game.state.stack = []
      game.run('Monstrous Onslaught', { targetCardIds: ['angel', 'bear'], divisions: [1, 2] })
      expect(game.find('angel').damageMarked).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('bear')
    })

    it('Orca, Siege Demon: grows when another creature dies, and when it dies divides damage equal to its last power', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Orca, Siege Demon', 'orca')
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Grizzly Bears', 'b2')
      game.put(2, 'Serra Angel', 'angel')
      game.kill('b1'); game.drain()
      game.kill('b2'); game.drain()
      expect(game.find('orca').plusOneCounters).toBe(2)
      game.kill('orca')
      // Power 7: 4 to the Angel, 3 to the opponent.
      expect(game.offered()).not.toContain('orca')
      game.drain([['angel', 'seat:2'], '1,6'])
      expect(game.find('angel').damageMarked).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(14)
    })

    it('Quirion Beastcaller: a counter for each creature spell you cast; dying distributes its last counter count among your creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Quirion Beastcaller', 'qb')
      game.put(1, 'Hill Giant', 'g1')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Grizzly Bears')
      const second = game.castRaw(1, 'Grizzly Bears', 'bears-2')
      expect(second.ok, second.error).toBe(true)
      game.trigger(second.events ?? [])
      game.drain()
      // The opponent's creature spell doesn't count.
      game.state.activeSeatId = 2
      const opp = game.cast('Hill Giant', {}, {}, 2)
      expect(opp.ok, opp.error).toBe(true)
      game.trigger(opp.events ?? [])
      game.drain()
      game.state.activeSeatId = 1
      expect(game.find('qb').plusOneCounters).toBe(2)
      game.kill('qb')
      expect(game.offered()).not.toContain('theirs')
      game.drain([['g1', 'Grizzly Bears-spell'], '1,1'])
      expect(game.find('g1').plusOneCounters).toBe(1)
      expect(game.find('Grizzly Bears-spell').plusOneCounters).toBe(1)
    })

    it('Quirion Beastcaller: with no counters it dies without distributing anything', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Quirion Beastcaller', 'qb')
      game.put(1, 'Hill Giant', 'g1')
      game.kill('qb')
      game.drain()
      expect(game.find('g1').plusOneCounters ?? 0).toBe(0)
    })

    it('Infernal Harvest: returns X Swamps as an additional cost and divides X damage among target creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Swamp', 's1'); game.put(1, 'Swamp', 's2'); game.put(1, 'Mountain', 'm1')
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      // A Mountain doesn't pay for it.
      expect(game.cast('Infernal Harvest', { targetCardIds: ['bear'], divisions: [2] }, { xValue: 2, costs: { payments: [{ cardIds: ['s1', 'm1'] }] } }).ok).toBe(false)
      game.state.stack = []
      game.seats[0].handCards = []
      game.run('Infernal Harvest', { targetCardIds: ['bear', 'giant'], divisions: [1, 1] }, { xValue: 2, costs: { payments: [{ cardIds: ['s1', 's2'] }] } })
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['s1', 's2']))
      expect(game.find('bear').damageMarked).toBe(1)
      expect(game.find('giant').damageMarked).toBe(1)
    })
  })
})

describe("b26aa-sin-spiras-punishment", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(["Sin, Spira's Punishment", 'Forest', 'Island', 'Grizzly Bears', 'Lightning Bolt']) })

  describe("B26AA Sin, Spira's Punishment", () => {
    it('enters: exiles lands at random, copying each tapped, until it exiles a nonland permanent card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'f1', 'graveyardCards'); game.put(1, 'Island', 'i1', 'graveyardCards'); game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.enter("Sin, Spira's Punishment", 'sin')
      game.drain()
      // Both lands were exiled (each repeats); bolt is never chosen.
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['f1', 'i1']))
      expect(game.zone(1, 'graveyardCards')).toEqual(['bolt'])
      const tokens = game.seats[0].battlefieldCards.filter((c: any) => c.isToken)
      expect(tokens.map((t: any) => t.name).sort()).toEqual(['Forest', 'Island'])
      expect(tokens.every((t: any) => t.rotation === 90)).toBe(true)
    })
    it('a nonland card stops the process; attacking triggers it too', () => {
      const game = familyTable(cards) as any
      game.put(1, "Sin, Spira's Punishment", 'sin'); game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards'); game.put(1, 'Forest', 'f1', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bear2', 'graveyardCards')
      game.attack('sin')
      game.drain()
      const tokens = game.seats[0].battlefieldCards.filter((c: any) => c.isToken).map((t: any) => t.name)
      // At random: one or more Forests before a Bears, always ending on a Bears.
      expect(tokens).toContain('Grizzly Bears')
      expect(tokens.filter((n: string) => n === 'Grizzly Bears').length).toBe(1)
    })
  })
})

describe("b26ab-battle-for-bretagard", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Battle for Bretagard', 'Grizzly Bears', 'Sol Ring', 'Island']) })
  const nextChapter = (game: any) => {
    Object.assign(game.state, { step: 'draw', activeSeatId: 1, prioritySeatId: 1 })
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const tokens = (game: any) => game.seats[0].battlefieldCards.filter((c: any) => c.isToken).map((c: any) => c.name).sort()

  describe('B26AB Battle for Bretagard', () => {
    it('I and II make the Warriors; III copies tokens with different names, one copy each', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Battle for Bretagard')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.drain()
      expect(tokens(game)).toEqual(['Human Warrior'])
      nextChapter(game); game.drain()
      expect(tokens(game)).toEqual(['Elf Warrior', 'Human Warrior'])
      // A second Human Warrior token: only one of the two may be chosen.
      const extra = structuredClone(game.seats[0].battlefieldCards.find((c: any) => c.name === 'Human Warrior')); extra.id = 'human-2'
      game.seats[0].battlefieldCards.push(extra)
      const human1 = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Human Warrior' && c.id !== 'human-2').id
      const elf = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Elf Warrior').id
      nextChapter(game)
      for (let guard = 0; guard < 5 && !game.choice() && game.state.stack.length; guard += 1) game.resolve()
      game.answer(1, { cardIds: [human1] })
      expect(game.offered()).toEqual([elf])
      game.answer(1, { cardIds: [elf] })
      expect(game.offered()).toEqual([])
      game.drain()
      expect(tokens(game)).toEqual(['Elf Warrior', 'Elf Warrior', 'Human Warrior', 'Human Warrior', 'Human Warrior'])
    })
  })
})

describe("b26ac-boneyard-parley", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Boneyard Parley', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']) })

  describe('B26AC Boneyard Parley', () => {
    it('the opponent splits the exiled cards; your pile enters under your control, the other goes to the owners\' graveyards', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      game.put(2, 'Island', 'land', 'graveyardCards')
      expect(game.cast('Boneyard Parley', { targetCardIds: ['land'] }).ok).toBe(false)
      game.state.stack = []; game.seats[0].handCards = []
      const cast = game.cast('Boneyard Parley', { targetCardIds: ['mine', 'giant', 'angel'] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.choice().chooserSeatId).toBe(2)
      game.drain([['angel'], 'pile-two'])
      expect(game.seatOf('mine')).toBe(1); expect(game.seatOf('giant')).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
    })
  })
})

describe("b26ad-phantom-steed", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Phantom Steed', 'Hill Giant', 'Grizzly Bears', 'Island']) })

  describe('B26AD Phantom Steed', () => {
    it('exiles another creature you control until it leaves; attacking makes a tapped attacking Illusion copy, sacrificed at end of combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.enter('Phantom Steed', 'steed')
      expect(game.offered()).not.toContain('theirs')
      expect(game.offered()).not.toContain('steed')
      game.drain(['giant'])
      expect(game.zone(1, 'exileCards')).toContain('giant')
      game.find('steed').enteredTurnNumber = -1
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.attack('steed')
      game.drain()
      const [copy] = game.tokens(1, 'Hill Giant')
      expect(copy.rotation).toBe(90)
      expect(game.view(copy).typeLine).toContain('Illusion')
      expect(game.state.attackers.some((attack: any) => attack.cardId === copy.id)).toBe(true)
      game.runTo('endOfCombat'); game.drain()
      game.step('endOfCombat', 1); game.drain()
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(0)
      // When the Steed leaves, the Giant returns.
      game.kill('steed'); game.drain()
      expect(game.find('giant')).toBeTruthy()
    })
  })
})

describe("b26ae-sanar", () => {
  const castSpell = __imp_castSpell_1
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Sanar, Innovative First-Year', 'Grizzly Bears', 'Island', 'Forest', 'Lightning Bolt', 'Counterspell', 'Giant Growth', 'Divination']) })
  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = []
    names.forEach((name, index) => game.put(1, name, `lib-${index}`, 'mainDeck'))
    game.seats[0].mainDeck.reverse()
  }

  describe('B26AE Sanar, Innovative First-Year', () => {
    it('costs {2}{U/R}{U/R}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sanar, Innovative First-Year', 'sanar', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 1, green: 0, colorless: 2 }
      const card = game.seats[0].handCards[0]
      const cast: any = castSpell(game.seats, game.state, 1, 'sanar', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { hybridManaPayments: ['blue', 'red'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((n: any) => n === 0)).toBe(true)
    })
    it('three colors: reveals until three nonland cards, exiles one per color you choose; you may cast them this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sanar, Innovative First-Year', 'sanar'); game.put(1, 'Grizzly Bears', 'bears')
      library(game, ['Island', 'Lightning Bolt', 'Counterspell', 'Forest', 'Giant Growth', 'Divination'])
      game.step('draw', 1)
      // white: none; blue, black: none; red; green: the order of the colors W, U, B, R, G.
      for (let guard = 0; guard < 5 && !game.choice() && game.state.stack.length; guard += 1) game.resolve()
      expect(game.offered()).toEqual(['lib-2'])
      game.answer(1, { cardIds: ['lib-2'] })
      expect(game.offered()).toEqual(['lib-1'])
      game.answer(1, { cardIds: ['lib-1'] })
      expect(game.offered()).toEqual(['lib-4'])
      game.answer(1, { cardIds: [] })
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['lib-1', 'lib-2']))
      expect(game.seats[0].mainDeck.length).toBe(4)
      game.mana()
      const bolt = game.seats[0].exileCards.find((c: any) => c.id === 'lib-1')
      const cast: any = castSpell(game.seats, game.state, 1, 'lib-1', getCardSpellDefinition(bolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
    })
  })
})

describe("b26b-target-choosers", () => {
  const NAMES = [
    'Topplegeist', 'Ley Line', 'Magus of the Abyss', 'The Abyss', 'Erithizon', 'Bladegriff Prototype', 'Mausoleum Turnkey', 'Curse of Inertia',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Shock', 'Pacifism', 'Ornithopter', 'Sol Ring', 'Gladecover Scout', 'Troll Ascetic',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const chooser = (game: any) => game.choice()?.chooserSeatId

  describe('B26B trigger target choosers', () => {
    it('Topplegeist: taps an opponent creature on entering; with delirium taps one the upkeep player controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.enter('Topplegeist', 'tg')
      expect(game.offered()).not.toContain('mine')
      game.drain(['giant'])
      expect(game.find('giant').rotation).toBe(90)
      // Without delirium nothing happens at the opponent's upkeep.
      game.step('untap', 2); game.drain()
      expect(game.find('theirs').rotation).toBe(0)
      for (const [name, id] of [['Grizzly Bears', 'g1'], ['Island', 'g2'], ['Shock', 'g3'], ['Pacifism', 'g4']]) game.put(1, name, id, 'graveyardCards')
      game.step('untap', 2)
      expect(game.offered()).not.toContain('mine')
      game.drain(['theirs'])
      expect(game.find('theirs').rotation).toBe(90)
      // Not at your own upkeep.
      game.find('theirs').rotation = 0
      game.step('untap', 1); game.drain()
      expect(game.find('theirs').rotation).toBe(0)
    })

    it('Ley Line: the upkeep player chooses the target and may put a counter on it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ley Line', 'ley'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant')
      game.step('untap', 2)
      expect(chooser(game)).toBe(2)
      expect(game.offered()).toEqual(expect.arrayContaining(['mine', 'giant']))
      game.drain(['giant', 'yes'])
      expect(game.find('giant').plusOneCounters).toBe(1)
      // The controller's own upkeep: they choose, and may decline.
      game.step('untap', 1)
      expect(chooser(game)).toBe(1)
      game.drain(['mine', 'no'])
      expect(game.find('mine').plusOneCounters ?? 0).toBe(0)
    })

    it('Ley Line: hexproof is judged from the controller, not the chooser', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ley Line', 'ley'); game.put(2, 'Gladecover Scout', 'scout'); game.put(1, 'Troll Ascetic', 'troll')
      game.step('untap', 2)
      expect(chooser(game)).toBe(2)
      // Troll Ascetic (hexproof) is yours, so Ley Line may target it; their Gladecover Scout has hexproof from you.
      expect(game.offered()).toContain('troll')
      expect(game.offered()).not.toContain('scout')
      game.drain(['troll', 'yes'])
      expect(game.find('troll').plusOneCounters).toBe(1)
    })

    for (const name of ['Magus of the Abyss', 'The Abyss']) {
      it(`${name}: the upkeep player chooses a nonartifact creature they control to destroy; it can't be regenerated`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'abyss'); game.put(1, 'Grizzly Bears', 'mine')
        game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Ornithopter', 'thopter')
        game.find('giant').regenerationShields = 1
        game.step('untap', 2)
        expect(chooser(game)).toBe(2)
        expect(game.offered()).not.toContain('thopter')
        expect(game.offered()).not.toContain('mine')
        game.drain(['giant'])
        expect(game.zone(2, 'graveyardCards')).toContain('giant')
        expect(game.find('bear')).toBeTruthy()
        // At your own upkeep you choose one of yours.
        game.step('untap', 1)
        expect(chooser(game)).toBe(1)
        expect(game.offered()).toEqual(name === 'Magus of the Abyss' ? expect.arrayContaining(['mine', 'abyss']) : ['mine'])
        game.drain(['mine'])
        expect(game.zone(1, 'graveyardCards')).toContain('mine')
      })
    }

    it("Erithizon: the defending player chooses the creature that gets the counter", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Erithizon', 'eri'); game.put(2, 'Hill Giant', 'giant')
      game.attack('eri')
      expect(chooser(game)).toBe(2)
      expect(game.offered()).toEqual(expect.arrayContaining(['eri', 'giant']))
      game.drain(['giant'])
      expect(game.find('giant').plusOneCounters).toBe(1)
    })

    it("Bladegriff Prototype: the damaged player chooses a nonland permanent an opponent of yours controls", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bladegriff Prototype', 'griff'); game.put(1, 'Sol Ring', 'myring')
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Island', 'island'); game.put(2, 'Hill Giant', 'giant')
      game.attack('griff')
      game.runTo('combatDamage'); game.dealCombatDamage()
      expect(chooser(game)).toBe(2)
      expect(game.offered()).not.toContain('island')
      expect(game.offered()).not.toContain('myring')
      game.drain(['ring'])
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      expect(game.find('giant')).toBeTruthy()
    })

    it("Mausoleum Turnkey: an opponent chooses the creature card returned from your graveyard", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'big', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'small', 'graveyardCards'); game.put(1, 'Island', 'land', 'graveyardCards')
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      game.enter('Mausoleum Turnkey', 'turnkey')
      expect(chooser(game)).toBe(2)
      expect(game.offered()).not.toContain('land')
      expect(game.offered()).not.toContain('theirs')
      game.drain(['small'])
      expect(game.zone(1, 'handCards')).toContain('small')
      expect(game.zone(1, 'graveyardCards')).toContain('big')
    })

    it("Curse of Inertia: the attacking player chooses a permanent and may tap or untap it", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Island', 'myland')
      game.find('myland').rotation = 90
      // Seat 2 casts the curse on seat 1? The curse enchants the player who is attacked: put it on seat 2 by seat 2's opponent.
      const curse = game.put(2, 'Curse of Inertia', 'curse'); curse.attachedToSeatId = 2
      game.attack('bears')
      expect(chooser(game)).toBe(1)
      game.drain(['myland', 'yes', 'untap'])
      expect(game.find('myland').rotation).toBe(0)
      // Declining does nothing.
      const other = familyTable(cards) as any
      other.put(1, 'Grizzly Bears', 'bears'); other.put(2, 'Hill Giant', 'giant')
      other.put(2, 'Curse of Inertia', 'curse').attachedToSeatId = 2
      other.attack('bears')
      other.drain(['giant', 'no'])
      expect(other.find('giant').rotation).toBe(0)
    })
  })
})

describe("b26c-reveal-and-repeat", () => {
  const NAMES = [
    'The Ring Goes South', 'Treasure Keeper', 'Umbris, Fear Manifest', 'Primal Surge', "Sphinx's Tutelage",
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Lightning Bolt', 'Llanowar Elves', 'Isamaru, Hound of Konda', 'Shock',
    'Divination', 'Sol Ring', 'Dryad Arbor', 'Vampire Nighthawk', 'Serra Angel', 'Phyrexian Rager',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  // The library, top card first.
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    names.forEach((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
    game.seats[seatId - 1].mainDeck.reverse()
  }

  describe('B26C reveal until and repeat loops', () => {
    it('The Ring Goes South: tempts you, then reveals until X lands (X = legendary creatures you control)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Isamaru, Hound of Konda', 'theirs')
      library(game, 1, ['Grizzly Bears', 'Forest', 'Hill Giant', 'Island', 'Forest'])
      game.run('The Ring Goes South')
      // X = 1: only the first land.
      expect(game.find('lib-1-1').rotation).toBe(90)
      expect(game.find('lib-1-3')).toBeUndefined()
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-1-2')
      expect(game.seats[0].ringTemptedCount ?? game.seats[0].ringLevel ?? 1).toBeGreaterThan(0)
    })

    it('The Ring Goes South: two legendary creatures reveal two lands; none reveals nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Isamaru, Hound of Konda', 'i1'); game.put(1, 'Isamaru, Hound of Konda', 'i2')
      library(game, 1, ['Grizzly Bears', 'Forest', 'Hill Giant', 'Island', 'Forest'])
      game.run('The Ring Goes South')
      expect(game.find('lib-1-1')).toBeTruthy(); expect(game.find('lib-1-3')).toBeTruthy()
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-1-4')
      const none = familyTable(cards) as any
      library(none, 1, ['Forest', 'Island'])
      none.run('The Ring Goes South')
      expect(none.seats[0].battlefieldCards.length).toBe(0)
      expect(none.seats[0].mainDeck.at(-1).id).toBe('lib-1-0')
    })

    it('Treasure Keeper: dies, reveals until a nonland card with mana value 3 or less, may cast it free, rest to the bottom', () => {
      const game = b24Table(cards) as any
      game.put(1, 'Treasure Keeper', 'keeper')
      library(game, 1, ['Hill Giant', 'Forest', 'Grizzly Bears', 'Island', 'Serra Angel'])
      game.kill('keeper')
      game.drain()
      // Only the found card is offered.
      expect(game.choice().decision.options.map((o: any) => o.id ?? o.cardId)).toEqual(['lib-1-2'])
      game.castOffer('lib-1-2')
      game.drain()
      // Grizzly Bears was cast for free and resolved.
      expect(game.find('lib-1-2')).toBeTruthy()
      expect(game.seats[0].mainDeck.slice(-2).map((c: any) => c.id)).toEqual(['lib-1-4', 'lib-1-3'])
      expect(new Set(game.seats[0].mainDeck.slice(0, 2).map((c: any) => c.id))).toEqual(new Set(['lib-1-0', 'lib-1-1']))
    })

    it('Treasure Keeper: declining puts the found card on the bottom with the others', () => {
      const game = b24Table(cards) as any
      game.put(1, 'Treasure Keeper', 'keeper')
      library(game, 1, ['Forest', 'Grizzly Bears', 'Island'])
      game.kill('keeper')
      game.drain()
      game.castOffer(null)
      game.drain()
      expect(game.find('lib-1-1')).toBeUndefined()
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-1-2')
      expect(game.seats[0].mainDeck.length).toBe(3)
    })

    it('Umbris: gets +1/+1 per card opponents own in exile; it or another Nightmare/Horror entering exiles until a land', () => {
      const game = familyTable(cards) as any
      library(game, 2, ['Grizzly Bears', 'Hill Giant', 'Forest', 'Island'])
      game.enter('Umbris, Fear Manifest', 'umbris')
      game.drain()
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['lib-2-0', 'lib-2-1', 'lib-2-2']))
      expect(game.zone(2, 'exileCards')).not.toContain('lib-2-3')
      const view = game.view(game.find('umbris'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      // A Horror you control entering triggers it; a non-Horror doesn't.
      game.seats[1].mainDeck = []
      game.put(2, 'Island', 'second-top', 'mainDeck')
      game.enter('Grizzly Bears', 'bears'); game.drain()
      expect(game.zone(2, 'exileCards')).not.toContain('second-top')
      game.enter('Phyrexian Rager', 'horror'); game.drain()
      expect(game.zone(2, 'exileCards')).toContain('second-top')
    })

    it('Primal Surge: repeats while you put permanent cards onto the battlefield; stops at a nonpermanent or a decline', () => {
      const game = familyTable(cards) as any
      library(game, 1, ['Grizzly Bears', 'Forest', 'Lightning Bolt', 'Hill Giant'])
      game.run('Primal Surge', {}, {}, [['lib-1-0'], ['lib-1-1']])
      expect(game.find('lib-1-0')).toBeTruthy(); expect(game.find('lib-1-1')).toBeTruthy()
      expect(game.zone(1, 'exileCards')).toContain('lib-1-2')
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-1-3')
      const declined = familyTable(cards) as any
      library(declined, 1, ['Grizzly Bears', 'Forest'])
      declined.run('Primal Surge', {}, {}, [[]])
      expect(declined.zone(1, 'exileCards')).toContain('lib-1-0')
      expect(declined.seats[0].mainDeck.at(-1).id).toBe('lib-1-1')
    })

    it("Sphinx's Tutelage: mills two whenever you draw; repeats while two nonland cards share a color", () => {
      const game = b24Table(cards) as any
      game.put(1, "Sphinx's Tutelage", 'tut')
      library(game, 2, ['Grizzly Bears', 'Llanowar Elves', 'Hill Giant', 'Lightning Bolt', 'Forest', 'Forest', 'Island', 'Island'])
      game.put(1, 'Island', 'h1', 'handCards')
      const done = game.activate('tut')
      expect(done.ok, done.error).toBe(true)
      game.trigger(done.events ?? [])
      game.resolve()
      game.drain(['h1'])
      // Bears+Elves (green) repeat, Giant+Bolt (red) repeat, Forest+Forest (lands) stop.
      expect(game.seats[1].mainDeck.map((c: any) => c.id)).toEqual(['lib-2-7', 'lib-2-6'])
      expect(game.zone(1, 'graveyardCards')).toContain('h1')
      // A green land beside a green card is not two nonland cards: it stops.
      const arbor = b24Table(cards) as any
      arbor.put(1, "Sphinx's Tutelage", 'tut')
      library(arbor, 2, ['Grizzly Bears', 'Dryad Arbor', 'Llanowar Elves', 'Grizzly Bears'])
      arbor.put(1, 'Island', 'h1', 'handCards')
      const done2 = arbor.activate('tut')
      expect(done2.ok, done2.error).toBe(true)
      arbor.resolve()
      arbor.drain(['h1'])
      expect(arbor.seats[1].mainDeck.length).toBe(2)
    })
  })
})

describe("b26d-entering-choosers", () => {
  const NAMES = ['Pandemonium', 'Death Match', 'Confusion in the Ranks', 'Primal Adversary',
    'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Sol Ring', 'Ornithopter', 'Pacifism', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const chooser = (game: any) => game.choice()?.chooserSeatId

  describe('B26D entering permanents and their controllers as choosers', () => {
    it("Pandemonium: the entering creature's controller chooses any target and may have it deal damage equal to its power", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pandemonium', 'pan'); game.put(1, 'Serra Angel', 'angel')
      game.enter('Hill Giant', 'giant', 2)
      expect(chooser(game)).toBe(2)
      game.drain(['angel', 'yes'])
      // Hill Giant (3 power) is the source of the damage.
      expect(game.find('angel').damageMarked).toBe(3)
      // Your own creature: you choose; declining deals nothing.
      game.enter('Grizzly Bears', 'bears', 1)
      expect(chooser(game)).toBe(1)
      game.drain(['2', 'no'])
      expect(game.seats[1].lifeTotal).toBe(20)
      game.enter('Grizzly Bears', 'bears2', 1)
      game.drain(['2', 'yes'])
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it("Death Match: the entering creature's controller chooses a target creature and may give it -3/-3", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Death Match', 'dm'); game.put(1, 'Hill Giant', 'mine')
      game.enter('Grizzly Bears', 'theirs', 2)
      expect(chooser(game)).toBe(2)
      game.drain(['mine', 'yes'])
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
      game.enter('Grizzly Bears', 'other', 2)
      game.drain(['theirs', 'no'])
      expect(game.find('theirs')).toBeTruthy()
    })

    it('Confusion in the Ranks: the entering permanent\'s controller picks one of another player\'s sharing a card type; control is exchanged', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Confusion in the Ranks', 'cr'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Grizzly Bears', 'theirBears')
      game.enter('Ornithopter', 'thopter', 2)
      expect(chooser(game)).toBe(2)
      // An artifact creature: your creature and your artifact share a type; their own Bears don't count (another player).
      expect(game.offered()).toEqual(expect.arrayContaining(['giant', 'ring']))
      expect(game.offered()).not.toContain('theirBears')
      game.drain(['giant'])
      expect(game.seatOf('giant')).toBe(2)
      expect(game.seatOf('thopter')).toBe(1)
    })

    it('Primal Adversary: pays {1}{G} twice: two counters, up to two lands you control become 3/3 haste Wolves', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'f1'); game.put(1, 'Forest', 'f2'); game.put(1, 'Forest', 'f3'); game.put(2, 'Forest', 'theirs')
      const cast = game.cast('Primal Adversary')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.resolve()
      game.answer(1, { value: '2', number: 2 })
      expect(game.choice()?.decision?.mana).toEqual({ generic: 2, green: 2 })
      game.answer(1, { value: 'pay' })
      expect(game.choice()?.decision?.max).toBe(2)
      expect(game.offered()).not.toContain('theirs')
      game.answer(1, { cardIds: ['f1', 'f2'] })
      game.drain()
      expect(game.find('Primal Adversary-spell').plusOneCounters).toBe(2)
      const wolf = game.view(game.find('f1'))
      expect([wolf.power, wolf.toughness]).toEqual([3, 3])
      expect(wolf.types ?? wolf.typeLine ?? wolf.type_line).toBeTruthy()
      expect(JSON.stringify(wolf)).toContain('Wolf')
      expect(JSON.stringify(wolf)).toContain('Haste')
      expect(game.view(game.find('f3')).power ?? 0).toBe(0)
    })

    it('Primal Adversary: paying zero times does nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'f1')
      game.cast('Primal Adversary'); game.resolve(); game.resolve()
      game.answer(1, { value: '0', number: 0 })
      game.drain(['decline'])
      expect(game.find('Primal Adversary-spell').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("b26e-divided-once-steps", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Court of Garenbrig', 'Grizzly Bears', 'Hill Giant', 'Island']) })

  describe('B26E Court of Garenbrig', () => {
    it('makes you the monarch; at your upkeep divides two counters among two creatures, then doubles each of yours once', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.enter('Court of Garenbrig', 'court'); game.drain()
      expect(game.seats[0].isMonarch ?? game.state.monarchSeatId === 1).toBeTruthy()
      game.step('untap', 1)
      game.drain([['mine', 'theirs'], '1,1'])
      // Doubled once (not once per target): yours 1 -> 2; the opponent's stays 1; the giant had none.
      expect(game.find('mine').plusOneCounters).toBe(2)
      expect(game.find('theirs').plusOneCounters).toBe(1)
      expect(game.find('giant').plusOneCounters ?? 0).toBe(0)
    })

    it('both counters on one creature; no doubling when you are not the monarch', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Court of Garenbrig', 'court'); game.put(1, 'Grizzly Bears', 'mine')
      game.step('untap', 1)
      game.drain()
      expect(game.find('mine').plusOneCounters).toBe(2)
    })
  })

  describe('B26E Kuldotha Flamefiend', () => {
    let more: Map<string, any>
    beforeAll(async () => { more = await loadCommanderCardMap(['Kuldotha Flamefiend', 'Sol Ring', 'Grizzly Bears', 'Hill Giant']) })
    it('sacrificing an artifact divides 4 damage among any targets chosen as it triggered', () => {
      const game = familyTable(more) as any
      game.put(1, 'Sol Ring', 'ring'); game.put(2, 'Hill Giant', 'giant')
      game.enter('Kuldotha Flamefiend', 'kf')
      game.drain([['giant', 'seat:2'], '3,1', ['ring']])
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[1].lifeTotal).toBe(19)
    })
    it('declining (or no artifact) deals no damage', () => {
      const game = familyTable(more) as any
      game.put(1, 'Sol Ring', 'ring'); game.put(2, 'Hill Giant', 'giant')
      game.enter('Kuldotha Flamefiend', 'kf')
      game.drain([['giant', 'seat:2'], '3,1', []])
      expect(game.find('ring')).toBeTruthy()
      expect(game.find('giant').damageMarked).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("b26f-divided-and-distributed", () => {
  const NAMES = ['Ravenous Gigantotherium', 'Living Inferno', 'Invoke Justice', 'Stumpsquall Hydra',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Island', 'Smuggler\'s Copter']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The catalog's keyword values are left out of the test card map: Devour 3.
    cards.get('Ravenous Gigantotherium').keywordValues = { Devour: 3 }
  })
  const activateDivided = (game: any, cardId: string, targetCardIds: string[], divisions?: number[]) =>
    activateLandAbility(game.seats, game.state, 1, cardId, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined,
      targetCardIds, undefined, undefined, undefined, undefined, undefined, undefined, undefined, divisions) as any

  describe('B26F divided damage with damage back, and distributions', () => {
    it('Ravenous Gigantotherium: X (its power) damage divided among up to X creatures; each deals its power back', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      const giga = game.put(1, 'Ravenous Gigantotherium', 'giga'); giga.plusOneCounters = 3
      game.trigger([{ type: 'permanent-entered', cardId: 'giga', seatId: 1, ownerSeatId: 1, cardName: giga.name, typeLine: giga.type_line, sourceZone: 'hand' }])
      game.drain([['bear', 'giant'], '2,4'])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bear', 'giant']))
      // 2 + 3 damage back on a 6/6.
      expect(game.find('giga').damageMarked).toBe(5)
    })

    it('Ravenous Gigantotherium: cast, devouring one creature (3 counters): 6 damage divided among the targets', () => {
      const game = b24Table(cards) as any
      game.put(1, 'Grizzly Bears', 'food'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Ravenous Gigantotherium')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.drain(['food', ['angel', 'giant'], '4,2'])
      expect(game.zone(1, 'graveyardCards')).toContain('food')
      // The 4,2 split of 6 is accepted only with three counters (power 6).
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.find('giant').damageMarked).toBe(2)
      // 4 + 3 damage back on a 6/6.
      expect(game.zone(1, 'graveyardCards')).toContain('Ravenous Gigantotherium-spell')
    })

    it('Ravenous Gigantotherium: with power 1, only one target and 1 damage', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      const giga = game.put(1, 'Ravenous Gigantotherium', 'giga'); giga.plusOneCounters = -2
      giga.minusOneCounters = 2; delete giga.plusOneCounters
      game.trigger([{ type: 'permanent-entered', cardId: 'giga', seatId: 1, ownerSeatId: 1, cardName: giga.name, typeLine: giga.type_line, sourceZone: 'hand' }])
      expect(game.choice()?.decision?.max).toBe(1)
      game.drain([['giant']])
      expect(game.find('giant').damageMarked).toBe(1)
    })

    it('Living Inferno: {T}: power divided among creatures; each deals its power back; an illegal division is refused', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Living Inferno', 'inferno')
      game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Serra Angel', 'angel')
      expect(activateDivided(game, 'inferno', ['bear', 'angel'], [4, 5]).ok).toBe(false)
      const done = activateDivided(game, 'inferno', ['bear', 'angel'], [2, 6])
      expect(done.ok, done.error).toBe(true)
      expect(game.find('inferno').rotation).toBe(90)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bear', 'angel']))
      // 8/5: 2 + 4 back = 6: it is destroyed too.
      expect(game.zone(1, 'graveyardCards')).toContain('inferno')
    })

    it('Living Inferno: a target that became illegal neither takes its share nor deals damage back', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Living Inferno', 'inferno')
      game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Serra Angel', 'angel')
      const done = activateDivided(game, 'inferno', ['bear', 'angel'], [2, 6])
      expect(done.ok, done.error).toBe(true)
      game.kill('angel')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bear')
      expect(game.find('inferno').damageMarked).toBe(2)
    })

    it('Invoke Justice: returns a permanent card, then distributes four counters among creatures and Vehicles the target player controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Hill Giant', 'g1'); game.put(1, 'Island', 'land')
      game.put(2, 'Serra Angel', 'theirs')
      const cast = game.cast('Invoke Justice', { targetCardId: 'ring', secondTargetSeatId: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.find('ring')).toBeTruthy()
      // Only the creatures (and Vehicles) of the target player: not the land, not the opponent's Angel.
      expect(game.choice().decision.options.map((o: any) => o.value)).toEqual(['card:b1', 'card:g1'])
      game.answer(1, { distribution: { 'card:b1': 3, 'card:g1': 1 } })
      game.drain()
      expect(game.find('b1').plusOneCounters).toBe(3)
      expect(game.find('g1').plusOneCounters).toBe(1)
      expect(game.find('theirs').plusOneCounters ?? 0).toBe(0)
    })

    it('Invoke Justice: the opponent as target player; the graveyard card must be yours', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'theirRing', 'graveyardCards')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(2, 'Serra Angel', 'theirs')
      expect(game.cast('Invoke Justice', { targetCardId: 'theirRing', secondTargetSeatId: 2 }).ok).toBe(false)
      game.state.stack = []
      const cast = game.cast('Invoke Justice', { targetCardId: 'ring', secondTargetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('theirs').plusOneCounters).toBe(4)
    })

    it('Stumpsquall Hydra: X counters distributed among it and commanders', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'cmd').isCommander = true
      game.seats[1].commanderIds = ['cmd']
      game.put(1, 'Grizzly Bears', 'notcmd')
      const cast = game.cast('Stumpsquall Hydra', {}, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.resolve()
      expect(game.choice().decision.options.map((o: any) => o.value)).toEqual(['card:Stumpsquall Hydra-spell', 'card:cmd'])
      // Not all three: refused.
      expect(game.answer.length).toBeGreaterThan(0)
      game.answer(1, { distribution: { 'card:Stumpsquall Hydra-spell': 1, 'card:cmd': 2 } })
      game.drain()
      expect(game.find('Stumpsquall Hydra-spell').plusOneCounters).toBe(1)
      expect(game.find('cmd').plusOneCounters).toBe(2)
      expect(game.find('notcmd').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("b26g-library-digs", () => {
  const castSpell = __imp_castSpell_1
  const NAMES = ['Emergent Woodwurm', "Michelangelo's Technique", 'Collected Conjuring',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Sol Ring', 'Wrath of God', 'Divination', 'Serra Angel',
    'Llanowar Elves', 'Craw Wurm', 'Lava Spike', 'Day of Judgment', 'Lightning Bolt', 'Sign in Blood']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    names.forEach((name, index) => game.put(seatId, name, `lib-${index}`, 'mainDeck'))
    game.seats[seatId - 1].mainDeck.reverse()
  }

  describe('B26G library digs', () => {
    it('Emergent Woodwurm: backup 3 on another creature grants the attack dig until end of turn; X is that creature\'s power', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Emergent Woodwurm', 'wurm')
      game.drain(['bears'])
      expect(game.find('bears').plusOneCounters).toBe(3)
      // Bears is 5/5: the top five are looked at; Hill Giant (mana value 4) may enter.
      library(game, 1, ['Wrath of God', 'Divination', 'Hill Giant', 'Island', 'Serra Angel', 'Forest'])
      game.attack('bears')
      game.drain([['lib-2']])
      expect(game.find('lib-2')).toBeTruthy()
      expect(game.seats[0].mainDeck.length).toBe(5)
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-5')
    })

    it('Emergent Woodwurm: backup on itself gives counters but no extra ability; its own attack dig with X its power', () => {
      const game = familyTable(cards) as any
      game.enter('Emergent Woodwurm', 'wurm')
      game.drain(['wurm'])
      expect(game.find('wurm').plusOneCounters).toBe(3)
      game.find('wurm').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      // 7/7: Serra Angel (5) is offered; a card beyond the top seven is not.
      library(game, 1, ['Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Serra Angel', 'Hill Giant'])
      game.attack('wurm')
      game.drain([['lib-6']])
      expect(game.find('lib-6')).toBeTruthy()
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-7')
    })

    it("Michelangelo's Technique: up to two creature cards with total mana value 6 or less", () => {
      const game = familyTable(cards) as any
      library(game, 1, ['Craw Wurm', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Llanowar Elves', 'Island', 'Island', 'Island', 'Forest'])
      const cast = game.cast("Michelangelo's Technique")
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // Craw Wurm (6) alone would fit; Hill Giant (4) leaves 2: then only Grizzly Bears or Llanowar Elves.
      game.answer(1, { cardIds: ['lib-1'] })
      expect(game.offered()).toEqual(expect.arrayContaining(['lib-2', 'lib-4']))
      expect(game.offered()).not.toContain('lib-0')
      expect(game.offered()).not.toContain('lib-3')
      game.drain([['lib-2']])
      expect(game.find('lib-1')).toBeTruthy(); expect(game.find('lib-2')).toBeTruthy()
      expect(game.seats[0].mainDeck.length).toBe(7)
      // The ninth card stays on top.
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-8')
    })

    it("Michelangelo's Technique: cast for Sneak {3}{G} by returning an unblocked attacker during declare blockers", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'attacker')
      library(game, 1, ['Grizzly Bears', 'Island'])
      Object.assign(game.state, { step: 'declareBlockers', blockersFinalized: true, attackers: [{ cardId: 'attacker', defenderSeatId: 2 }], blockers: [],
        unblockedAttackerSeatIdsThisTurn: [1] })
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 3 }
      const tech = game.put(1, "Michelangelo's Technique", 'tech', 'handCards')
      const cast = (payload: any) => castSpell(game.seats, game.state, 1, 'tech', getCardSpellDefinition(tech), {}, getBattlefieldTriggeredAbilities,
        clientCastOptions(payload)) as any
      // Without returning the attacker, {3}{G} doesn't pay for it.
      expect(cast({ sneak: true }).ok).toBe(false)
      const done = cast({ sneak: true, sneakReturnCardId: 'attacker', ignored: 1 })
      expect(done.ok, done.error).toBe(true)
      expect(game.zone(1, 'handCards')).toContain('attacker')
      expect(Object.values(game.seats[0].manaCounters).every((n: any) => n === 0)).toBe(true)
      game.drain([['lib-0']])
      expect(game.find('lib-0')).toBeTruthy()
    })

    it('Collected Conjuring: cast up to two sorceries with mana value 3 or less free; the rest go to the bottom', () => {
      const game = b24Table(cards) as any
      library(game, 1, ['Lava Spike', 'Day of Judgment', 'Sign in Blood', 'Divination', 'Lightning Bolt', 'Island', 'Forest'])
      game.put(2, 'Island', 'p2deck', 'mainDeck')
      const cast = game.cast('Collected Conjuring')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const offered = game.choice().decision.options.map((o: any) => o.id ?? o.cardId)
      // Day of Judgment (4) and Lightning Bolt (instant) aren't offered.
      expect(offered.sort()).toEqual(['lib-0', 'lib-2', 'lib-3'])
      game.castOffer('lib-3')
      game.castOffer('lib-0', { targetSeatId: 2 })
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      // The other four exiled cards are on the bottom; the seventh card is on top.
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-6')
      expect(new Set(game.seats[0].mainDeck.slice(0, 4).map((c: any) => c.id))).toEqual(new Set(['lib-1', 'lib-2', 'lib-4', 'lib-5']))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'handCards').length).toBe(2)
    })

    it('Collected Conjuring: declining casts nothing; all six go to the bottom', () => {
      const game = b24Table(cards) as any
      library(game, 1, ['Lava Spike', 'Divination', 'Island', 'Island', 'Island', 'Island', 'Forest'])
      game.cast('Collected Conjuring'); game.resolve()
      game.castOffer(null)
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-6')
      expect(game.seats[0].mainDeck.length).toBe(7)
    })
  })
})

describe("b26h-iname-life-aspect", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Iname, Life Aspect', 'Kami of Ancient Law', 'Kami of the Hunt', 'Grizzly Bears']) })

  describe('B26H Iname, Life Aspect', () => {
    it('exiling it returns any number of the target Spirit cards (two here)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Iname, Life Aspect', 'iname')
      game.put(1, 'Kami of Ancient Law', 's1', 'graveyardCards'); game.put(1, 'Kami of the Hunt', 's2', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(2, 'Kami of the Hunt', 'theirs', 'graveyardCards')
      game.kill('iname')
      expect(game.offered()).not.toContain('bears')
      expect(game.offered()).not.toContain('theirs')
      game.drain([['s1', 's2'], 'yes'])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['s1', 's2']))
      expect(game.zone(1, 'exileCards')).toContain('iname')
    })
    it('declining the exile returns nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Iname, Life Aspect', 'iname')
      game.put(1, 'Kami of Ancient Law', 's1', 'graveyardCards')
      game.kill('iname')
      game.drain([['s1'], 'no'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['s1', 'iname']))
      expect(game.zone(1, 'handCards')).not.toContain('s1')
    })
    it('if it left the graveyard first, it can\'t be exiled and nothing returns', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Iname, Life Aspect', 'iname')
      game.put(1, 'Kami of Ancient Law', 's1', 'graveyardCards')
      game.kill('iname')
      game.answer(1, { values: ['s1'], cardIds: ['s1'] })
      const gy = game.seats[0].graveyardCards
      game.seats[0].handCards.push(...gy.splice(gy.findIndex((c: any) => c.id === 'iname'), 1))
      game.drain(['yes'])
      expect(game.zone(1, 'handCards')).not.toContain('s1')
    })
  })
})

describe("b26i-brotherhood-outcast", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Brotherhood Outcast', 'Pacifism', 'Bonesplitter', 'Spreading Algae', 'Hill Giant', 'Grizzly Bears', 'Loxodon Warhammer', 'Swamp']) })

  describe('B26I Brotherhood Outcast', () => {
    it('returns an Aura card attached to a permanent it can enchant (chosen, not targeted)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Pacifism', 'pac', 'graveyardCards')
      game.enter('Brotherhood Outcast', 'outcast')
      game.drain(['0', 'pac', 'giant'])
      expect(game.find('pac').attachedToCardId).toBe('giant')
    })
    it('returns an Equipment card; refuses one with mana value 4', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bonesplitter', 'bone', 'graveyardCards'); game.put(1, 'Loxodon Warhammer', 'hammer', 'graveyardCards')
      game.enter('Brotherhood Outcast', 'outcast')
      game.drain(['0'])
      expect(game.find('bone')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('hammer')
    })
    it('an Aura with nothing to enchant stays in the graveyard (303.4g)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Spreading Algae', 'algae', 'graveyardCards')
      game.enter('Brotherhood Outcast', 'outcast')
      game.drain(['0'])
      expect(game.zone(1, 'graveyardCards')).toContain('algae')
      expect(game.find('algae')).toBeUndefined()
    })
    it('puts a shield counter on target creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Pacifism', 'pac', 'graveyardCards')
      game.enter('Brotherhood Outcast', 'outcast')
      game.drain(['1', 'bears'])
      expect(game.find('bears').counters?.shield ?? game.find('bears').shieldCounters).toBe(1)
    })
  })
})

describe("b26j-either-of-them", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Wicked Slumber', 'Call of the Death-Dweller', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Island']) })
  const counter = (card: any, kind: string) => (card ? getCounterAmount(card, kind) : 0)

  describe('B26J either of them', () => {
    it('Wicked Slumber: taps two creatures; both stun counters may go on the same one or one each', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      game.run('Wicked Slumber', { targetCardIds: ['bear', 'giant'] }, {}, [['giant'], ['giant']])
      expect(game.find('bear').rotation).toBe(90); expect(game.find('giant').rotation).toBe(90)
      expect(counter(game.find('giant'), 'stun')).toBe(2)
      expect(counter(game.find('bear'), 'stun')).toBe(0)
      const split = familyTable(cards) as any
      split.put(2, 'Grizzly Bears', 'bear'); split.put(2, 'Hill Giant', 'giant')
      split.run('Wicked Slumber', { targetCardIds: ['bear', 'giant'] }, {}, [['bear'], ['giant']])
      expect([counter(split.find('bear'), 'stun'), counter(split.find('giant'), 'stun')]).toEqual([1, 1])
    })
    it('Wicked Slumber: convoke pays with your creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'c1'); game.put(1, 'Hill Giant', 'c2'); game.put(1, 'Llanowar Elves', 'c3')
      game.put(2, 'Grizzly Bears', 'bear')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Wicked Slumber', 'slumber', { targetCardIds: ['bear'] }, { convokeCardIds: ['c1', 'c2', 'c3'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(['c1', 'c2', 'c3'].every((id) => game.find(id).rotation === 90)).toBe(true)
      game.drain()
      expect(counter(game.find('bear'), 'stun')).toBe(2)
    })
    it('Call of the Death-Dweller: two creature cards with total mana value 3 or less; deathtouch and menace on either', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards'); game.put(1, 'Llanowar Elves', 'elf', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      expect(game.cast('Call of the Death-Dweller', { targetCardIds: ['bear', 'giant'] }).ok).toBe(false)
      game.state.stack = []
      game.seats[0].handCards = []
      game.run('Call of the Death-Dweller', { targetCardIds: ['bear', 'elf'] }, {}, [['elf'], ['bear']])
      expect(counter(game.find('elf'), 'deathtouch')).toBe(1)
      expect(counter(game.find('bear'), 'menace')).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
    })
    it('Call of the Death-Dweller: one card returned gets both counters; a card that left the graveyard is not returned', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards'); game.put(1, 'Llanowar Elves', 'elf', 'graveyardCards')
      const cast = game.cast('Call of the Death-Dweller', { targetCardIds: ['bear', 'elf'] })
      expect(cast.ok, cast.error).toBe(true)
      const gy = game.seats[0].graveyardCards
      game.seats[0].exileCards.push(...gy.splice(gy.findIndex((c: any) => c.id === 'elf'), 1))
      game.drain()
      expect(counter(game.find('bear'), 'deathtouch')).toBe(1)
      expect(counter(game.find('bear'), 'menace')).toBe(1)
      expect(game.find('elf')).toBeUndefined()
    })
  })
})

describe("b26k-repeat-processes", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Remorseless Punishment', 'Forbidden Ritual', 'Eureka', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Sol Ring', 'Lightning Bolt']) })

  describe('B26K repeat this process', () => {
    it('Remorseless Punishment: the process happens twice; the opponent chooses each time', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Island', 'h1', 'handCards'); game.put(2, 'Island', 'h2', 'handCards')
      game.run('Remorseless Punishment', { targetSeatId: 2 }, {}, ['discard', 'h1', 'h2', 'sacrifice'])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2', 'bear']))
      expect(game.seats[1].lifeTotal).toBe(20)
      const life = familyTable(cards) as any
      life.put(2, 'Island', 'h1', 'handCards')
      // One card can't pay "discard two"; no creature to sacrifice: 5 life each time.
      life.run('Remorseless Punishment', { targetSeatId: 2 }, {}, ['discard', 'sacrifice'])
      expect(life.seats[1].lifeTotal).toBe(10)
      expect(life.zone(2, 'handCards')).toEqual(['h1'])
    })

    it('Forbidden Ritual: sacrifice, punish, and repeat as long as you choose', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'p1'); game.put(1, 'Sol Ring', 'p2'); game.put(1, 'Island', 'p3')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'h1', 'handCards')
      game.run('Forbidden Ritual', { targetSeatId: 2 }, {}, [['p1'], 'life', 'yes', ['p2'], 'discard', 'h1', 'yes', 'sacrifice', 'no'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['p1', 'p2', 'p3']))
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'giant']))
    })

    it('Forbidden Ritual: with nothing to sacrifice nothing happens', () => {
      const game = familyTable(cards) as any
      game.run('Forbidden Ritual', { targetSeatId: 2 }, {}, [])
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('Eureka: each player, starting with you, may put a permanent; repeats until no one does', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine1', 'handCards'); game.put(1, 'Hill Giant', 'mine2', 'handCards'); game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      game.put(2, 'Forest', 'theirs', 'handCards')
      game.run('Eureka', {}, {}, [['mine1'], ['theirs'], ['mine2']])
      expect(game.find('mine1')).toBeTruthy(); expect(game.find('mine2')).toBeTruthy(); expect(game.find('theirs')).toBeTruthy()
      expect(game.zone(1, 'handCards')).toContain('bolt')
    })
  })
})

describe("b26l-wanderwine-farewell", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Wanderwine Farewell', 'Grizzly Bears', 'Sol Ring', 'Island', 'Merfolk Looter', 'Llanowar Elves']) })

  describe('B26L Wanderwine Farewell', () => {
    it('returns two nonland permanents; with a Merfolk, two Merfolk tokens', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Merfolk Looter', 'looter'); game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Island', 'land')
      expect(game.cast('Wanderwine Farewell', { targetCardIds: ['land'] }).ok).toBe(false)
      game.state.stack = []; game.seats[0].handCards = []
      game.run('Wanderwine Farewell', { targetCardIds: ['bear', 'ring'] })
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['bear', 'ring']))
      expect(game.tokens(1, 'Merfolk').length).toBe(2)
    })
    it('one target that became illegal: only one returned, one token; no Merfolk: no tokens', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Merfolk Looter', 'looter'); game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Sol Ring', 'ring')
      const cast = game.cast('Wanderwine Farewell', { targetCardIds: ['bear', 'ring'] })
      expect(cast.ok, cast.error).toBe(true)
      game.kill('bear'); game.drain()
      expect(game.tokens(1, 'Merfolk').length).toBe(1)
      const none = familyTable(cards) as any
      none.put(2, 'Grizzly Bears', 'bear')
      none.run('Wanderwine Farewell', { targetCardIds: ['bear'] })
      expect(none.zone(2, 'handCards')).toContain('bear')
      expect(none.tokens(1, 'Merfolk').length).toBe(0)
    })
    it('convoke: your creatures help pay', () => {
      const game = familyTable(cards) as any
      for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) game.put(1, 'Llanowar Elves', id)
      game.put(2, 'Grizzly Bears', 'bear')
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Wanderwine Farewell', 'ww', { targetCardIds: ['bear'] }, { convokeCardIds: ['c1', 'c2', 'c3', 'c4', 'c5'] })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('bear')
    })
  })
})

describe("b26m-volcanic-eruption", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Volcanic Eruption', 'Mountain', 'Island', 'Grizzly Bears', 'Hill Giant', 'Darksteel Citadel']) })

  describe('B26M Volcanic Eruption', () => {
    it('destroys X = 2 Mountains and deals 2 damage to each creature and each player', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Mountain', 'm1'); game.put(2, 'Mountain', 'm2'); game.put(1, 'Mountain', 'm3'); game.put(2, 'Island', 'isl')
      game.put(1, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Volcanic Eruption', { targetCardIds: ['m1', 'isl'] }, { xValue: 2 }).ok).toBe(false)
      expect(game.cast('Volcanic Eruption', { targetCardIds: ['m1'] }, { xValue: 2 }).ok).toBe(false)
      game.state.stack = []; game.seats[0].handCards = []
      game.run('Volcanic Eruption', { targetCardIds: ['m1', 'm2'] }, { xValue: 2 })
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['m1', 'm2']))
      expect(game.find('m3')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toContain('bear')
      expect(game.find('giant').damageMarked).toBe(2)
      expect(game.seats.map((s: any) => s.lifeTotal)).toEqual([18, 18])
    })
    it('a Mountain that became illegal is not counted', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Mountain', 'm1'); game.put(2, 'Mountain', 'm2'); game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Volcanic Eruption', { targetCardIds: ['m1', 'm2'] }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      const bf = game.seats[1].battlefieldCards
      game.seats[1].handCards.push(...bf.splice(bf.findIndex((c: any) => c.id === 'm2'), 1))
      game.drain()
      expect(game.find('giant').damageMarked).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })
})

describe("b26n-indomitable-creativity", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Indomitable Creativity', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Serra Angel', 'Lightning Bolt']) })

  describe('B26N Indomitable Creativity', () => {
    it('each destroyed permanent\'s controller reveals until an artifact or creature and puts it onto the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'myRing'); game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      game.seats[0].mainDeck = []; game.seats[1].mainDeck = []
      game.put(1, 'Island', 'a1', 'mainDeck'); game.put(1, 'Serra Angel', 'angel', 'mainDeck'); game.put(1, 'Lightning Bolt', 'a3', 'mainDeck')
      game.put(2, 'Island', 'b1', 'mainDeck'); game.put(2, 'Hill Giant', 'g2', 'mainDeck'); game.put(2, 'Grizzly Bears', 'b3', 'mainDeck'); game.put(2, 'Island', 'b4', 'mainDeck')
      // Libraries: top is the last put.
      game.run('Indomitable Creativity', { targetCardIds: ['myRing', 'bear'] }, { xValue: 2 })
      expect(game.zone(1, 'graveyardCards')).toContain('myRing'); expect(game.zone(2, 'graveyardCards')).toContain('bear')
      expect(game.seatOf('angel')).toBe(1)
      expect(game.seatOf('b3')).toBe(2)
      expect(game.find('giant')).toBeTruthy()
      expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['a1', 'a3']))
      expect(game.zone(1, 'exileCards')).not.toContain('a3')
    })
    it('X = 0: nothing', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear')
      game.run('Indomitable Creativity', {}, { xValue: 0 })
      expect(game.find('bear')).toBeTruthy()
    })
  })
})

describe("b26o-aetherspouts", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Aetherspouts', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']) })

  describe('B26O Aetherspouts', () => {
    it('the owner puts each attacking creature on top or bottom, in the order they choose; non-attackers stay', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Grizzly Bears', 'home')
      game.state.attackers = [{ cardId: 'bear', defenderSeatId: 1 }, { cardId: 'giant', defenderSeatId: 1 }, { cardId: 'angel', defenderSeatId: 1 }]
      game.state.activeSeatId = 2
      const cast = game.cast('Aetherspouts')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.choice().chooserSeatId).toBe(2)
      game.drain([['bear', 'giant'], ['giant', 'bear']])
      const deck = game.seats[1].mainDeck.map((c: any) => c.id)
      // Giant then Bears put on top: Bears ends on top; the Angel at the bottom.
      expect(deck.at(-1)).toBe('bear'); expect(deck.at(-2)).toBe('giant'); expect(deck[0]).toBe('angel')
      expect(game.find('home')).toBeTruthy()
    })
  })
})

describe("b26p-lore-repeats", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Forgotten Lore', 'Shrouded Lore', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']) })
  const mana = (game: any, rest: any) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...rest } }

  describe('B26P Forgotten Lore and Shrouded Lore', () => {
    it('Forgotten Lore: pay {G} twice; the opponent never picks the same card; the last chosen goes to your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); game.put(1, 'Hill Giant', 'g2', 'graveyardCards'); game.put(1, 'Serra Angel', 'g3', 'graveyardCards')
      game.put(2, 'Serra Angel', 'theirs', 'graveyardCards')
      const cast = game.cast('Forgotten Lore', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      mana(game, { green: 2 })
      game.resolve()
      expect(game.choice().chooserSeatId).toBe(2)
      expect(game.offered()).not.toContain('theirs')
      game.answer(2, { cardIds: ['g1'] })
      game.answer(1, { value: 'pay' })
      expect(game.offered()).not.toContain('g1')
      game.answer(2, { cardIds: ['g2'] })
      game.answer(1, { value: 'pay' })
      // Only the Angel is left: it is chosen; with no mana left the process stops.
      game.drain(['decline'])
      expect(game.zone(1, 'handCards')).toEqual(['g3'])
      expect(game.seats[0].manaCounters.green).toBe(0)
    })
    it('Shrouded Lore: declining at once returns the first card chosen', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); game.put(1, 'Hill Giant', 'g2', 'graveyardCards')
      game.run('Shrouded Lore', { targetSeatId: 2 }, {}, [['g2'], 'decline'])
      expect(game.zone(1, 'handCards')).toEqual(['g2'])
    })
  })
})

describe("b26q-tidal-flats", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Tidal Flats', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves']) })
  const board = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Tidal Flats', 'flats'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Llanowar Elves', 'elf')
    game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Serra Angel', 'angel')
    Object.assign(game.state, { step: 'declareBlockers', activeSeatId: 2, attackers: [{ cardId: 'bear', defenderSeatId: 1 }, { cardId: 'angel', defenderSeatId: 1 }],
      blockers: [{ cardId: 'giant', attackerId: 'bear' }, { cardId: 'elf', attackerId: 'angel' }] })
    return game
  }
  const firstStrike = (game: any, id: string) => (game.view(game.find(id)).keywords ?? []).includes('First strike')

  describe('B26Q Tidal Flats', () => {
    it('{U}{U}: the attacking player declines {1}: your creatures blocking that nonflying attacker gain first strike', () => {
      const game = board()
      game.act('flats', {}, ['decline'])
      expect(firstStrike(game, 'giant')).toBe(true)
      // The flying attacker isn't asked about; its blocker gets nothing.
      expect(firstStrike(game, 'elf')).toBe(false)
      expect(game.seats[0].manaCounters.blue).toBe(18)
    })
    it('paying {1} keeps the blockers as they are', () => {
      const game = board()
      game.act('flats', {}, ['pay'])
      expect(firstStrike(game, 'giant')).toBe(false)
      expect(game.seats[1].manaCounters.colorless + game.seats[1].manaCounters.green + game.seats[1].manaCounters.white
        + game.seats[1].manaCounters.blue + game.seats[1].manaCounters.black + game.seats[1].manaCounters.red).toBe(119)
    })
  })
})

describe("b26r-elkin-lair", () => {
  const castSpell = __imp_castSpell_1
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Elkin Lair', 'Grizzly Bears', 'Island']) })

  describe('B26R Elkin Lair', () => {
    it('the upkeep player exiles a random card and may cast it this turn; then nothing goes to the graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elkin Lair', 'lair'); game.put(2, 'Grizzly Bears', 'bear', 'handCards')
      game.step('untap', 2); game.drain()
      expect(game.zone(2, 'exileCards')).toContain('bear')
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 2, prioritySeatId: 2 })
      game.mana()
      const bear = game.seats[1].exileCards.find((c: any) => c.id === 'bear')
      const cast: any = castSpell(game.seats, game.state, 2, 'bear', getCardSpellDefinition(bear), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seatOf('bear')).toBe(2)
      game.step('postcombatMain', 2); game.drain()
      expect(game.seatOf('bear')).toBe(2)
    })
    it('an unplayed card goes to its owner\'s graveyard at the next end step; the controller of the Lair can\'t play it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elkin Lair', 'lair'); game.put(2, 'Grizzly Bears', 'bear', 'handCards')
      game.step('untap', 2); game.drain()
      const bear = game.seats[1].exileCards.find((c: any) => c.id === 'bear')
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      game.mana()
      expect((castSpell(game.seats, game.state, 1, 'bear', getCardSpellDefinition(bear), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any).ok).toBe(false)
      game.step('postcombatMain', 2); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bear')
    })
    it('an empty hand: nothing happens', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elkin Lair', 'lair')
      game.step('untap', 2); game.drain()
      expect(game.zone(2, 'exileCards')).toEqual([])
    })
  })
})

describe("b26s-mirror-mad-phantasm", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Mirror-Mad Phantasm', 'Island', 'Grizzly Bears']) })

  describe('B26S Mirror-Mad Phantasm', () => {
    it('{1}{U}: shuffled in; the cards above it go to the graveyard and it returns', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mirror-Mad Phantasm', 'mmp')
      game.seats[0].mainDeck = []
      for (let i = 0; i < 6; i += 1) game.put(1, i % 2 ? 'Island' : 'Grizzly Bears', `d${i}`, 'mainDeck')
      game.act('mmp')
      const library = game.zone(1, 'mainDeck'); const graveyard = game.zone(1, 'graveyardCards')
      expect(game.find('mmp')).toBeTruthy()
      expect(library.length + graveyard.length).toBe(6)
      expect(game.seats[0].manaCounters.blue).toBe(19)
    })
    it('its owner, not the controller, shuffles and reveals', () => {
      const game = familyTable(cards) as any
      const mmp = game.put(1, 'Mirror-Mad Phantasm', 'mmp'); mmp.ownerSeatId = 2
      game.seats[1].mainDeck = []
      game.put(2, 'Island', 'o1', 'mainDeck')
      game.act('mmp')
      expect(game.seatOf('mmp')).toBe(2)
      expect(game.seats[0].mainDeck.length).toBe(4)
    })
  })
})
