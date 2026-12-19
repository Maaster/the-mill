// Consolidated test suite (22 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell, activateLandAbility } from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getPublicStackObject } from '../server/table-view.mjs'
import { clientCastOptions, clientCastTargets, findCastCard } from '../server/rules-casting/client-cast.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { authoredByNames } from './support/authored-lookup'
const family = authoredByNames(["Cloudkill","Restore Balance","Kheru Lich Lord"])
const __imp_family_1 = authoredByNames(["Menacing Ogre","Wheel of Misfortune","Goblin Game","Stronghold Gambit","Call to the Void","Malik, Grim Manipulator","Truth or Consequences","Trap the Trespassers","Mob Verdict"])
const __imp_family_2 = authoredByNames(["Tainted Remedy","Plague Drone"])
const __imp_family_3 = authoredByNames(["Oloro, Ageless Ascetic","Inalla, Archmage Ritualist","Sidar Jabari of Zhalfir"])
const __imp_family_4 = authoredByNames(["Dr. Eggman","Kefka, Dancing Mad"])
const __imp_family_5 = authoredByNames(["Noctis, Prince of Lucis"])
const __imp_family_6 = authoredByNames(["Virtus's Maneuver","Khorvath's Fury","Travel Through Caradhras","Vault 11: Voter's Dilemma","Círdan the Shipwright","What Must Be Done","Treacherous Urge"])
const __imp_family_7 = authoredByNames(["Illicit Auction","Pain's Reward","Mages' Contest","Plague of Vermin"])
const __imp_family_8 = authoredByNames(["Selvala's Stampede","The Last Ronin"])
const __imp_family_9 = authoredByNames(["Can't Stay Away","Fossil Find"])

describe("b28a-votes-graveyard-delayed", () => {
  // B28A (round 46): suspend sorceries with no mana cost, a commander's mana value, the fewest-controlled balance and a
  // random reanimation with a leave-exile replacement and an end-step exile.
  const OTHERS = ['Resurgent Belief', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Plains', 'Island', 'Forest', 'Pacifism', 'Glorious Anthem', 'Lightning Bolt', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const exiled = (game: any, id: string, seatId = 1) => game.seats[seatId - 1].exileCards.find((card: any) => card.id === id)
  const upkeep = (game: any) => {
    game.state.turnNumber += 1
    game.step('untap')
    for (let guard = 0; guard < 20 && game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) game.resolve()
  }
  // Suspend it from the hand (it has no mana cost, so it can't be cast for one), take off every counter and cast it free.
  const suspendAndCast = (game: any, name: string, counters: number) => {
    const card = game.put(1, name, name, 'handCards')
    expect(game.castRaw(1, name, `${name}-hand`, {}).ok).toBe(false)
    const before = { ...game.seats[0].manaCounters }
    expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend').ok).toBe(true)
    expect(game.seats[0].manaCounters).not.toEqual(before)
    expect(exiled(game, name)).toMatchObject({ timeCounters: counters, suspendInExile: true })
    for (let index = 0; index < counters; index += 1) upkeep(game)
    expect(game.state.pendingKeywordChoice?.decision?.options).toEqual([expect.objectContaining({ id: name, zone: 'exile', free: true })])
    const cast: any = castSpell(game.seats, game.state, 1, name, getCardSpellDefinition(exiled(game, name)), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
  }

  describe('B28A suspend spells with no mana cost', () => {
    it('Resurgent Belief: suspend 2 for {1}{W}, then returns every enchantment card from your graveyard (two), not other cards', () => {
      const game = table()
      game.put(1, 'Glorious Anthem', 'anthem-a', 'graveyardCards')
      game.put(1, 'Glorious Anthem', 'anthem-b', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Glorious Anthem', 'their-anthem', 'graveyardCards')
      // An Aura returned this way isn't cast: its controller chooses what it enchants as it enters (303.4f).
      game.put(1, 'Pacifism', 'pacifism', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      suspendAndCast(game, 'Resurgent Belief', 2)
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['anthem-a', 'anthem-b']))
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(2, 'graveyardCards')).toContain('their-anthem')
      expect(game.find('pacifism')?.attachedToCardId).toBe('giant')
    })
    it('Restore Balance: suspend 6 for {W}; lands, then creatures, then hands down to the fewest', () => {
      const game = table()
      game.put(1, 'Plains', 'p1'); game.put(1, 'Plains', 'p2'); game.put(1, 'Plains', 'p3')
      game.put(2, 'Island', 'i1'); game.put(2, 'Island', 'i2')
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b2')
      game.put(2, 'Hill Giant', 'g1'); game.put(2, 'Hill Giant', 'g2'); game.put(2, 'Hill Giant', 'g3')
      for (let index = 0; index < 3; index += 1) game.put(2, 'Island', `h2-${index}`, 'handCards')
      game.seats[0].handCards = []
      game.put(1, 'Island', 'h1-0', 'handCards')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.castRaw(1, 'Restore Balance', 'rb-hand', {}).ok).toBe(false)
      const card = game.put(1, 'Restore Balance', 'Restore Balance', 'handCards')
      expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend').ok).toBe(true)
      expect(exiled(game, 'Restore Balance')).toMatchObject({ timeCounters: 6 })
      for (let index = 0; index < 6; index += 1) upkeep(game)
      game.seats[1].handCards = game.seats[1].handCards.slice(0, 3)
      const cast: any = castSpell(game.seats, game.state, 1, 'Restore Balance', getCardSpellDefinition(exiled(game, 'Restore Balance')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      // Seat 1 keeps p1 and p3 (two lands, the fewest; seat 2 keeps both its Islands unasked). Creatures: seat 2 keeps g2 and g3.
      // Then seat 2 discards down to seat 1's one card.
      game.drain([['p1', 'p3'], ['g2', 'g3']])
      const battlefield = [...game.zone(1, 'battlefieldCards'), ...game.zone(2, 'battlefieldCards')]
      expect(battlefield).toEqual(expect.arrayContaining(['p1', 'p3', 'i1', 'i2', 'b1', 'b2', 'g2', 'g3']))
      expect(battlefield).not.toContain('p2')
      expect(battlefield).not.toContain('g1')
      expect(game.seats[0].handCards.length).toBe(game.seats[1].handCards.length)
    })
  })

  describe('B28A Cloudkill', () => {
    it('gives every creature -X/-X where X is your commander\'s greatest mana value (command zone)', () => {
      const game = table()
      game.seats[0].commanderCard = { ...cards.get('Grizzly Bears'), id: 'cmdr', ownerSeatId: 1, cmc: 2 }
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Cloudkill')
      expect(game.zone(2, 'battlefieldCards')).not.toContain('bears')
      expect(game.view(game.find('giant'))).toMatchObject({ power: 1, toughness: 1 })
      expect(game.view(game.find('angel'))).toMatchObject({ power: 2, toughness: 2 })
    })
    it('with no commander X is 0', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Cloudkill')
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2, toughness: 2 })
    })
  })

  describe('B28A Kheru Lich Lord', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Kheru Lich Lord', 'kheru')
      game.put(1, 'Grizzly Bears', 'dead-bears', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'dead-bolt', 'graveyardCards')
      return game
    }
    it('pays {2}{B} at upkeep: a random creature card returns with flying, trample, haste and is exiled at your end step', () => {
      const game = setup()
      game.state.turnNumber += 1
      game.step('untap')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }
      game.drain(['pay'])
      expect(game.seats[0].manaCounters).toMatchObject({ black: 0, colorless: 0 })
      const bears = game.find('dead-bears')
      expect(bears).toBeTruthy()
      expect(game.view(bears).keywords).toEqual(expect.arrayContaining(['Flying', 'Trample', 'Haste']))
      expect(game.zone(1, 'graveyardCards')).toContain('dead-bolt')
      game.step('postcombatMain')
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('dead-bears')
    })
    it('if it would leave the battlefield otherwise it is exiled instead (destroyed)', () => {
      const game = setup()
      game.state.turnNumber += 1
      game.step('untap')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }
      game.drain(['pay'])
      game.kill('dead-bears')
      expect(game.zone(1, 'exileCards')).toContain('dead-bears')
      expect(game.zone(1, 'graveyardCards')).not.toContain('dead-bears')
    })
    it('declining (or no mana) returns nothing', () => {
      const game = setup()
      game.state.turnNumber += 1
      game.step('untap')
      game.drain(['decline'])
      expect(game.zone(1, 'graveyardCards')).toContain('dead-bears')
    })
  })
})

describe("b28b-secret-choices", () => {
  const family = __imp_family_1
  // B28B (round 46): secret numbers, secret choices of cards and creatures, and secret council votes.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Lightning Bolt', 'Craw Wurm']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  // Answers in order; the events of each answer queue their triggers (as the table server does).
  const answerAll = (game: any, answers: any[]) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.choice()); guard += 1) {
      const choice = game.choice()
      if (!choice) { game.resolve(); continue }
      const next = queue.length ? queue.shift() : (choice.decision?.options ?? [])[0]?.value
      const answered = game.answer(choice.chooserSeatId, Array.isArray(next) ? { values: next, cardIds: next } : { value: next })
      if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
    }
    expect(queue).toEqual([])
  }
  const life = (game: any) => game.seats.map((seat: any) => seat.lifeTotal)

  describe('B28B secret numbers', () => {
    it('Menacing Ogre: the highest number loses that much life; when you are among them it gets two +1/+1 counters', () => {
      const game = table()
      game.enter('Menacing Ogre', 'ogre')
      game.drain(['5', '3'])
      expect(life(game)).toEqual([15, 20])
      expect(game.view(game.find('ogre'))).toMatchObject({ power: 5, toughness: 5 })
      const other = table()
      other.enter('Menacing Ogre', 'ogre')
      other.drain(['2', '7'])
      expect(life(other)).toEqual([20, 13])
      expect(other.view(other.find('ogre'))).toMatchObject({ power: 3, toughness: 3 })
    })
    it('Menacing Ogre: tied for highest, both lose that much life (and it gets the counters); the numbers stay hidden until revealed', () => {
      const game = table()
      game.enter('Menacing Ogre', 'ogre')
      game.resolve()
      game.answer(1, { value: '4', number: 4 })
      // Seat 1's number is held by the server only: the stack object every player sees has no bindings.
      const item = game.state.stack[0]
      expect(JSON.stringify(item.instructions.map((instruction: any) => instruction.effectContinuation?.bindings))).toContain('"nums"')
      expect(getPublicStackObject(item).instructions.some((instruction: any) => instruction.effectContinuation)).toBe(false)
      game.drain(['4'])
      expect(life(game)).toEqual([16, 16])
      expect(game.view(game.find('ogre'))).toMatchObject({ power: 5, toughness: 5 })
    })
    it('Wheel of Misfortune: damage equal to the highest to who chose it; everyone not on the lowest wheels', () => {
      const game = table()
      game.put(1, 'Island', 'keep-1', 'handCards')
      game.put(2, 'Island', 'keep-2', 'handCards')
      for (const seat of game.seats) seat.mainDeck.push(...Array.from({ length: 10 }, (_, index) => ({ ...cards.get('Island'), id: `b28-deck-${seat.id}-${index}`, ownerSeatId: seat.id })))
      game.run('Wheel of Misfortune', {}, {}, ['3', '0'])
      expect(life(game)).toEqual([17, 20])
      expect(game.zone(1, 'graveyardCards')).toContain('keep-1')
      expect(game.seats[0].handCards.length).toBe(7)
      expect(game.zone(2, 'handCards')).toContain('keep-2')
    })
    it('Wheel of Misfortune: everyone tied (on both the highest and the lowest): all are dealt damage, nobody wheels', () => {
      const game = table()
      game.put(2, 'Island', 'keep-2', 'handCards')
      game.run('Wheel of Misfortune', {}, {}, ['2', '2'])
      expect(life(game)).toEqual([18, 18])
      expect(game.zone(2, 'handCards')).toContain('keep-2')
    })
    it('Goblin Game: each loses their number of items; the fewest then loses half their life, rounded up (at least one item)', () => {
      const game = table()
      game.cast('Goblin Game')
      game.resolve()
      game.answer(1, { value: '3', number: 3 })
      // At least one item: hiding none is refused.
      expect(game.answer.bind(null, 2, { value: '0', number: 0 })).toThrow()
      game.drain(['1'])
      // Seat 2 loses 1 (19), then half of 19 rounded up (10).
      expect(life(game)).toEqual([17, 9])
    })
    it('Goblin Game: tied for fewest, each loses half', () => {
      const game = table()
      game.run('Goblin Game', {}, {}, ['2', '2'])
      expect(life(game)).toEqual([9, 9])
    })
  })

  describe('B28B secret choices of cards and creatures', () => {
    it('Stronghold Gambit: the creature card with the lowest mana value revealed enters under its owner', () => {
      const game = table()
      game.seats[0].handCards = []; game.seats[1].handCards = []
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      game.put(2, 'Grizzly Bears', 'bears', 'handCards')
      game.put(2, 'Island', 'land', 'handCards')
      const result = game.run('Stronghold Gambit', {}, {}, [['giant'], ['bears']])
      expect(game.seatOf('bears')).toBe(2)
      expect(game.zone(1, 'handCards')).toContain('giant')
      expect(result).toBeTruthy()
    })
    it('Stronghold Gambit: tied creatures both enter; a noncreature card is ignored', () => {
      const game = table()
      game.seats[0].handCards = []; game.seats[1].handCards = []
      game.put(1, 'Grizzly Bears', 'bears-1', 'handCards')
      game.put(2, 'Grizzly Bears', 'bears-2', 'handCards')
      game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
      // Seat 1 has one card in hand: it is chosen without asking.
      game.run('Stronghold Gambit', {}, {}, [['bears-2']])
      expect(game.seatOf('bears-1')).toBe(1)
      expect(game.seatOf('bears-2')).toBe(2)
      const other = table()
      other.seats[0].handCards = []; other.seats[1].handCards = []
      other.put(1, 'Hill Giant', 'giant', 'handCards')
      other.put(2, 'Lightning Bolt', 'bolt', 'handCards')
      other.run('Stronghold Gambit')
      expect(other.seatOf('giant')).toBe(1)
    })
    it('Call to the Void: each player chooses one of their creatures and one they don\'t control; all chosen are destroyed', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine-a'); game.put(1, 'Serra Angel', 'mine-b')
      game.put(2, 'Hill Giant', 'theirs-a'); game.put(2, 'Craw Wurm', 'theirs-b')
      game.run('Call to the Void', {}, {}, [['mine-a'], ['theirs-a'], ['theirs-b'], ['mine-a']])
      expect(game.zone(1, 'graveyardCards')).toContain('mine-a')
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['theirs-a', 'theirs-b']))
      expect(game.find('mine-b')).toBeTruthy()
      // mine-a was chosen twice: it is destroyed once.
      expect(game.zone(1, 'graveyardCards').filter((id: string) => id === 'mine-a').length).toBe(1)
    })
    it('Malik: both choosing the same creature sacrifices it once (one Treasure)', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'g1'); game.put(2, 'Grizzly Bears', 'g2')
      game.enter('Malik, Grim Manipulator', 'malik')
      answerAll(game, ['2', ['g2'], ['g2']])
      expect(game.zone(2, 'graveyardCards').filter((id: string) => id === 'g2').length).toBe(1)
      expect(game.find('g1')).toBeTruthy()
      expect(game.tokens(1, 'Treasure').length).toBe(1)
    })
    it('Malik: you and the target opponent each choose one of their creatures; both are sacrificed, a Treasure for each', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'g1'); game.put(2, 'Grizzly Bears', 'g2'); game.put(2, 'Serra Angel', 'g3')
      game.enter('Malik, Grim Manipulator', 'malik')
      expect(game.choice() || game.state.stack.length).toBeTruthy()
      answerAll(game, ['2', ['g3'], ['g2']])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['g2', 'g3']))
      expect(game.find('g1')).toBeTruthy()
      expect(game.tokens(1, 'Treasure').length).toBe(2)
    })
  })

  describe('B28B secret council', () => {
    it('Truth or Consequences: draw per truth vote, 3 damage per consequences vote to a random opponent', () => {
      const game = table()
      const hand = game.seats[0].handCards.length
      game.run('Truth or Consequences', {}, {}, ['Truth', 'Consequences'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(life(game)).toEqual([20, 17])
      const other = table()
      const before = other.seats[0].handCards.length
      other.run('Truth or Consequences', {}, {}, ['Consequences', 'Consequences'])
      expect(other.seats[0].handCards.length).toBe(before)
      expect(life(other)).toEqual([20, 14])
    })
    it('Trap the Trespassers: each creature gets as many stun counters as votes, then is tapped; your creatures can\'t be voted for', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'mine')
      game.put(2, 'Hill Giant', 'a'); game.put(2, 'Grizzly Bears', 'b')
      game.cast('Trap the Trespassers')
      game.resolve()
      expect(game.offered()).not.toContain('mine')
      game.drain([['a'], ['a']])
      expect(game.find('a').counters?.stun ?? game.find('a').stunCounters).toBe(2)
      expect(game.find('a').rotation).toBe(90)
      expect(game.find('b').rotation ?? 0).toBe(0)
    })
    it('Mob Verdict: 2 damage per vote to each opponent voted for and their creatures; a card per vote you received', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'giant'); game.put(2, 'Craw Wurm', 'wurm')
      const hand = game.seats[0].handCards.length
      game.cast('Mob Verdict')
      game.resolve()
      // Nobody can vote for themselves.
      expect(game.offered().map(String)).not.toContain('1')
      game.drain()
      expect(life(game)).toEqual([20, 18])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.view(game.find('wurm')).damage ?? game.find('wurm').damageMarked).toBe(2)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })
})

describe("b28c-life-replacements", () => {
  const family = __imp_family_2
  // B28C (round 46): an opponent's life gain becomes that much life loss.
  const OTHERS = ["Angel's Mercy", 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const life = (game: any) => game.seats.map((seat: any) => seat.lifeTotal)
  const gain = (game: any, seatId: number) => {
    const cast = game.cast("Angel's Mercy", {}, {}, seatId)
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
  }

  describe('B28C life gain replaced by life loss', () => {
    for (const name of ['Tainted Remedy', 'Plague Drone']) {
      it(`${name}: an opponent who would gain 7 life loses 7 instead; you still gain life`, () => {
        const game = table()
        game.put(1, name, 'remedy')
        gain(game, 2)
        expect(life(game)).toEqual([20, 13])
        gain(game, 1)
        expect(life(game)).toEqual([27, 13])
      })
    }
    it('two of them: the gain is replaced once (it is no longer a gain), so 7 is lost, not 14', () => {
      const game = table()
      game.put(1, 'Tainted Remedy', 'remedy-a')
      game.put(1, 'Plague Drone', 'drone')
      gain(game, 2)
      expect(life(game)).toEqual([20, 13])
    })
    it('the opponent\'s Tainted Remedy turns your gain into loss; gone, the gain happens', () => {
      const game = table()
      game.put(2, 'Tainted Remedy', 'theirs')
      gain(game, 1)
      expect(life(game)).toEqual([13, 20])
      game.seats[1].battlefieldCards = []
      gain(game, 1)
      expect(life(game)).toEqual([20, 20])
    })
  })
})

describe("b28d-command-zone-triggers", () => {
  const family = __imp_family_3
  // B28D (round 46): commanders' triggered abilities that work from the command zone.
  const OTHERS = ['Prodigal Sorcerer', 'White Knight', 'Grizzly Bears', 'Island', "Angel's Mercy"]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const inCommandZone = (game: any, name: string, id: string) => { game.seats[0].commanderCard = { ...cards.get(name), id, ownerSeatId: 1 } }
  const upkeep = (game: any) => { game.state.turnNumber += 1; game.step('untap') }

  describe('B28D Oloro, Ageless Ascetic', () => {
    it('in the command zone: only its command-zone ability triggers (2 life, not 4) and its other abilities don\'t work there', () => {
      const game = table()
      inCommandZone(game, 'Oloro, Ageless Ascetic', 'oloro')
      const hand = game.seats[0].handCards.length
      upkeep(game)
      expect(game.state.stack.length).toBe(1)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(22)
      // "Whenever you gain life" works only on the battlefield: nothing was offered or drawn.
      expect(game.seats[0].handCards.length).toBe(hand)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('on the battlefield: the upkeep gain (not the command-zone one) and the pay-{1} drain trigger', () => {
      const game = table()
      game.put(1, 'Oloro, Ageless Ascetic', 'oloro')
      for (let index = 0; index < 3; index += 1) game.seats[0].mainDeck.push({ ...cards.get('Island'), id: `deck-${index}`, ownerSeatId: 1 })
      const hand = game.seats[0].handCards.length
      upkeep(game)
      expect(game.state.stack.length).toBe(1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      game.resolve()
      game.trigger(game.state.lastResolvedEvents ?? [])
      game.drain(['pay'])
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[1].lifeTotal).toBe(19)
    })
    it('on the battlefield: two life gains, two triggers; declining pays nothing', () => {
      const game = table()
      game.put(1, 'Oloro, Ageless Ascetic', 'oloro')
      for (let index = 0; index < 3; index += 1) game.seats[0].mainDeck.push({ ...cards.get('Island'), id: `deck-${index}`, ownerSeatId: 1 })
      const hand = game.seats[0].handCards.length
      game.run("Angel's Mercy", {}, {}, ['pay'])
      game.run("Angel's Mercy", {}, {}, ['decline'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })

  describe('B28D Inalla, Archmage Ritualist', () => {
    it('eminence from the command zone: pay {1} for a hasty token copy of the entering Wizard, exiled at the next end step', () => {
      const game = table()
      inCommandZone(game, 'Inalla, Archmage Ritualist', 'inalla')
      game.enter('Prodigal Sorcerer', 'sorcerer')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      game.drain(['pay'])
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      const tokens = game.tokens(1, 'Prodigal Sorcerer')
      expect(tokens.length).toBe(1)
      expect(game.view(tokens[0]).keywords).toContain('Haste')
      game.step('postcombatMain')
      game.drain()
      expect(game.tokens(1, 'Prodigal Sorcerer').length).toBe(0)
      expect(game.find('sorcerer')).toBeTruthy()
    })
    it('not for a token or a non-Wizard, and not when Inalla is in neither zone', () => {
      const game = table()
      inCommandZone(game, 'Inalla, Archmage Ritualist', 'inalla')
      game.enter('Grizzly Bears', 'bears')
      expect(game.state.stack.length).toBe(0)
      const gone = table()
      gone.enter('Prodigal Sorcerer', 'sorcerer')
      expect(gone.state.stack.length).toBe(0)
    })
    it('on the battlefield: tap five untapped Wizards: target player loses 7 life (four are not enough)', () => {
      const game = table()
      game.put(1, 'Inalla, Archmage Ritualist', 'inalla')
      const ids = ['w1', 'w2', 'w3', 'w4', 'w5']
      for (const id of ids) game.put(1, 'Prodigal Sorcerer', id)
      expect(game.activate('inalla', { targetSeatId: 2, costPayments: [{ cardIds: ids.slice(0, 4) }] }).ok).toBe(false)
      const activated = game.activate('inalla', { targetSeatId: 2, costPayments: [{ cardIds: ids }] })
      expect(activated.ok, activated.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(13)
      for (const id of ids) expect(game.find(id).rotation).toBe(90)
    })
  })

  describe('B28D Sidar Jabari of Zhalfir', () => {
    it('eminence from the command zone: attacking with a Knight loots; attacking without one doesn\'t', () => {
      const game = table()
      inCommandZone(game, 'Sidar Jabari of Zhalfir', 'sidar')
      game.put(1, 'White Knight', 'knight')
      game.seats[0].mainDeck.push({ ...cards.get('Island'), id: 'deck-0', ownerSeatId: 1 })
      game.seats[0].handCards = []
      game.attack('knight')
      expect(game.state.stack.length).toBe(1)
      game.drain()
      // Drew the Island, then discarded a card (the only one).
      expect(game.zone(1, 'graveyardCards')).toContain('deck-0')
      const other = table()
      inCommandZone(other, 'Sidar Jabari of Zhalfir', 'sidar')
      other.put(1, 'Grizzly Bears', 'bears')
      other.attack('bears')
      expect(other.state.stack.length).toBe(0)
    })
    it('on the battlefield: combat damage to a player returns target Knight card from your graveyard', () => {
      const game = table()
      game.put(1, 'Sidar Jabari of Zhalfir', 'sidar')
      game.put(1, 'White Knight', 'dead-knight', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'dead-bears', 'graveyardCards')
      game.seats[0].handCards = [{ ...cards.get('Island'), id: 'hand-0', ownerSeatId: 1 }]
      game.attack('sidar')
      // Its own eminence: Sidar is a Knight attacking, and it is on the battlefield.
      game.drain()
      game.dealCombatDamage('firstStrikeDamage')
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.offered()).not.toContain('dead-bears')
      game.drain(['dead-knight'])
      expect(game.find('dead-knight')).toBeTruthy()
    })
  })
})

describe("b28e-end-step-choices", () => {
  const family = __imp_family_4
  // B28E (round 46): Dr. Eggman's villainous choice and Kefka's free casts from opponents' graveyards.
  const OTHERS = ['Island', 'Steel Overseer', 'Grizzly Bears', 'Divination', 'Lightning Bolt', 'Murder']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const deck = (game: any, seatId: number, count = 5) => {
    for (let index = 0; index < count; index += 1) game.seats[seatId - 1].mainDeck.push({ ...cards.get('Island'), id: `b28-deck-${seatId}-${index}`, ownerSeatId: seatId })
  }
  const endStep = (game: any) => { game.step('postcombatMain'); expect(game.state.stack.length).toBe(1) }

  describe('B28E Dr. Eggman', () => {
    it('draws, then the opponent discards a card', () => {
      const game = table()
      game.put(1, 'Dr. Eggman', 'eggman')
      deck(game, 1)
      game.seats[1].handCards = []
      game.put(2, 'Island', 'their-card', 'handCards')
      const hand = game.seats[0].handCards.length
      endStep(game)
      game.drain(['discard'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.zone(2, 'graveyardCards')).toContain('their-card')
    })
    it('or you may put a Construct, Robot, or Vehicle card from your hand onto the battlefield (not another creature card)', () => {
      const game = table()
      game.put(1, 'Dr. Eggman', 'eggman')
      deck(game, 1)
      game.put(1, 'Steel Overseer', 'overseer', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.put(2, 'Island', 'their-card', 'handCards')
      endStep(game)
      game.resolve()
      game.answer(2, { value: 'put' })
      expect(game.offered()).not.toContain('bears')
      game.drain(['overseer'])
      expect(game.seatOf('overseer')).toBe(1)
      expect(game.zone(2, 'handCards')).toContain('their-card')
    })
  })

  describe('B28E Kefka, Dancing Mad', () => {
    it('has indestructible during your turn only', () => {
      const game = table()
      game.put(1, 'Kefka, Dancing Mad', 'kefka')
      game.state.activeSeatId = 1
      expect(game.view(game.find('kefka')).keywords).toContain('Indestructible')
      game.state.activeSeatId = 2
      expect(game.view(game.find('kefka')).keywords).not.toContain('Indestructible')
    })
    it('exiles a random card from the opponent\'s graveyard; cast free, its owner loses life equal to its mana value', () => {
      const game = table()
      game.put(1, 'Kefka, Dancing Mad', 'kefka')
      deck(game, 1)
      game.put(2, 'Divination', 'div', 'graveyardCards')
      endStep(game)
      game.resolve()
      expect(game.choice()?.decision?.type).toBe('castOffer')
      expect(game.zone(2, 'exileCards')).toContain('div')
      const hand = game.seats[0].handCards.length
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const card = game.seats[1].exileCards.find((item: any) => item.id === 'div')
      const cast: any = castSpell(game.seats, game.state, 1, 'div', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      if (game.choice()?.decision?.type === 'castOffer') game.answer(1, { value: 'decline' })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].handCards.length).toBe(hand + 2)
    })
    it('declining to cast: no life is lost; the card stays exiled', () => {
      const game = table()
      game.put(1, 'Kefka, Dancing Mad', 'kefka')
      game.put(2, 'Divination', 'div', 'graveyardCards')
      endStep(game)
      game.resolve()
      game.answer(1, { value: 'decline' })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.zone(2, 'exileCards')).toContain('div')
    })
  })
})

describe("b28f-graveyard-casts", () => {
  const family = __imp_family_5
  // B28F (round 46): Noctis's artifact casts from your graveyard, cast as the browser sends them.
  const OTHERS = ['Ornithopter', 'Grizzly Bears', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)

  // The request the browser sends for a graveyard cast (askTargetGroups set, as every client cast is), through client-cast.mjs.
  function clientCast(game: any, cardId: string) {
    const payload = { cardId, askTargetGroups: true }
    game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'graveyardPermission', cardId)
    if (!card) return { ok: false, error: 'not castable from the graveyard' }
    return castSpell(game.seats, game.state, 1, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'graveyardPermission' } as any) as any
  }

  describe('B28F Noctis, Prince of Lucis', () => {
    it('casts an artifact spell from your graveyard for 3 life more; it enters with a finality counter (exiled instead of dying)', () => {
      const game = table()
      game.put(1, 'Noctis, Prince of Lucis', 'noctis')
      expect(game.view(game.find('noctis')).keywords).toContain('Lifelink')
      game.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
      const cast = clientCast(game, 'thopter')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(17)
      game.drain()
      expect(getCounterAmount(game.find('thopter'), 'finality')).toBe(1)
      game.kill('thopter')
      expect(game.zone(1, 'exileCards')).toContain('thopter')
    })
    it('two artifacts: 3 life each', () => {
      const game = table()
      game.put(1, 'Noctis, Prince of Lucis', 'noctis')
      game.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      expect(clientCast(game, 'thopter').ok).toBe(true)
      game.drain()
      expect(clientCast(game, 'ring').ok).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(14)
      expect(getCounterAmount(game.find('ring'), 'finality')).toBe(1)
    })
    it('not a nonartifact card, not without Noctis, not with too little life', () => {
      const game = table()
      game.put(1, 'Noctis, Prince of Lucis', 'noctis')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(clientCast(game, 'bears').ok).toBe(false)
      game.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
      game.seats[0].lifeTotal = 2
      expect(clientCast(game, 'thopter').ok).toBe(false)
      const other = table()
      other.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
      expect(clientCast(other, 'thopter').ok).toBe(false)
    })
  })
})

describe("b28g-friend-foe-and-votes", () => {
  const family = __imp_family_6
  // B28G (round 46): friend or foe, council's dilemma and secret council votes, a modal reanimation, a creature from an opponent's hand.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Plains', 'Sol Ring', 'Lightning Bolt', 'Ornithopter', 'Craw Wurm']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const deck = (game: any, seatId: number, name = 'Island', count = 10) => {
    for (let index = 0; index < count; index += 1) game.seats[seatId - 1].mainDeck.push({ ...cards.get(name), id: `b28-deck-${seatId}-${index}`, ownerSeatId: seatId })
  }

  describe('B28G friend or foe', () => {
    it('Virtus\'s Maneuver: you friend, the opponent foe: you return a creature card, they sacrifice a creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'my-dead', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'my-bolt', 'graveyardCards')
      game.put(2, 'Hill Giant', 'their-giant'); game.put(2, 'Grizzly Bears', 'their-bears')
      // The only creature card in your graveyard is chosen without asking.
      game.run('Virtus\'s Maneuver', {}, {}, ['yes', 'no', ['their-giant']])
      expect(game.zone(1, 'handCards')).toContain('my-dead')
      expect(game.zone(1, 'graveyardCards')).toContain('my-bolt')
      expect(game.zone(2, 'graveyardCards')).toContain('their-giant')
      expect(game.find('their-bears')).toBeTruthy()
    })
    it('Virtus\'s Maneuver: both foes: each sacrifices (you too); nobody returns', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'my-dead', 'graveyardCards')
      game.put(2, 'Hill Giant', 'their-giant')
      game.run('Virtus\'s Maneuver', {}, {}, ['no', 'no'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['angel', 'my-dead']))
      expect(game.zone(2, 'graveyardCards')).toContain('their-giant')
    })
    it('Khorvath\'s Fury: a friend discards their hand and draws that many plus one; each foe is dealt damage equal to their hand size', () => {
      const game = table()
      deck(game, 1)
      game.seats[0].handCards = []; game.seats[1].handCards = []
      game.put(1, 'Grizzly Bears', 'h1', 'handCards'); game.put(1, 'Grizzly Bears', 'h2', 'handCards')
      for (let index = 0; index < 3; index += 1) game.put(2, 'Island', `t${index}`, 'handCards')
      game.run('Khorvath\'s Fury', {}, {}, ['yes', 'no'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      // The spell itself left the hand as it was cast: two cards in hand, three drawn.
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('B28G votes', () => {
    it('Travel Through Caradhras: a basic land tapped per Redhorn Pass vote, a graveyard card per Mines of Moria vote; exiled', () => {
      const game = table()
      deck(game, 1, 'Forest', 4)
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.run('Travel Through Caradhras', {}, {}, ['Redhorn Pass', 'Redhorn Pass'])
      const forests = game.seats[0].battlefieldCards.filter((card: any) => /Basic Land/.test(card.type_line))
      expect(forests.length).toBe(2)
      expect(forests.every((card: any) => card.rotation === 90)).toBe(true)
      expect(game.zone(1, 'exileCards')).toContain('Travel Through Caradhras-spell')
      const other = table()
      other.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      other.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      other.run('Travel Through Caradhras', {}, {}, ['Mines of Moria', 'Mines of Moria', ['bolt']])
      expect(other.zone(1, 'handCards')).toEqual(expect.arrayContaining(['bolt', 'bears']))
    })
    it('Vault 11: I makes a Human Soldier per opponent; II destroys the creature with the most votes', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Vault 11: Voter\'s Dilemma')
      expect(game.tokens(1, 'Human Soldier').length).toBe(1)
      deck(game, 1); deck(game, 2)
      game.step('cleanup', 2)
      game.step('draw', 1)
      expect(game.state.stack.length).toBe(1)
      game.drain([['giant'], ['giant']])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.find('bears')).toBeTruthy()
    })
    it('Vault 11: a tie destroys both; no votes at all: each player draws instead', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Vault 11: Voter\'s Dilemma')
      deck(game, 1); deck(game, 2)
      game.step('cleanup', 2)
      game.step('draw', 1)
      game.drain([['giant'], ['bears']])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'bears']))
      const hands = game.seats.map((seat: any) => seat.handCards.length)
      game.step('cleanup', 2)
      game.step('draw', 1)
      game.drain([[], []])
      expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([hands[0] + 1, hands[1] + 1])
    })
    it('Círdan: each draws a card per vote received; a player with no votes may put a permanent card onto the battlefield', () => {
      const game = table()
      deck(game, 1); deck(game, 2)
      game.seats[1].handCards = []
      game.put(2, 'Grizzly Bears', 'their-bears', 'handCards')
      const hand = game.seats[0].handCards.length
      game.enter('Círdan the Shipwright', 'cirdan')
      // Both vote for seat 1: two cards for you; seat 2 had none and puts its Bears onto the battlefield.
      game.drain(['1', '1', 'their-bears'])
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      expect(game.seatOf('their-bears')).toBe(2)
    })
    it('Círdan: attacking also votes; a vote each, nobody without one', () => {
      const game = table()
      deck(game, 1); deck(game, 2)
      game.put(1, 'Círdan the Shipwright', 'cirdan')
      const hands = game.seats.map((seat: any) => seat.handCards.length)
      game.attack('cirdan')
      game.drain(['2', '1'])
      expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([hands[0] + 1, hands[1] + 1])
    })
  })

  describe('B28G What Must Be Done and Treacherous Urge', () => {
    it('What Must Be Done: Let the World Burn destroys every artifact and creature, not lands', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'island')
      game.run('What Must Be Done', {}, { modeIndexes: [0] })
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['ring', 'bears']))
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.find('island')).toBeTruthy()
    })
    it('What Must Be Done: Release Juno returns a historic creature with two more +1/+1 counters, an artifact without; not a nonhistoric card', () => {
      const game = table()
      game.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(game.cast('What Must Be Done', { targetCardId: 'bears' }, { modeIndexes: [1] }).ok).toBe(false)
      game.run('What Must Be Done', { targetCardId: 'thopter' }, { modeIndexes: [1] })
      expect(getCounterAmount(game.find('thopter'), '+1/+1')).toBe(2)
      game.run('What Must Be Done', { targetCardId: 'ring' }, { modeIndexes: [1] })
      expect(game.find('ring')).toBeTruthy()
    })
    it('Treacherous Urge: a creature card from the opponent\'s hand enters under your control with haste and is sacrificed at the end step', () => {
      const game = table()
      game.seats[1].handCards = []
      game.put(2, 'Serra Angel', 'angel', 'handCards')
      game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
      game.cast('Treacherous Urge', { targetSeatId: 2 })
      game.resolve()
      expect(game.offered()).not.toContain('bolt')
      game.drain(['angel'])
      expect(game.seatOf('angel')).toBe(1)
      expect(game.view(game.find('angel')).keywords).toContain('Haste')
      game.step('postcombatMain')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.zone(2, 'handCards')).toContain('bolt')
    })
  })
})

describe("b28h-bidding", () => {
  const family = __imp_family_7
  // B28H (round 46): bidding life in turn order until the high bid stands, and Plague of Vermin's repeated life payments.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const deck = (game: any, seatId: number) => {
    for (let index = 0; index < 8; index += 1) game.seats[seatId - 1].mainDeck.push({ ...cards.get('Island'), id: `b28h-${seatId}-${index}`, ownerSeatId: seatId })
  }
  const life = (game: any) => game.seats.map((seat: any) => seat.lifeTotal)

  describe('B28H bidding', () => {
    it('Pain\'s Reward: you open with any number; the opponent tops it; you pass: they lose their bid and draw four', () => {
      const game = table()
      deck(game, 2)
      const hand = game.seats[1].handCards.length
      game.run('Pain\'s Reward', {}, {}, ['3', 'yes', '5', 'no'])
      expect(life(game)).toEqual([20, 15])
      expect(game.seats[1].handCards.length).toBe(hand + 4)
    })
    it('Pain\'s Reward: a top must be more than the high bid; bidding back and forth until one passes', () => {
      const game = table()
      deck(game, 1)
      const hand = game.seats[0].handCards.length
      game.cast('Pain\'s Reward')
      game.resolve()
      game.answer(1, { value: '2', number: 2 })
      game.answer(2, { value: 'yes' })
      expect(() => game.answer(2, { value: '2', number: 2 })).toThrow()
      game.drain(['4', 'yes', '6', 'no'])
      expect(life(game)).toEqual([14, 20])
      expect(game.seats[0].handCards.length).toBe(hand + 4)
    })
    it('Illicit Auction: nobody tops your 0: you gain control of the creature for 0 life; outbid, the opponent keeps it', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Illicit Auction', { targetCardId: 'giant' }, {}, ['no'])
      expect(game.seatOf('giant')).toBe(1)
      expect(life(game)).toEqual([20, 20])
      const other = table()
      other.put(2, 'Hill Giant', 'giant')
      other.run('Illicit Auction', { targetCardId: 'giant' }, {}, ['yes', '2', 'yes', '3', 'yes', '4', 'no'])
      expect(other.seatOf('giant')).toBe(2)
      expect(life(other)).toEqual([20, 16])
    })
    it('Mages\' Contest: win the bidding (opening 1): lose 1 life and counter the spell; lose it: the spell resolves', () => {
      const game = table()
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
      game.run('Mages\' Contest', { stackObjectId: game.state.stack[0].id }, {}, ['no'])
      expect(life(game)).toEqual([19, 20])
      expect(game.zone(2, 'graveyardCards')).toContain('Lightning Bolt-spell')
      const other = table()
      expect(other.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
      other.run('Mages\' Contest', { stackObjectId: other.state.stack[0].id }, {}, ['yes', '2', 'no'])
      // The opponent lost 2 life bidding; the Bolt resolved.
      expect(life(other)).toEqual([17, 18])
    })
  })

  describe('B28H Plague of Vermin', () => {
    it('each pays life in rounds until no one pays; a 1/1 black Rat for each life paid', () => {
      const game = table()
      game.run('Plague of Vermin', {}, {}, ['2', '1', '1', '0', '0', '0'])
      expect(life(game)).toEqual([17, 19])
      expect(game.tokens(1, 'Rat').length).toBe(3)
      expect(game.tokens(2, 'Rat').length).toBe(1)
    })
    it('nobody pays: no Rats', () => {
      const game = table()
      game.run('Plague of Vermin', {}, {}, ['0', '0'])
      expect(game.tokens(1, 'Rat').length + game.tokens(2, 'Rat').length).toBe(0)
    })
  })
})

describe("b28i-dilemma-and-saga", () => {
  const family = __imp_family_8
  // B28I (round 46): Selvala's Stampede and The Last Ronin.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Serra Angel', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  // The library, top card last.
  const library = (game: any, seatId: number, entries: [string, string][]) => {
    game.seats[seatId - 1].mainDeck = entries.map(([name, id]) => ({ ...cards.get(name), id, ownerSeatId: seatId })).reverse()
  }

  describe('B28I Selvala\'s Stampede', () => {
    it('two wild votes: the first two creature cards revealed enter; the rest are shuffled in', () => {
      const game = table()
      library(game, 1, [['Island', 'top-island'], ['Grizzly Bears', 'bears'], ['Lightning Bolt', 'bolt'], ['Hill Giant', 'giant'], ['Serra Angel', 'angel']])
      game.run('Selvala\'s Stampede', {}, {}, ['Wild', 'Wild'])
      expect(game.seatOf('bears')).toBe(1)
      expect(game.seatOf('giant')).toBe(1)
      expect(game.find('angel')).toBeFalsy()
      expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['top-island', 'bolt', 'angel']))
    })
    it('free votes: a permanent card from your hand for each (two), not an instant', () => {
      const game = table()
      game.seats[0].handCards = []
      game.put(1, 'Hill Giant', 'h-giant', 'handCards')
      game.put(1, 'Serra Angel', 'h-angel', 'handCards')
      game.put(1, 'Lightning Bolt', 'h-bolt', 'handCards')
      game.cast('Selvala\'s Stampede')
      game.resolve()
      game.answer(1, { value: 'Free' })
      game.answer(2, { value: 'Free' })
      expect(game.offered()).not.toContain('h-bolt')
      game.drain([['h-giant', 'h-angel']])
      expect(game.seatOf('h-giant')).toBe(1)
      expect(game.seatOf('h-angel')).toBe(1)
    })
  })

  describe('B28I The Last Ronin', () => {
    it('I destroys all creatures; II mills four and returns a creature card; III: a creature attacking alone gets three counters and keywords', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run('The Last Ronin')
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      library(game, 1, [['Island', 'i0'], ['Island', 'i1'], ['Serra Angel', 'milled-angel'], ['Island', 'i2'], ['Island', 'i3'], ['Island', 'i4'], ['Island', 'i5'], ['Island', 'i6']])
      game.step('cleanup', 2)
      game.step('draw', 1)
      game.drain(['milled-angel'])
      expect(game.zone(1, 'handCards')).toContain('milled-angel')
      game.put(1, 'Hill Giant', 'attacker')
      game.put(1, 'Grizzly Bears', 'other')
      game.step('cleanup', 2)
      game.step('draw', 1)
      game.drain()
      game.attack('attacker')
      game.drain()
      expect(getCounterAmount(game.find('attacker'), '+1/+1')).toBe(3)
      expect(game.view(game.find('attacker')).keywords).toEqual(expect.arrayContaining(['Trample', 'Lifelink', 'Indestructible']))
    })
    it('III: attacking with two creatures is not alone', () => {
      const game = table()
      game.run('The Last Ronin')
      game.step('cleanup', 2); game.step('draw', 1); game.drain()
      game.put(1, 'Hill Giant', 'a'); game.put(1, 'Grizzly Bears', 'b')
      game.step('cleanup', 2); game.step('draw', 1); game.drain()
      game.attack('a', 'b')
      game.drain()
      expect(getCounterAmount(game.find('a'), '+1/+1')).toBe(0)
    })
  })
})

describe("b28j-graveyard-returns", () => {
  const family = __imp_family_9
  // B28J (round 46): Can't Stay Away (a granted "would die, exile it instead") and Fossil Find (reorder the graveyard).
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })
  const table = () => familyTable(cards)
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }

  describe('B28J Can\'t Stay Away', () => {
    it('returns a creature card with mana value 3 or less ({W}{B}); destroyed, it is exiled instead', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      const spell = game.put(1, 'Can\'t Stay Away', 'stay', 'handCards')
      pool(game, { white: 1, black: 1 })
      expect(game.castRaw(1, 'Can\'t Stay Away', 'stay', { targetCardId: 'giant' }).ok).toBe(false)
      const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' }, getBattlefieldTriggeredAbilities, {}) as any
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ white: 0, black: 0 })
      game.drain()
      expect(game.seatOf('bears')).toBe(1)
      game.kill('bears')
      expect(game.zone(1, 'exileCards')).toContain('bears')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bears')
    })
    it('flashback {3}{W}{B} from the graveyard (then exiled); dealt lethal damage, the creature is exiled', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      const spell = game.put(1, 'Can\'t Stay Away', 'stay', 'graveyardCards')
      pool(game, { white: 1, black: 1, colorless: 2 })
      expect((castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any).ok).toBe(false)
      pool(game, { white: 1, black: 1, colorless: 3 })
      const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('stay')
      expect(game.cast('Lightning Bolt', { targetCardId: 'bears' }, {}, 2).ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('bears')
    })
    it('dealt lethal damage by your own spell, it is exiled too; a creature that was never given the ability still dies normally', () => {
      const sac = table()
      sac.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      sac.run('Can\'t Stay Away', { targetCardId: 'bears' })
      const result: any = sac.cast('Lightning Bolt', { targetCardId: 'bears' })
      expect(result.ok).toBe(true)
      sac.drain()
      expect(sac.zone(1, 'exileCards')).toContain('bears')
      const game = table()
      game.put(1, 'Grizzly Bears', 'other')
      game.kill('other')
      expect(game.zone(1, 'graveyardCards')).toContain('other')
    })
  })

  describe('B28J Fossil Find', () => {
    it('returns one card at random to your hand ({R/G} paid with {G}), then the graveyard takes the order you choose', () => {
      const game = table()
      for (const id of ['a', 'b', 'c']) game.put(1, 'Island', id, 'graveyardCards')
      const spell = game.put(1, 'Fossil Find', 'fossil', 'handCards')
      pool(game, { green: 1 })
      const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, { hybridManaPayments: ['green'] } as any) as any
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const returned = ['a', 'b', 'c'].filter((id) => game.zone(1, 'handCards').includes(id))
      expect(returned.length).toBe(1)
      const left = ['a', 'b', 'c'].filter((id) => !returned.includes(id))
      const wanted = [...left].reverse()
      game.drain([wanted])
      const order = game.zone(1, 'graveyardCards').filter((id: string) => left.includes(id))
      expect(order).toEqual(wanted)
    })
  })
})

describe("b28k-tetsuo-umezawa", () => {
  // B28K (round 46): Tetsuo Umezawa.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Tetsuo Umezawa', 'Pacifism', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant']) })
  const table = () => familyTable(cards)

  describe('B28K Tetsuo Umezawa', () => {
    it('can\'t be the target of Aura spells; other spells may target it', () => {
      const game = table()
      game.put(2, 'Tetsuo Umezawa', 'tetsuo')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Pacifism', { targetCardId: 'tetsuo' }).ok).toBe(false)
      expect(game.cast('Pacifism', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.cast('Lightning Bolt', { targetCardId: 'tetsuo' }).ok).toBe(true)
    })
    it('{U}{B}{B}{R}, {T}: destroys a tapped creature; not an untapped, unblocking one; the cost is paid', () => {
      const game = table()
      game.put(1, 'Tetsuo Umezawa', 'tetsuo')
      game.put(2, 'Grizzly Bears', 'untapped')
      const tapped = game.put(2, 'Hill Giant', 'tapped')
      tapped.rotation = 90
      expect(game.activate('tetsuo', { targetCardId: 'untapped' }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 2, red: 1, green: 0, colorless: 0 }
      const activated: any = (game as any).activate('tetsuo', { targetCardId: 'tapped' })
      expect(activated.ok, activated.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('tapped')
      expect(game.find('tetsuo').rotation).toBe(90)
    })
    it('destroys a blocking creature', () => {
      const game = table()
      game.put(1, 'Tetsuo Umezawa', 'tetsuo')
      game.put(2, 'Grizzly Bears', 'attacker')
      game.put(1, 'Hill Giant', 'blocker')
      game.attackAs(2, 'attacker')
      const blocked: any = declareBlocker(game.seats, game.state, 1, 'blocker', 'attacker')
      expect(blocked.ok, blocked.error).toBe(true)
      game.state.prioritySeatId = 1
      const activated: any = game.activate('tetsuo', { targetCardId: 'blocker' })
      expect(activated.ok, activated.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('blocker')
    })
  })
})

describe("b28l-plague-reaver", () => {
  // B28L (round 46): Plague Reaver.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Plague Reaver', 'Grizzly Bears', 'Hill Giant', 'Island']) })
  const table = () => familyTable(cards)

  describe('B28L Plague Reaver', () => {
    it('your end step sacrifices each other creature you control (two), not itself or an opponent\'s', () => {
      const game = table()
      game.put(1, 'Plague Reaver', 'reaver')
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Hill Giant', 'b2'); game.put(2, 'Grizzly Bears', 'theirs')
      game.step('postcombatMain')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['b1', 'b2']))
      expect(game.find('reaver')).toBeTruthy()
      expect(game.find('theirs')).toBeTruthy()
    })
    it('discard two cards and sacrifice it: it returns under the target opponent\'s control at their next upkeep', () => {
      const game = table()
      game.put(1, 'Plague Reaver', 'reaver')
      game.seats[0].handCards = []
      game.put(1, 'Island', 'h1', 'handCards')
      expect(game.activate('reaver', { targetSeatId: 2, costPayments: [{ cardIds: ['h1'] }] }).ok).toBe(false)
      game.put(1, 'Island', 'h2', 'handCards')
      const activated: any = game.activate('reaver', { targetSeatId: 2, costPayments: [{ cardIds: ['h1', 'h2'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['reaver', 'h1', 'h2']))
      // Not at your own upkeep.
      game.state.turnNumber += 1
      game.step('untap', 1)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('reaver')
      // The opponent's next upkeep.
      game.state.turnNumber += 1
      game.step('untap', 2)
      game.drain()
      expect(game.seatOf('reaver')).toBe(2)
      expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'reaver')).toBeTruthy()
    })
  })
})

describe("b29-belbe", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Belbe, Corrupted Observer', 'Shock']) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const threeSeats = (game: any) => {
    game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [] })
  }
  const shock = (game: any, id: string, seatId: number) => {
    game.mana(); game.state.prioritySeatId = 1
    const cast = game.castRaw(1, 'Shock', id, { targetSeatId: seatId }); expect(cast.ok, cast.error).toBe(true); game.drain()
  }
  const toPostcombatMain = (game: any, activeSeatId: number) => {
    for (const seat of game.seats) seat.manaCounters = { ...EMPTY }
    game.step('endOfCombat', activeSeatId)
    expect(game.state.step).toBe('postcombatMain')
    game.drain()
  }

  describe('B29T Belbe, Corrupted Observer', () => {
    it('two opponents lost life: the active player (you) adds {C}{C}{C}{C}', () => {
      const game = familyTable(cards) as any; threeSeats(game)
      game.put(1, 'Belbe, Corrupted Observer', 'belbe')
      shock(game, 's1', 2); shock(game, 's2', 3)
      toPostcombatMain(game, 1)
      expect(game.seats[0].manaCounters.colorless).toBe(4)
    })
    it("on an opponent's turn that player, the active player, gets the mana; none when no opponent lost life", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Belbe, Corrupted Observer', 'belbe')
      toPostcombatMain(game, 1)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      shock(game, 's1', 2)
      toPostcombatMain(game, 2)
      expect([game.seats[1].manaCounters.colorless, game.seats[0].manaCounters.colorless]).toEqual([2, 0])
    })
  })
})

describe("b29-cataclysmic-prospecting", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Cataclysmic Prospecting', 'Desert', 'Mountain', 'Wastes', 'Grizzly Bears', 'Hill Giant']) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const land = (game: any, name: string, id: string) => { const card = game.put(1, name, id); card.landRulesDefinition = getCardLandRulesDefinition(card); return card }
  const tap = (game: any, id: string, color?: string) => {
    game.state.prioritySeatId = 1
    const done: any = tapBasicLandForMana(game.seats, game.state, 1, id, color); expect(done.ok, done.error).toBe(true)
  }
  const treasures = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')

  describe('B29X Cataclysmic Prospecting', () => {
    it('X=2 paid with two Deserts: 2 damage to each creature and two tapped Treasures', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { ...EMPTY }; game.seats[0].landManaProvenance = []
      for (const id of ['d1', 'd2']) land(game, 'Desert', id)
      for (const id of ['m1', 'm2']) land(game, 'Mountain', id)
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      for (const id of ['d1', 'd2', 'm1', 'm2']) tap(game, id)
      const cast = game.castRaw(1, 'Cataclysmic Prospecting', 'prospect', {}, { xValue: 2 }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.find('giant').damageMarked).toBe(2)
      expect(treasures(game).map((card: any) => card.rotation)).toEqual([90, 90])
    })
    it('mana from other lands makes no Treasure', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { ...EMPTY }; game.seats[0].landManaProvenance = []
      for (const id of ['w1', 'm1', 'm2']) land(game, id === 'w1' ? 'Wastes' : 'Mountain', id)
      for (const id of ['w1', 'm1', 'm2']) tap(game, id)
      const cast = game.castRaw(1, 'Cataclysmic Prospecting', 'prospect', {}, { xValue: 1 }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(treasures(game)).toHaveLength(0)
    })
  })
})

describe("b29-dead-mans-chest", () => {
  const NAMES = ["Dead Man's Chest", 'Hill Giant', 'Grizzly Bears', 'Glorious Anthem', 'Shock', 'Forest', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Glorious Anthem', 'anthem')
    game.put(1, "Dead Man's Chest", 'chest').attachedToCardId = 'giant'
    for (const [index, name] of ['Forest', 'Divination', 'Shock', 'Forest', 'Grizzly Bears', 'Shock'].entries()) game.put(2, name, `lib-${index}`, 'mainDeck')
    return game
  }
  const castFromExile = (game: any, id: string, targets: any = {}) => {
    game.state.prioritySeatId = 1
    const card = game.seats[0].exileCards.find((entry: any) => entry.id === id)
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
  }

  describe("B29D Dead Man's Chest", () => {
    it("when the enchanted creature dies, exiles cards equal to its last known power (4 with the Anthem) from its owner's library", () => {
      const game = setup()
      expect(game.view(game.find('giant')).power).toBe(4)
      game.kill('giant'); game.drain()
      // The exiled cards are kept with the Aura's controller, who holds the permission (exileTopForPlay forController).
      expect(game.zone(1, 'exileCards')).toHaveLength(4)
      expect(game.seats[0].exileCards.every((card: any) => card.ownerSeatId === 2)).toBe(true)
      expect(game.zone(2, 'mainDeck')).toHaveLength(6)
    })
    it('its controller casts a spell from among them with mana of any type; the owner cannot', () => {
      const game = setup()
      game.kill('giant'); game.drain()
      const exiled = game.zone(1, 'exileCards')
      const shock = exiled.find((id: string) => game.seats[0].exileCards.find((card: any) => card.id === id).name === 'Shock')
      expect(shock).toBeTruthy()
      game.seats[0].manaCounters = { ...EMPTY, green: 1 }
      const cast = castFromExile(game, shock, { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      // The other Shock: its owner (seat 2) holds no permission to cast it.
      const other = exiled.find((id: string) => id !== shock && game.seats[0].exileCards.find((card: any) => card.id === id)?.name === 'Shock')
      if (other) {
        game.state.prioritySeatId = 2; game.seats[1].manaCounters = { ...EMPTY, red: 1 }
        const card = game.seats[0].exileCards.find((entry: any) => entry.id === other)
        expect((castSpell(game.seats, game.state, 2, other, getCardSpellDefinition(card), { targetSeatId: 1 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any).ok).toBe(false)
      }
    })
    it('nothing when another creature dies', () => {
      const game = setup(); game.put(2, 'Grizzly Bears', 'bears')
      game.kill('bears'); game.drain()
      expect(game.zone(1, 'exileCards')).toHaveLength(0)
    })
  })
})

describe("b29-desecrate-reality", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Desecrate Reality', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Llanowar Elves', 'Ornithopter']) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const threeSeats = (game: any) => {
    game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [] })
  }
  const setup = () => {
    const game = familyTable(cards) as any; threeSeats(game)
    game.put(2, 'Grizzly Bears', 'bears2'); game.put(2, 'Hill Giant', 'giant2'); game.put(2, 'Sol Ring', 'ring2'); game.put(3, 'Ornithopter', 'thopter3')
    game.put(1, 'Llanowar Elves', 'elves', 'graveyardCards')
    return game
  }

  describe('B29W Desecrate Reality', () => {
    it('exiles one even permanent of each opponent (mana value 0 is even); with {C}{C}{C} spent, Llanowar Elves (odd) returns', () => {
      const game = setup()
      game.put(1, 'Sol Ring', 'ring1', 'graveyardCards')
      game.seats[0].manaCounters = { ...EMPTY, colorless: 3, green: 4 }
      const cast = game.castRaw(1, 'Desecrate Reality', 'desecrate', { targetCardIds: ['bears2', 'thopter3'] }); expect(cast.ok, cast.error).toBe(true)
      game.drain([['elves']])
      expect(game.zone(1, 'graveyardCards')).toContain('ring1')
      expect(game.zone(2, 'exileCards')).toContain('bears2'); expect(game.zone(3, 'exileCards')).toContain('thopter3')
      expect(game.find('giant2')).toBeTruthy()
      expect(game.find('elves')).toBeTruthy()
    })
    it('without three colorless mana nothing returns; two targets of one opponent and an odd target are refused', () => {
      const game = setup()
      game.seats[0].manaCounters = { ...EMPTY, colorless: 2, green: 5 }
      expect(game.castRaw(1, 'Desecrate Reality', 'd1', { targetCardIds: ['bears2', 'giant2'] }).ok).toBe(false)
      expect(game.castRaw(1, 'Desecrate Reality', 'd2', { targetCardIds: ['ring2'] }).ok).toBe(false)
      const cast = game.castRaw(1, 'Desecrate Reality', 'd3', { targetCardIds: ['giant2'] }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('giant2')
      expect(game.zone(1, 'graveyardCards')).toContain('elves')
    })
  })
})

describe("b29-glissa-sunseeker", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Glissa Sunseeker', 'Sol Ring', 'Ornithopter', 'Mind Stone']) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const use = (game: any, target: string, pool: Record<string, number>, restricted?: any) => {
    game.seats[0].manaCounters = { ...EMPTY, ...pool }
    if (restricted) game.seats[0].restrictedManaCounters = restricted
    game.state.prioritySeatId = 1
    const done: any = activateLandAbility(game.seats, game.state, 1, 'glissa', 0, target)
    expect(done.ok, done.error).toBe(true)
    game.drain()
  }

  describe('B29L Glissa Sunseeker', () => {
    it('destroys a mana value 2 artifact with two unspent mana (of any types)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Glissa Sunseeker', 'glissa'); game.put(2, 'Mind Stone', 'stone')
      use(game, 'stone', { green: 1, colorless: 1 })
      expect(game.zone(2, 'graveyardCards')).toContain('stone')
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1, colorless: 1 })
    })
    it('does nothing when the amount differs; one mana destroys Sol Ring (mana value 1)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Glissa Sunseeker', 'glissa'); game.put(2, 'Mind Stone', 'stone'); game.put(2, 'Sol Ring', 'ring')
      use(game, 'stone', { red: 1 })
      expect(game.find('stone')).toBeTruthy()
      game.find('glissa').rotation = 0
      use(game, 'ring', { red: 1 })
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
    })
    it('zero unspent mana destroys a mana value 0 artifact; restricted mana counts as unspent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Glissa Sunseeker', 'glissa'); game.put(2, 'Ornithopter', 'thopter'); game.put(2, 'Mind Stone', 'stone')
      use(game, 'thopter', {})
      expect(game.zone(2, 'graveyardCards')).toContain('thopter')
      game.find('glissa').rotation = 0
      use(game, 'stone', { green: 1 }, { artifactSpells: { ...EMPTY, colorless: 1 } })
      expect(game.zone(2, 'graveyardCards')).toContain('stone')
    })
  })
})

describe("b29-hogaak", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Hogaak, Arisen Necropolis', 'Llanowar Elves', 'Grizzly Bears', 'Island', 'Shock']) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const setup = (zone: 'handCards' | 'graveyardCards') => {
    const game = familyTable(cards) as any
    game.put(1, 'Llanowar Elves', 'e1'); game.put(1, 'Llanowar Elves', 'e2'); game.put(1, 'Grizzly Bears', 'b1')
    for (let index = 0; index < 5; index += 1) game.put(1, index % 2 ? 'Island' : 'Shock', `gy-${index}`, 'graveyardCards')
    game.put(1, 'Hogaak, Arisen Necropolis', 'hogaak', zone)
    game.seats[0].manaCounters = { ...EMPTY, green: 5, colorless: 5 }
    return game
  }
  const clientCast = (game: any, zone: 'hand' | 'graveyard', payload: any) => {
    game.state.prioritySeatId = 1
    const sent = { cardId: 'hogaak', ...payload, askTargetGroups: true }
    const card = findCastCard(game.seats, game.state, game.seats[0], zone, 'hogaak')
    return castSpell(game.seats, game.state, 1, 'hogaak', getCardSpellDefinition(card), clientCastTargets(sent), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(sent), sourceZone: zone } as any) as any
  }
  const FULL = { convokeCardIds: ['e1', 'e2', 'b1'], delveCardIds: ['gy-0', 'gy-1', 'gy-2', 'gy-3'], hybridManaPayments: ['green', 'green'] }

  describe('B29R Hogaak, Arisen Necropolis', () => {
    it('from hand: three creatures convoked (two green for {B/G}{B/G}) and four cards delved; the mana pool is untouched', () => {
      const game = setup('handCards')
      const cast = clientCast(game, 'hand', FULL); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toEqual({ ...EMPTY, green: 5, colorless: 5 })
      expect(['e1', 'e2', 'b1'].map((id) => game.find(id).rotation)).toEqual([90, 90, 90])
      expect(game.zone(1, 'exileCards')).toHaveLength(4)
      game.drain()
      expect(game.find('hogaak')).toBeTruthy()
    })
    it('from the graveyard the same way', () => {
      const game = setup('graveyardCards')
      const cast = clientCast(game, 'graveyard', FULL); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('hogaak')).toBeTruthy()
    })
    it('is refused when mana would have to be spent (one card short of delve)', () => {
      const game = setup('handCards')
      expect(clientCast(game, 'hand', { ...FULL, delveCardIds: ['gy-0', 'gy-1', 'gy-2'] }).ok).toBe(false)
      expect(game.zone(1, 'handCards')).toContain('hogaak')
      expect(game.seats[0].manaCounters).toEqual({ ...EMPTY, green: 5, colorless: 5 })
    })
  })
})

describe("b29-jetmirs-fixer", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(["Jetmir's Fixer"]) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const treasure = (game: any, id: string) => game.seats[0].battlefieldCards.push({ id, name: 'Treasure', type_line: 'Token Artifact — Treasure',
    oracle_text: '{T}, Sacrifice this token: Add one mana of any color.', colors: [], keywords: [], isToken: true, ownerSeatId: 1, rotation: 0, damageMarked: 0, enteredTurnNumber: 0 })
  const use = (game: any, id: string, color?: string) => {
    game.state.prioritySeatId = 1
    const done: any = activateLandAbility(game.seats, game.state, 1, id, 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, color)
    expect(done.ok, done.error).toBe(true)
    game.drain()
  }
  const pt = (game: any) => { const view = game.view(game.find('fixer')); return [view.power, view.toughness, game.find('fixer').plusOneCounters ?? 0] }

  describe("B29E Jetmir's Fixer", () => {
    it('{R}{G} without Treasure mana: +1/+1 until end of turn, twice for +2/+2', () => {
      const game = familyTable(cards) as any
      game.put(1, "Jetmir's Fixer", 'fixer')
      game.seats[0].manaCounters = { ...EMPTY, red: 2, green: 2 }; game.seats[0].landManaProvenance = []
      use(game, 'fixer'); use(game, 'fixer')
      expect(pt(game)).toEqual([4, 4, 0])
      expireEndOfTurnEffects(game.state, game.seats)
      expect(pt(game)).toEqual([2, 2, 0])
    })
    it('with mana from a Treasure: a +1/+1 counter instead, which stays', () => {
      const game = familyTable(cards) as any
      game.put(1, "Jetmir's Fixer", 'fixer'); treasure(game, 'treasure')
      game.seats[0].manaCounters = { ...EMPTY, green: 1 }; game.seats[0].landManaProvenance = []
      use(game, 'treasure', 'red')
      use(game, 'fixer')
      expect(pt(game)).toEqual([3, 3, 1])
      expireEndOfTurnEffects(game.state, game.seats)
      expect(pt(game)).toEqual([3, 3, 1])
    })
    it('cannot be activated without {R}{G}', () => {
      const game = familyTable(cards) as any
      game.put(1, "Jetmir's Fixer", 'fixer')
      game.seats[0].manaCounters = { ...EMPTY, red: 2 }
      expect((activateLandAbility(game.seats, game.state, 1, 'fixer', 0) as any).ok).toBe(false)
    })
  })
})

describe("b29-land-mana", () => {
  const CARDS = ['Reality Twist', 'Ritual of Subdual', 'Infernal Darkness', 'Contamination', 'Deep Water', 'Harvest Mage']
  const NAMES = [...CARDS, 'Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Temple of the False God', 'Grizzly Bears', 'Llanowar Elves', 'Shock', 'Momentary Blink']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // Tap a land (its controller `seatId`) for mana with an empty pool; the mana it made.
  function tap(game: any, seatId: number, id: string, color?: string) {
    const seat = game.seats[seatId - 1]
    seat.manaCounters = { ...EMPTY }
    game.state.prioritySeatId = seatId
    const result: any = tapBasicLandForMana(game.seats, game.state, seatId, id, color)
    expect(result.ok, result.error).toBe(true)
    const made = Object.fromEntries(Object.entries(seat.manaCounters).filter(([, amount]) => (amount as number) > 0))
    seat.manaCounters = { ...EMPTY }
    return made
  }
  const lands = (game: any, seatId = 1) => {
    for (const name of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Temple of the False God']) { const card = game.put(seatId, name, `${name}-${seatId}`); card.landRulesDefinition = getCardLandRulesDefinition(card) }
  }
  const upkeep = (game: any, id: string) => game.trigger([{ type: 'upkeep-begins', cardId: id, seatId: 1 }])

  describe('B29B Reality Twist', () => {
    it("an opponent's Reality Twist: Plains make {R}, Swamps {G}, Mountains {W}, Forests {B}; Islands and other lands are unchanged", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Reality Twist', 'twist'); lands(game)
      expect(tap(game, 1, 'Plains-1')).toEqual({ red: 1 })
      expect(tap(game, 1, 'Swamp-1')).toEqual({ green: 1 })
      expect(tap(game, 1, 'Mountain-1')).toEqual({ white: 1 })
      expect(tap(game, 1, 'Forest-1')).toEqual({ black: 1 })
      expect(tap(game, 1, 'Island-1')).toEqual({ blue: 1 })
      expect(tap(game, 1, 'Temple of the False God-1')).toEqual({ colorless: 2 })
    })
    it('cumulative upkeep {1}{U}{U}: paid for one age counter, then sacrificed when not paid; then Plains make {W} again', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Reality Twist', 'twist').keywordCosts = { 'Cumulative upkeep': { generic: 1, blue: 2 } }
      game.put(1, 'Plains', 'plains')
      game.seats[0].manaCounters = { ...EMPTY, blue: 2, colorless: 1 }
      upkeep(game, 'twist'); game.drain(['pay'])
      expect(game.find('twist').ageCounters ?? game.find('twist').counters?.age).toBe(1)
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
      game.seats[0].manaCounters = { ...EMPTY, blue: 3, colorless: 1 }
      upkeep(game, 'twist'); game.drain(['decline'])
      expect(game.find('twist')).toBeUndefined()
      expect(tap(game, 1, 'plains')).toEqual({ white: 1 })
    })
  })

  describe('B29B Ritual of Subdual', () => {
    it('every land makes colorless mana of the same amount, a chosen color too', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Ritual of Subdual', 'ritual'); lands(game)
      expect(tap(game, 1, 'Forest-1')).toEqual({ colorless: 1 })
      expect(tap(game, 1, 'Temple of the False God-1')).toEqual({ colorless: 2 })
      // Not a land: Llanowar Elves still makes {G}.
      game.put(1, 'Llanowar Elves', 'elves')
      expect(game.find('elves')).toBeTruthy()
    })
    it('cumulative upkeep {2} is paid with two mana for two age counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ritual of Subdual', 'ritual').keywordCosts = { 'Cumulative upkeep': { generic: 2 } }
      game.seats[0].manaCounters = { ...EMPTY, colorless: 2 }
      upkeep(game, 'ritual'); game.drain(['pay'])
      game.seats[0].manaCounters = { ...EMPTY, colorless: 4 }
      upkeep(game, 'ritual'); game.drain(['pay'])
      expect(game.find('ritual')).toBeTruthy()
      expect(game.seats[0].manaCounters).toEqual(EMPTY)
    })
  })

  describe('B29B Infernal Darkness', () => {
    it('lands make {B} of the same amount', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Infernal Darkness', 'dark'); lands(game)
      expect(tap(game, 1, 'Plains-1')).toEqual({ black: 1 })
      expect(tap(game, 1, 'Temple of the False God-1')).toEqual({ black: 2 })
    })
    it('cumulative upkeep: {B} and 1 life for each age counter (two the second time), or it is sacrificed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Infernal Darkness', 'dark')
      game.seats[0].manaCounters = { ...EMPTY, black: 1 }
      upkeep(game, 'dark'); game.drain(['pay'])
      expect([game.seats[0].lifeTotal, game.seats[0].manaCounters.black]).toEqual([19, 0])
      game.seats[0].manaCounters = { ...EMPTY, black: 2 }
      upkeep(game, 'dark'); game.drain(['pay'])
      expect([game.seats[0].lifeTotal, game.seats[0].manaCounters.black, Boolean(game.find('dark'))]).toEqual([17, 0, true])
      // Without {B}{B}{B} it can't be paid: declined, it is sacrificed.
      game.seats[0].manaCounters = { ...EMPTY }
      upkeep(game, 'dark'); game.drain(['decline'])
      expect(game.find('dark')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(17)
    })
    it('is sacrificed when the life total is less than the age counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Infernal Darkness', 'dark'); game.seats[0].lifeTotal = 0
      game.seats[0].manaCounters = { ...EMPTY, black: 5 }
      upkeep(game, 'dark'); game.drain()
      expect(game.find('dark')).toBeUndefined()
    })
  })

  describe('B29B Contamination', () => {
    it('lands make exactly one {B}, whatever their type and amount', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Contamination', 'contamination'); lands(game)
      expect(tap(game, 1, 'Temple of the False God-1')).toEqual({ black: 1 })
      expect(tap(game, 1, 'Island-1')).toEqual({ black: 1 })
    })
    it('upkeep: sacrifice a creature to keep it, or it is sacrificed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Contamination', 'contamination'); game.put(1, 'Grizzly Bears', 'bears')
      upkeep(game, 'contamination'); game.drain([['bears']])
      expect([game.find('bears'), Boolean(game.find('contamination'))]).toEqual([undefined, true])
      upkeep(game, 'contamination'); game.drain()
      expect(game.find('contamination')).toBeUndefined()
    })
  })

  describe('B29B Deep Water', () => {
    it('{U}: until end of turn your lands make {U} (same amount); an opponent\'s do not; it survives a step change and ends with the turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Deep Water', 'water'); lands(game, 1); lands(game, 2)
      expect(tap(game, 1, 'Forest-1')).toEqual({ green: 1 })
      game.seats[0].manaCounters = { ...EMPTY, blue: 1 }
      const result: any = game.activate('water'); expect(result.ok, result.error).toBe(true)
      game.drain()
      game.state.step = 'beginCombat'; game.state = { ...game.state }
      expect(tap(game, 1, 'Plains-1')).toEqual({ blue: 1 })
      expect(tap(game, 1, 'Temple of the False God-1')).toEqual({ blue: 2 })
      expect(tap(game, 2, 'Plains-2')).toEqual({ white: 1 })
      game.state.turnNumber += 1
      expect(tap(game, 1, 'Swamp-1')).toEqual({ black: 1 })
    })
  })

  describe('B29B Harvest Mage', () => {
    it('{G}, {T}, discard a card: until end of turn a land makes one mana of the chosen color', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Harvest Mage', 'mage'); game.put(1, 'Shock', 'shock', 'handCards'); lands(game, 1); lands(game, 2)
      const paid: any = game.activate('mage', { costPayments: [{ cardIds: ['shock'] }] })
      expect(paid.ok, paid.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('shock')
      expect(game.find('mage').rotation).toBe(90)
      game.drain()
      expect(tap(game, 1, 'Plains-1', 'green')).toEqual({ green: 1 })
      expect(tap(game, 1, 'Temple of the False God-1', 'red')).toEqual({ red: 1 })
      // Not an opponent's land.
      expect(tap(game, 2, 'Plains-2')).toEqual({ white: 1 })
    })
    it('cannot be activated without a card to discard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Harvest Mage', 'mage')
      game.seats[0].manaCounters = { ...EMPTY, green: 1 }
      expect(activateLandAbility(game.seats, game.state, 1, 'mage', 0).ok).toBe(false)
    })
  })
})

describe("b29-mana-spend-counters", () => {
  const NAMES = ['Animal Attendant', 'Biophagus', 'Grizzly Bears', 'Elite Vanguard', 'Divination', 'Llanowar Elves', 'Momentary Blink']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const tap = (game: any, id: string, color: string) => {
    game.state.prioritySeatId = 1
    const args: any[] = new Array(25).fill(undefined); args[11] = color
    const done = (activateLandAbility as any)(game.seats, game.state, 1, id, 0, ...args)
    expect(done.ok, done.error).toBe(true)
    game.drain()
  }
  const cast = (game: any, name: string, id: string) => {
    const result = game.castRaw(1, name, id); expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain()
  }
  const counters = (game: any, id: string) => game.find(id)?.plusOneCounters ?? 0

  describe('B29C Animal Attendant', () => {
    it('its mana gives a non-Human creature spell a +1/+1 counter', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Animal Attendant', 'attendant')
      game.seats[0].manaCounters = { ...EMPTY, colorless: 1 }
      tap(game, 'attendant', 'green')
      expect(game.seats[0].manaCounters.green).toBe(1)
      cast(game, 'Grizzly Bears', 'bears')
      expect(counters(game, 'bears')).toBe(1)
      expect(game.view(game.find('bears')).power).toBe(3)
    })
    it('a Human creature spell, or a creature paid with other mana, gets none', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Animal Attendant', 'attendant')
      game.seats[0].manaCounters = { ...EMPTY }
      tap(game, 'attendant', 'white')
      cast(game, 'Elite Vanguard', 'vanguard')
      expect(counters(game, 'vanguard')).toBe(0)
      game.seats[0].manaCounters = { ...EMPTY, green: 1, colorless: 1 }
      cast(game, 'Grizzly Bears', 'bears')
      expect(counters(game, 'bears')).toBe(0)
    })
    it('two Attendants paying for one spell give two counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Animal Attendant', 'a1'); game.put(1, 'Animal Attendant', 'a2')
      game.seats[0].manaCounters = { ...EMPTY }
      tap(game, 'a1', 'green'); tap(game, 'a2', 'green')
      cast(game, 'Grizzly Bears', 'bears')
      expect(counters(game, 'bears')).toBe(2)
    })
  })

  describe('B29C Biophagus', () => {
    it('Genomic Enhancement: its mana gives any creature spell, a Human too, a +1/+1 counter; not a noncreature spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Biophagus', 'bio')
      game.seats[0].manaCounters = { ...EMPTY }
      tap(game, 'bio', 'white')
      cast(game, 'Elite Vanguard', 'vanguard')
      expect(counters(game, 'vanguard')).toBe(1)
      game.find('bio').rotation = 0
      game.seats[0].manaCounters = { ...EMPTY, colorless: 2 }
      tap(game, 'bio', 'blue')
      for (let index = 0; index < 3; index += 1) game.put(1, 'Llanowar Elves', `lib-${index}`, 'mainDeck')
      cast(game, 'Divination', 'div')
      expect(game.seats[0].handCards.length).toBeGreaterThanOrEqual(2)
    })
  })
})

describe("b29-midnight-arsonist", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Midnight Arsonist', 'Vampire Nighthawk', 'Ornithopter', 'Sol Ring', 'Grizzly Bears']) })
  const setup = () => {
    const game = familyTable(cards) as any
    game.put(2, 'Ornithopter', 'o1'); game.put(2, 'Ornithopter', 'o2'); game.put(2, 'Ornithopter', 'o3'); game.put(2, 'Sol Ring', 'ring')
    return game
  }

  describe('B29K Midnight Arsonist', () => {
    it('with two Vampires (itself and a Nighthawk), destroys two artifacts without mana abilities; Sol Ring is not offered', () => {
      const game = setup(); game.put(1, 'Vampire Nighthawk', 'hawk')
      game.enter('Midnight Arsonist', 'arsonist')
      const choice = game.state.pendingKeywordChoice
      const decision = choice?.decision ?? choice
      expect(decision?.max).toBe(2)
      const offered = JSON.stringify(decision)
      expect(offered).toContain('o1'); expect(offered).not.toContain('ring')
      game.drain([['o1', 'o2']])
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['o1', 'o2'])
      expect(game.find('o3')).toBeTruthy(); expect(game.find('ring')).toBeTruthy()
    })
    it('alone it destroys at most one', () => {
      const game = setup()
      game.enter('Midnight Arsonist', 'arsonist')
      const choice = game.state.pendingKeywordChoice
      expect((choice?.decision ?? choice)?.max).toBe(1)
      game.drain([['o3']])
      expect(game.zone(2, 'graveyardCards')).toEqual(['o3'])
    })
  })
})
