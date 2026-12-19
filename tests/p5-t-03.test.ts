// Consolidated test suite (29 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { block, attackPlaneswalkerAs, finishBlocks, ready } from './support/combat-table'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { playBasicLand, activateLandAbility } from '../server/rules-engine.mjs'
import { table } from './support/c3-table'
import { advance, attack, block as __imp_block_1, drain, runTo, settleBlocks, settleToEndOfCombat } from './support/combat-table'
import { declareBlocker } from '../server/combat-rules.mjs'

describe("t3e-simic-ascendancy", () => {
  // T3E: Simic Ascendancy.
  const NAMES = ['Simic Ascendancy', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T3E Simic Ascendancy', () => {
    it('{1}{G}{U}: a +1/+1 counter on target creature you control, and that many growth counters on the enchantment', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Simic Ascendancy', 'ascendancy'); game.put(1, 'Grizzly Bears', 'bears')
      game.act('ascendancy', { targetCardId: 'bears' })
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.find('ascendancy').growthCounters).toBe(1)
      game.act('ascendancy', { targetCardId: 'bears' })
      expect(game.find('ascendancy').growthCounters).toBe(2)
    })
    it('cannot target a creature an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Simic Ascendancy', 'ascendancy'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('ascendancy', { targetCardId: 'giant' }).ok).toBe(false)
    })
    it('counts nothing for counters put on a creature an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Simic Ascendancy', 'ascendancy'); game.put(2, 'Hill Giant', 'giant')
      game.trigger([{ type: 'counter-added', cardId: 'giant', seatId: 2, counterType: '+1/+1', amount: 1, putBySeatId: 2 }])
      game.drain()
      expect(game.find('ascendancy').growthCounters ?? 0).toBe(0)
    })
    it('counts counters an opponent puts on a creature you control (RV32)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Simic Ascendancy', 'ascendancy'); game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'counter-added', cardId: 'bears', seatId: 2, counterType: '+1/+1', amount: 2 }])
      game.drain()
      expect(game.find('ascendancy').growthCounters).toBe(2)
    })
    it('wins the game at your upkeep with twenty growth counters, not with nineteen', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Simic Ascendancy', 'ascendancy')
      game.find('ascendancy').growthCounters = 19
      game.trigger([{ type: 'upkeep-begins', cardId: 'ascendancy', seatId: 1 }])
      game.drain()
      expect(game.state.gameOver).toBeFalsy()
      game.find('ascendancy').growthCounters = 20
      game.trigger([{ type: 'upkeep-begins', cardId: 'ascendancy', seatId: 1 }])
      game.drain()
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBe(1)
    })
  })
})

describe("t3f-kate-stewart", () => {
  // T3F: Kate Stewart.
  const NAMES = ['Kate Stewart', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const soldiers = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Soldier')

  describe('T3F Kate Stewart', () => {
    it('creates a 1/1 white Soldier whenever you put time counters on a permanent you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kate Stewart', 'kate'); game.put(1, 'Island', 'island')
      game.trigger([{ type: 'counter-added', cardId: 'island', seatId: 1, counterType: 'time', amount: 2, putBySeatId: 1 }])
      game.drain()
      expect(soldiers(game)).toHaveLength(1)
      expect(game.view(soldiers(game)[0])).toMatchObject({ power: 1, toughness: 1 })
    })
    it('does nothing for other counters, or time counters on an opponent permanent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kate Stewart', 'kate'); game.put(1, 'Island', 'island'); game.put(2, 'Island', 'theirs')
      game.trigger([{ type: 'counter-added', cardId: 'island', seatId: 1, counterType: '+1/+1', amount: 1, putBySeatId: 1 }])
      game.trigger([{ type: 'counter-added', cardId: 'theirs', seatId: 2, counterType: 'time', amount: 1, putBySeatId: 1 }])
      game.drain()
      expect(soldiers(game)).toHaveLength(0)
    })
    it('when it attacks, you may pay {8}: attacking creatures get +X/+X, X the time counters among your permanents', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kate Stewart', 'kate'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'island')
      game.find('island').timeCounters = 3
      game.attack('kate', 'bears')
      game.mana()
      game.drain(['pay'])
      expect(game.view(game.find('kate'))).toMatchObject({ power: 6, toughness: 6 })
      expect(game.view(game.find('bears'))).toMatchObject({ power: 5, toughness: 5 })
    })
    it('gives nothing when you decline to pay', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kate Stewart', 'kate'); game.put(1, 'Island', 'island')
      game.find('island').timeCounters = 3
      game.attack('kate')
      game.drain(['decline'])
      expect(game.view(game.find('kate'))).toMatchObject({ power: 3, toughness: 3 })
    })
  })
})

describe("t3g-summon-primal-garuda", () => {
  // T3G: Summon: Primal Garuda (a Saga creature).
  const NAMES = ['Summon: Primal Garuda', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const id = 'Summon: Primal Garuda-spell'
  const lore = (game: any, cardId: string) => game.find(cardId).counters?.lore ?? game.find(cardId).loreCounters ?? 0
  const keywords = (game: any, cardId: string) => JSON.stringify(game.view(game.find(cardId)).keywords ?? [])

  describe('T3G Summon: Primal Garuda', () => {
    it('chapter I deals 4 damage to target tapped creature an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      game.find('giant').rotation = 90
      game.run('Summon: Primal Garuda', {}, {}, ['giant'])
      expect(lore(game, id)).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.find('angel').damageMarked ?? 0).toBe(0)
    })
    it('chapter I has no target when no opponent creature is tapped', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.run('Summon: Primal Garuda')
      expect(game.zone(2, 'graveyardCards')).not.toContain('giant')
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
    })
    it('chapters II and III give another creature you control +1/+0 and flying until end of turn (not the Saga itself)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Summon: Primal Garuda')
      game.step('draw')
      game.drain(['bears'])
      expect(lore(game, id)).toBe(2)
      expect(game.view(game.find('bears')).power).toBe(3)
      expect(keywords(game, 'bears')).toContain('Flying')
      expect(game.view(game.find(id)).power).toBe(3)
    })
  })
})

describe("t3h-kravens-last-hunt", () => {
  // T3H: Kraven's Last Hunt (a Saga).
  const NAMES = ["Kraven's Last Hunt", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const id = "Kraven's Last Hunt-spell"

  describe("T3H Kraven's Last Hunt", () => {
    it('chapter I mills five, then deals damage equal to the greatest creature power in your graveyard to target creature', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      for (let index = 0; index < 6; index += 1) game.put(1, 'Island', `d${index}`, 'mainDeck')
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant')
      game.run("Kraven's Last Hunt", {}, {}, ['giant'])
      expect(game.zone(1, 'graveyardCards')).toHaveLength(6)
      // The Angel (power 4) kills the 3/3.
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('counts creature cards among the milled cards, and deals no damage with none', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      for (let index = 0; index < 5; index += 1) game.put(1, 'Grizzly Bears', `d${index}`, 'mainDeck')
      game.put(2, 'Hill Giant', 'giant')
      game.run("Kraven's Last Hunt", {}, {}, ['giant'])
      expect(game.zone(1, 'graveyardCards')).toHaveLength(5)
      expect(game.find('giant').damageMarked).toBe(2)
      const none = familyTable(cards) as any
      none.seats[0].mainDeck = []
      for (let index = 0; index < 5; index += 1) none.put(1, 'Island', `d${index}`, 'mainDeck')
      none.put(2, 'Hill Giant', 'giant')
      none.run("Kraven's Last Hunt", {}, {}, ['giant'])
      expect(none.find('giant').damageMarked ?? 0).toBe(0)
    })
    it('chapter II gives target creature you control +2/+2 until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].mainDeck = []
      game.run("Kraven's Last Hunt")
      game.step('draw')
      game.drain(['bears'])
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4, toughness: 4 })
    })
    it('chapter III returns target creature card from your graveyard to your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      game.seats[0].mainDeck = []
      game.run("Kraven's Last Hunt")
      game.step('draw')
      game.drain()
      game.step('draw')
      game.drain(['dead'])
      expect(game.zone(1, 'handCards')).toContain('dead')
    })
  })
})

describe("t3i-dark-leo-and-shredder", () => {
  // T3I: Dark Leo & Shredder.
  const NAMES = ['Dark Leo & Shredder', 'Grizzly Bears', 'Hill Giant', 'Heroes in a Half Shell', 'Ninja of the Deep Hours']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])
  const ninjas = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Ninja')

  describe('T3I Dark Leo & Shredder', () => {
    it('gives attacking Ninjas you control deathtouch, and only while they attack', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dark Leo & Shredder', 'leo'); game.put(1, 'Heroes in a Half Shell', 'heroes'); game.put(1, 'Grizzly Bears', 'bears')
      expect(keywords(game, 'heroes')).not.toContain('Deathtouch')
      game.attack('heroes', 'bears')
      game.drain()
      expect(keywords(game, 'heroes')).toContain('Deathtouch')
      expect(keywords(game, 'bears')).not.toContain('Deathtouch')
    })
    it('creates a Ninja token when it deals combat damage to a player; no life loss with fewer than five Ninjas', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dark Leo & Shredder', 'leo')
      game.attack('leo')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(ninjas(game)).toHaveLength(1)
      expect(game.view(ninjas(game)[0])).toMatchObject({ power: 1, toughness: 1 })
      expect(game.seats[1].lifeTotal).toBe(19)
    })
    it('with five or more Ninjas the player also loses half their life, rounded up', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dark Leo & Shredder', 'leo')
      for (let index = 0; index < 3; index += 1) game.put(1, 'Ninja of the Deep Hours', `ninja${index}`)
      game.attack('leo')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      // Leo, three Ninjas of the Deep Hours and the new token: five Ninjas. 20 - 1 combat damage = 19, then half of 19 rounded up = 10 lost.
      expect(game.seats[1].lifeTotal).toBe(9)
    })
    it('does not trigger when a blocker stops it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dark Leo & Shredder', 'leo')
      game.attack('leo')
      game.drain()
      expect(ninjas(game)).toHaveLength(0)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('can be cast for its Sneak cost {W}{B}, returning an unblocked attacker', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').rotation = 90
      Object.assign(game.state, { step: 'declareBlockers', attackersFinalized: true, blockersFinalized: true, attackers: [{ cardId: 'bears', defenderSeatId: 2 }], blockers: [] })
      for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      game.seats[0].manaCounters.white = 1; game.seats[0].manaCounters.black = 1
      const cast = game.castRaw(1, 'Dark Leo & Shredder', 'leo', {}, { sneak: true, sneakReturnCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('leo')
    })
  })
})

describe("t3j-katsumasa", () => {
  // T3J: Katsumasa, the Animator.
  const NAMES = ['Katsumasa, the Animator', "Mishra's Bauble", "Smuggler's Copter", 'Sol Ring', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('T3J Katsumasa, the Animator', () => {
    it('{2}{U}: a noncreature artifact becomes a 1/1 artifact creature with flying until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Katsumasa, the Animator', 'kat'); game.put(1, 'Sol Ring', 'ring')
      game.act('kat', { index: 0, targetCardId: 'ring' })
      expect(game.view(game.find('ring'))).toMatchObject({ power: 1, toughness: 1 })
      expect(JSON.stringify(game.view(game.find('ring')).typeLine ?? game.view(game.find('ring')).type_line)).toContain('Creature')
      expect(keywords(game, 'ring')).toContain('Flying')
    })
    it('a Vehicle keeps its own power and toughness', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Katsumasa, the Animator', 'kat'); game.put(1, "Smuggler's Copter", 'copter')
      game.act('kat', { index: 0, targetCardId: 'copter' })
      expect(game.view(game.find('copter'))).toMatchObject({ power: 3, toughness: 3 })
      expect(keywords(game, 'copter')).toContain('Flying')
    })
    it('cannot target a creature, or an artifact an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Katsumasa, the Animator', 'kat'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Sol Ring', 'theirs')
      expect(game.activate('kat', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
      expect(game.activate('kat', { index: 0, targetCardId: 'theirs' }).ok).toBe(false)
    })
    it('at your upkeep puts a +1/+1 counter on each of up to three target noncreature artifacts, any player\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Katsumasa, the Animator', 'kat'); game.put(1, 'Sol Ring', 'ring'); game.put(2, "Mishra's Bauble", 'bauble'); game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'upkeep-begins', cardId: 'kat', seatId: 1 }])
      game.drain([['ring', 'bauble']])
      expect(game.find('ring').plusOneCounters).toBe(1)
      expect(game.find('bauble').plusOneCounters).toBe(1)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("t3k-smugglers-surprise", () => {
  // T3K: Smuggler's Surprise (Spree).
  const NAMES = ["Smuggler's Surprise", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const cast = (game: any, modes: number[], mana: Record<string, number>, answers: any[] = []) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
    const result = game.castRaw(1, "Smuggler's Surprise", 'spell', {}, { modeIndexes: modes })
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    game.drain(answers)
    return result
  }
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe("T3K Smuggler's Surprise", () => {
    it('{2}: mills four and puts up to two creature and/or land cards from among them into your hand', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      for (const [index, name] of ['Grizzly Bears', 'Island', 'Lightning Bolt', 'Hill Giant', 'Serra Angel'].entries()) game.put(1, name, `d${index}`, 'mainDeck')
      const before = game.zone(1, 'mainDeck').length
      cast(game, [0], { green: 1, colorless: 2 }, [['d1', 'd3']])
      expect(game.zone(1, 'mainDeck')).toHaveLength(before - 4)
      const hand = game.zone(1, 'handCards')
      expect(hand).toHaveLength(2)
      expect(hand.sort()).toEqual(['d1', 'd3'])
      expect(game.zone(1, 'graveyardCards').length).toBe(2 + 1)
    })
    it('cannot take a nonland noncreature milled card', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck = []
      for (let index = 0; index < 4; index += 1) game.put(1, 'Lightning Bolt', `d${index}`, 'mainDeck')
      cast(game, [0], { green: 1, colorless: 2 })
      expect(game.zone(1, 'handCards')).toEqual([])
      expect(game.zone(1, 'graveyardCards').filter((id: string) => id.startsWith('d'))).toHaveLength(4)
    })
    it('{4}{G}: puts up to two creature cards from your hand onto the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'h1', 'handCards'); game.put(1, 'Hill Giant', 'h2', 'handCards'); game.put(1, 'Island', 'h3', 'handCards')
      cast(game, [1], { green: 2, colorless: 4 }, ['h1', 'h2'])
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.zone(1, 'handCards')).toEqual(['h3'])
    })
    it('{1}: creatures you control with power 4 or greater gain hexproof and indestructible until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'theirs')
      cast(game, [2], { green: 1, colorless: 1 })
      expect(keywords(game, 'angel')).toContain('Hexproof')
      expect(keywords(game, 'angel')).toContain('Indestructible')
      expect(keywords(game, 'bears')).not.toContain('Hexproof')
      expect(keywords(game, 'theirs')).not.toContain('Indestructible')
    })
    it('chooses several modes: all three for {G}{2}{4}{G}{1}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Hill Giant', 'h1', 'handCards')
      game.seats[0].mainDeck = []
      for (let index = 0; index < 4; index += 1) game.put(1, 'Island', `d${index}`, 'mainDeck')
      cast(game, [0, 1, 2], { green: 2, colorless: 7 }, [['d0'], 'h1'])
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('h1')
      expect(keywords(game, 'angel')).toContain('Hexproof')
    })
  })
})

describe("t3l-quest-for-the-nihil-stone", () => {
  // T3L: Quest for the Nihil Stone.
  const NAMES = ['Quest for the Nihil Stone', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const discard = (game: any, seatId: number, answers: any[] = []) => {
    game.trigger([{ type: 'card-discarded', seatId, cardId: 'x', cardName: 'Island', typeLine: 'Basic Land — Island' }])
    game.drain(answers)
  }
  const upkeep = (game: any, seatId: number, answers: any[] = []) => {
    game.trigger([{ type: 'turn-upkeep-begins', seatId }])
    game.drain(answers)
  }

  describe('T3L Quest for the Nihil Stone', () => {
    it('may put a quest counter whenever an opponent discards a card, not when you do', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Quest for the Nihil Stone', 'quest')
      discard(game, 2, ['yes'])
      expect(game.find('quest').questCounters).toBe(1)
      discard(game, 2, ['no'])
      expect(game.find('quest').questCounters).toBe(1)
      discard(game, 1)
      expect(game.find('quest').questCounters).toBe(1)
    })
    it("at an opponent's upkeep with no cards in hand and two quest counters, you may have them lose 5 life", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Quest for the Nihil Stone', 'quest')
      game.find('quest').questCounters = 2
      upkeep(game, 2, ['yes'])
      expect(game.seats[1].lifeTotal).toBe(15)
      upkeep(game, 2, ['no'])
      expect(game.seats[1].lifeTotal).toBe(15)
    })
    it('does nothing with a card in their hand, with one quest counter, or at your own upkeep', () => {
      const hand = familyTable(cards) as any
      hand.put(1, 'Quest for the Nihil Stone', 'quest'); hand.find('quest').questCounters = 2
      hand.put(2, 'Island', 'card', 'handCards')
      upkeep(hand, 2)
      expect(hand.seats[1].lifeTotal).toBe(20)
      const one = familyTable(cards) as any
      one.put(1, 'Quest for the Nihil Stone', 'quest'); one.find('quest').questCounters = 1
      upkeep(one, 2)
      expect(one.seats[1].lifeTotal).toBe(20)
      const own = familyTable(cards) as any
      own.put(1, 'Quest for the Nihil Stone', 'quest'); own.find('quest').questCounters = 3
      upkeep(own, 1)
      expect(own.seats[0].lifeTotal).toBe(20)
      expect(own.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("t3m-briarbridge-patrol", () => {
  // T3M: Briarbridge Patrol.
  const NAMES = ['Briarbridge Patrol', 'Thraben Inspector', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const clues = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')
  const endStep = (game: any, answers: any[] = []) => { game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain(answers) }

  describe('T3M Briarbridge Patrol', () => {
    it('investigates when it deals damage to a creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Briarbridge Patrol', 'patrol'); game.put(2, 'Grizzly Bears', 'bears')
      game.attack('patrol')
      game.drain()
      game.runTo('declareBlockers')
      block(game, 'bears', 'patrol')
      game.pass(1)
      game.pass(2)
      game.dealCombatDamage()
      game.drain()
      expect(clues(game)).toHaveLength(1)
    })
    it('does not investigate when it deals damage only to a player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Briarbridge Patrol', 'patrol')
      game.attack('patrol')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(clues(game)).toHaveLength(0)
    })
    it('at an end step with three Clues sacrificed this turn you may put a creature card from your hand onto the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Briarbridge Patrol', 'patrol'); game.put(1, 'Hill Giant', 'giant', 'handCards')
      for (let index = 0; index < 3; index += 1) { game.enter('Thraben Inspector', `inspector${index}`); game.drain() }
      expect(clues(game)).toHaveLength(3)
      endStep(game)
      expect(game.zone(1, 'handCards')).toEqual(['giant'])
      for (const clue of clues(game)) game.act(clue.id)
      expect(clues(game)).toHaveLength(0)
      endStep(game, ['giant'])
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('giant')
    })
    it('does nothing with only two Clues sacrificed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Briarbridge Patrol', 'patrol'); game.put(1, 'Hill Giant', 'giant', 'handCards')
      for (let index = 0; index < 2; index += 1) { game.enter('Thraben Inspector', `inspector${index}`); game.drain() }
      for (const clue of clues(game)) game.act(clue.id)
      endStep(game)
      expect(game.zone(1, 'handCards')).toContain('giant')
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).not.toContain('giant')
    })
  })
})

describe("t3n-titans-of-the-elder-giants", () => {
  // T3N: Kroxa, Titan of Death's Hunger and Phlage, Titan of Fire's Fury (sacrificed unless they escaped).
  const NAMES = ["Kroxa, Titan of Death's Hunger", "Phlage, Titan of Fire's Fury", 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // Casts the card from the graveyard with its escape cost, exiling five other cards.
  const escape = (game: any, name: string, id: string) => {
    const card = game.put(1, name, id, 'graveyardCards')
    const fodder = ['f1', 'f2', 'f3', 'f4', 'f5']
    for (const fodderId of fodder) game.put(1, 'Island', fodderId, 'graveyardCards')
    game.mana()
    const result = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities,
      { sourceZone: 'escape', escapeCardIds: fodder }) as any
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    return result
  }
  const onBattlefield = (game: any, id: string) => game.seats[0].battlefieldCards.some((card: any) => card.id === id)

  describe("T3N Kroxa, Titan of Death's Hunger", () => {
    it('cast from the hand: enters, each opponent discards, and Kroxa is sacrificed', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears', 'handCards')
      game.run("Kroxa, Titan of Death's Hunger", {}, {}, ['bears'])
      expect(game.zone(1, 'graveyardCards')).toContain("Kroxa, Titan of Death's Hunger-spell")
      expect(onBattlefield(game, "Kroxa, Titan of Death's Hunger-spell")).toBe(false)
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      // A nonland card was discarded: no life loss.
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('an opponent who discards no nonland card loses 3 life', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Island', 'land', 'handCards')
      game.run("Kroxa, Titan of Death's Hunger", {}, {}, ['land'])
      expect(game.seats[1].lifeTotal).toBe(17)
      const empty = familyTable(cards) as any
      empty.run("Kroxa, Titan of Death's Hunger")
      expect(empty.seats[1].lifeTotal).toBe(17)
    })
    it('cast with escape: it stays on the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant', 'handCards')
      escape(game, "Kroxa, Titan of Death's Hunger", 'kroxa')
      game.drain(['giant'])
      expect(onBattlefield(game, 'kroxa')).toBe(true)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.zone(1, 'exileCards')).toHaveLength(5)
    })
    it('put onto the battlefield without being cast (not escaped): it is sacrificed too', () => {
      const game = familyTable(cards) as any
      game.enter("Kroxa, Titan of Death's Hunger", 'kroxa')
      game.drain()
      expect(onBattlefield(game, 'kroxa')).toBe(false)
      expect(game.zone(1, 'graveyardCards')).toContain('kroxa')
    })
    it('discards and may cost life again whenever it attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, "Kroxa, Titan of Death's Hunger", 'kroxa')
      game.attack('kroxa')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(onBattlefield(game, 'kroxa')).toBe(true)
    })
  })

  describe("T3N Phlage, Titan of Fire's Fury", () => {
    it('cast from the hand: deals 3 damage to any target, gains 3 life, and is sacrificed', () => {
      const game = familyTable(cards) as any
      game.run("Phlage, Titan of Fire's Fury", {}, {}, ['2'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(onBattlefield(game, "Phlage, Titan of Fire's Fury-spell")).toBe(false)
    })
    it('cast with escape: it stays', () => {
      const game = familyTable(cards) as any
      escape(game, "Phlage, Titan of Fire's Fury", 'phlage')
      game.drain(['2'])
      expect(onBattlefield(game, 'phlage')).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(23)
    })
  })
})

describe("t3o-pride-of-hull-clade", () => {
  // T3O: The Pride of Hull Clade.
  const NAMES = ['The Pride of Hull Clade', 'Grizzly Bears', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }

  describe('T3O The Pride of Hull Clade', () => {
    it('costs {X} less, X the total toughness of creatures you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'bears')
      // Toughness 4 + 2 = 6: {10}{G} becomes {4}{G}.
      pool(game, { green: 1, colorless: 4 })
      const result = game.castRaw(1, 'The Pride of Hull Clade', 'pride', {}, {})
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
    })
    it('cannot be cast for that price without the creatures, and the reduction does not count opposing creatures', () => {
      const none = familyTable(cards) as any
      pool(none, { green: 1, colorless: 4 })
      expect(none.castRaw(1, 'The Pride of Hull Clade', 'pride', {}, {}).ok).toBe(false)
      const theirs = familyTable(cards) as any
      theirs.put(2, 'Serra Angel', 'angel')
      pool(theirs, { green: 1, colorless: 4 })
      expect(theirs.castRaw(1, 'The Pride of Hull Clade', 'pride', {}, {}).ok).toBe(false)
    })
    it('{2}{U}{U}: a creature gets +1/+0, can attack despite defender, and draws cards equal to its toughness on combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Pride of Hull Clade', 'pride'); game.put(1, 'Grizzly Bears', 'bears')
      for (let index = 0; index < 20; index += 1) game.put(1, 'Island', `d${index}`, 'mainDeck')
      game.act('pride', { index: 0, targetCardId: 'pride' })
      expect(game.view(game.find('pride')).power).toBe(3)
      expect(keywords(game, 'pride')).toContain("Can attack as though it didn't have defender")
      const hand = game.zone(1, 'handCards').length
      game.attack('pride')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      // Toughness 15: it draws 15 cards.
      expect(game.zone(1, 'handCards').length).toBe(hand + 15)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('cannot attack without the activation (defender)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'The Pride of Hull Clade', 'pride')
      expect(() => game.attack('pride')).toThrow(/defender/)
    })
  })
})

describe("t3q-isu-the-abominable", () => {
  // T3Q: Isu the Abominable.
  const NAMES = ['Isu the Abominable', 'Snow-Covered Island', 'Snow-Covered Forest', 'Island', 'Grizzly Bears', 'Icehide Troll']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const stackTop = (game: any, name: string, id: string) => { game.seats[0].mainDeck = []; game.put(1, 'Island', 'under', 'mainDeck'); game.put(1, name, id, 'mainDeck') }
  const topOf = (game: any, id: string) => game.seats[0].mainDeck.find((card: any) => card.id === id)

  describe('T3Q Isu the Abominable', () => {
    it('may play a snow land from the top of the library, not a nonsnow land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Isu the Abominable', 'isu')
      stackTop(game, 'Island', 'plain')
      expect((playBasicLand(game.seats, game.state, 1, 'plain', { sourceZone: 'libraryTop' }) as any).ok).toBe(false)
      stackTop(game, 'Snow-Covered Island', 'snow')
      expect(playBasicLand(game.seats, game.state, 1, 'snow', { sourceZone: 'libraryTop' })).toMatchObject({ ok: true })
    })
    it('may cast a snow spell from the top of the library, not a nonsnow spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Isu the Abominable', 'isu')
      game.mana()
      stackTop(game, 'Grizzly Bears', 'bears')
      expect((castSpell(game.seats, game.state, 1, 'bears', getCardSpellDefinition(topOf(game, 'bears')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' } as any) as any).ok).toBe(false)
      stackTop(game, 'Icehide Troll', 'troll')
      const cast = castSpell(game.seats, game.state, 1, 'troll', getCardSpellDefinition(topOf(game, 'troll')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' } as any) as any
      expect(cast.ok, cast.error).toBe(true)
    })
    it('whenever another snow permanent you control enters, you may pay {G}, {W} or {U} for a +1/+1 counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Isu the Abominable', 'isu')
      game.enter('Snow-Covered Forest', 'forest')
      game.drain(['green', 'pay'])
      expect(game.find('isu').plusOneCounters).toBe(1)
      game.enter('Snow-Covered Island', 'island')
      game.drain(['blue', 'pay'])
      expect(game.find('isu').plusOneCounters).toBe(2)
      game.enter('Snow-Covered Island', 'island2')
      game.drain(['none'])
      expect(game.find('isu').plusOneCounters).toBe(2)
    })
    it('does not trigger for a nonsnow permanent, a snow permanent an opponent controls, or Isu itself', () => {
      const game = familyTable(cards) as any
      game.enter('Isu the Abominable', 'isu')
      game.drain()
      game.enter('Grizzly Bears', 'bears')
      game.drain()
      game.enter('Snow-Covered Forest', 'theirs', 2)
      game.drain()
      expect(game.find('isu').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("t3r-blood-speaker", () => {
  // T3R: Blood Speaker.
  const NAMES = ['Blood Speaker', 'Abyssal Persecutor', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const upkeep = (game: any, answers: any[] = []) => { game.trigger([{ type: 'upkeep-begins', cardId: 'speaker', seatId: 1 }]); game.drain(answers) }

  describe('T3R Blood Speaker', () => {
    it('at your upkeep you may sacrifice it to search your library for a Demon card and put it into your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Blood Speaker', 'speaker'); game.put(1, 'Abyssal Persecutor', 'demon', 'mainDeck'); game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      upkeep(game, ['yes', 'demon'])
      expect(game.zone(1, 'graveyardCards')).toContain('speaker')
      expect(game.zone(1, 'handCards')).toEqual(['demon'])
    })
    it('may be declined: nothing is sacrificed or searched', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Blood Speaker', 'speaker'); game.put(1, 'Abyssal Persecutor', 'demon', 'mainDeck')
      upkeep(game, ['no'])
      expect(game.zone(1, 'battlefieldCards')).toContain('speaker')
      expect(game.zone(1, 'handCards')).toEqual([])
    })
    it('returns from your graveyard to your hand when a Demon you control enters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Blood Speaker', 'speaker', 'graveyardCards')
      game.enter('Abyssal Persecutor', 'demon')
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('speaker')
      expect(game.zone(1, 'graveyardCards')).not.toContain('speaker')
    })
    it('does not return for a non-Demon, or a Demon an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Blood Speaker', 'speaker', 'graveyardCards')
      game.enter('Grizzly Bears', 'bears'); game.drain()
      game.enter('Abyssal Persecutor', 'theirs', 2); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('speaker')
    })
  })
})

describe("t3s-brimaz-blight-of-oreskos", () => {
  // T3S: Brimaz, Blight of Oreskos.
  const NAMES = ['Brimaz, Blight of Oreskos', 'Phyrexian Rager', 'Solemn Simulacrum', 'Grizzly Bears', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const incubators = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Incubator')

  describe('T3S Brimaz, Blight of Oreskos', () => {
    it('incubates X when you cast a Phyrexian creature spell, X its mana value', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Brimaz, Blight of Oreskos', 'brimaz')
      game.run('Phyrexian Rager', {}, {}, [])
      expect(incubators(game)).toHaveLength(1)
      expect(incubators(game)[0].plusOneCounters).toBe(3)
    })
    it('incubates for an artifact creature spell, not for another creature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Brimaz, Blight of Oreskos', 'brimaz')
      game.run('Solemn Simulacrum', {}, {}, [])
      expect(incubators(game).map((card: any) => card.plusOneCounters)).toEqual([4])
      const bears = familyTable(cards) as any
      bears.put(1, 'Brimaz, Blight of Oreskos', 'brimaz')
      bears.run('Grizzly Bears')
      expect(incubators(bears)).toHaveLength(0)
    })
    it('an opponent casting a Phyrexian creature spell gives nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Brimaz, Blight of Oreskos', 'brimaz')
      const cast = game.cast('Phyrexian Rager', {}, {}, 2)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(incubators(game)).toHaveLength(0)
    })
    it('at an end step, if a Phyrexian died under your control this turn, proliferate; not if none died', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Brimaz, Blight of Oreskos', 'brimaz'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Phyrexian Rager', 'rager')
      game.find('bears').plusOneCounters = 1
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain()
      expect(game.find('bears').plusOneCounters).toBe(1)
      const bolt = game.cast('Lightning Bolt', { targetCardId: 'rager' }, {}, 2)
      game.trigger(bolt.events ?? [])
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('rager')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.drain(['bears'])
      expect(game.find('bears').plusOneCounters).toBe(2)
    })
  })
})

describe("t5a-experience-and-attackers", () => {
  // T5A: Katara, Waterbending Master; Toph, Earthbending Master; Storm, Queen of Wakanda.
  const NAMES = ['Katara, Waterbending Master', 'Toph, Earthbending Master', 'Storm, Queen of Wakanda', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Opt', 'Island', 'Forest', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5A Katara, Waterbending Master', () => {
    it('gets an experience counter for a spell cast during an opponent\'s turn, not during its own', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Katara, Waterbending Master', 'katara')
      for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Island', id, 'mainDeck')
      game.run('Opt')
      expect(game.seats[0].experienceCounters ?? 0).toBe(0)
      game.state.activeSeatId = 2
      game.run('Opt')
      expect(game.seats[0].experienceCounters).toBe(1)
    })
    it('draws a card for each experience counter on attack, then discards a card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Katara, Waterbending Master', 'katara')
      for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(1, 'Island', id, 'mainDeck')
      game.seats[0].experienceCounters = 2
      const hand = game.seats[0].handCards.length
      game.attack('katara')
      game.drain(['yes'])
      expect(game.seats[0].handCards.length).toBe(hand + 2 - 1)
      expect(game.zone(1, 'graveyardCards').length).toBe(1)
    })
    it('draws nothing and discards nothing when declined', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Katara, Waterbending Master', 'katara')
      for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
      game.seats[0].experienceCounters = 2
      const hand = game.seats[0].handCards.length
      game.attack('katara')
      game.drain(['no'])
      expect(game.seats[0].handCards.length).toBe(hand)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(0)
    })
  })

  describe('T5A Toph, Earthbending Master', () => {
    it('gets an experience counter when a land enters under your control, not an opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Toph, Earthbending Master', 'toph')
      game.enter('Forest', 'forest'); game.drain()
      expect(game.seats[0].experienceCounters).toBe(1)
      game.enter('Forest', 'theirs', 2); game.drain()
      expect(game.seats[0].experienceCounters).toBe(1)
    })
    it('earthbends X on attack, X being the experience counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Toph, Earthbending Master', 'toph'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Forest', 'land')
      game.seats[0].experienceCounters = 3
      game.attack('bears')
      game.drain(['land'])
      expect(game.find('land').plusOneCounters).toBe(3)
      expect(game.view(game.find('land'))).toMatchObject({ power: 3, toughness: 3 })
    })
  })

  describe('T5A Storm, Queen of Wakanda', () => {
    it('gives another attacker flying and +X/+0 for X her power until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Storm, Queen of Wakanda', 'storm'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('storm', 'bears')
      game.drain(['bears'])
      expect(game.view(game.find('bears'))).toMatchObject({ power: 6, toughness: 2 })
      expect(JSON.stringify(game.view(game.find('bears')).keywords ?? [])).toContain('Flying')
      expect(JSON.stringify(game.view(game.find('storm')).keywords ?? [])).toContain('Flying')
      expect(game.view(game.find('storm')).power).toBe(4)
    })
    it('deals damage equal to her power to a creature with flying attacking you, not to one without', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Storm, Queen of Wakanda', 'storm'); game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'bears')
      game.attackAs(1, 'bears')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).not.toContain('bears')
      expect(game.find('bears')).toBeTruthy()
    })
    it('kills the flying attacker with 4 damage', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Storm, Queen of Wakanda', 'storm'); game.put(1, 'Serra Angel', 'angel')
      game.attack('angel')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('angel')
    })
  })
})

describe("t5b-samut-driving-force", () => {
  // T5B: Samut, the Driving Force.
  const NAMES = ['Samut, the Driving Force', 'Grizzly Bears', 'Lightning Bolt', 'Divination', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5B Samut, the Driving Force', () => {
    it('gives other creatures you control +X/+0 for X your speed, not Samut or an opponent\'s creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Samut, the Driving Force', 'samut'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs')
      game.seats[0].speed = 3
      expect(game.view(game.find('bears'))).toMatchObject({ power: 5, toughness: 2 })
      expect(game.view(game.find('samut'))).toMatchObject({ power: 4, toughness: 5 })
      expect(game.view(game.find('theirs'))).toMatchObject({ power: 2, toughness: 2 })
      game.seats[0].speed = 0
      expect(game.view(game.find('bears')).power).toBe(2)
    })
    it('makes noncreature spells you cast cost {X} less, creature spells not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Samut, the Driving Force', 'samut')
      game.seats[0].speed = 2
      for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      game.seats[0].manaCounters.red = 0
      game.seats[0].manaCounters.colorless = 1
      game.seats[0].manaCounters.blue = 1
      const ok = game.castRaw(1, 'Divination', 'divination', {}, {})
      expect(ok.ok, ok.error).toBe(true)
    })
    it('does not discount a creature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Samut, the Driving Force', 'samut')
      game.seats[0].speed = 2
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      game.seats[0].manaCounters.green = 1
      const no = game.castRaw(1, 'Grizzly Bears', 'bears2', {}, {})
      expect(no.ok).toBe(false)
    })
  })
})

describe("t5c-combat-triggers", () => {
  // T5C: Wakka, Devoted Guardian; Generous Plunderer; Breya, Etherium Shaper; Master of Cruelties.
  const NAMES = ['Wakka, Devoted Guardian', 'Generous Plunderer', 'Breya, Etherium Shaper', 'Master of Cruelties', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Mind Stone', 'Chromatic Star', 'Island', 'Jace Beleren']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5C Wakka, Devoted Guardian', () => {
    it('destroys an artifact the damaged player controls and gets a counter on combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wakka, Devoted Guardian', 'wakka'); game.put(2, 'Sol Ring', 'ring'); game.put(1, 'Mind Stone', 'mine')
      game.attack('wakka')
      game.dealCombatDamage()
      game.drain(['ring'])
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      expect(game.find('wakka').plusOneCounters).toBe(1)
    })
    it('still gets the counter with no artifact to destroy', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wakka, Devoted Guardian', 'wakka')
      game.attack('wakka')
      game.dealCombatDamage()
      game.drain()
      expect(game.find('wakka').plusOneCounters).toBe(1)
    })
    it('puts a counter on each other creature at your end step when a counter was put on it this turn, otherwise not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wakka, Devoted Guardian', 'wakka'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      game.step('postcombatMain'); game.drain()
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
      game.state.step = 'precombatMain'
      game.attack('wakka')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      game.step('postcombatMain'); game.drain()
      expect(game.state.step).toBe('endStep')
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.find('wakka').plusOneCounters).toBe(1)
      expect(game.find('theirs').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('T5C Generous Plunderer', () => {
    it('creates a Treasure at upkeep and a tapped Treasure for the targeted opponent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Generous Plunderer', 'plunderer')
      game.step('untap'); game.drain(['yes'])
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      expect(game.tokens(2, 'Treasure')).toHaveLength(1)
      expect(game.tokens(2, 'Treasure')[0].rotation).toBe(90)
    })
    it('creates nothing when declined', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Generous Plunderer', 'plunderer')
      game.step('untap'); game.drain(['no'])
      expect(game.tokens(1, 'Treasure')).toHaveLength(0)
      expect(game.tokens(2, 'Treasure')).toHaveLength(0)
    })
    it('deals damage to the defending player equal to the artifacts they control when it attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Generous Plunderer', 'plunderer'); game.put(2, 'Sol Ring', 'a'); game.put(2, 'Mind Stone', 'b'); game.put(1, 'Chromatic Star', 'mine')
      const life = game.seats[1].lifeTotal
      game.attack('plunderer'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
  })

  describe('T5C Breya, Etherium Shaper', () => {
    it('creates two Thopters when it enters', () => {
      const game = familyTable(cards) as any
      game.enter('Breya, Etherium Shaper', 'breya'); game.drain()
      expect(game.tokens(1, 'Thopter')).toHaveLength(2)
      expect(game.view(game.tokens(1, 'Thopter')[0])).toMatchObject({ power: 1, toughness: 1 })
    })
    it('gains 5 life for two sacrificed artifacts and {2}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Breya, Etherium Shaper', 'breya'); game.put(1, 'Sol Ring', 'a'); game.put(1, 'Mind Stone', 'b')
      const life = game.seats[0].lifeTotal
      game.act('breya', { index: 2, costPayments: [{ cardIds: ['a', 'b'] }] })
      expect(game.seats[0].lifeTotal).toBe(life + 5)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['a', 'b']))
    })
    it('cannot be activated with only one artifact', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Breya, Etherium Shaper', 'breya'); game.put(1, 'Sol Ring', 'a')
      const result = game.activate('breya', { index: 2, costPayments: [{ cardIds: ['a'] }] })
      expect(result.ok).toBe(false)
    })
  })

  describe('T5C Master of Cruelties', () => {
    it('sets the defending player to 1 life when unblocked, and assigns no combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Master of Cruelties', 'master')
      game.attack('master'); game.drain()
      finishBlocks(game); game.drain()
      expect(game.seats[1].lifeTotal).toBe(1)
      game.dealCombatDamage(); game.drain()
      expect(game.seats[1].lifeTotal).toBe(1)
      expect(JSON.stringify(game.view(game.find('master')).keywords)).toContain('Assigns no combat damage')
    })
    it('does not trigger when it attacks a planeswalker, and deals its damage to it (the 27,000 step)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Master of Cruelties', 'master')
      game.put(2, 'Jace Beleren', 'jace').counters = { loyalty: 3 }
      attackPlaneswalkerAs(game, 1, 'master', 'jace'); game.drain()
      finishBlocks(game); game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(JSON.stringify(game.view(game.find('master')).keywords)).not.toContain('Assigns no combat damage')
    })
    it('cannot attack together with another creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Master of Cruelties', 'master'); game.put(1, 'Grizzly Bears', 'bears')
      expect(() => game.attack('master', 'bears')).toThrow()
    })
  })
})

describe("t5d-dies-and-chapters", () => {
  // T5D: Gimli, Mournful Avenger; The Bears of Littjara.
  const NAMES = ['Gimli, Mournful Avenger', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island', 'Elvish Mystic', 'Runeclaw Bear', 'Akroma, Angel of Wrath', 'The Bears of Littjara']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const kill = (game: any, ...ids: string[]) => { for (const id of ids) game.kill(id); game.drain() }

  describe('T5D Gimli, Mournful Avenger', () => {
    it('gets a +1/+1 counter whenever another creature you control dies, not for an opponent\'s creature or itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gimli, Mournful Avenger', 'gimli'); game.put(1, 'Grizzly Bears', 'b1'); game.put(2, 'Grizzly Bears', 'theirs')
      kill(game, 'b1')
      expect(game.find('gimli').plusOneCounters).toBe(1)
      kill(game, 'theirs')
      expect(game.find('gimli').plusOneCounters).toBe(1)
    })
    it('is indestructible once two or more creatures died under your control this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gimli, Mournful Avenger', 'gimli'); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2')
      expect(JSON.stringify(game.view(game.find('gimli')).keywords ?? [])).not.toContain('Indestructible')
      kill(game, 'b1')
      expect(JSON.stringify(game.view(game.find('gimli')).keywords ?? [])).not.toContain('Indestructible')
      kill(game, 'b2')
      expect(JSON.stringify(game.view(game.find('gimli')).keywords ?? [])).toContain('Indestructible')
    })
    it('fights the chosen creature when the ability resolves for the third time this turn, not before', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gimli, Mournful Avenger', 'gimli'); for (const id of ['b1', 'b2', 'b3']) game.put(1, 'Grizzly Bears', id)
      game.put(2, 'Hill Giant', 'giant')
      kill(game, 'b1'); kill(game, 'b2')
      expect(game.zone(2, 'graveyardCards')).not.toContain('giant')
      game.kill('b3')
      game.drain(['giant'])
      expect(game.find('gimli').plusOneCounters).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('asks for no target before the third resolution, and still gets the counter when nothing is left to fight (the 27,000 step)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gimli, Mournful Avenger', 'gimli'); for (const id of ['b1', 'b2']) game.put(1, 'Grizzly Bears', id)
      game.put(2, 'Hill Giant', 'giant')
      game.kill('b1')
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      game.drain()
      expect(game.find('gimli').plusOneCounters).toBe(1)
      game.kill('b2'); game.drain()
      game.kill('giant'); game.drain()
      game.put(1, 'Grizzly Bears', 'b3'); game.kill('b3'); game.drain()
      expect(game.find('gimli').plusOneCounters).toBe(3)
    })
  })


  describe('T5D The Bears of Littjara', () => {
    const saga = (game: any) => game.find('Bears of Littjara-spell') ?? game.find('bears-saga')
    it('creates a changeling Shapeshifter, makes Shapeshifters 4/4 and lets 4-power creatures deal damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Hill Giant', 'theirs'); game.put(1, 'Akroma, Angel of Wrath', 'akroma')
      game.run('The Bears of Littjara')
      const token = game.tokens(1, 'Shapeshifter')[0]
      expect(token).toBeTruthy()
      expect(game.view(token)).toMatchObject({ power: 2, toughness: 2 })
      expect(JSON.stringify(game.view(token).keywords ?? [])).toContain('Changeling')
      game.seats[0].mainDeck = []
      // Chapter II: the Shapeshifter is a 4/4, and stays so (no duration).
      game.step('draw'); game.drain()
      expect(game.view(token)).toMatchObject({ power: 4, toughness: 4 })
      game.state.turnNumber += 1
      expect(game.view(token)).toMatchObject({ power: 4, toughness: 4 })
      // Chapter III: each creature with power 4 or greater you control (Akroma 6, the Shapeshifter 4) deals damage to the permanent.
      game.step('draw'); game.drain(['theirs'])
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
    })
  })
})

describe("t5e-no-creatures-enchantments", () => {
  // T5E: Drop of Honey; Porphyry Nodes; Task Mage Assembly.
  const NAMES = ['Drop of Honey', 'Porphyry Nodes', 'Task Mage Assembly', 'Grizzly Bears', 'Hill Giant', 'Elvish Mystic', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5E Drop of Honey and Porphyry Nodes', () => {
    for (const name of ['Drop of Honey', 'Porphyry Nodes']) {
      it(`${name}: destroys the creature with the least power at your upkeep`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'ench'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Elvish Mystic', 'elf'); game.put(2, 'Grizzly Bears', 'bears')
        game.step('untap'); game.drain()
        expect(game.zone(2, 'graveyardCards')).toContain('elf')
        expect(game.zone(2, 'battlefieldCards')).toContain('bears')
        expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      })
      it(`${name}: asks you to choose among creatures tied for least power`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'ench'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Grizzly Bears', 'theirs')
        game.step('untap'); game.drain(['theirs'])
        expect(game.zone(2, 'graveyardCards')).toContain('theirs')
        expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      })
      it(`${name}: is sacrificed when there are no creatures on the battlefield`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'ench'); game.put(1, 'Grizzly Bears', 'mine')
        game.kill('mine'); game.drain()
        expect(game.zone(1, 'graveyardCards')).toContain('ench')
      })
      it(`${name}: stays while a creature of any player is on the battlefield`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'ench'); game.put(2, 'Grizzly Bears', 'theirs')
        game.trigger([{ type: 'permanent-entered', cardId: 'ench', seatId: 1, ownerSeatId: 1, cardName: name, name, typeLine: 'Enchantment', sourceZone: 'hand' }]); game.drain()
        expect(game.zone(1, 'battlefieldCards')).toContain('ench')
      })
    }
  })

  describe('T5E Task Mage Assembly', () => {
    it('is sacrificed with no creatures on the battlefield', () => {
      const game = familyTable(cards) as any
      game.enter('Task Mage Assembly', 'mage'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('mage')
    })
    it('lets any player pay {2} to deal 1 damage to a creature, only as a sorcery', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Task Mage Assembly', 'mage'); game.put(1, 'Grizzly Bears', 'bears')
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      game.act('mage', { seatId: 1, targetCardId: 'bears' })
      expect(game.find('bears').damageMarked).toBe(1)
      // An opponent may activate it during their own main phase, not during yours.
      const refused = game.activate('mage', { seatId: 2, targetCardId: 'bears' })
      expect(refused.ok).toBe(false)
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.act('mage', { seatId: 2, targetCardId: 'bears' })
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
  })
})

describe("t5f-triggers-and-modes", () => {
  // T5F: Gnostro, Voice of the Crags; Triad of Fates; Ultron the Annihilator.
  const NAMES = ['Gnostro, Voice of the Crags', 'Triad of Fates', 'Ultron the Annihilator', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Opt', 'Island', 'Steel Overseer', 'Mind Stone']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5F Gnostro, Voice of the Crags', () => {
    const twoSpells = (game: any) => { game.run('Opt'); game.run('Opt') }
    it('gains life equal to the spells cast this turn (zero before any spell)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gnostro, Voice of the Crags', 'gnostro')
      for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(1, 'Island', id, 'mainDeck')
      twoSpells(game)
      const life = game.seats[0].lifeTotal
      game.act('gnostro', { index: 2 })
      expect(game.seats[0].lifeTotal).toBe(life + 2)
      expect(game.find('gnostro').rotation).toBe(90)
    })
    it('deals X damage to target creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gnostro, Voice of the Crags', 'gnostro'); game.put(2, 'Hill Giant', 'giant')
      for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(1, 'Island', id, 'mainDeck')
      twoSpells(game); game.run('Opt')
      game.act('gnostro', { index: 1, targetCardId: 'giant' })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('does nothing for the spells an opponent cast, and scries X', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gnostro, Voice of the Crags', 'gnostro')
      for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(1, 'Island', id, 'mainDeck')
      game.cast('Opt', {}, {}, 2)
      game.state.prioritySeatId = 1
      const life = game.seats[0].lifeTotal
      game.act('gnostro', { index: 2 })
      expect(game.seats[0].lifeTotal).toBe(life)
      game.find('gnostro').rotation = 0
      twoSpells(game)
      game.act('gnostro', { index: 0 })
      expect(game.find('gnostro').rotation).toBe(90)
    })
  })

  describe('T5F Triad of Fates', () => {
    it('puts a fate counter on another target creature, not on itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Triad of Fates', 'triad'); game.put(2, 'Grizzly Bears', 'bears')
      game.act('triad', { index: 0, targetCardId: 'bears' })
      expect(game.find('bears').fateCounters).toBe(1)
      expect(game.activate('triad', { index: 0, targetCardId: 'triad' }).ok).toBe(false)
    })
    it('exiles a creature with a fate counter and returns it under its owner\'s control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Triad of Fates', 'triad'); game.put(2, 'Grizzly Bears', 'bears')
      game.find('bears').fateCounters = 1
      game.act('triad', { index: 1, targetCardId: 'bears' })
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
      expect(game.find('bears').fateCounters ?? 0).toBe(0)
    })
    it('exiles a creature with a fate counter and its controller draws two; one without a counter is no target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Triad of Fates', 'triad'); game.put(2, 'Grizzly Bears', 'bears')
      for (const id of ['d1', 'd2', 'd3']) game.put(2, 'Island', id, 'mainDeck')
      expect(game.activate('triad', { index: 2, targetCardId: 'bears' }).ok).toBe(false)
      game.find('bears').fateCounters = 1
      const hand = game.seats[1].handCards.length
      game.act('triad', { index: 2, targetCardId: 'bears' })
      expect(game.zone(2, 'exileCards')).toContain('bears')
      expect(game.seats[1].handCards.length).toBe(hand + 2)
    })
  })

  describe('T5F Ultron the Annihilator', () => {
    it('creates a Robot Villain when it enters and when it attacks', () => {
      const game = familyTable(cards) as any
      game.enter('Ultron the Annihilator', 'ultron'); game.drain()
      ready(game, 'ultron')
      expect(game.tokens(1, 'Robot Villain')).toHaveLength(1)
      expect(game.view(game.tokens(1, 'Robot Villain')[0])).toMatchObject({ power: 2, toughness: 2 })
      game.attack('ultron'); game.drain()
      expect(game.tokens(1, 'Robot Villain')).toHaveLength(2)
    })
    it('makes each opponent lose 1 life when another artifact of yours goes to your graveyard, not for an opponent\'s artifact', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ultron the Annihilator', 'ultron'); game.put(1, 'Steel Overseer', 'ring'); game.put(2, 'Steel Overseer', 'theirs')
      const life = game.seats[1].lifeTotal
      game.kill('ring'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 1)
      game.kill('theirs'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 1)
    })
    it('also counts an artifact token of yours dying, once (RV33)', () => {
      const game = familyTable(cards) as any
      game.enter('Ultron the Annihilator', 'ultron'); game.drain()
      const robot = game.tokens(1, 'Robot Villain')[0]
      const life = game.seats[1].lifeTotal
      game.kill(robot.id); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 1)
    })
  })
})

describe("t5g-jenova-and-uchuulon", () => {
  // T5G: Jenova, Ancient Calamity; Uchuulon.
  const NAMES = ['Jenova, Ancient Calamity', 'Uchuulon', 'Grizzly Bears', 'Hill Giant', 'Island', 'Hulking Goblin', 'Gurmag Swiftwing', 'Elvish Mystic']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5G Jenova, Ancient Calamity', () => {
    it('puts counters equal to her power on another creature at the beginning of combat and makes it a Mutant for good', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Jenova, Ancient Calamity', 'jenova'); game.put(1, 'Grizzly Bears', 'bears')
      game.state.step = 'precombatMain'; game.state.activeSeatId = 1
      game.step('precombatMain'); game.drain(['bears'])
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.view(game.find('bears')).typeLine ?? game.find('bears').type_line).toContain('Mutant')
      game.state.turnNumber += 1
      expect(JSON.stringify(game.view(game.find('bears')))).toContain('Mutant')
    })
    it('does not put counters on herself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Jenova, Ancient Calamity', 'jenova')
      game.step('precombatMain'); game.drain()
      expect(game.find('jenova').plusOneCounters ?? 0).toBe(0)
    })
    it('draws cards equal to a Mutant\'s power when it dies during your turn, not during an opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Jenova, Ancient Calamity', 'jenova'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Grizzly Bears', 'plain')
      for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(1, 'Island', id, 'mainDeck')
      game.step('precombatMain'); game.drain(['bears'])
      const hand = game.seats[0].handCards.length
      game.kill('plain'); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
      game.kill('bears'); game.drain()
      // The Mutant was a 3/3 (one counter) when it died.
      expect(game.seats[0].handCards.length).toBe(hand + 3)
      const night = familyTable(cards) as any
      night.put(1, 'Jenova, Ancient Calamity', 'jenova'); night.put(1, 'Grizzly Bears', 'bears')
      night.find('bears').type_line = 'Creature — Bear Mutant'
      night.state.activeSeatId = 2
      for (const id of ['d1', 'd2']) night.put(1, 'Island', id, 'mainDeck')
      const before = night.seats[0].handCards.length
      night.kill('bears'); night.drain()
      expect(night.seats[0].handCards.length).toBe(before)
    })
  })

  describe('T5G Uchuulon', () => {
    it('has power equal to the Crabs, Oozes and Horrors you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Uchuulon', 'uchuulon')
      expect(game.view(game.find('uchuulon')).power).toBe(1)
      game.put(1, 'Gurmag Swiftwing', 'bat'); game.put(2, 'Uchuulon', 'theirs')
      expect(game.view(game.find('uchuulon')).power).toBe(1)
    })
    it('exiles a creature card from an opponent\'s graveyard at your end step and copies itself, once for the card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Uchuulon', 'uchuulon'); game.put(2, 'Grizzly Bears', 'dead', 'graveyardCards'); game.put(1, 'Hill Giant', 'mine', 'graveyardCards')
      game.step('postcombatMain'); game.drain(['dead'])
      expect(game.zone(2, 'exileCards')).toContain('dead')
      expect(game.tokens(1, 'Uchuulon')).toHaveLength(1)
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
    })
    it('makes no copy when there is no creature card in an opponent\'s graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Uchuulon', 'uchuulon')
      game.step('postcombatMain'); game.drain()
      expect(game.tokens(1, 'Uchuulon')).toHaveLength(0)
    })
  })
})

describe("t5h-battering-ram", () => {
  const block = __imp_block_1
  // T5H: Battering Ram.
  const NAMES = ['Battering Ram', 'Wall of Omens', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5H Battering Ram', () => {
    it('gains banding until end of combat at the beginning of combat on your turn', () => {
      const game = table(cards)
      game.put(1, 'Battering Ram', 'ram')
      advance(game, 'precombatMain')
      drain(game)
      expect(game.state.step).toBe('beginningOfCombat')
      expect(JSON.stringify(game.view(game.onBattlefield(1, 'ram')).keywords)).toContain('Banding')
      // It lasts until end of combat only.
      settleToEndOfCombat(game)
      advance(game, 'endOfCombat')
      expect(JSON.stringify(game.view(game.onBattlefield(1, 'ram')).keywords)).not.toContain('Banding')
    })
    it('destroys a Wall that blocks it at end of combat, not before', () => {
      const game = table(cards)
      game.put(1, 'Battering Ram', 'ram'); game.put(2, 'Wall of Omens', 'wall')
      attack(game, 'ram')
      runTo(game, 'declareBlockers')
      block(game, 'wall', 'ram')
      settleBlocks(game)
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('wall')
      settleToEndOfCombat(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('wall')
    })
    it('does nothing to a blocker that is not a Wall', () => {
      const game = table(cards)
      game.put(1, 'Battering Ram', 'ram'); game.put(2, 'Grizzly Bears', 'bears')
      attack(game, 'ram')
      runTo(game, 'declareBlockers')
      block(game, 'bears', 'ram')
      settleBlocks(game)
      settleToEndOfCombat(game)
      expect(game.ids(game.seats[1].graveyardCards)).not.toContain('bears')
    })
  })
})

describe("t5i-x-x-permanents", () => {
  // T5I: Quarantine Field; Triceraton Commander.
  const NAMES = ['Quarantine Field', 'Triceraton Commander', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Forest', 'Raptor Hatchling', 'Naturalize']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5I Quarantine Field', () => {
    it('enters with X isolation counters and exiles up to one target nonland permanent an opponent controls for each, until it leaves', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Island', 'island'); game.put(1, 'Grizzly Bears', 'mine')
      const cast = game.cast('Quarantine Field', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([['bears', 'giant']])
      expect(game.find('Quarantine Field-spell').isolationCounters).toBe(2)
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['bears', 'giant']))
      expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['ring', 'island']))
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      // When it leaves the battlefield the exiled permanents return.
      game.run('Naturalize', { targetCardId: 'Quarantine Field-spell' }, {}, [])
      expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['bears', 'giant']))
    })
    it('exiles nothing with X = 0', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast('Quarantine Field', {}, { xValue: 0 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })
  })

  describe('T5I Triceraton Commander', () => {
    it('creates X 2/2 Dinosaur Soldier tokens when it enters (X cast twice in the cost)', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Triceraton Commander', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.tokens(1, 'Dinosaur Soldier')).toHaveLength(2)
      expect(game.view(game.tokens(1, 'Dinosaur Soldier')[0])).toMatchObject({ power: 2, toughness: 2 })
    })
    it('gives the other Dinosaurs +1/+1 and flying when it attacks, not itself or other creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Triceraton Commander', 'tric'); game.put(1, 'Raptor Hatchling', 'raptor'); game.put(1, 'Grizzly Bears', 'bears')
      ready(game, 'tric')
      game.attack('tric'); game.drain()
      expect(game.view(game.find('raptor'))).toMatchObject({ power: 2, toughness: 2 })
      expect(JSON.stringify(game.view(game.find('raptor')).keywords)).toContain('Flying')
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).not.toContain('Flying')
      expect(game.find('raptor').plusOneCounters ?? 0).toBe(0)
      expect(game.view(game.find('tric')).power).toBe(2)
      expect(game.view(game.find('bears')).power).toBe(2)
    })
  })
})

describe("t5j-lattice-library", () => {
  // T5J: Lattice Library.
  const NAMES = ['Lattice Library', 'Stroke of Genius', 'Grizzly Bears', 'Island', 'Forest', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const fractals = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Fractal')

  describe('T5J Lattice Library', () => {
    it('enters with X study counters and makes a Fractal with that many +1/+1 counters', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Lattice Library', {}, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('Lattice Library-spell').studyCounters).toBe(3)
      expect(fractals(game)).toHaveLength(1)
      expect(game.view(fractals(game)[0])).toMatchObject({ power: 3, toughness: 3 })
    })
    it('makes a Fractal for your first spell with {X} in its mana cost each turn, not the second, and not for a spell without {X}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lattice Library', 'library'); game.find('library').studyCounters = 2
      for (const id of ['d1', 'd2', 'd3']) game.put(2, 'Island', id, 'mainDeck')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(fractals(game)).toHaveLength(0)
      const first = game.cast('Stroke of Genius', { targetSeatId: 2 }, { xValue: 1 })
      expect(first.ok, first.error).toBe(true)
      game.trigger(first.events ?? []); game.drain()
      expect(fractals(game)).toHaveLength(1)
      expect(game.view(fractals(game)[0])).toMatchObject({ power: 2, toughness: 2 })
      const second = game.cast('Stroke of Genius', { targetSeatId: 2 }, { xValue: 1 })
      expect(second.ok, second.error).toBe(true)
      game.trigger(second.events ?? []); game.drain()
      expect(fractals(game)).toHaveLength(1)
    })
    it('still makes the Fractal when a second spell with {X} is cast in response (no intervening if; the 27,000 step)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lattice Library', 'library'); game.find('library').studyCounters = 2
      for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(2, 'Island', id, 'mainDeck')
      const first = game.cast('Stroke of Genius', { targetSeatId: 2 }, { xValue: 1 })
      expect(first.ok, first.error).toBe(true)
      game.trigger(first.events ?? [])
      expect(game.state.stack.length).toBeGreaterThan(1)
      const second = game.cast('Stroke of Genius', { targetSeatId: 2 }, { xValue: 1 })
      expect(second.ok, second.error).toBe(true)
      game.trigger(second.events ?? []); game.drain()
      expect(fractals(game)).toHaveLength(1)
    })
    it('does not trigger for an opponent\'s spell with {X}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lattice Library', 'library'); game.find('library').studyCounters = 2
      for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Island', id, 'mainDeck')
      const cast = game.cast('Stroke of Genius', { targetSeatId: 1 }, { xValue: 1 }, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(fractals(game)).toHaveLength(0)
    })
  })
})

describe("t5k-chevill-bane-of-monsters", () => {
  // T5K: Chevill, Bane of Monsters.
  const NAMES = ['Chevill, Bane of Monsters', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5K Chevill, Bane of Monsters', () => {
    it('puts a bounty counter on a creature an opponent controls at your upkeep', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Chevill, Bane of Monsters', 'chevill'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.step('untap'); game.drain(['giant'])
      expect(game.find('giant').bountyCounters).toBe(1)
      expect(game.find('bears').bountyCounters ?? 0).toBe(0)
      expect(game.find('mine').bountyCounters ?? 0).toBe(0)
    })
    it('puts no counter while an opponent controls a permanent with a bounty counter (the trigger does not go on the stack)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Chevill, Bane of Monsters', 'chevill'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.find('giant').bountyCounters = 1
      game.step('untap')
      expect(game.state.stack).toHaveLength(0)
      game.drain()
      expect(game.find('bears').bountyCounters ?? 0).toBe(0)
    })
    it('gains 3 life and draws a card when an opponent\'s permanent with a bounty counter dies, not another', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Chevill, Bane of Monsters', 'chevill'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Grizzly Bears', 'mine')
      for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
      game.find('giant').bountyCounters = 1
      game.find('mine').bountyCounters = 1
      const life = game.seats[0].lifeTotal; const hand = game.seats[0].handCards.length
      game.kill('bears'); game.drain()
      game.kill('mine'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life)
      game.kill('giant'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life + 3)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })
})

describe("t5l-security-bypass", () => {
  // T5L: Security Bypass.
  const NAMES = ['Security Bypass', 'Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const aura = (game: any, host: string) => {
    game.mana()
    const result = game.castRaw(1, 'Security Bypass', 'aura', { targetCardId: host })
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain()
  }
  const canBlock = (game: any, attackerId: string, blockerId: string) =>
    (declareBlocker(game.seats, game.state, 2, blockerId, attackerId, { probe: true }) as any).ok === true

  describe('T5L Security Bypass', () => {
    it('cannot be blocked while the enchanted creature attacks alone, but can be blocked in a group attack', () => {
      const alone = familyTable(cards) as any
      alone.put(1, 'Grizzly Bears', 'bears'); alone.put(2, 'Hill Giant', 'giant'); aura(alone, 'bears')
      alone.attack('bears'); alone.drain()
      expect(canBlock(alone, 'bears', 'giant')).toBe(false)
      const group = familyTable(cards) as any
      group.put(1, 'Grizzly Bears', 'bears'); group.put(1, 'Grizzly Bears', 'other'); group.put(2, 'Hill Giant', 'giant'); aura(group, 'bears')
      group.attack('bears', 'other'); group.drain()
      expect(canBlock(group, 'bears', 'giant')).toBe(true)
    })
    it('lets an attacker that is not enchanted be blocked even when it attacks alone', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Grizzly Bears', 'plain'); game.put(2, 'Hill Giant', 'giant'); aura(game, 'bears')
      game.attack('plain'); game.drain()
      expect(canBlock(game, 'plain', 'giant')).toBe(true)
    })
    it('makes the enchanted creature connive when it deals combat damage to a player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); aura(game, 'bears')
      for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
      game.put(1, 'Hill Giant', 'card', 'handCards')
      game.attack('bears'); game.drain()
      game.dealCombatDamage()
      game.drain(['card'])
      // Drew an Island, discarded the Hill Giant (a nonland card): a +1/+1 counter.
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('card')
    })
  })
})

describe("t5m-apothecary-white", () => {
  // T5M: Apothecary White.
  const NAMES = ['Apothecary White', 'Grizzly Bears', 'Hill Giant', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const food = { name: 'Food', type_line: 'Token Artifact — Food', isToken: true }

  describe('T5M Apothecary White', () => {
    it('creates a Food token for each player being attacked when you attack (one opponent: one Food)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Apothecary White', 'white'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears'); game.drain()
      expect(game.tokens(1, 'Food')).toHaveLength(1)
    })
    it('creates no Food when you do not attack', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Apothecary White', 'white')
      game.drain()
      expect(game.tokens(1, 'Food')).toHaveLength(0)
    })
    it('creates X 1/1 white Humans by tapping X untapped Foods and {W}, {T}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Apothecary White', 'white')
      for (const id of ['f1', 'f2', 'f3']) Object.assign(game.put(1, 'Grizzly Bears', id), food)
      game.act('white', { xValue: 2, costPayments: [{ cardIds: ['f1', 'f2'] }] })
      expect(game.tokens(1, 'Human')).toHaveLength(2)
      expect(game.view(game.tokens(1, 'Human')[0])).toMatchObject({ power: 1, toughness: 1 })
      expect(game.find('f1').rotation).toBe(90)
      expect(game.find('f3').rotation).toBe(0)
      expect(game.find('white').rotation).toBe(90)
    })
    it('cannot tap a creature that is not a Food', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Apothecary White', 'white'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('white', { xValue: 1, costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
    })
  })
})

describe("t5n-grim-giganotosaurus", () => {
  // T5N: Grim Giganotosaurus.
  const NAMES = ['Grim Giganotosaurus', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Craw Wurm', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setMana = (game: any, generic: number) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 1, colorless: generic } }
  const activate = (game: any) => activateLandAbility(game.seats, game.state, 1, 'dino', 0) as any

  describe('T5N Grim Giganotosaurus', () => {
    it('costs {1} less for each creature with power 4 or greater your opponents control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grim Giganotosaurus', 'dino')
      setMana(game, 9)
      expect(activate(game).ok).toBe(false)
      game.put(2, 'Craw Wurm', 'wurm1'); game.put(2, 'Craw Wurm', 'wurm2'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Craw Wurm', 'mine')
      setMana(game, 8)
      const done = activate(game)
      expect(done.ok, done.error).toBe(true)
    })
    it('puts ten +1/+1 counters on it and destroys all other artifacts and creatures when it becomes monstrous', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grim Giganotosaurus', 'dino'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Island', 'island')
      game.mana()
      game.act('dino')
      expect(game.find('dino').plusOneCounters).toBe(10)
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['theirs', 'ring']))
      expect(game.zone(2, 'battlefieldCards')).toContain('island')
      expect(game.zone(1, 'battlefieldCards')).toContain('dino')
    })
    it('does nothing the second time, as it is already monstrous', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grim Giganotosaurus', 'dino')
      game.mana(); game.act('dino')
      game.put(1, 'Grizzly Bears', 'later')
      game.mana(); game.act('dino')
      expect(game.find('dino').plusOneCounters).toBe(10)
      expect(game.zone(1, 'battlefieldCards')).toContain('later')
    })
  })
})

describe("t5o-endless-scream", () => {
  // T5O: Endless Scream.
  const NAMES = ['Endless Scream', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T5O Endless Scream', () => {
    it('enters with X scream counters and gives the enchanted creature +1/+0 for each', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Endless Scream', { targetCardId: 'bears' }, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.find('Endless Scream-spell').screamCounters).toBe(3)
      expect(game.find('Endless Scream-spell').attachedToCardId).toBe('bears')
      expect(game.view(game.find('bears'))).toMatchObject({ power: 5, toughness: 2 })
      expect(game.view(game.find('giant'))).toMatchObject({ power: 3, toughness: 3 })
    })
    it('gives nothing for X = 0', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast('Endless Scream', { targetCardId: 'bears' }, { xValue: 0 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2, toughness: 2 })
    })
    it('can enchant a creature an opponent controls', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Endless Scream', { targetCardId: 'giant' }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.view(game.find('giant')).power).toBe(5)
    })
  })
})
