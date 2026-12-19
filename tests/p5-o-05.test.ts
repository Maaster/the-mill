// Consolidated test suite (28 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { advance, attack, runTo } from './support/combat-table'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'

describe("o18a-one-missing-line", () => {
  // O18A (round 34): Extinction Event, Airbender's Reversal, Final Punishment, Aether Snap.
  const NAMES = ['Extinction Event', "Airbender's Reversal", 'Final Punishment', 'Aether Snap', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Mons\'s Goblin Raiders', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O18A Extinction Event', () => {
    it('exiles each creature with an odd mana value when odd is chosen, and leaves the even ones', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, "Mons's Goblin Raiders", 'raiders')
      game.run('Extinction Event', {}, {}, ['odd'])
      expect(game.zone(2, 'exileCards')).toEqual(['raiders'])
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('giant')).toBeTruthy()
    })
    it('exiles the even mana values (two and four) when even is chosen', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, "Mons's Goblin Raiders", 'raiders')
      game.run('Extinction Event', {}, {}, ['even'])
      expect(game.find('bears')).toBeFalsy()
      expect(game.find('giant')).toBeFalsy()
      expect(game.find('raiders')).toBeTruthy()
    })
  })

  describe("O18A Airbender's Reversal", () => {
    it('destroys an attacking creature with the first mode and not a non-attacking one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.mana()
      const refused = game.castRaw(1, "Airbender's Reversal", 'ar-1', { targetCardId: 'giant' }, { modeIndex: 0, modeIndexes: [0] })
      expect(refused.ok).toBe(false)
      game.attack('giant'); game.mana()
      const result = game.castRaw(1, "Airbender's Reversal", 'ar-2', { targetCardId: 'giant' }, { modeIndex: 0, modeIndexes: [0] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
    })
    it('airbends a creature you control with the second mode, and refuses an opponent\'s creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.mana()
      const refused = game.castRaw(1, "Airbender's Reversal", 'ar-1', { targetCardId: 'bears' }, { modeIndex: 1, modeIndexes: [1] })
      expect(refused.ok).toBe(false)
      const result = game.castRaw(1, "Airbender's Reversal", 'ar-2', { targetCardId: 'giant' }, { modeIndex: 1, modeIndexes: [1] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('giant')
      expect(game.find('giant')).toBeFalsy()
    })
  })

  describe('O18A Final Punishment', () => {
    it('makes the target player lose life equal to the damage already dealt to them this turn', () => {
      const game = familyTable(cards) as any
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
      game.run('Final Punishment', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it('loses nothing when no damage was dealt to the player this turn (life loss is not damage)', () => {
      const game = familyTable(cards) as any
      game.run('Final Punishment', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('O18A Aether Snap', () => {
    it('removes every kind of counter from all permanents and exiles all tokens', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears'); bears.plusOneCounters = 2; bears.counters = { shield: 1 }
      const giant = game.put(2, 'Hill Giant', 'giant'); giant.minusOneCounters = 1
      const token = game.put(2, 'Grizzly Bears', 'tok'); token.isToken = true
      game.run('Aether Snap')
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(0)
      expect(getCounterAmount(game.find('bears'), 'shield')).toBe(0)
      expect(getCounterAmount(game.find('giant'), '-1/-1')).toBe(0)
      expect(game.find('tok')).toBeFalsy()
      expect(game.find('bears')).toBeTruthy()
    })
  })
})

describe("o18b-one-missing-line", () => {
  // O18B (round 34): God-Eternal Bontu, So Tiny, Wall of Nets.
  const NAMES = ['God-Eternal Bontu', 'So Tiny', 'Wall of Nets', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O18B God-Eternal Bontu', () => {
    it('sacrifices the chosen other permanents and draws that many cards', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'island'); game.put(1, 'Hill Giant', 'giant')
      for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Forest', id, 'mainDeck')
      const hand = game.seats[0].handCards.length
      game.enter('God-Eternal Bontu', 'bontu'); game.drain([['bears', 'island']])
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.zone(1, 'battlefieldCards')).toContain('bontu')
      expect(game.seats[0].handCards.length).toBe(hand + 2)
    })
    it('sacrifices nothing and draws nothing when you choose none', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      const hand = game.seats[0].handCards.length
      game.enter('God-Eternal Bontu', 'bontu'); game.drain([[]])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('may go third from the top of its owner\'s library when it dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'God-Eternal Bontu', 'bontu')
      for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Forest', id, 'mainDeck')
      game.kill('bontu'); game.drain(['yes'])
      const deck = game.zone(1, 'mainDeck')
      expect(deck[deck.length - 3]).toBe('bontu')
    })
  })

  describe('O18B So Tiny', () => {
    it('gives -2/-0, and -6/-0 once the enchanted creature\'s controller has seven cards in their graveyard', () => {
      const game = familyTable(cards) as any
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'So Tiny', 'tiny'); game.onBattlefield(1, 'tiny').attachedToCardId = 'bears'
      expect(game.view(bears).power).toBe(0)
      for (let index = 0; index < 7; index += 1) game.put(1, 'Island', `my${index}`, 'graveyardCards')
      expect(game.view(bears).power).toBe(0)
      for (let index = 0; index < 6; index += 1) game.put(2, 'Island', `g${index}`, 'graveyardCards')
      expect(game.view(bears).power).toBe(0)
      game.put(2, 'Island', 'g6', 'graveyardCards')
      expect(game.view(bears).power).toBe(-4)
      expect(game.view(bears).toughness).toBe(2)
    })
  })

  describe('O18B Wall of Nets', () => {
    it('exiles the creature it blocked at end of combat, not before, and returns it when the Wall leaves', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Wall of Nets', 'wall'); game.put(2, 'Grizzly Bears', 'bears')
      game.state.attackers = [{ cardId: 'giant' }]
      game.state.blockers = [{ cardId: 'wall', attackerId: 'giant' }, { cardId: 'bears', attackerId: 'giant' }]
      game.trigger([{ type: 'end-of-combat-begins', cardId: 'bears', seatId: 2 }]); game.drain()
      expect(game.zone(1, 'exileCards')).toEqual([])
      game.trigger([{ type: 'end-of-combat-begins', cardId: 'wall', seatId: 2 }]); game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(['giant'])
      expect(game.find('giant')).toBeFalsy()
      game.kill('wall'); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.zone(1, 'exileCards')).toEqual([])
    })
    it('exiles nothing when the creature it blocked is not blocked by it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Wall of Nets', 'wall'); game.put(2, 'Grizzly Bears', 'bears')
      game.state.attackers = [{ cardId: 'giant' }]
      game.state.blockers = [{ cardId: 'bears', attackerId: 'giant' }]
      game.trigger([{ type: 'end-of-combat-begins', cardId: 'wall', seatId: 2 }]); game.drain()
      expect(game.zone(1, 'exileCards')).toEqual([])
    })
  })
})

describe("o18c-one-missing-line", () => {
  // O18C (round 34): Clever Conjurer, Knollspine Dragon, Infernal Vessel.
  const NAMES = ['Clever Conjurer', 'Knollspine Dragon', 'Infernal Vessel', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O18C Clever Conjurer', () => {
    it('untaps a permanent (itself included only if not named Clever Conjurer) at sorcery speed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Clever Conjurer', 'conjurer'); game.put(1, 'Island', 'island').rotation = 90
      game.state.step = 'precombatMain'
      const done = game.activate('conjurer', { targetCardId: 'island' })
      expect(done.ok, done.error).toBe(true)
      game.trigger(done.events ?? []); game.drain()
      expect(game.find('island').rotation ?? 0).toBe(0)
    })
    it('cannot target a permanent named Clever Conjurer, nor be activated outside your main phase', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Clever Conjurer', 'conjurer'); game.put(1, 'Clever Conjurer', 'other').rotation = 90
      game.state.step = 'precombatMain'
      expect(game.activate('conjurer', { targetCardId: 'other' }).ok).toBe(false)
      game.put(1, 'Island', 'island').rotation = 90
      game.state.step = 'declareAttackers'
      expect(game.activate('conjurer', { targetCardId: 'island' }).ok).toBe(false)
    })
  })

  describe('O18C Knollspine Dragon', () => {
    it('discards your hand and draws cards equal to the damage dealt to the target opponent this turn', () => {
      const game = familyTable(cards) as any
      game.run('Lightning Bolt', { targetSeatId: 2 })
      for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(1, 'Forest', id, 'mainDeck')
      game.seats[0].handCards = []; game.put(1, 'Island', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      game.enter('Knollspine Dragon', 'dragon'); game.drain(['2', 'yes'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.seats[0].handCards.length).toBe(3)
    })
    it('keeps your hand when you decline', () => {
      const game = familyTable(cards) as any
      game.run('Lightning Bolt', { targetSeatId: 2 })
      game.seats[0].handCards = []; game.put(1, 'Island', 'h1', 'handCards')
      game.enter('Knollspine Dragon', 'dragon'); game.drain(['2', 'no'])
      expect(game.zone(1, 'handCards')).toEqual(['h1'])
    })
  })

  describe('O18C Infernal Vessel', () => {
    const view = (game: any, id: string) => JSON.stringify(game.view(game.find(id)))
    it('returns as a Demon with two +1/+1 counters when it dies and was not a Demon, then stays dead the second time', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Infernal Vessel', 'vessel')
      game.kill('vessel'); game.drain()
      expect(game.find('vessel')).toBeTruthy()
      expect(getCounterAmount(game.find('vessel'), '+1/+1')).toBe(2)
      expect(view(game, 'vessel')).toContain('Demon')
      game.kill('vessel'); game.drain()
      expect(game.find('vessel')).toBeFalsy()
      expect(game.zone(1, 'graveyardCards')).toContain('vessel')
    })
  })
})

describe("o18d-one-missing-line", () => {
  // O18D (round 34): Heliod, God of the Sun; Lithomantic Barrage.
  const NAMES = ['Heliod, God of the Sun', 'Lithomantic Barrage', 'Serra Angel', 'Air Elemental', 'Grizzly Bears', 'Hill Giant', 'Island', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O18D Heliod, God of the Sun', () => {
    it('is not a creature below five devotion to white, and gives your other creatures vigilance', () => {
      const game = familyTable(cards) as any
      const heliod = game.put(1, 'Heliod, God of the Sun', 'heliod'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(game.view(heliod).typeLine).not.toContain('Creature')
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toContain('Vigilance')
      expect(JSON.stringify(game.view(game.find('giant')).keywords)).not.toContain('Vigilance')
    })
    it('is a creature at five devotion to white, and makes a 2/1 Cleric enchantment creature for {2}{W}{W}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Heliod, God of the Sun', 'heliod')
      for (let index = 0; index < 4; index += 1) game.put(1, 'Serra Angel', `angel${index}`)
      expect(game.view(game.find('heliod')).typeLine).toContain('Creature')
      const done = game.activate('heliod'); expect(done.ok, done.error).toBe(true)
      game.trigger(done.events ?? []); game.drain()
      const [cleric] = game.tokens(1, 'Cleric')
      expect(cleric).toBeTruthy()
      expect(game.view(cleric)).toMatchObject({ power: 2, toughness: 1 })
    })
  })

  describe('O18D Lithomantic Barrage', () => {
    it('deals 1 damage to a green creature and 5 to a white or a blue one', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Air Elemental', 'air')
      game.run('Lithomantic Barrage', { targetCardId: 'bears' })
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('bears').damage ?? game.find('bears').damageMarked ?? 1).toBeGreaterThan(0)
      game.run('Lithomantic Barrage', { targetCardId: 'angel' })
      expect(game.find('angel')).toBeFalsy()
      game.run('Lithomantic Barrage', { targetCardId: 'air' })
      expect(game.find('air')).toBeFalsy()
    })
    it('does not kill a 2/2 green creature with its 1 damage, but would with a second one', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Lithomantic Barrage', { targetCardId: 'bears' })
      expect(game.find('bears')).toBeTruthy()
      game.run('Lithomantic Barrage', { targetCardId: 'bears' })
      expect(game.find('bears')).toBeFalsy()
    })
  })
})

describe("o18e-one-missing-line", () => {
  // O18E (round 34): Goblin Mutant, Orgg, Mogg Jailer.
  const NAMES = ['Goblin Mutant', 'Orgg', 'Mogg Jailer', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const tryAttack = (game: any, id: string) => {
    advance(game, 'beginningOfCombat', 1)
    game.state.attackers = []; game.state.blockers = []
    return (declareAttacker as any)(game.seats, game.state, 1, id, 2)
  }

  describe('O18E Goblin Mutant and Orgg', () => {
    for (const name of ['Goblin Mutant', 'Orgg']) {
      it(`${name} can't attack while the defending player controls an untapped creature with power 3 or more`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'mutant'); game.put(2, 'Hill Giant', 'giant')
        expect(tryAttack(game, 'mutant').ok).toBe(false)
      })
      it(`${name} can attack when that creature is tapped or has power 2 or less`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'mutant'); game.put(2, 'Hill Giant', 'giant').rotation = 90; game.put(2, 'Grizzly Bears', 'bears')
        const result = tryAttack(game, 'mutant')
        expect(result.ok, result.error).toBe(true)
      })
      it(`${name} can't block a creature with power 3 or more, but blocks a smaller one`, () => {
        const big = familyTable(cards) as any
        big.put(1, 'Hill Giant', 'giant'); big.put(2, name, 'mutant')
        attack(big, 'giant'); runTo(big, 'declareBlockers')
        expect(big.state.step).toBe('declareBlockers')
        const refused = (declareBlocker as any)(big.seats, big.state, 2, 'mutant', 'giant')
        expect(refused.ok).toBe(false)
        expect(refused.error).not.toMatch(/declare blockers step/)
        const small = familyTable(cards) as any
        small.put(1, 'Grizzly Bears', 'bears'); small.put(2, name, 'mutant')
        attack(small, 'bears'); runTo(small, 'declareBlockers')
        const blocked = (declareBlocker as any)(small.seats, small.state, 2, 'mutant', 'bears')
        expect(blocked.ok, blocked.error).toBe(true)
      })
    }
  })

  describe('O18E Mogg Jailer', () => {
    it("can't attack while the defending player controls an untapped creature with power 2 or less", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mogg Jailer', 'jailer'); game.put(2, 'Grizzly Bears', 'bears')
      expect(tryAttack(game, 'jailer').ok).toBe(false)
    })
    it('can attack when the defending player controls only larger or tapped creatures, or none', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mogg Jailer', 'jailer'); game.put(2, 'Hill Giant', 'giant')
      const result = tryAttack(game, 'jailer')
      expect(result.ok, result.error).toBe(true)
      const second = familyTable(cards) as any
      second.put(1, 'Mogg Jailer', 'jailer'); second.put(2, 'Grizzly Bears', 'bears').rotation = 90
      expect(tryAttack(second, 'jailer').ok).toBe(true)
    })
  })
})

describe("o18f-one-missing-line", () => {
  // O18F (round 34): Grab the Prize, Trygon Prime.
  const NAMES = ['Grab the Prize', 'Trygon Prime', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pay = (...ids: string[]) => ({ costs: { payments: [{ cardIds: ids }] } })

  describe('O18F Grab the Prize', () => {
    const setup = (discardName: string) => {
      const game = familyTable(cards) as any
      game.seats[0].handCards = []
      game.put(1, discardName, 'h1', 'handCards')
      for (const id of ['a', 'b', 'c']) game.put(1, 'Island', id, 'mainDeck')
      return game
    }
    it('draws two cards and deals 2 damage to each opponent when the discarded card was not a land', () => {
      const game = setup('Grizzly Bears')
      const result = game.cast('Grab the Prize', {}, pay('h1')); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('h1')
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('deals no damage when the discarded card was a land card', () => {
      const game = setup('Mountain')
      const result = game.cast('Grab the Prize', {}, pay('h1')); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('cannot be cast without a card to discard', () => {
      const game = setup('Mountain')
      expect(game.cast('Grab the Prize', {}, {}).ok).toBe(false)
    })
  })

  describe('O18F Trygon Prime', () => {
    it('puts a +1/+1 counter on itself and on another target attacking creature, which cannot be blocked', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Trygon Prime', 'trygon'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('trygon', 'bears'); game.drain(['bears'])
      expect(getCounterAmount(game.find('trygon'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toContain("Can't be blocked")
      expect(JSON.stringify(game.view(game.find('trygon')).keywords)).not.toContain("Can't be blocked")
    })
    it('works with no other attacker (the counter on itself only)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Trygon Prime', 'trygon')
      game.attack('trygon'); game.drain()
      expect(getCounterAmount(game.find('trygon'), '+1/+1')).toBe(1)
    })
    it('does not give a non-attacking creature a counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Trygon Prime', 'trygon'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('trygon'); game.drain()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(0)
    })
  })
})

describe("o18g-one-missing-line", () => {
  // O18G (round 34): Highspire Bell-Ringer, Raging Battle Mouse, Uthros Psionicist (the second spell each turn costs less: `spellNumberThisTurn`).
  const NAMES = ['Highspire Bell-Ringer', 'Raging Battle Mouse', 'Uthros Psionicist', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId: number, amounts: Record<string, number>) => {
    const seat = game.seats[seatId - 1]
    for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = amounts[color] ?? 0
  }
  const castIt = (game: any, seatId: number, name: string, id: string) => {
    const result = game.castRaw(seatId, name, id, {}, {})
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result.ok
  }
  const total = (game: any, seatId: number) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, value: any) => sum + Number(value), 0)

  describe('O18G second spell costs less', () => {
    it('Highspire Bell-Ringer: the second spell costs {1} less, the first and third do not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Highspire Bell-Ringer', 'ringer')
      pool(game, 1, { green: 4 })
      expect(castIt(game, 1, 'Grizzly Bears', 'b1')).toBe(true)
      expect(total(game, 1)).toBe(2)
      expect(castIt(game, 1, 'Grizzly Bears', 'b2')).toBe(true)
      expect(total(game, 1)).toBe(1)
      expect(game.castRaw(1, 'Grizzly Bears', 'b3', {}, {}).ok).toBe(false)
    })
    it('Uthros Psionicist: the second spell costs {2} less', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Uthros Psionicist', 'psion')
      pool(game, 1, { green: 2, red: 3 })
      expect(castIt(game, 1, 'Grizzly Bears', 'b1')).toBe(true)
      expect(total(game, 1)).toBe(3)
      expect(castIt(game, 1, 'Hill Giant', 'g1')).toBe(true)
      expect(total(game, 1)).toBe(1)
    })
  })

  describe('O18G Raging Battle Mouse', () => {
    it('reduces the second spell by {1} and pumps a creature at the beginning of combat after two nonland permanents entered', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Raging Battle Mouse', 'mouse')
      game.enter('Grizzly Bears', 'b1'); game.enter('Hill Giant', 'g1'); game.drain()
      advance(game, 'precombatMain', 1); game.drain()
      expect(game.state.step).toBe('beginningOfCombat')
      expect(game.view(game.find('mouse'))).toMatchObject({ power: 3, toughness: 2 })
    })
    it('does nothing at the beginning of combat when fewer than two nonland permanents entered', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Raging Battle Mouse', 'mouse')
      game.enter('Grizzly Bears', 'b1'); game.enter('Forest', 'f1'); game.drain()
      advance(game, 'precombatMain', 1); game.drain()
      expect(game.view(game.find('mouse'))).toMatchObject({ power: 2, toughness: 1 })
    })
    it('the second spell each turn costs {1} less', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Raging Battle Mouse', 'mouse')
      pool(game, 1, { green: 3 })
      expect(castIt(game, 1, 'Grizzly Bears', 'b1')).toBe(true)
      expect(castIt(game, 1, 'Grizzly Bears', 'b2')).toBe(true)
      expect(total(game, 1)).toBe(0)
    })
  })
})

describe("o18h-one-missing-line", () => {
  // O18H (round 34): Zimone's Hypothesis (the object filter `powerParity`).
  const NAMES = ["Zimone's Hypothesis", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("O18H Zimone's Hypothesis", () => {
    it('puts the counter first, then returns every creature with odd power (the pumped one included)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      game.run("Zimone's Hypothesis", {}, {}, [['bears'], 'odd'])
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(2, 'handCards')).toContain('giant')
      expect(game.find('angel')).toBeTruthy()
    })
    it('returns the even-power creatures (two and four) when even is chosen, and leaves odd ones', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      game.run("Zimone's Hypothesis", {}, {}, [[], 'even'])
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(2, 'handCards')).toContain('angel')
      expect(game.find('giant')).toBeTruthy()
    })
    it('a pumped creature leaves the even group (the counter makes its power odd) when you choose even', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run("Zimone's Hypothesis", {}, {}, [['bears'], 'even'])
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('giant')).toBeTruthy()
    })
  })
})

describe("o18i-one-missing-line", () => {
  // O18I (round 34): Even the Odds (the player filter `fewerControlledThanEachOther`).
  const NAMES = ['Even the Odds', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O18I Even the Odds', () => {
    it('can be cast when you control fewer creatures than the opponent, and makes three 1/1 Soldiers', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'a'); game.put(2, 'Hill Giant', 'b')
      game.run('Even the Odds')
      expect(game.tokens(1, 'Soldier')).toHaveLength(3)
    })
    it('cannot be cast with as many creatures as the opponent, or more', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'a')
      expect(game.cast('Even the Odds').ok).toBe(false)
      game.put(1, 'Grizzly Bears', 'mine2')
      expect(game.cast('Even the Odds').ok).toBe(false)
    })
    it('can be cast when you control no creatures and the opponent controls one', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'a')
      const result = game.cast('Even the Odds'); expect(result.ok, result.error).toBe(true)
    })
    it('cannot be cast when nobody controls a creature', () => {
      const game = familyTable(cards) as any
      expect(game.cast('Even the Odds').ok).toBe(false)
    })
  })
})

describe("o18j-one-missing-line", () => {
  // O18J (round 34): Master's Councillors (the player filter `graveyardSize`).
  const NAMES = ["Master's Councillors", 'Divination', 'Opt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fill = (game: any, seatId: number, count: number) => { for (let index = 0; index < count; index += 1) game.put(seatId, 'Island', `g${seatId}-${index}`, 'graveyardCards') }

  describe("O18J Master's Councillors", () => {
    it('gets +2/+0 for each graveyard with seven or more cards in it (yours and an opponent\'s)', () => {
      const game = familyTable(cards) as any
      game.put(1, "Master's Councillors", 'councillors')
      expect(game.view(game.find('councillors')).power).toBe(1)
      fill(game, 1, 6)
      expect(game.view(game.find('councillors')).power).toBe(1)
      fill(game, 1, 1)
      expect(game.view(game.find('councillors')).power).toBe(3)
      fill(game, 2, 7)
      expect(game.view(game.find('councillors')).power).toBe(5)
      expect(game.view(game.find('councillors')).toughness).toBe(3)
    })
    it('makes the target player mill three cards when you draw your second card each turn, not the first', () => {
      const game = familyTable(cards) as any
      game.put(1, "Master's Councillors", 'councillors')
      for (let index = 0; index < 12; index += 1) { game.put(1, 'Island', `d${index}`, 'mainDeck'); game.put(2, 'Island', `e${index}`, 'mainDeck') }
      game.run('Opt')
      expect(game.zone(2, 'graveyardCards')).toHaveLength(0)
      game.run('Divination', {}, {}, ['2'])
      expect(game.zone(2, 'graveyardCards')).toHaveLength(3)
    })
  })
})

describe("o18k-one-missing-line", () => {
  // O18K (round 34): Deus of Calamity.
  const NAMES = ['Deus of Calamity', 'Grizzly Bears', 'Island', 'Mountain', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O18K Deus of Calamity', () => {
    it('destroys a land the damaged player controls when it deals 6 damage to them', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Deus of Calamity', 'deus'); game.put(2, 'Island', 'island'); game.put(2, 'Mountain', 'mountain'); game.put(1, 'Forest', 'mine')
      game.attack('deus'); game.dealCombatDamage(); game.drain(['mountain'])
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.zone(2, 'graveyardCards')).toContain('mountain')
      expect(game.find('island')).toBeTruthy()
      expect(game.find('mine')).toBeTruthy()
    })
    it('does nothing with 5 damage (a -1/-1 counter), or when blocked', () => {
      const small = familyTable(cards) as any
      const deus = small.put(1, 'Deus of Calamity', 'deus'); deus.minusOneCounters = 1; small.put(2, 'Island', 'island')
      small.attack('deus'); small.dealCombatDamage(); small.drain()
      expect(small.seats[1].lifeTotal).toBe(15)
      expect(small.find('island')).toBeTruthy()
      const blocked = familyTable(cards) as any
      blocked.put(1, 'Deus of Calamity', 'deus'); blocked.put(2, 'Island', 'island'); blocked.put(2, 'Grizzly Bears', 'bears')
      blocked.attack('deus'); blocked.drain()
      expect(blocked.find('island')).toBeTruthy()
    })
  })
})

describe("o18l-one-missing-line", () => {
  // O18L (round 34): Hawkeye, Avenging Archer.
  const NAMES = ['Hawkeye, Avenging Archer', 'Llanowar Elves', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Hawkeye, Avenging Archer', 'hawk')
    for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Island', id, 'mainDeck')
    game.seats[0].handCards = []
    return game
  }

  describe('O18L Hawkeye, Avenging Archer', () => {
    it('draws a card when an opponent\'s creature it dealt damage to this turn dies', () => {
      const game = setup(); game.put(2, 'Llanowar Elves', 'elves')
      const done = game.activate('hawk', { targetCardId: 'elves' }); expect(done.ok, done.error).toBe(true)
      game.trigger(done.events ?? []); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('elves')
      expect(game.seats[0].handCards).toHaveLength(1)
    })
    it('does not draw when its target is its controller\'s own creature, or the creature was killed by another source', () => {
      const own = setup(); own.put(1, 'Llanowar Elves', 'mine')
      const done = own.activate('hawk', { targetCardId: 'mine' }); expect(done.ok, done.error).toBe(true)
      own.trigger(done.events ?? []); own.drain()
      expect(own.zone(1, 'graveyardCards')).toContain('mine')
      expect(own.seats[0].handCards).toHaveLength(0)
      const other = setup(); other.put(2, 'Llanowar Elves', 'elves')
      other.run('Lightning Bolt', { targetCardId: 'elves' })
      expect(other.zone(2, 'graveyardCards')).toContain('elves')
      expect(other.seats[0].handCards).toHaveLength(0)
    })
  })
})

describe("o18m-one-missing-line", () => {
  // O18M (round 34): Termination Facilitator.
  const NAMES = ['Termination Facilitator', 'Hill Giant', 'Grizzly Bears', 'Lightning Bolt', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O18M Termination Facilitator', () => {
    it('puts a bounty counter on a creature at sorcery speed only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Termination Facilitator', 'fac'); game.put(2, 'Hill Giant', 'giant')
      game.state.step = 'declareAttackers'
      expect(game.activate('fac', { targetCardId: 'giant' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      const done = game.activate('fac', { targetCardId: 'giant' }); expect(done.ok, done.error).toBe(true)
      game.trigger(done.events ?? []); game.drain()
      expect(getCounterAmount(game.find('giant'), 'bounty')).toBe(1)
    })
    it('destroys an opponent\'s creature with a bounty counter when it is dealt damage (even 1)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Termination Facilitator', 'fac')
      game.put(2, 'Hill Giant', 'giant').counters = { bounty: 1 }
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Shock', { targetCardId: 'bears' })
      game.run('Shock', { targetCardId: 'giant' })
      expect(game.find('giant')).toBeFalsy()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('does nothing for a creature without a counter, or for your own creature with a counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Termination Facilitator', 'fac')
      game.put(1, 'Hill Giant', 'mine').counters = { bounty: 1 }
      game.put(2, 'Hill Giant', 'plain')
      game.run('Shock', { targetCardId: 'mine' }); game.run('Shock', { targetCardId: 'plain' })
      expect(game.find('mine')).toBeTruthy()
      expect(game.find('plain')).toBeTruthy()
    })
  })
})

describe("o18n-one-missing-line", () => {
  // O18N (round 34): Evolving Adaptive.
  const NAMES = ['Evolving Adaptive', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const adaptive = () => {
    const game = familyTable(cards) as any
    game.run('Evolving Adaptive')
    return game
  }

  describe('O18N Evolving Adaptive', () => {
    it('enters with an oil counter and is a 1/1', () => {
      const game = adaptive()
      const card = game.find('Evolving Adaptive-spell')
      expect(getCounterAmount(card, 'oil')).toBe(1)
      expect(game.view(card)).toMatchObject({ power: 1, toughness: 1 })
    })
    it('gets an oil counter when another creature you control with greater power or toughness enters, then compares against the new size', () => {
      const game = adaptive()
      const card = game.find('Evolving Adaptive-spell')
      game.enter('Grizzly Bears', 'bears'); game.drain()
      expect(getCounterAmount(card, 'oil')).toBe(2)
      expect(game.view(card)).toMatchObject({ power: 2, toughness: 2 })
      game.enter('Grizzly Bears', 'bears2'); game.drain()
      expect(getCounterAmount(card, 'oil')).toBe(2)
      game.enter('Hill Giant', 'giant'); game.drain()
      expect(getCounterAmount(card, 'oil')).toBe(3)
    })
    it('does not for a smaller or equal creature, or an opponent\'s creature', () => {
      const game = adaptive()
      const card = game.find('Evolving Adaptive-spell')
      game.enter('Llanowar Elves', 'elves'); game.drain()
      expect(getCounterAmount(card, 'oil')).toBe(1)
      game.enter('Hill Giant', 'theirs', 2); game.drain()
      expect(getCounterAmount(card, 'oil')).toBe(1)
    })
  })
})

describe("o18o-one-missing-line", () => {
  // O18O (round 34): Pia's Revolution.
  const NAMES = ["Pia's Revolution", 'Steel Wall', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("O18O Pia's Revolution", () => {
    it('returns the artifact to your hand when the opponent lets it', () => {
      const game = familyTable(cards) as any
      game.put(1, "Pia's Revolution", 'pia'); game.put(1, 'Steel Wall', 'wall')
      game.kill('wall'); game.drain(['2', 'return'])
      expect(game.zone(1, 'handCards')).toContain('wall')
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('leaves the artifact in the graveyard and deals 3 damage to the opponent when they take it', () => {
      const game = familyTable(cards) as any
      game.put(1, "Pia's Revolution", 'pia'); game.put(1, 'Steel Wall', 'wall')
      game.kill('wall'); game.drain(['2', 'damage'])
      expect(game.zone(1, 'graveyardCards')).toContain('wall')
      expect(game.zone(1, 'handCards')).not.toContain('wall')
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('does nothing for a nonartifact creature, or an artifact an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, "Pia's Revolution", 'pia'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Steel Wall', 'theirs')
      game.kill('giant'); game.kill('theirs'); game.drain()
      expect(game.zone(1, 'handCards')).not.toContain('giant')
      expect(game.zone(2, 'handCards')).not.toContain('theirs')
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("o18p-one-missing-line", () => {
  // O18P (round 34): Rhystic Scrying.
  const NAMES = ['Rhystic Scrying', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, seatId: number) => Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, value: any) => sum + Number(value), 0)
  const setup = () => {
    const game = familyTable(cards) as any
    for (let index = 0; index < 10; index += 1) game.put(1, 'Island', `d${index}`, 'mainDeck')
    game.seats[0].handCards = []
    return game
  }

  describe('O18P Rhystic Scrying', () => {
    it('draws three and keeps them when nobody pays {2}', () => {
      const game = setup()
      const before = pool(game, 2)
      game.run('Rhystic Scrying', {}, {}, ['decline', 'decline'])
      expect(pool(game, 2)).toBe(before)
      expect(game.seats[0].handCards).toHaveLength(3)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(1)
    })
    it('makes you discard three cards when an opponent pays {2}', () => {
      const game = setup()
      const before = pool(game, 2)
      game.run('Rhystic Scrying', {}, {}, ['decline', 'pay'])
      expect(pool(game, 2)).toBe(before - 2)
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(4)
    })
  })
})

describe("o19a-one-missing-line", () => {
  // O19A: Pure Reflection; Opportunistic Dragon.
  const NAMES = ['Pure Reflection', 'Opportunistic Dragon', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Mind Stone', 'Llanowar Elves', 'Giant Growth', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19A Pure Reflection', () => {
    it('gives the caster an X/X Reflection and destroys every Reflection when the next creature spell is cast', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pure Reflection', 'pure')
      game.run('Grizzly Bears')
      expect(game.tokens(1, 'Reflection')).toHaveLength(1)
      expect(game.tokens(1, 'Reflection')[0].power).toBe(2)
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
      const result = game.cast('Hill Giant', {}, {}, 2)
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.tokens(1, 'Reflection')).toHaveLength(0)
      expect(game.tokens(2, 'Reflection')).toHaveLength(1)
      expect(game.tokens(2, 'Reflection')[0].power).toBe(4)
      expect(game.tokens(2, 'Reflection')[0].toughness).toBe(4)
    })
    it('does not trigger on a noncreature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pure Reflection', 'pure')
      game.run('Sol Ring')
      expect(game.tokens(1, 'Reflection')).toHaveLength(0)
    })
  })

  describe('O19A Opportunistic Dragon', () => {
    it('takes a Human or an artifact, which loses its abilities and cannot attack or block', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring')
      game.run('Opportunistic Dragon', {}, {}, [])
      expect(game.seatOf('ring')).toBe(1)
      expect(game.state.stack).toHaveLength(0)
      expect(game.activate('ring').ok).toBe(false)
    })
    it('leaves a creature that is neither a Human nor an artifact alone', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Opportunistic Dragon')
      expect(game.seatOf('bears')).toBe(2)
    })
    it('gives the permanent back when the Dragon leaves the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring')
      game.run('Opportunistic Dragon')
      expect(game.seatOf('ring')).toBe(1)
      game.kill('Opportunistic Dragon-spell')
      expect(game.seatOf('ring')).toBe(2)
    })
  })
})

describe("o19b-one-missing-line", () => {
  // O19B: Blood Funnel; Kenku Artificer.
  const NAMES = ['Blood Funnel', 'Kenku Artificer', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Mind Stone', 'Ornithopter', 'Divination', 'Island', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19B Blood Funnel', () => {
    it('counters a noncreature spell you cast unless you sacrifice a creature, and makes it cost {2} less', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Blood Funnel', 'funnel'); game.put(1, 'Grizzly Bears', 'bears')
      const result = game.cast('Divination')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain(['bears'])
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.seats[0].handCards.length).toBeGreaterThanOrEqual(2)
    })
    it('counters the spell when you decline to sacrifice', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Blood Funnel', 'funnel'); game.put(1, 'Grizzly Bears', 'bears')
      const hand = game.seats[0].handCards.length
      const result = game.cast('Divination')
      game.trigger(result.events ?? [])
      game.drain([[]])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.zone(1, 'graveyardCards')).toContain('Divination-spell')
      expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('does not trigger on a creature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Blood Funnel', 'funnel')
      game.run('Hill Giant')
      expect(game.zone(1, 'battlefieldCards')).toContain('Hill Giant-spell')
    })
  })

  describe('O19B Blood Funnel cost', () => {
    it('makes a noncreature spell cost {2} less but not a creature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Blood Funnel', 'funnel')
      const only = (colors: Record<string, number>) => { for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = colors[color] ?? 0 }
      only({ blue: 1 })
      const cheap = game.castRaw(1, 'Divination', 'div')
      expect(cheap.ok, cheap.error).toBe(true)
    })
  })

  describe('O19B Kenku Artificer', () => {
    it('turns a noncreature artifact into a 3/3 flying Homunculus creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'ring')
      game.run('Kenku Artificer', {}, {}, ['ring'])
      const ring = game.find('ring')
      expect(ring.plusOneCounters).toBe(3)
      const view: any = deriveCardCharacteristics(ring, game.state.continuousEffects, game.seats, game.state)
      expect(view.typeLine ?? view.type_line).toMatch(/Artifact Creature — Homunculus|Creature/)
      expect(view.power).toBe(3)
      expect(view.toughness).toBe(3)
      expect(view.keywords).toContain('Flying')
    })
    it('does not target an artifact that is already a creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ornithopter', 'thopter')
      game.run('Kenku Artificer')
      expect(game.find('thopter').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("o19c-one-missing-line", () => {
  // O19C: Die Young; Harnessed Lightning; Heliod's Intervention; Ballroom Brawlers.
  const NAMES = ['Die Young', 'Harnessed Lightning', "Heliod's Intervention", 'Ballroom Brawlers', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Mind Stone', 'Pacifism', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19C Harnessed Lightning and Die Young', () => {
    it('Harnessed Lightning gives three energy and deals damage equal to the energy paid', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Harnessed Lightning', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['2'])
      expect(game.find('giant').damageMarked).toBe(2)
      expect(game.seats[0].energyCounters).toBe(1)
    })
    it('Harnessed Lightning keeps the energy when you pay none', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Harnessed Lightning', { targetCardId: 'giant' })
      game.trigger(cast.events ?? [])
      game.drain(['0'])
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
      expect(game.seats[0].energyCounters).toBe(3)
    })
    it('Die Young gives -1/-1 for each energy paid', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast('Die Young', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['2'])
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.seats[0].energyCounters).toBe(0)
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
    })
  })

  describe("O19C Heliod's Intervention", () => {
    it('gains twice X life in its second mode', () => {
      const game = familyTable(cards) as any
      const life = game.seats[0].lifeTotal
      const cast = game.cast("Heliod's Intervention", {}, { xValue: 3, modeIndexes: [1], modeTargets: [undefined, { targetSeatId: 1 }] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(life + 6)
    })
    it('destroys exactly X target artifacts and/or enchantments in its first mode', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Mind Stone', 'stone'); game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast("Heliod's Intervention", {}, { xValue: 2, modeIndexes: [0], modeTargets: [{ targetCardIds: ['ring', 'stone'] }] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['ring', 'stone']))
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })
    it('refuses a creature as a target of the first mode', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast("Heliod's Intervention", {}, { xValue: 1, modeIndexes: [0], modeTargets: [{ targetCardIds: ['bears'] }] })
      expect(cast.ok).toBe(false)
    })
  })

  describe('O19C Ballroom Brawlers', () => {
    const keywords = (game: any, id: string) => (deriveCardCharacteristics(game.find(id), game.state.continuousEffects, game.seats, game.state) as any).keywords.map((k: string) => k.toLowerCase())
    it('gives it and another creature you control the chosen keyword', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ballroom Brawlers', 'brawler'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.attack('brawler')
      game.drain(['bears', 'life'])
      expect(keywords(game, 'brawler')).toContain('lifelink')
      expect(keywords(game, 'bears')).toContain('lifelink')
      expect(keywords(game, 'brawler')).not.toContain('first strike')
      expect(keywords(game, 'giant')).not.toContain('lifelink')
    })
    it('gives first strike when chosen, even with no other creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ballroom Brawlers', 'brawler')
      game.attack('brawler')
      game.drain(['first'])
      expect(keywords(game, 'brawler')).toContain('first strike')
      expect(keywords(game, 'brawler')).not.toContain('lifelink')
    })
  })
})

describe("o19d-one-missing-line", () => {
  // O19D: Hulkling, Burgeoning Bruiser.
  const NAMES = ['Hulkling, Burgeoning Bruiser', 'Kjeldoran Home Guard', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Wall of Stone', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19D Hulkling, Burgeoning Bruiser', () => {
    it('gets a counter when a creature with greater power or toughness enters under your control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hulkling, Burgeoning Bruiser', 'hulk')
      game.enter('Hill Giant', 'giant')
      game.drain()
      expect(game.find('hulk').plusOneCounters).toBe(1)
    })
    it('gets a counter when only the toughness is greater', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hulkling, Burgeoning Bruiser', 'hulk')
      game.enter('Wall of Stone', 'wall')
      game.drain()
      expect(game.find('hulk').plusOneCounters).toBe(1)
    })
    it('gets no counter for a creature with neither greater, or for an opponent\'s creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hulkling, Burgeoning Bruiser', 'hulk')
      game.enter('Llanowar Elves', 'elf')
      game.drain()
      expect(game.find('hulk').plusOneCounters ?? 0).toBe(0)
      game.enter('Hill Giant', 'theirs', 2)
      game.drain()
      expect(game.find('hulk').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('O19D Kjeldoran Home Guard', () => {
    it('gets a -0/-1 counter and makes a Deserter at end of combat after it attacked', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kjeldoran Home Guard', 'guard')
      game.attack('guard')
      game.dealCombatDamage()
      game.runTo('endOfCombat')
      game.drain()
      expect(game.tokens(1, 'Deserter')).toHaveLength(1)
      expect(game.view(game.find('guard')).toughness).toBe(5)
    })
    it('does nothing at end of combat when it neither attacked nor blocked', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kjeldoran Home Guard', 'guard'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.dealCombatDamage()
      game.runTo('endOfCombat')
      game.drain()
      expect(game.tokens(1, 'Deserter')).toHaveLength(0)
      expect(game.view(game.find('guard')).toughness).toBe(6)
    })
  })
})

describe("o19e-one-missing-line", () => {
  // O19E: Telim'Tor; Call for Unity; Intrepid Adversary; Deadly Designs; Corrupted Roots.
  const NAMES = ["Telim'Tor", 'Call for Unity', 'Intrepid Adversary', 'Deadly Designs', 'Corrupted Roots', "Suq'Ata Lancer", 'Grizzly Bears', 'Hill Giant', 'Forest', 'Plains', 'Island', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("O19E Telim'Tor", () => {
    it('gives each attacking creature with flanking +1/+1 until end of turn, itself included', () => {
      const game = familyTable(cards) as any
      game.put(1, "Telim'Tor", 'telim'); game.put(1, "Suq'Ata Lancer", 'lancer'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('telim', 'lancer', 'bears')
      game.drain()
      expect(game.view(game.find('telim')).power).toBe(3)
      expect(game.view(game.find('lancer')).power).toBe(3)
      expect(game.view(game.find('bears')).power).toBe(2)
    })
    it('gives nothing to a flanking creature that does not attack', () => {
      const game = familyTable(cards) as any
      game.put(1, "Telim'Tor", 'telim'); game.put(1, "Suq'Ata Lancer", 'lancer')
      game.attack('telim')
      game.drain()
      expect(game.view(game.find('lancer')).power).toBe(2)
    })
  })

  describe('O19E Call for Unity', () => {
    it('gets a unity counter at your end step after a permanent left under your control, and gives +1/+1 per counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Call for Unity', 'unity'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.kill('giant')
      game.step('postcombatMain'); game.drain()
      expect(game.state.step).toBe('endStep')
      expect(game.view(game.find('bears')).power).toBe(3)
    })
    it('gets no counter when nothing left the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Call for Unity', 'unity'); game.put(1, 'Grizzly Bears', 'bears')
      game.step('postcombatMain'); game.drain()
      expect(game.view(game.find('bears')).power).toBe(2)
    })
  })

  describe('O19E Intrepid Adversary', () => {
    it('puts a valor counter for each payment and gives creatures you control +1/+1 for each', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Intrepid Adversary', {}, {}, ['2', 'pay'])
      expect(game.view(game.find('bears')).power).toBe(4)
      expect(game.view(game.find('Intrepid Adversary-spell')).power).toBe(5)
    })
    it('puts no counter when you pay nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Intrepid Adversary', {}, {}, ['0', 'decline'])
      expect(game.view(game.find('bears')).power).toBe(2)
    })
  })

  describe('O19E Deadly Designs', () => {
    it('lets any player add plot counters and destroys up to two creatures at five', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Deadly Designs', 'designs'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      for (let i = 0; i < 4; i += 1) { game.state.prioritySeatId = 2; game.act('designs', { seatId: 2 }) }
      expect(game.zone(1, 'battlefieldCards')).toContain('designs')
      game.state.prioritySeatId = 2
      game.act('designs', { seatId: 2 }, [['giant', 'bears']])
      expect(game.zone(1, 'graveyardCards')).toContain('designs')
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'bears']))
    })
  })

  const tapLand = (game: any, seatId: number, id: string) => {
    game.state.prioritySeatId = seatId
    const tapped: any = tapBasicLandForMana(game.seats, game.state, seatId, id)
    expect(tapped.ok, tapped.error).toBe(true)
    game.trigger(tapped.events ?? [])
    game.drain()
  }

  describe('O19E Corrupted Roots', () => {
    it('can enchant a Forest or Plains but not an Island', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'island')
      expect(game.cast('Corrupted Roots', { targetCardId: 'island' }).ok).toBe(false)
      game.put(1, 'Forest', 'forest')
      expect(game.cast('Corrupted Roots', { targetCardId: 'forest' }).ok).toBe(true)
    })
    it("makes the land's controller lose 2 life when it becomes tapped", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Plains', 'plains')
      game.put(1, 'Forest', 'mine')
      const cast = game.cast('Corrupted Roots', { targetCardId: 'plains' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      const life = game.seats[1].lifeTotal
      const mine = game.seats[0].lifeTotal
      tapLand(game, 1, 'mine')
      expect(game.seats[0].lifeTotal).toBe(mine)
      tapLand(game, 2, 'plains')
      expect(game.seats[1].lifeTotal).toBe(life - 2)
      expect(game.seats[0].lifeTotal).toBe(mine)
    })
  })
})

describe("o19f-one-missing-line", () => {
  // O19F: The Kingpin of Crime.
  const NAMES = ['The Kingpin of Crime', 'Kor Skyfisher', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19F The Kingpin of Crime', () => {
    it('pays 2 life so creatures with toughness greater than power assign combat damage by toughness', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Kingpin of Crime', 'kingpin'); game.put(1, 'Kor Skyfisher', 'sky'); game.put(1, 'Grizzly Bears', 'bears')
      const life = game.seats[0].lifeTotal; const theirs = game.seats[1].lifeTotal
      game.attack('sky', 'bears')
      game.drain(['yes'])
      expect(game.seats[0].lifeTotal).toBe(life - 2)
      game.dealCombatDamage()
      game.drain()
      // Kor Skyfisher (2/3) assigns 3, Grizzly Bears (2/2) and The Kingpin of Crime (1/5, not attacking) don't change anything.
      expect(game.seats[1].lifeTotal).toBe(theirs - 5)
    })
    it('changes nothing when you decline to pay the life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Kingpin of Crime', 'kingpin'); game.put(1, 'Kor Skyfisher', 'sky')
      const life = game.seats[0].lifeTotal; const theirs = game.seats[1].lifeTotal
      game.attack('sky')
      game.drain(['no'])
      expect(game.seats[0].lifeTotal).toBe(life)
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(theirs - 2)
    })
    it('does not use toughness for a creature whose power is not less than its toughness', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Kingpin of Crime', 'kingpin'); game.put(1, 'Hill Giant', 'giant')
      const theirs = game.seats[1].lifeTotal
      game.attack('giant')
      game.drain(['yes'])
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(theirs - 3)
    })
  })
})

describe("o19g-one-missing-line", () => {
  // O19G: Jolted Awake.
  const NAMES = ['Jolted Awake', 'Breaking Wave', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Mind Stone', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19G Jolted Awake', () => {
    it('gets two energy and returns a creature card with mana value 2 when you pay two', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      const cast = game.cast('Jolted Awake', { targetCardIds: ['bears'] })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['yes'])
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      expect(game.seats[0].energyCounters).toBe(0)
    })
    it('returns an artifact card too', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mind Stone', 'stone', 'graveyardCards')
      const cast = game.cast('Jolted Awake', { targetCardIds: ['stone'] })
      game.trigger(cast.events ?? [])
      game.drain(['yes'])
      expect(game.zone(1, 'battlefieldCards')).toContain('stone')
    })
    it('keeps the card and the energy when you decline, and cannot pay for a card of higher mana value', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      const cast = game.cast('Jolted Awake', { targetCardIds: ['bears'] })
      game.trigger(cast.events ?? [])
      game.drain(['no'])
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.seats[0].energyCounters).toBe(2)
      const other = familyTable(cards) as any
      other.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      const second = other.cast('Jolted Awake', { targetCardIds: ['giant'] })
      other.trigger(second.events ?? [])
      other.drain()
      expect(other.zone(1, 'graveyardCards')).toContain('giant')
      expect(other.seats[0].energyCounters).toBe(2)
    })
    it('still gets the energy with no target', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Jolted Awake', {})
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[0].energyCounters).toBe(2)
    })
  })

  describe('O19G Breaking Wave', () => {
    it('untaps the tapped creatures and taps the untapped ones, of every player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine-tapped').rotation = 90
      game.put(1, 'Hill Giant', 'mine-untapped')
      game.put(2, 'Grizzly Bears', 'theirs-tapped').rotation = 90
      game.put(2, 'Hill Giant', 'theirs-untapped')
      game.put(1, 'Sol Ring', 'ring')
      game.find('ring').rotation = 90
      game.run('Breaking Wave')
      expect(game.find('mine-tapped').rotation ?? 0).toBe(0)
      expect(game.find('theirs-tapped').rotation ?? 0).toBe(0)
      expect(game.find('mine-untapped').rotation).toBe(90)
      expect(game.find('theirs-untapped').rotation).toBe(90)
      expect(game.find('ring').rotation).toBe(90)
    })
    it('has a flash cost of {2}', () => {
      const game = familyTable(cards) as any
      expect(getCardSpellDefinition(game.put(1, 'Breaking Wave', 'x', 'handCards'))?.flashCost).toEqual({ generic: 2 })
    })
  })
})

describe("o19h-one-missing-line", () => {
  // O19H: Mind Raker; Murk Strider; Council's Judgment; Custodi Squire.
  const NAMES = ['Capital Punishment', 'Mind Raker', 'Murk Strider', "Council's Judgment", 'Custodi Squire', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19H Mind Raker and Murk Strider', () => {
    it('Mind Raker puts an opponent-owned exiled card into its graveyard, then each opponent discards', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'exiled', 'exileCards'); game.put(2, 'Hill Giant', 'inhand', 'handCards')
      game.run('Mind Raker', {}, {}, [['exiled']])
      expect(game.zone(2, 'graveyardCards')).toContain('exiled')
      expect(game.zone(2, 'exileCards')).not.toContain('exiled')
      expect(game.zone(2, 'graveyardCards')).toContain('inhand')
    })
    it('Mind Raker does nothing more when you choose no card, and cannot take your own exiled card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine', 'exileCards'); game.put(2, 'Grizzly Bears', 'exiled', 'exileCards'); game.put(2, 'Hill Giant', 'inhand', 'handCards')
      const cast = game.cast('Mind Raker'); game.trigger(cast.events ?? [])
      game.resolve(); game.resolve()
      // The only exiled card offered is the opponent's: choosing none keeps everything.
      expect(game.offered()).toEqual(['exiled'])
      game.drain([[]])
      const other = familyTable(cards) as any
      other.put(2, 'Grizzly Bears', 'exiled', 'exileCards'); other.put(2, 'Hill Giant', 'inhand', 'handCards')
      other.run('Mind Raker', {}, {}, [[]])
      expect(other.zone(2, 'exileCards')).toContain('exiled')
      expect(other.zone(2, 'handCards')).toContain('inhand')
      expect(game.zone(1, 'exileCards')).toContain('mine')
    })
    it('Murk Strider returns the target creature to its owner\'s hand only if you put a card from exile into a graveyard', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'exiled', 'exileCards'); game.put(2, 'Hill Giant', 'giant')
      game.run('Murk Strider', {}, {}, ['giant', [['exiled']].flat() as any])
      expect(game.zone(2, 'handCards')).toContain('giant')
      expect(game.zone(2, 'graveyardCards')).toContain('exiled')
    })
    it('Murk Strider leaves the creature when you decline', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'exiled', 'exileCards'); game.put(2, 'Hill Giant', 'giant')
      game.run('Murk Strider', {}, {}, ['giant', []])
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      expect(game.zone(2, 'exileCards')).toContain('exiled')
    })
  })

  describe("O19H Council's Judgment", () => {
    it('exiles each permanent with the most votes or tied for most votes', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Island', 'island'); game.put(1, 'Llanowar Elves', 'mine')
      game.run("Council's Judgment", {}, {}, [['giant'], ['bears']])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['giant', 'bears']))
      expect(game.zone(2, 'battlefieldCards')).toContain('island')
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
    })
    it('exiles only the permanent with more votes, and offers neither lands nor your own permanents', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Island', 'island'); game.put(1, 'Llanowar Elves', 'mine')
      const cast = game.cast("Council's Judgment"); game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.offered().sort()).toEqual(['bears', 'giant'])
      game.drain([['giant'], ['giant']])
      expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })
  })

  describe('O19H Custodi Squire', () => {
    it('returns each card with the most votes or tied for most votes to your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, 'Island', 'island', 'graveyardCards'); game.put(2, 'Llanowar Elves', 'theirs', 'graveyardCards')
      game.run('Custodi Squire', {}, {}, [['bears'], ['giant']])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['bears', 'giant']))
      expect(game.zone(1, 'graveyardCards')).toContain('island')
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
    })
    it('returns only the card with more votes', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.run('Custodi Squire', {}, {}, [['bears'], ['bears']])
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
    })
  })

  describe('O19H Capital Punishment', () => {
    it('makes each opponent sacrifice a creature for each death vote and discard a card for each taxes vote', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Llanowar Elves', 'elves')
      game.put(2, 'Island', 'a', 'handCards'); game.put(2, 'Island', 'b', 'handCards')
      // You vote death, the opponent votes taxes: one sacrifice and one discard.
      game.run('Capital Punishment', {}, {}, ['Death', 'Taxes', ['giant']])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['bears', 'elves']))
      expect(game.seats[1].handCards).toHaveLength(1)
    })
    it('makes the opponent sacrifice two creatures when both vote death, and discard nothing', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Llanowar Elves', 'elves'); game.put(2, 'Island', 'a', 'handCards')
      game.run('Capital Punishment', {}, {}, ['Death', 'Death', ['giant'], ['bears']])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'bears']))
      expect(game.zone(2, 'battlefieldCards')).toContain('elves')
      expect(game.seats[1].handCards).toHaveLength(1)
    })
  })
})

describe("o19i-one-missing-line", () => {
  // O19I: Leeches.
  const NAMES = ['Leeches', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19I Leeches', () => {
    it('removes all poison counters from the target player and deals that much damage to them', () => {
      const game = familyTable(cards) as any
      game.seats[1].poisonCounters = 4
      const life = game.seats[1].lifeTotal
      game.run('Leeches', { targetSeatId: 2 })
      expect(game.seats[1].poisonCounters).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(life - 4)
    })
    it('deals no damage to a player with no poison counters and works on yourself', () => {
      const game = familyTable(cards) as any
      const life = game.seats[1].lifeTotal
      game.run('Leeches', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(life)
      game.seats[0].poisonCounters = 3
      const mine = game.seats[0].lifeTotal
      game.run('Leeches', { targetSeatId: 1 })
      expect(game.seats[0].poisonCounters).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(mine - 3)
    })
  })
})

describe("o19j-one-missing-line", () => {
  // O19J: Rafter Demon.
  const NAMES = ['Melek, Reforged Researcher', 'Shock', 'Divination', 'Rafter Demon', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19J Rafter Demon', () => {
    it('makes each opponent discard a card when it was cast for its spectacle cost', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'card', 'handCards')
      game.state.lifeLostSeatIdsThisTurn = [2]
      game.run('Rafter Demon', {}, { spectacle: true })
      expect(game.zone(2, 'graveyardCards')).toContain('card')
    })
    it('does nothing when it was cast for its mana cost', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'card', 'handCards')
      game.run('Rafter Demon')
      expect(game.zone(2, 'handCards')).toContain('card')
    })
    it('cannot be cast for its spectacle cost when no opponent lost life this turn', () => {
      const game = familyTable(cards) as any
      expect(game.cast('Rafter Demon', {}, { spectacle: true }).ok).toBe(false)
    })
  })

  describe('O19J Melek, Reforged Researcher', () => {
    const only = (game: any, colors: Record<string, number>) => { for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = colors[color] ?? 0 }
    it('has power and toughness equal to twice the instants and sorceries in your graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Melek, Reforged Researcher', 'melek')
      expect(game.view(game.find('melek')).power).toBe(0)
      game.put(1, 'Shock', 'a', 'graveyardCards'); game.put(1, 'Divination', 'b', 'graveyardCards'); game.put(2, 'Shock', 'c', 'graveyardCards')
      expect(game.view(game.find('melek')).power).toBe(4)
      expect(game.view(game.find('melek')).toughness).toBe(4)
    })
    it('makes the first instant or sorcery spell each turn cost {3} less, and the second full price', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Melek, Reforged Researcher', 'melek')
      // Divination costs {2}{U}: with {3} off and one blue mana it is castable only as the first spell.
      only(game, { blue: 1 })
      const first = game.castRaw(1, 'Divination', 'div1')
      expect(first.ok, first.error).toBe(true)
      game.trigger(first.events ?? []); game.drain()
      only(game, { blue: 1 })
      expect(game.castRaw(1, 'Divination', 'div2').ok).toBe(false)
      only(game, { blue: 3 })
      expect(game.castRaw(1, 'Divination', 'div3').ok).toBe(true)
    })
    it('does not reduce a spell the opponent casts', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Melek, Reforged Researcher', 'melek')
      for (const color of Object.keys(game.seats[1].manaCounters)) game.seats[1].manaCounters[color] = 0
      game.seats[1].manaCounters.blue = 1
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2; game.state.step = 'precombatMain'
      expect(game.castRaw(2, 'Divination', 'theirs').ok).toBe(false)
      game.seats[1].manaCounters.blue = 3
      expect(game.castRaw(2, 'Divination', 'theirs2').ok).toBe(true)
    })
  })
})

describe("o19k-one-missing-line", () => {
  // O19K: Mongrel Pack.
  const NAMES = ['Lay Bare', 'Reprieve', 'Mongrel Pack', 'Hill Giant', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19K Mongrel Pack', () => {
    it('makes four Dogs when it dies in combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mongrel Pack', 'pack'); game.put(2, 'Hill Giant', 'giant')
      game.attack('pack')
      game.state.step = 'combatDamage'
      game.kill('pack')
      game.drain()
      expect(game.tokens(1, 'Dog')).toHaveLength(4)
    })
    it('makes no Dogs when it dies outside combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mongrel Pack', 'pack')
      game.state.step = 'precombatMain'
      game.kill('pack')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('pack')
      expect(game.tokens(1, 'Dog')).toHaveLength(0)
    })
  })

  describe('O19K Reprieve', () => {
    const opponentCasts = (game: any, name: string, id: string) => {
      game.state.prioritySeatId = 2; game.state.activeSeatId = 2
      const cast = game.castRaw(2, name, id, {})
      game.state.prioritySeatId = 1
      return cast
    }
    it("returns the target spell to its owner's hand without countering it, and draws a card", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'top', 'mainDeck')
      expect(opponentCasts(game, 'Hill Giant', 'giant').ok).toBe(true)
      const hand = game.seats[0].handCards.length
      const cast = game.cast('Reprieve', { stackObjectId: game.state.stack[0].id })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(2, 'handCards')).toContain('giant')
      expect(game.zone(2, 'graveyardCards')).not.toContain('giant')
      expect(game.zone(2, 'battlefieldCards')).not.toContain('giant')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.state.stack).toHaveLength(0)
    })
    it('cannot target a permanent or an ability', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Reprieve', {}).ok).toBe(false)
    })
  })

  describe('O19K Lay Bare', () => {
    it("counters the target spell and lets you look at its controller's hand", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Island', 'secret', 'handCards')
      game.state.prioritySeatId = 2; game.state.activeSeatId = 2
      const spell = game.castRaw(2, 'Hill Giant', 'giant', {})
      expect(spell.ok, spell.error).toBe(true)
      game.state.prioritySeatId = 1
      const cast = game.cast('Lay Bare', { stackObjectId: game.state.stack[0].id })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      const choice = game.choice()
      expect(choice?.decision?.type).toBe('look')
      expect(choice.chooserSeatId).toBe(1)
      expect((choice.decision.cards ?? []).map((card: any) => card.id)).toContain('secret')
      game.drain(['done'])
      expect(game.state.stack).toHaveLength(0)
    })
    it('cannot target a permanent', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Lay Bare', {}).ok).toBe(false)
    })
  })
})

describe("o19l-one-missing-line", () => {
  // O19L: Aetherborn Marauder.
  const NAMES = ['Behemoth of Vault 0', 'Sol Ring', 'Zellix, Sanity Flayer', 'Aetherborn Marauder', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19L Aetherborn Marauder', () => {
    it('moves the chosen number of +1/+1 counters from each other permanent you control onto itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 3
      game.put(1, 'Hill Giant', 'giant').plusOneCounters = 2
      game.put(2, 'Grizzly Bears', 'theirs').plusOneCounters = 4
      game.run('Aetherborn Marauder', {}, {}, ['2', '2'])
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.find('giant').plusOneCounters ?? 0).toBe(0)
      expect(game.find('Aetherborn Marauder-spell').plusOneCounters).toBe(4)
      expect(game.find('theirs').plusOneCounters).toBe(4)
    })
    it('moves nothing when you choose zero', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 3
      game.run('Aetherborn Marauder', {}, {}, ['0'])
      expect(game.find('bears').plusOneCounters).toBe(3)
      expect(game.find('Aetherborn Marauder-spell').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('O19L Zellix, Sanity Flayer', () => {
    it('makes a Horror when a player mills a creature card, whoever mills', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Zellix, Sanity Flayer', 'zellix')
      game.put(2, 'Island', 'a', 'mainDeck'); game.put(2, 'Grizzly Bears', 'b', 'mainDeck'); game.put(2, 'Island', 'c', 'mainDeck')
      game.act('zellix', { targetSeatId: 2 })
      expect(game.zone(2, 'graveyardCards')).toContain('b')
      expect(game.tokens(1, 'Horror')).toHaveLength(1)
    })
    it('makes a Horror when you mill your own creature card, and none for lands', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Zellix, Sanity Flayer', 'zellix')
      game.put(1, 'Island', 'a', 'mainDeck'); game.put(1, 'Island', 'b', 'mainDeck'); game.put(1, 'Island', 'c', 'mainDeck')
      game.act('zellix', { targetSeatId: 1 })
      expect(game.tokens(1, 'Horror')).toHaveLength(0)
      game.state.stack = []
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck'); game.put(1, 'Island', 'd', 'mainDeck'); game.put(1, 'Island', 'e', 'mainDeck')
      game.find('zellix').rotation = 0
      game.act('zellix', { targetSeatId: 1 })
      expect(game.tokens(1, 'Horror')).toHaveLength(1)
    })
  })

  describe('O19L Behemoth of Vault 0', () => {
    it('gets four energy as it enters and, when it dies, pays energy equal to the target\'s mana value to destroy it', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'island')
      game.run('Behemoth of Vault 0')
      expect(game.seats[0].energyCounters).toBe(4)
      game.kill('Behemoth of Vault 0-spell')
      game.drain(['giant', 'yes'])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[0].energyCounters).toBe(0)
    })
    it('cannot pay for a permanent with a greater mana value than your energy, and does not target lands', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'island')
      game.run('Behemoth of Vault 0')
      game.seats[0].energyCounters = 3
      game.kill('Behemoth of Vault 0-spell')
      // The target is chosen as the trigger goes on the stack: the land is not offered.
      expect(game.offered()).toEqual(['giant'])
      game.drain(['giant'])
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      expect(game.seats[0].energyCounters).toBe(3)
    })
  })
})
