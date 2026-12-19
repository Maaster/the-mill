// Consolidated test suite (10 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { queueTriggeredAbilities, cycleCard } from '../server/rules-stack.mjs'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { advanceTurnWithCombat, declareAttacker } from '../server/combat-rules.mjs'
import { advance, drain as __imp_drain_1, ready } from './support/combat-table'
import { restoreControlLinkedPermanents } from '../server/rules-state.mjs'
import { resolveLandcycling, resolveInspection } from '../server/table/library-actions.mjs'
import { activateKeywordAbility, activateLandAbility } from '../server/rules-engine.mjs'
import { table as makeTable } from './support/c3-table'
import { declareAttackersDirect as __imp_attack_2, nextStep } from './support/combat-table'
import { drainWithInspection as __imp_drain_3, find, lifeOf, named, untapAll } from './support/table-helpers'
import { attack as __imp_attack_4, dealCombatDamage, advance as __imp_advance_6, block } from './support/combat-table'
import { castAndResolve, drainStack as __imp_drain_5, kill, names } from './support/table-helpers'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'

describe("c43d-authored-spells-counters-exile-and-delayed", () => {
  // C43D: authored instants and sorceries (spellAbility): a counter unless the controller pays per graveyard card, impulse exile from a hand or graveyard with a cast permission, and a delayed exile at the next end step.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Swallowed by Leviathan', 'Covetous Urge', 'Psychic Intrusion', 'False Memories', 'Spark of Creativity', 'Step Between Worlds', 'Decree of Justice', 'Dark Ritual', 'Serra Angel', 'Lightning Bolt',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const ok = (result: any) => expect(result.ok, result.error).toBe(true)

  describe('C43D authored spells', () => {
    it('Swallowed by Leviathan counters the chosen spell unless its controller pays {1} for each card in your graveyard', () => {
      const declined = table()
      ok(declined.castAs(2, 'Dark Ritual'))
      ok(declined.cast('Swallowed by Leviathan', { stackObjectId: declined.state.stack[0].id }))
      declined.resolve(['decline'])
      expect(declined.ids(2, 'graveyardCards')).toContain('Dark Ritual-card-2')
      // Dark Ritual's {B} is spent and it never resolves to add {B}{B}{B}.
      expect(declined.seats[1].manaCounters.black).toBe(8)
      const paid = table()
      ok(paid.castAs(2, 'Dark Ritual'))
      ok(paid.cast('Swallowed by Leviathan', { stackObjectId: paid.state.stack[0].id }))
      paid.resolve(['pay'])
      expect(paid.seats[1].manaCounters.black).toBe(11)
      expect(paid.seats[1].manaCounters.colorless + paid.seats[1].manaCounters.white + paid.seats[1].manaCounters.blue + paid.seats[1].manaCounters.red + paid.seats[1].manaCounters.green).toBe(44)
      const empty = table((_copy, seats) => { seats[0].graveyardCards = [] })
      ok(empty.castAs(2, 'Dark Ritual'))
      ok(empty.cast('Swallowed by Leviathan', { stackObjectId: empty.state.stack[0].id }))
      // The cost is {0}: paying it keeps the spell.
      empty.resolve(['pay'])
      expect(empty.seats[1].manaCounters.black).toBe(11)
      expect(empty.seats[1].manaCounters.colorless).toBe(9)
      expect(empty.ids(2, 'graveyardCards')).toContain('Dark Ritual-card-2')
    })

    it('Covetous Urge and Psychic Intrusion exile a nonland card from the hand or graveyard and let you cast it with any color of mana', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[1].handCards.push(copy('Hill Giant', 'h1', 2), copy('Forest', 'h2', 2))
        seats[1].graveyardCards.push(copy('Serra Angel', 'angel-g', 2))
      }
      for (const name of ['Covetous Urge', 'Psychic Intrusion']) {
        const hand = table(setup)
        const options = name === 'Covetous Urge' ? { hybridManaPayments: ['blue', 'blue', 'blue', 'blue'] } : {}
        expect(hand.cast(name, { targetSeatId: 1 }, options).ok).toBe(false)
        ok(hand.cast(name, { targetSeatId: 2 }, options))
        hand.resolve(['h1'])
        expect(hand.ids(2, 'exileCards')).toEqual(['h1'])
        expect(hand.ids(2, 'handCards')).toEqual(['h2'])
        const grave = table(setup)
        ok(grave.cast(name, { targetSeatId: 2 }, options))
        grave.resolve(['angel-g'])
        expect(grave.ids(2, 'exileCards')).toEqual(['angel-g'])
        expect(grave.ids(2, 'graveyardCards')).not.toContain('angel-g')
        const exiled = grave.seats[1].exileCards.find((card: any) => card.id === 'angel-g')
        expect(JSON.stringify(exiled)).toMatch(/anyColor|ExilePlay|playPermission|Permission/i)
      }
    })

    it('False Memories mills seven cards and exiles seven cards from your graveyard at the beginning of the next end step', () => {
      const deck = (copy: any, seats: any[]) => { for (let index = 0; index < 8; index += 1) seats[0].mainDeck.push(copy('Island', `m${index}`, 1)) }
      const game = table(deck)
      ok(game.cast('False Memories'))
      game.resolve()
      expect(game.ids(1, 'graveyardCards').length).toBe(9)
      expect(game.ids(1, 'exileCards')).toEqual([])
      const event = { type: 'turn-end-step-begins', seatId: 1 }
      queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
      const chosen = game.ids(1, 'graveyardCards').slice(0, 7)
      game.resolve([chosen.join(',')])
      expect(game.ids(1, 'exileCards')).toEqual(chosen)
      expect(game.ids(1, 'graveyardCards').length).toBe(2)
      const few = table(deck)
      few.seats[0].mainDeck = few.seats[0].mainDeck.slice(0, 2)
      ok(few.cast('False Memories'))
      few.resolve()
      queueTriggeredAbilities(few.seats, few.state, [event], getBattlefieldTriggeredAbilities(few.seats, [event], few.state))
      few.resolve()
      expect(few.ids(1, 'graveyardCards')).toEqual([])
    })

    it('Spark of Creativity exiles the top card and either deals damage equal to its mana value to the creature or lets you play the card', () => {
      const top = (copy: any, seats: any[]) => { seats[0].mainDeck.push(copy('Hill Giant', 'top-1', 1)) }
      const hit = table(top)
      expect(hit.cast('Spark of Creativity', { targetCardId: 'jace-2' }).ok).toBe(false)
      ok(hit.cast('Spark of Creativity', { targetCardId: 'giant-2' }))
      hit.resolve(['yes'])
      expect(hit.ids(1, 'exileCards')).toEqual(['top-1'])
      expect(hit.ids(2)).not.toContain('giant-2')
      const play = table(top)
      ok(play.cast('Spark of Creativity', { targetCardId: 'giant-2' }))
      play.resolve(['no'])
      expect(play.ids(1, 'exileCards')).toEqual(['top-1'])
      expect(play.ids(2)).toContain('giant-2')
      expect(JSON.stringify(play.seats[0].exileCards[0])).toMatch(/ermission|endOfCurrentTurn/)
      expect(JSON.stringify(hit.seats[0].exileCards[0])).not.toMatch(/ermission|endOfCurrentTurn/)
    })

    it('Step Between Worlds lets each player shuffle their hand and graveyard into their library and draw seven, then exiles itself', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].handCards.push(copy('Hill Giant', 'h1', 1))
        seats[1].handCards.push(copy('Hill Giant', 'h2', 2))
        for (let index = 0; index < 8; index += 1) { seats[0].mainDeck.push(copy('Island', `a${index}`, 1)); seats[1].mainDeck.push(copy('Island', `b${index}`, 2)) }
      }
      const game = table(setup)
      ok(game.cast('Step Between Worlds'))
      game.resolve(['yes', 'no'])
      expect(game.ids(1, 'handCards')).toHaveLength(7)
      expect(game.ids(1, 'graveyardCards')).toEqual([])
      expect(game.ids(2, 'handCards')).toEqual(['h2'])
      expect(game.ids(2, 'graveyardCards')).toEqual(['grave-2'])
      expect(game.ids(1, 'exileCards')).toEqual(['Step Between Worlds-card'])
      const both = table(setup)
      ok(both.cast('Step Between Worlds'))
      both.resolve(['yes', 'yes'])
      expect(both.ids(2, 'handCards')).toHaveLength(7)
      expect(both.ids(2, 'graveyardCards')).toEqual([])
    })

    it('Decree of Justice makes X 4/4 flying Angels for {X}{X}{2}{W}{W}; cycling it may pay {X} for X 1/1 Soldiers', () => {
      const named = (game: any, name: string) => game.seats[0].battlefieldCards.filter((card: any) => card.name === name)
      const game = table()
      ok(game.cast('Decree of Justice', {}, { xValue: 2 }))
      game.resolve()
      expect(named(game, 'Angel')).toHaveLength(2)
      const angel = deriveCardCharacteristics(named(game, 'Angel')[0], game.state.continuousEffects, game.seats, game.state)
      expect([angel.power, angel.toughness]).toEqual([4, 4])
      expect(angel.keywords).toContain('Flying')
      // {X}{X}{2}{W}{W} with X = 2 costs 8 mana of the 54 available.
      const mana = (table: any) => Object.values(table.seats[0].manaCounters as Record<string, number>).reduce((sum, value) => sum + value, 0)
      expect(mana(game)).toBe(46)
      const cycling = table()
      const card = { ...cycling.copy('Decree of Justice', 'decree-h', 1), keywordCosts: { Cycling: { generic: 2, white: 1 } } }
      cycling.seats[0].handCards.push(card)
      const cycled = cycleCard(cycling.seats, cycling.state, 1, card.id, getBattlefieldTriggeredAbilities, undefined, 0) as any
      expect(cycled.ok, cycled.error).toBe(true)
      cycling.resolve(['3', 'pay'])
      expect(named(cycling, 'Soldier')).toHaveLength(3)
      const declined = table()
      const other = { ...declined.copy('Decree of Justice', 'decree-h', 1), keywordCosts: { Cycling: { generic: 2, white: 1 } } }
      declined.seats[0].handCards.push(other)
      ok(cycleCard(declined.seats, declined.state, 1, other.id, getBattlefieldTriggeredAbilities, undefined, 0))
      declined.resolve(['0'])
      expect(named(declined, 'Soldier')).toHaveLength(0)
    })
  })
})

describe("c44c-authored-creature-abilities", () => {
  // C44C: authored creatures with activated abilities (boast, animate, search, control, counters).
  let cards: Map<string, any>
  const NAMES = ['Arni Brokenbrow', 'Reptil, Dinomorpher', 'Zirilan of the Claw', 'Kalitas, Bloodchief of Ghet', 'Rubinia Soulsinger', 'Whip Vine',
    'Ashling the Pilgrim', 'Shivan Dragon', 'Colossus of Akros', 'Serra Angel', 'Grizzly Bears', 'Hill Giant', 'Plains', 'Island', 'Mountain', 'Forest', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const view = (game: any, id: string, seat = 1) => game.view(game.onBattlefield(seat, id))
  const stats = (game: any, id: string, seat = 1) => { const v = view(game, id, seat); return [v.power, v.toughness] }
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const act = (game: any, id: string, o: { index?: number, target?: string } = {}) =>
    activateLandAbility(game.seats, game.state, 1, id, o.index ?? 0, o.target) as any
  const run = (game: any, id: string, o: any = {}, answers: string[] = []) => {
    const done = act(game, id, o)
    if (done.ok) drain(game, answers)
    return done
  }

  // Resolves the stack; a library search takes the first candidate.
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const found = resolveLandcycling(searching, searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const boast = (game: any) => activateKeywordAbility(game.seats, game.state, 1, 'arni', 'boast') as any
  const untapStepOf = (game: any, activeSeatId: number) => {
    game.state.activeSeatId = activeSeatId === 1 ? 2 : 1
    game.state.prioritySeatId = game.state.activeSeatId
    game.state.step = 'end'
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect((advanceTurnWithCombat(game.seats, game.state) as any).activeSeatId).toBe(activeSeatId)
  }

  describe('Arni Brokenbrow', () => {
    it('may set its base power to 1 plus the greatest power among your other creatures, only after attacking', () => {
      const game = table()
      game.put(1, 'Arni Brokenbrow', 'arni')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      dry(game, { colorless: 3 })
      expect(boast(game).ok).toBe(false)
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      expect((declareAttacker(game.seats, game.state, 1, 'arni', 2) as any).ok).toBe(true)
      game.state.attackedCardIdsThisTurn = ['arni']
      const done = boast(game)
      expect(done.ok, done.error).toBe(true)
      drain(game, ['yes'])
      expect(stats(game, 'arni')[0]).toBe(1 + base('Hill Giant'))
      expect(boast(game).ok).toBe(false)
    })
    it('keeps its power when you decline', () => {
      const game = table()
      game.put(1, 'Arni Brokenbrow', 'arni')
      game.put(1, 'Hill Giant', 'giant')
      dry(game, { colorless: 3 })
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      expect((declareAttacker(game.seats, game.state, 1, 'arni', 2) as any).ok).toBe(true)
      game.state.attackedCardIdsThisTurn = ['arni']
      expect(boast(game).ok).toBe(true)
      drain(game, ['no'])
      expect(stats(game, 'arni')[0]).toBe(base('Arni Brokenbrow'))
    })
  })

  describe('Reptil, Dinomorpher', () => {
    it('becomes a 3/5 Dinosaur Hero with reach and vigilance for {3}', () => {
      const game = table()
      game.put(1, 'Reptil, Dinomorpher', 'reptil')
      dry(game, { colorless: 2 })
      expect(act(game, 'reptil', { index: 0 }).ok).toBe(false)
      dry(game, { colorless: 3 })
      expect(run(game, 'reptil', { index: 0 }).ok).toBe(true)
      expect(stats(game, 'reptil')).toEqual([3, 5])
      expect(view(game, 'reptil').keywords).toEqual(expect.arrayContaining(['Reach', 'Vigilance']))
      expect(view(game, 'reptil').typeLine).toContain('Dinosaur')
      expect(view(game, 'reptil').typeLine).toContain('Hero')
      expect(view(game, 'reptil').typeLine).not.toContain('Human')
    })
    it('becomes a 6/6 with trample for {6}', () => {
      const game = table()
      game.put(1, 'Reptil, Dinomorpher', 'reptil')
      dry(game, { colorless: 6 })
      expect(run(game, 'reptil', { index: 1 }).ok).toBe(true)
      expect(stats(game, 'reptil')).toEqual([6, 6])
      expect(view(game, 'reptil').keywords).toContain('Trample')
    })
  })

  describe('Zirilan of the Claw', () => {
    it('puts a Dragon from your library onto the battlefield with haste and exiles it at the next end step', () => {
      const game = table()
      game.put(1, 'Zirilan of the Claw', 'zirilan')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Shivan Dragon')), id: 'dragon', ownerSeatId: 1 })
      dry(game, { red: 2, colorless: 1 })
      const done = run(game, 'zirilan')
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'dragon')).toBeDefined()
      expect(view(game, 'dragon').keywords).toContain('Haste')
      advance(game, 'postcombatMain')
      drain(game)
      expect(game.onBattlefield(1, 'dragon')).toBeUndefined()
      expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('dragon')
    })
    it('needs {1}{R}{R} and tapping', () => {
      const game = table()
      game.put(1, 'Zirilan of the Claw', 'zirilan')
      dry(game, { red: 1, colorless: 1 })
      expect(act(game, 'zirilan').ok).toBe(false)
    })
  })

  describe('Kalitas, Bloodchief of Ghet', () => {
    it('destroys a creature and makes a Vampire with its power and toughness', () => {
      const game = table()
      game.put(1, 'Kalitas, Bloodchief of Ghet', 'kalitas')
      game.put(2, 'Hill Giant', 'giant')
      dry(game, { black: 2 })
      expect(act(game, 'kalitas', { target: 'giant' }).ok).toBe(false)
      dry(game, { black: 3 })
      const done = run(game, 'kalitas', { target: 'giant' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      const vampire = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Vampire')
      expect(vampire).toBeDefined()
      expect(stats(game, vampire.id)).toEqual([base('Hill Giant'), base('Hill Giant', 'toughness')])
    })
    it("makes no Vampire when the creature doesn't die", () => {
      const game = table()
      game.put(1, 'Kalitas, Bloodchief of Ghet', 'kalitas')
      game.put(2, 'Colossus of Akros', 'colossus')
      dry(game, { black: 3 })
      expect(run(game, 'kalitas', { target: 'colossus' }).ok).toBe(true)
      expect(game.onBattlefield(2, 'colossus')).toBeDefined()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Vampire')).toBe(false)
    })
  })

  describe('Rubinia Soulsinger', () => {
    it('gains control of a creature only while it stays tapped', () => {
      const game = table()
      const rubinia = game.put(1, 'Rubinia Soulsinger', 'rubinia')
      game.put(2, 'Hill Giant', 'giant')
      const done = run(game, 'rubinia', { target: 'giant' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'giant')).toBeDefined()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      rubinia.rotation = 0
      restoreControlLinkedPermanents(game.seats, 'rubinia')
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
    })
    it("can't be activated again while tapped, and refuses a non-creature", () => {
      const game = table()
      game.put(1, 'Rubinia Soulsinger', 'rubinia')
      game.put(2, 'Plains', 'plains')
      game.put(2, 'Hill Giant', 'giant')
      expect(act(game, 'rubinia', { target: 'plains' }).ok).toBe(false)
      expect(run(game, 'rubinia', { target: 'giant' }).ok).toBe(true)
      expect(act(game, 'rubinia', { target: 'giant' }).ok).toBe(false)
    })
  })

  describe('Whip Vine', () => {
    const blocking = () => {
      const game = table()
      game.put(1, 'Whip Vine', 'vine')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'giant')
      game.state.step = 'declareBlockers'
      game.state.activeSeatId = 2
      game.state.attackers = [{ cardId: 'angel', seatId: 2, defenderSeatId: 1 }, { cardId: 'giant', seatId: 2, defenderSeatId: 1 }]
      game.state.blockers = [{ cardId: 'vine', attackerId: 'angel' }]
      return game
    }
    it('taps a flyer it blocks and keeps it tapped while the Vine stays tapped', () => {
      const game = blocking()
      const done = run(game, 'vine', { target: 'angel' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'angel').rotation).toBe(90)
      game.state.attackers = []
      game.state.blockers = []
      untapStepOf(game, 2)
      expect(game.onBattlefield(2, 'angel').rotation).toBe(90)
      game.onBattlefield(1, 'vine').rotation = 0
      refreshBattlefieldRuleEffects(game.seats, game.state)
      untapStepOf(game, 2)
      expect(game.onBattlefield(2, 'angel').rotation).toBe(0)
    })
    it("refuses a creature without flying and a flyer it doesn't block", () => {
      const game = blocking()
      game.put(2, 'Serra Angel', 'free-angel')
      game.state.attackers.push({ cardId: 'free-angel', seatId: 2, defenderSeatId: 1 })
      game.state.blockers = [{ cardId: 'vine', attackerId: 'giant' }]
      expect(act(game, 'vine', { target: 'giant' }).ok).toBe(false)
      expect(act(game, 'vine', { target: 'free-angel' }).ok).toBe(false)
    })
  })

  describe('Ashling the Pilgrim', () => {
    it('grows twice, then the third resolution in a turn removes the counters and deals that much damage to everything', () => {
      const game = table()
      game.put(1, 'Ashling the Pilgrim', 'ashling')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      dry(game, { red: 3, colorless: 3 })
      expect(run(game, 'ashling').ok).toBe(true)
      expect(run(game, 'ashling').ok).toBe(true)
      expect(stats(game, 'ashling')).toEqual([base('Ashling the Pilgrim') + 2, base('Ashling the Pilgrim', 'toughness') + 2])
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(run(game, 'ashling').ok).toBe(true)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(2, 'angel')).toBeDefined()
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.onBattlefield(1, 'ashling')).toBeUndefined()
    })
  })
})

describe("c44d-authored-creature-abilities", () => {
  // C44D: authored creatures with activated abilities (opponent's choice, prototype, scry and reveal, named sacrifices).
  let cards: Map<string, any>
  const NAMES = ['Tasigur, the Golden Fang', 'Rootwire Amalgam', 'Stormchaser Chimera', 'Kyscu Drake', 'Urborg Panther', 'Spitting Drake',
    'Viashivan Dragon', 'Feral Shadow', 'Breathstealer', 'Spirit of the Night', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Plains', 'Island', 'Mountain', 'Forest', 'Swamp']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    const [profile] = await loadCommanderCardProfiles(['Rootwire Amalgam'])
    cards.set('Rootwire Amalgam', { ...cards.get('Rootwire Amalgam'), keywordCosts: profile.keywordCosts })
  })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const view = (game: any, id: string, seat = 1) => game.view(game.onBattlefield(seat, id))
  const stats = (game: any, id: string, seat = 1) => { const v = view(game, id, seat); return [v.power, v.toughness] }
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const act = (game: any, id: string, o: { index?: number, target?: string, hybrid?: string[], costPayments?: any[] } = {}) => {
    const args: any[] = new Array(26).fill(undefined)
    args[0] = id; args[1] = o.index ?? 0; args[2] = o.target; args[15] = o.hybrid; args[25] = o.costPayments
    return (activateLandAbility as any)(game.seats, game.state, 1, ...args) as any
  }
  // Resolves the stack; a library search takes the first candidate.
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const found = resolveLandcycling(searching, searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = choice.decision?.type === 'chooseObjects'
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const answered = game.answer(choice.chooserSeatId, multiple ? { values: String(pick).split(',') } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const run = (game: any, id: string, o: any = {}, answers: string[] = []) => {
    const done = act(game, id, o)
    if (done.ok) drain(game, answers)
    return done
  }
  const inLibrary = (game: any, seatIndex: number, name: string, id: string) =>
    game.seats[seatIndex].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatIndex + 1 })
  const inGraveyard = (game: any, seatIndex: number, name: string, id: string) =>
    game.seats[seatIndex].graveyardCards.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatIndex + 1 })

  describe('Tasigur, the Golden Fang', () => {
    it('mills two, then an opponent chooses a nonland card from your graveyard to return to your hand', () => {
      const game = table()
      game.put(1, 'Tasigur, the Golden Fang', 'tasigur')
      inGraveyard(game, 0, 'Island', 'old-island')
      inGraveyard(game, 0, 'Grizzly Bears', 'old-bears')
      inGraveyard(game, 0, 'Sol Ring', 'old-ring')
      inLibrary(game, 0, 'Hill Giant', 'milled-giant')
      inLibrary(game, 0, 'Plains', 'milled-plains')
      dry(game, { green: 2, colorless: 2 })
      const done = act(game, 'tasigur', { hybrid: ['green', 'green'] })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['milled-giant', 'milled-plains']))
      let guard = 0
      const choices: any[] = []
      while (game.state.pendingKeywordChoice && guard < 6) {
        const choice = game.state.pendingKeywordChoice
        choices.push({ seat: choice.chooserSeatId, type: choice.decision?.type, options: (choice.decision?.options ?? []).map((option: any) => option.id ?? option.value) })
        const multiple = choice.decision?.type === 'chooseObjects'
        const first = choice.decision?.options?.[0]
        const pickId = multiple ? 'old-ring' : (first?.value ?? first?.id)
        game.answer(choice.chooserSeatId, multiple ? { values: [pickId] } : { value: pickId })
        guard += 1
        if (!game.state.pendingKeywordChoice && game.state.stack.length) game.resolve()
      }
      const objectChoice = choices.find((choice) => choice.type === 'chooseObjects')
      expect(objectChoice?.seat).toBe(2)
      expect(objectChoice?.options).toEqual(expect.arrayContaining(['old-bears', 'old-ring', 'milled-giant']))
      expect(objectChoice?.options).not.toContain('old-island')
      expect(objectChoice?.options).not.toContain('milled-plains')
      expect(game.seats[0].handCards.map((card: any) => card.id)).toContain('old-ring')
    })
    it("needs {2} plus two mana that are green or blue", () => {
      const game = table()
      game.put(1, 'Tasigur, the Golden Fang', 'tasigur')
      dry(game, { red: 4 })
      expect(act(game, 'tasigur', { hybrid: ['green', 'blue'] }).ok).toBe(false)
    })
  })

  describe('Rootwire Amalgam', () => {
    it('can be cast for its prototype cost as a green 2/3', () => {
      const game = table()
      dry(game, { green: 1, colorless: 1 })
      const cast = game.cast(1, 'Rootwire Amalgam', 'amalgam', {}, { prototype: true })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(stats(game, 'amalgam')).toEqual([2, 3])
    })
    it('sacrifices itself at sorcery speed for a hasty Golem with three times its power', () => {
      const game = table()
      game.put(1, 'Rootwire Amalgam', 'amalgam')
      dry(game, { green: 2, colorless: 3 })
      game.state.step = 'declareAttackers'
      expect(act(game, 'amalgam').ok).toBe(false)
      game.state.step = 'precombatMain'
      const done = run(game, 'amalgam')
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'amalgam')).toBeUndefined()
      const golem = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Golem')
      expect(golem).toBeDefined()
      expect(stats(game, golem.id)).toEqual([base('Rootwire Amalgam') * 3, base('Rootwire Amalgam') * 3])
      expect(view(game, golem.id).keywords).toContain('Haste')
    })
  })

  describe('Stormchaser Chimera', () => {
    it('scries, reveals the top card and gets +X/+0 for its mana value', () => {
      const game = table()
      game.put(1, 'Stormchaser Chimera', 'chimera')
      inLibrary(game, 0, 'Hill Giant', 'top')
      dry(game, { blue: 1, red: 1, colorless: 2 })
      const before = stats(game, 'chimera')
      const done = act(game, 'chimera')
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(resolveInspection(game.seats[0], ['top'], [0]).ok).toBe(true)
      delete game.state.pendingInspectionSeatId
      delete game.state.pendingInspectionStackObjectId
      while (game.state.stack.length) game.resolve()
      expect(stats(game, 'chimera')).toEqual([before[0] + 4, before[1]])
    })
    it('needs {2}{U}{R}', () => {
      const game = table()
      game.put(1, 'Stormchaser Chimera', 'chimera')
      dry(game, { blue: 1, colorless: 2 })
      expect(act(game, 'chimera').ok).toBe(false)
    })
  })

  describe('Kyscu Drake', () => {
    it('gets +0/+1 for {G}, once each turn', () => {
      const game = table()
      game.put(1, 'Kyscu Drake', 'drake')
      dry(game, { green: 2 })
      const before = stats(game, 'drake')
      expect(run(game, 'drake').ok).toBe(true)
      expect(stats(game, 'drake')).toEqual([before[0], before[1] + 1])
      expect(act(game, 'drake').ok).toBe(false)
    })
    it('sacrifices itself and a Spitting Drake to fetch Viashivan Dragon', () => {
      const game = table()
      game.put(1, 'Kyscu Drake', 'drake')
      game.put(1, 'Spitting Drake', 'spitting')
      game.put(1, 'Hill Giant', 'giant')
      inLibrary(game, 0, 'Viashivan Dragon', 'viashivan')
      expect(act(game, 'drake', { index: 1, costPayments: [{ cardIds: ['giant'] }] }).ok).toBe(false)
      const done = run(game, 'drake', { index: 1, costPayments: [{ cardIds: ['spitting'] }] })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'drake')).toBeUndefined()
      expect(game.onBattlefield(1, 'spitting')).toBeUndefined()
      expect(game.onBattlefield(1, 'viashivan')).toBeDefined()
    })
  })

  describe('Urborg Panther', () => {
    it('sacrifices itself for {B} to destroy the creature blocking it', () => {
      const game = table()
      game.put(1, 'Urborg Panther', 'panther')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'idle')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'panther', seatId: 1, defenderSeatId: 2 }]
      game.state.blockers = [{ cardId: 'giant', attackerId: 'panther' }]
      dry(game, { black: 1 })
      expect(act(game, 'panther', { target: 'idle' }).ok).toBe(false)
      const done = run(game, 'panther', { target: 'giant' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'panther')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
    })
    it('sacrifices Feral Shadow, Breathstealer and itself to fetch Spirit of the Night', () => {
      const game = table()
      game.put(1, 'Urborg Panther', 'panther')
      game.put(1, 'Feral Shadow', 'feral')
      game.put(1, 'Breathstealer', 'breath')
      game.put(1, 'Hill Giant', 'giant')
      inLibrary(game, 0, 'Spirit of the Night', 'spirit')
      expect(act(game, 'panther', { index: 1, costPayments: [{ cardIds: ['feral'] }, { cardIds: ['giant'] }] }).ok).toBe(false)
      const done = run(game, 'panther', { index: 1, costPayments: [{ cardIds: ['feral'] }, { cardIds: ['breath'] }] })
      expect(done.ok, done.error).toBe(true)
      for (const id of ['panther', 'feral', 'breath']) expect(game.onBattlefield(1, id)).toBeUndefined()
      expect(game.onBattlefield(1, 'spirit')).toBeDefined()
    })
  })
})

describe("c44e-authored-creature-abilities", () => {
  const drain = __imp_drain_1
  // C44E: authored creatures with kicker statics and spell-targeting abilities.
  let cards: Map<string, any>
  const NAMES = ['Prison Barricade', 'Torchling', 'Watchers of the Dead', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Plains', 'Island', 'Mountain']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    const [profile] = await loadCommanderCardProfiles(['Prison Barricade'])
    cards.set('Prison Barricade', { ...cards.get('Prison Barricade'), keywordCosts: profile.keywordCosts, keywordValues: profile.keywordValues })
  })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const view = (game: any, id: string, seat = 1) => game.view(game.onBattlefield(seat, id))
  const stats = (game: any, id: string, seat = 1) => { const v = view(game, id, seat); return [v.power, v.toughness] }
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const act = (game: any, id: string, o: { index?: number, target?: string, stackObject?: string } = {}) => {
    const args: any[] = new Array(26).fill(undefined)
    args[0] = id; args[1] = o.index ?? 0; args[2] = o.target; args[12] = o.stackObject
    return (activateLandAbility as any)(game.seats, game.state, 1, ...args) as any
  }
  const run = (game: any, id: string, o: any = {}) => {
    const done = act(game, id, o)
    if (done.ok) drain(game)
    return done
  }
  const attack = (game: any, id: string) => {
    game.state.step = 'declareAttackers'
    game.state.attackers = []
    game.onBattlefield(1, id).rotation = 0
    game.view(game.onBattlefield(1, id))
    return (declareAttacker(game.seats, game.state, 1, id, 2) as any).ok === true
  }

  describe('Prison Barricade', () => {
    it("can't attack when it wasn't kicked", () => {
      const game = table()
      dry(game, { white: 2 })
      const cast = game.cast(1, 'Prison Barricade', 'wall')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      ready(game, 'wall')
      expect(stats(game, 'wall')).toEqual([base('Prison Barricade'), base('Prison Barricade', 'toughness')])
      expect(attack(game, 'wall')).toBe(false)
    })
    it('enters with a +1/+1 counter and can attack when it was kicked', () => {
      const game = table()
      dry(game, { white: 4 })
      const cast = game.cast(1, 'Prison Barricade', 'wall', {}, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      ready(game, 'wall')
      expect(stats(game, 'wall')).toEqual([base('Prison Barricade') + 1, base('Prison Barricade', 'toughness') + 1])
      expect(attack(game, 'wall')).toBe(true)
    })
  })

  describe('Torchling', () => {
    it('untaps for {R}', () => {
      const game = table()
      const torchling = game.put(1, 'Torchling', 'torch')
      torchling.rotation = 90
      dry(game)
      expect(act(game, 'torch', { index: 0 }).ok).toBe(false)
      dry(game, { red: 1 })
      expect(run(game, 'torch', { index: 0 }).ok).toBe(true)
      expect(torchling.rotation).toBe(0)
    })
    it('makes a target creature block it this turn if able, and only a creature', () => {
      const game = table()
      game.put(1, 'Torchling', 'torch')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Plains', 'plains')
      dry(game, { red: 2 })
      expect(act(game, 'torch', { index: 1, target: 'plains' }).ok).toBe(false)
      const done = run(game, 'torch', { index: 1, target: 'bears' })
      expect(done.ok, done.error).toBe(true)
      expect(game.state.provokeBlockRequirements).toEqual([expect.objectContaining({ attackerCardId: 'torch', blockerCardId: 'bears', defendingSeatId: 2 })])
    })
    it('changes the target of a spell that targets only it, and no other spell', () => {
      const game = table()
      game.put(1, 'Torchling', 'torch')
      game.put(1, 'Hill Giant', 'giant')
      game.state.activeSeatId = 2
      game.seats[1].manaCounters = { ...none, red: 2 }
      expect(game.cast(2, 'Lightning Bolt', 'bolt-giant', { targetCardId: 'giant' }).ok).toBe(true)
      const [other] = game.state.stack
      dry(game, { red: 3 })
      game.state.prioritySeatId = 1
      expect(act(game, 'torch', { index: 2, stackObject: other.id }).ok).toBe(false)
      const second = game.cast(2, 'Lightning Bolt', 'bolt-torch', { targetCardId: 'torch' })
      expect(second.ok, second.error).toBe(true)
      const bolt = game.state.stack[game.state.stack.length - 1]
      game.state.prioritySeatId = 1
      const done = act(game, 'torch', { index: 2, stackObject: bolt.id })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      const choice = game.state.pendingKeywordChoice
      const options = (choice.decision?.options ?? []).map((option: any) => option.value ?? option.id)
      expect(options.length).toBeGreaterThan(0)
      game.answer(choice.chooserSeatId, { value: options.find((value: string) => value !== 'torch') ?? options[0] })
      drain(game)
      expect(game.onBattlefield(1, 'torch')).toBeDefined()
      expect(game.onBattlefield(1, 'torch').damageMarked).toBe(0)
    })
    it('gets +1/-1 and -1/+1 for {1} each', () => {
      const game = table()
      game.put(1, 'Torchling', 'torch')
      const before = stats(game, 'torch')
      dry(game, { colorless: 2 })
      expect(run(game, 'torch', { index: 3 }).ok).toBe(true)
      expect(stats(game, 'torch')).toEqual([before[0] + 1, before[1] - 1])
      expect(run(game, 'torch', { index: 4 }).ok).toBe(true)
      expect(stats(game, 'torch')).toEqual(before)
      expect(act(game, 'torch', { index: 4 }).ok).toBe(false)
    })
  })

  describe('Watchers of the Dead', () => {
    const withGraveyard = (count: number) => {
      const game = table()
      game.put(1, 'Watchers of the Dead', 'watchers')
      for (let index = 0; index < count; index += 1) game.seats[1].graveyardCards.push({ ...structuredClone(cards.get('Grizzly Bears')), id: `g${index}`, ownerSeatId: 2 })
      game.seats[0].graveyardCards.push({ ...structuredClone(cards.get('Hill Giant')), id: 'mine', ownerSeatId: 1 })
      return game
    }
    const pick = (game: any, ids: string[]) => {
      for (let guard = 0; guard < 6 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          expect(choice.chooserSeatId).toBe(2)
          game.answer(choice.chooserSeatId, { values: ids })
        } else game.resolve()
      }
    }
    it('exiles itself; each opponent keeps two chosen cards in their graveyard and the rest are exiled', () => {
      const game = withGraveyard(4)
      const done = act(game, 'watchers')
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'watchers')).toBeUndefined()
      pick(game, ['g1', 'g3'])
      expect(game.seats[1].graveyardCards.map((card: any) => card.id).sort()).toEqual(['g1', 'g3'])
      expect(game.seats[1].exileCards.map((card: any) => card.id).sort()).toEqual(['g0', 'g2'])
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['mine'])
      expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('watchers')
    })
    it('keeps everything when the opponent has two or fewer cards', () => {
      const game = withGraveyard(1)
      expect(act(game, 'watchers').ok).toBe(true)
      pick(game, ['g0'])
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['g0'])
      expect(game.seats[1].exileCards).toHaveLength(0)
    })
  })
})

describe("c44f-authored-creature-abilities", () => {
  // C44F: authored creatures that sacrifice a permanent and use its mana value.
  let cards: Map<string, any>
  const NAMES = ['Priest of Yawgmoth', 'Illuminor Szeras', 'Slobad, Iron Goblin', 'Bosh, Iron Golem', 'Oswald Fiddlebender', 'Prime Speaker Vannifar',
    'Coalition Relic', 'Hedron Archive', 'Mind Stone', 'Sol Ring', 'Serra Angel', 'Grizzly Bears', 'Hill Giant', 'Plains', 'Island', 'Mountain', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const act = (game: any, id: string, o: { index?: number, target?: string, seat?: number, sacrifice?: string } = {}) => {
    const args: any[] = new Array(26).fill(undefined)
    args[0] = id; args[1] = o.index ?? 0; args[2] = o.target; args[4] = o.seat; args[10] = o.sacrifice ? [o.sacrifice] : undefined
    return (activateLandAbility as any)(game.seats, game.state, 1, ...args) as any
  }
  const settle = (game: any) => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const found = resolveLandcycling(searching, searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
      } else game.resolve()
    }
  }
  const inLibrary = (game: any, name: string, id: string) => game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
  const mv = (name: string) => Number(cards.get(name).cmc)

  describe('Priest of Yawgmoth', () => {
    it('sacrifices an artifact for {B} equal to its mana value', () => {
      const game = table()
      game.put(1, 'Priest of Yawgmoth', 'priest')
      game.put(1, 'Coalition Relic', 'relic')
      game.put(1, 'Hill Giant', 'giant')
      dry(game)
      expect(act(game, 'priest', { sacrifice: 'giant' }).ok).toBe(false)
      expect(act(game, 'priest').ok).toBe(false)
      const done = act(game, 'priest', { sacrifice: 'relic' })
      expect(done.ok, done.error).toBe(true)
      settle(game)
      expect(game.onBattlefield(1, 'relic')).toBeUndefined()
      expect(game.seats[0].manaCounters.black).toBe(mv('Coalition Relic'))
      expect(game.onBattlefield(1, 'priest').rotation).toBe(90)
    })
  })

  describe('Illuminor Szeras', () => {
    it('sacrifices another creature for {B} equal to its mana value, never itself', () => {
      const game = table()
      game.put(1, 'Illuminor Szeras', 'szeras')
      game.put(1, 'Hill Giant', 'giant')
      dry(game)
      expect(act(game, 'szeras', { sacrifice: 'szeras' }).ok).toBe(false)
      const done = act(game, 'szeras', { sacrifice: 'giant' })
      expect(done.ok, done.error).toBe(true)
      settle(game)
      expect(game.seats[0].manaCounters.black).toBe(mv('Hill Giant'))
    })
  })

  describe('Slobad, Iron Goblin', () => {
    it('sacrifices an artifact for {R} equal to its mana value', () => {
      const game = table()
      game.put(1, 'Slobad, Iron Goblin', 'slobad')
      game.put(1, 'Coalition Relic', 'relic')
      dry(game)
      const done = act(game, 'slobad', { sacrifice: 'relic' })
      expect(done.ok, done.error).toBe(true)
      settle(game)
      expect(game.seats[0].manaCounters.red).toBe(0)
      expect(JSON.stringify(game.seats[0].restrictedManaCounters)).toContain(`"red":${mv('Coalition Relic')}`)
      expect(JSON.stringify(game.seats[0].restrictedManaCounters)).toContain('artifact')
      expect(game.onBattlefield(1, 'relic')).toBeUndefined()
    })
  })

  describe('Bosh, Iron Golem', () => {
    it('sacrifices an artifact to deal damage equal to its mana value to any target', () => {
      const game = table()
      game.put(1, 'Bosh, Iron Golem', 'bosh')
      game.put(1, 'Coalition Relic', 'relic')
      game.put(2, 'Hill Giant', 'giant')
      dry(game, { red: 1, colorless: 3 })
      expect(act(game, 'bosh', { sacrifice: 'giant', seat: 2 }).ok).toBe(false)
      const done = act(game, 'bosh', { sacrifice: 'relic', seat: 2 })
      expect(done.ok, done.error).toBe(true)
      settle(game)
      expect(game.seats[1].lifeTotal).toBe(20 - mv('Coalition Relic'))
      expect(game.onBattlefield(1, 'relic')).toBeUndefined()
    })
    it('can deal the damage to a creature', () => {
      const game = table()
      game.put(1, 'Bosh, Iron Golem', 'bosh')
      game.put(1, 'Hedron Archive', 'archive')
      game.put(2, 'Hill Giant', 'giant')
      dry(game, { red: 1, colorless: 3 })
      expect(act(game, 'bosh', { sacrifice: 'archive', target: 'giant' }).ok).toBe(true)
      settle(game)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
    })
  })

  describe('Oswald Fiddlebender', () => {
    it('fetches an artifact with mana value one higher than the sacrificed artifact, at sorcery speed', () => {
      const game = table()
      game.put(1, 'Oswald Fiddlebender', 'oswald')
      game.put(1, 'Coalition Relic', 'relic')
      inLibrary(game, 'Hedron Archive', 'archive')
      inLibrary(game, 'Mind Stone', 'stone')
      dry(game, { white: 1 })
      game.state.step = 'declareAttackers'
      expect(act(game, 'oswald', { sacrifice: 'relic' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      const done = act(game, 'oswald', { sacrifice: 'relic' })
      expect(done.ok, done.error).toBe(true)
      settle(game)
      expect(mv('Hedron Archive')).toBe(mv('Coalition Relic') + 1)
      expect(game.onBattlefield(1, 'archive')).toBeDefined()
      expect(game.onBattlefield(1, 'stone')).toBeUndefined()
    })
  })

  describe('Prime Speaker Vannifar', () => {
    it('fetches a creature with mana value one higher than the sacrificed creature, at sorcery speed', () => {
      const game = table()
      game.put(1, 'Prime Speaker Vannifar', 'vannifar')
      game.put(1, 'Hill Giant', 'giant')
      inLibrary(game, 'Serra Angel', 'angel')
      inLibrary(game, 'Grizzly Bears', 'bears')
      game.state.step = 'declareAttackers'
      expect(act(game, 'vannifar', { sacrifice: 'giant' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      expect(act(game, 'vannifar', { sacrifice: 'vannifar' }).ok).toBe(false)
      const done = act(game, 'vannifar', { sacrifice: 'giant' })
      expect(done.ok, done.error).toBe(true)
      settle(game)
      expect(mv('Serra Angel')).toBe(mv('Hill Giant') + 1)
      expect(game.onBattlefield(1, 'angel')).toBeDefined()
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
    })
  })
})

describe("c45a-authored-enchantments", () => {
  const attack = __imp_attack_2
  const drain = __imp_drain_3
  // C45A: authored enchantments and Auras (face form): an Aura with a dies trigger, Ordeals, Sanctuaries, a life-total anthem, a Mite maker, Incubate, a thirteen-permanent reflexive.
  let cards: Map<string, any>
  const NAMES = ['Failed Conversion', 'Ordeal of Erebos', 'Ordeal of Nylea', 'Raka Sanctuary', 'Ana Sanctuary', 'Path of Bravery', "Skrelv's Hive", 'Stensia Uprising', 'Gift of Compleation',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest', 'Mountain', 'Plains', 'Swamp', 'Phyrexian Rager', 'Merfolk of the Pearl Trident', 'Lightning Bolt']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const aura = (game: any, seatId: number, name: string, host: string, id = `aura-${name}-${host}`) => {
    const card = game.put(seatId, name, id)
    card.attachedToCardId = host
    return card
  }
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }

  describe('C45A casting', () => {
    it('casts each card for its mana cost', () => {
      const costs: Record<string, any> = { 'Failed Conversion': { black: 1, colorless: 4 }, 'Ordeal of Erebos': { black: 1, colorless: 1 }, 'Ordeal of Nylea': { green: 1, colorless: 1 },
        'Raka Sanctuary': { red: 1, colorless: 2 }, 'Ana Sanctuary': { green: 1, colorless: 2 }, 'Path of Bravery': { white: 1, colorless: 2 }, "Skrelv's Hive": { white: 1, colorless: 1 },
        'Stensia Uprising': { red: 2, colorless: 2 }, 'Gift of Compleation': { black: 1, colorless: 1 } }
      for (const [name, cost] of Object.entries(costs)) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        const before = structuredClone(game.seats[0].manaCounters)
        const result = game.cast(1, name, 'card', /Failed|Ordeal/.test(name) ? { targetCardId: 'bears' } : {})
        expect(result.ok, `${name}: ${result.error}`).toBe(true)
        for (const [color, amount] of Object.entries(cost)) expect(before[color] - game.seats[0].manaCounters[color], `${name} ${color}`).toBe(amount)
      }
    })
  })

  describe('C45A Failed Conversion', () => {
    it('gives -4/-4, and surveils 2 when the enchanted creature dies', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Serra Angel', 'angel').plusOneCounters = 2
      game.seats[0].mainDeck = ['Island', 'Forest', 'Mountain'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
      expect(game.cast(1, 'Failed Conversion', 'conv', { targetCardId: 'angel' }).ok).toBe(true)
      game.resolve()
      expect(stats(game, 'angel')).toEqual([2, 2])
      expect(find(game, 'angel')).toBeTruthy()
      // Hill Giant (3/3) dies under another copy.
      expect(game.cast(1, 'Failed Conversion', 'conv2', { targetCardId: 'giant' }).ok).toBe(true)
      game.resolve()
      expect(find(game, 'giant')).toBeUndefined()
      game.resolve()
      expect(game.state.pendingInspectionSeatId, 'surveil 2 asks the controller').toBe(1)
      expect(game.seats[0].pendingInspectionCount).toBe(2)
      drain(game, [], [], 'graveyard')
      expect(game.seats[0].mainDeck).toHaveLength(1)
      expect(game.seats[0].graveyardCards.length).toBeGreaterThanOrEqual(3)
    })
  })

  describe('C45A Ordeals', () => {
    const run = (name: string, extra: (game: any) => void) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'angel')
      aura(game, 1, name, 'bears', 'ordeal')
      extra(game)
      for (const expected of [1, 2]) {
        untapAll(game)
        attack(game, ['bears'])
        drain(game)
        expect(game.view(find(game, 'bears')).power).toBe(2 + expected)
        expect(find(game, 'ordeal')).toBeTruthy()
      }
      untapAll(game)
      attack(game, ['bears'])
      return game
    }
    it('Ordeal of Erebos makes the chosen player discard two cards when it is sacrificed at three counters', () => {
      const game = run('Ordeal of Erebos', (g) => { for (let i = 0; i < 3; i += 1) g.put(2, 'Island', `hand-${i}`, 'handCards') })
      drain(game, [{ value: '2' }])
      expect(find(game, 'ordeal')).toBeUndefined()
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.seats[0].handCards).toHaveLength(0)
    })
    it('Ordeal of Nylea fetches two basic lands tapped when it is sacrificed at three counters', () => {
      const game = run('Ordeal of Nylea', (g) => {
        g.seats[0].mainDeck = ['Forest', 'Forest', 'Plains'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
      })
      drain(game, [], ['lib-0', 'lib-1'])
      expect(find(game, 'ordeal')).toBeUndefined()
      const lands = game.seats[0].battlefieldCards.filter((card: any) => /Forest|Plains/.test(card.name))
      expect(lands).toHaveLength(2)
      expect(lands.every((card: any) => card.rotation === 90 || card.tapped === true || card.rotation !== 0)).toBe(true)
    })
    it('does not trigger when another creature attacks', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      aura(game, 1, 'Ordeal of Erebos', 'bears', 'ordeal')
      attack(game, ['giant'])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('C45A Sanctuaries', () => {
    const upkeep = (name: string, colored: string[], seatId = 1) => {
      const game = table()
      game.put(1, name, 'sanctuary')
      for (const [index, creature] of colored.entries()) game.put(1, creature, `c-${index}`)
      game.put(2, 'Grizzly Bears', 'theirs')
      nextStep(game, 'untap', seatId)
      return game
    }
    it('Raka Sanctuary deals 1 damage to the target creature, 3 with a white and a blue permanent, nothing without either', () => {
      expect(upkeep('Raka Sanctuary', ['Hill Giant']).state.stack).toHaveLength(0)
      let game = upkeep('Raka Sanctuary', ['Serra Angel'])
      drain(game, [{ value: 'theirs' }])
      expect(find(game, 'theirs').damageMarked).toBe(1)
      game = upkeep('Raka Sanctuary', ['Serra Angel', 'Merfolk of the Pearl Trident'])
      drain(game, [{ value: 'theirs' }])
      expect(find(game, 'theirs')).toBeUndefined()
    })
    it("Raka Sanctuary and Ana Sanctuary don't trigger at an opponent's upkeep", () => {
      for (const name of ['Raka Sanctuary', 'Ana Sanctuary']) {
        const game = upkeep(name, ['Serra Angel'], 2)
        expect(game.state.stack, name).toHaveLength(0)
        expect(game.state.pendingKeywordChoice ?? null, name).toBeNull()
      }
    })
    it('Ana Sanctuary gives +1/+1 until end of turn with a blue or black permanent and nothing without one', () => {
      expect(upkeep('Ana Sanctuary', ['Hill Giant']).state.stack).toHaveLength(0)
      const game = upkeep('Ana Sanctuary', ['Phyrexian Rager'])
      drain(game, [{ value: 'theirs' }])
      expect(stats(game, 'theirs')).toEqual([3, 3])
    })
  })

  describe('C45A Path of Bravery', () => {
    it('gives creatures +1/+1 at or above the starting life total and gains life per attacker', () => {
      const game = table()
      game.seats.forEach((seat: any) => { seat.startingLifeTotal = 20 })
      game.put(1, 'Path of Bravery', 'path')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      expect(stats(game, 'bears')).toEqual([3, 3])
      attack(game, ['bears', 'giant'])
      drain(game)
      expect(lifeOf(game, 1)).toBe(22)
      game.seats[0].lifeTotal = 19
      expect(stats(game, 'bears')).toEqual([2, 2])
    })
  })

  describe("C45A Skrelv's Hive", () => {
    it('costs 1 life and makes a Mite each of your upkeeps, and gives toxic creatures lifelink only when an opponent has three poison counters', () => {
      const game = table()
      game.put(1, "Skrelv's Hive", 'hive')
      nextStep(game, 'untap', 1)
      drain(game)
      expect(lifeOf(game, 1)).toBe(19)
      const [mite] = named(game, 1, 'Phyrexian Mite')
      expect(mite).toBeTruthy()
      expect(game.view(mite).keywords).toContain('Toxic')
      expect(game.view(mite).keywords).not.toContain('Lifelink')
      game.seats[1].poisonCounters = 3
      expect(game.view(mite).keywords).toContain('Lifelink')
    })
    it("does not make a Mite at an opponent's upkeep", () => {
      const game = table()
      game.put(1, "Skrelv's Hive", 'hive')
      nextStep(game, 'untap', 2)
      drain(game)
      expect(named(game, 1, 'Phyrexian Mite')).toHaveLength(0)
    })
  })

  describe('C45A Stensia Uprising', () => {
    const endStep = (permanents: number) => {
      const game = table()
      game.put(1, 'Stensia Uprising', 'uprising')
      for (let i = 0; i < permanents - 1; i += 1) game.put(1, 'Island', `land-${i}`)
      game.put(2, 'Hill Giant', 'giant')
      nextStep(game, 'postcombatMain', 1)
      return game
    }
    it('creates a 1/1 Human each end step and offers the sacrifice only at exactly thirteen permanents', () => {
      const game = endStep(5)
      drain(game)
      expect(named(game, 1, 'Human')).toHaveLength(1)
      expect(find(game, 'uprising')).toBeTruthy()
    })
    it('sacrifices at thirteen permanents and deals 7 damage to the chosen target', () => {
      const game = endStep(12)
      drain(game, [{ value: 'yes' }, { value: 'giant' }])
      expect(find(game, 'uprising')).toBeUndefined()
      expect(find(game, 'giant')).toBeUndefined()
    })
    it('keeps the enchantment when you decline', () => {
      const game = endStep(12)
      drain(game, [{ value: 'no' }])
      expect(find(game, 'uprising')).toBeTruthy()
      expect(find(game, 'giant')).toBeTruthy()
    })
  })

  describe('C45A Gift of Compleation', () => {
    it('incubates 3 when it enters and surveils 1 only when a Phyrexian you control dies', () => {
      const game = table()
      expect(game.cast(1, 'Gift of Compleation', 'gift').ok).toBe(true)
      game.resolve()
      drain(game)
      const [incubator] = named(game, 1, 'Incubator')
      expect(incubator).toBeTruthy()
      expect(incubator.plusOneCounters).toBe(3)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Phyrexian Rager', 'negator')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      expect(game.state.pendingInspectionSeatId ?? null).toBeNull()
      expect(game.cast(1, 'Lightning Bolt', 'bolt2', { targetCardId: 'negator' }).ok).toBe(true)
      game.resolve()
      expect(find(game, 'negator')).toBeUndefined()
      expect(game.state.stack.length + (game.state.pendingInspectionSeatId ? 1 : 0)).toBeGreaterThan(0)
      drain(game, [], [], 'graveyard')
      expect(game.seats[0].graveyardCards.some((card: any) => card.name === 'Island')).toBe(true)
    })
  })
})

describe("c45f-authored-call-to-the-kindred", () => {
  const drain = __imp_drain_3
  // C45F: Call to the Kindred (face form): a look at the top five cards, a creature card sharing a creature type with the enchanted creature, the rest to the bottom.
  let cards: Map<string, any>
  const NAMES = ['Call to the Kindred', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
  }
  // The top of a library is the last card of `mainDeck`: Hill Giant is fifth from the top, the sixth card (Forest) is below the five.
  const setup = (host: string) => {
    const game = table()
    game.put(1, host, 'host')
    const aura = game.put(1, 'Call to the Kindred', 'aura')
    aura.attachedToCardId = 'host'
    library(game, ['Forest', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Island', 'Island'])
    nextStep(game, 'untap', 1)
    return game
  }

  describe('C45F Call to the Kindred', () => {
    it('casts for its mana cost onto a creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      const before = structuredClone(game.seats[0].manaCounters)
      const result = game.cast(1, 'Call to the Kindred', 'card', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      expect(before.blue - game.seats[0].manaCounters.blue).toBe(1)
      expect(before.colorless - game.seats[0].manaCounters.colorless).toBe(3)
    })
    it('puts a creature card that shares a creature type with the enchanted creature from the top five onto the battlefield and the rest on the bottom', () => {
      const game = setup('Hill Giant')
      drain(game, [{ value: 'yes' }, { cardIds: ['lib-1'] }])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'lib-1')).toBe(true)
      // The Forest below the five cards is now on top of the other cards, the four others went to the bottom.
      expect(game.seats[0].mainDeck).toHaveLength(5)
      expect(game.seats[0].mainDeck.at(-1).name).toBe('Forest')
      expect(game.seats[0].mainDeck.slice(0, 4).map((card: any) => card.id).sort()).toEqual(['lib-2', 'lib-3', 'lib-4', 'lib-5'])
    })
    it('only offers creature cards that share a type (a Bear is not a Giant) and lets you choose none', () => {
      const game = setup('Hill Giant')
      game.resolve()
      const choices = [game.state.pendingKeywordChoice]
      while (choices[0] && choices[0].decision.type !== 'chooseObjects') { game.answer(1, { value: 'yes' }); choices[0] = game.state.pendingKeywordChoice }
      expect(choices[0].decision.options.map((option: any) => option.id)).toEqual(['lib-1'])
      drain(game, [{ cardIds: [] }])
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'lib-1')).toBe(false)
      expect(game.seats[0].mainDeck).toHaveLength(6)
    })
    it('does nothing when you decline to look, and not at an opponent upkeep', () => {
      const game = setup('Hill Giant')
      drain(game, [{ value: 'no' }])
      expect(game.seats[0].mainDeck).toHaveLength(6)
      expect(find(game, 'lib-1')).toBeUndefined()
      const theirs = table()
      theirs.put(1, 'Hill Giant', 'host')
      theirs.put(1, 'Call to the Kindred', 'aura').attachedToCardId = 'host'
      nextStep(theirs, 'untap', 2)
      expect(theirs.state.stack).toHaveLength(0)
    })
  })
})

describe("c46b-authored-creatures-enter-die", () => {
  const table = makeTable
  const attack = __imp_attack_4
  const drain = __imp_drain_5
  // C46B: authored creatures that trigger when something enters, dies, leaves or attacks, played through the rules engine.
  const NAMES = ['Biblioplex Kraken', 'Keruga, the Macrosage', 'Millicent, Restless Revenant', 'Hoarding Dragon', 'Suki, Courageous Rescuer',
    'Mesmeric Fiend', 'Tidehollow Sculler', 'Crypt Champion', 'Whirlpool Warrior', 'Saradoc, Master of Buckland', 'Body Snatcher',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves', 'Island', 'Forest', 'Mountain', 'Sol Ring', 'Lightning Bolt', 'Spectral Sailor']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const base = (name: string) => Number(cards.get(name).power)
  const hand = (game: any, seat = 0) => game.seats[seat].handCards.map((card: any) => card.id).sort()

  describe('C46B enter, leave, die and attack triggers', () => {
    it('Biblioplex Kraken scries 3 when it enters, and on attacking may return another creature to hand to become unblockable', () => {
      const game = table(cards)
      castAndResolve(game, 'Biblioplex Kraken', 'kraken')
      for (let guard = 0; guard < 6 && !game.seats[0].pendingInspection; guard += 1) game.resolve()
      expect(game.seats[0].pendingInspection).toBe('scry')
      const bounce = table(cards)
      const kraken = bounce.put(1, 'Biblioplex Kraken', 'kraken'); bounce.put(1, 'Grizzly Bears', 'bears')
      attack(bounce, 'kraken'); drain(bounce, ['bears'])
      expect(bounce.ids(bounce.seats[0].handCards)).toEqual(['bears'])
      expect(bounce.view(kraken).keywords ?? []).toContain("Can't be blocked")
      // Declining returns nothing and gives no evasion.
      const decline = table(cards)
      const plain = decline.put(1, 'Biblioplex Kraken', 'kraken'); decline.put(1, 'Grizzly Bears', 'bears')
      attack(decline, 'kraken'); drain(decline, [''])
      expect(decline.seats[0].handCards.length).toBe(0)
      expect(decline.onBattlefield(1, 'bears')).toBeTruthy()
      expect(decline.view(plain).keywords ?? []).not.toContain("Can't be blocked")
      // An opponent's creature is not a choice.
      const none = table(cards)
      none.put(1, 'Biblioplex Kraken', 'kraken'); none.put(2, 'Hill Giant', 'giant')
      attack(none, 'kraken'); drain(none)
      expect(none.onBattlefield(2, 'giant')).toBeTruthy()
    })

    it('Keruga draws a card for each other permanent you control with mana value 3 or greater', () => {
      const game = table(cards)
      for (const [name, id] of [['Serra Angel', 'angel'], ['Hill Giant', 'giant'], ['Grizzly Bears', 'bears'], ['Sol Ring', 'ring'], ['Island', 'island']] as const) game.put(1, name, id)
      game.put(2, 'Serra Angel', 'theirs')
      castAndResolve(game, 'Keruga, the Macrosage', 'keruga', { hybridManaPayments: ['green', 'blue'] }); drain(game)
      expect(game.seats[0].handCards.length).toBe(2)
      const bare = table(cards)
      castAndResolve(bare, 'Keruga, the Macrosage', 'keruga', { hybridManaPayments: ['green', 'blue'] }); drain(bare)
      expect(bare.seats[0].handCards.length).toBe(0)
    })

    it('Millicent makes a flying Spirit when it or another nontoken Spirit you control dies or deals combat damage to a player', () => {
      const game = table(cards)
      game.put(1, 'Millicent, Restless Revenant', 'millicent'); game.put(1, 'Spectral Sailor', 'sailor'); game.put(1, 'Grizzly Bears', 'bears')
      kill(game, 'sailor'); drain(game)
      expect(names(game).filter((name: string) => name === 'Spirit').length).toBe(1)
      // A non-Spirit, a token Spirit and an opponent's Spirit don't count.
      kill(game, 'bears'); game.put(2, 'Spectral Sailor', 'theirs'); kill(game, 'theirs'); drain(game)
      expect(names(game).filter((name: string) => name === 'Spirit').length).toBe(1)
      const token = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Spirit'); kill(game, token.id); drain(game)
      expect(names(game).filter((name: string) => name === 'Spirit').length).toBe(0)
      kill(game, 'millicent'); drain(game)
      expect(names(game).filter((name: string) => name === 'Spirit').length).toBe(1)
      // Combat damage to a player by a nontoken Spirit, but not by a Bear.
      const combat = table(cards)
      combat.put(1, 'Millicent, Restless Revenant', 'millicent'); combat.put(1, 'Spectral Sailor', 'sailor'); combat.put(1, 'Grizzly Bears', 'bears')
      attack(combat, 'bears'); dealCombatDamage(combat); drain(combat)
      expect(names(combat).filter((name: string) => name === 'Spirit').length).toBe(0)
      const spirit = table(cards)
      spirit.put(1, 'Millicent, Restless Revenant', 'millicent'); spirit.put(1, 'Spectral Sailor', 'sailor')
      attack(spirit, 'sailor'); dealCombatDamage(spirit); drain(spirit)
      expect(names(spirit).filter((name: string) => name === 'Spirit').length).toBe(1)
    })

    it('Hoarding Dragon exiles a searched artifact and may put it into its owner\'s hand when it dies', () => {
      const game = table(cards)
      game.put(1, 'Sol Ring', 'ring', 'mainDeck'); game.put(1, 'Grizzly Bears', 'bears-deck', 'mainDeck')
      castAndResolve(game, 'Hoarding Dragon', 'dragon'); drain(game, ['yes', 'ring'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['ring'])
      expect(game.ids(game.seats[0].mainDeck)).not.toContain('ring')
      kill(game, 'dragon'); drain(game, ['yes'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['ring'])
      // Declining leaves it in exile.
      const decline = table(cards)
      decline.put(1, 'Sol Ring', 'ring', 'mainDeck')
      castAndResolve(decline, 'Hoarding Dragon', 'dragon'); drain(decline, ['yes', 'ring'])
      kill(decline, 'dragon'); drain(decline, ['no'])
      // Declining the search leaves the library alone.
      const skip = table(cards)
      skip.put(1, 'Sol Ring', 'ring', 'mainDeck')
      castAndResolve(skip, 'Hoarding Dragon', 'dragon'); drain(skip, ['no'])
      expect(skip.seats[0].exileCards.length).toBe(0)
      expect(skip.ids(skip.seats[0].mainDeck)).toContain('ring')
      expect(decline.ids(decline.seats[0].exileCards)).toEqual(['ring'])
      expect(decline.seats[0].handCards.length).toBe(0)
    })

    it('Suki gives other creatures +1/+0 and makes one Ally the first time another permanent you control leaves during your turn', () => {
      const game = table(cards)
      const suki = game.put(1, 'Suki, Courageous Rescuer', 'suki'); const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Llanowar Elves', 'elves')
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 1)
      expect(game.view(suki).power).toBe(base('Suki, Courageous Rescuer'))
      kill(game, 'bears'); drain(game)
      expect(names(game).filter((name: string) => name === 'Ally').length).toBe(1)
      kill(game, 'giant'); drain(game)
      expect(names(game).filter((name: string) => name === 'Ally').length).toBe(1)
      // During an opponent's turn, and for the Suki herself, nothing happens.
      const theirs = table(cards)
      theirs.put(1, 'Suki, Courageous Rescuer', 'suki'); theirs.put(1, 'Grizzly Bears', 'bears')
      theirs.state.activeSeatId = 2
      kill(theirs, 'bears'); drain(theirs)
      expect(names(theirs)).not.toContain('Ally')
      const self = table(cards)
      self.put(1, 'Suki, Courageous Rescuer', 'suki'); kill(self, 'suki'); drain(self)
      expect(names(self)).not.toContain('Ally')
    })

    for (const name of ['Mesmeric Fiend', 'Tidehollow Sculler']) {
      it(`${name} exiles a nonland card from an opponent's hand and returns it when it leaves the battlefield`, () => {
        const game = table(cards)
        for (const [card, id] of [['Lightning Bolt', 'bolt'], ['Island', 'island'], ['Hill Giant', 'giant']] as const) game.put(2, card, id, 'handCards')
        castAndResolve(game, name, 'sculler'); drain(game, ['2', 'bolt'])
        expect(game.ids(game.seats[1].exileCards)).toEqual(['bolt'])
        expect(hand(game, 1)).toEqual(['giant', 'island'])
        kill(game, 'sculler'); drain(game)
        expect(hand(game, 1)).toEqual(['bolt', 'giant', 'island'])
        expect(game.seats[1].exileCards.length).toBe(0)
        // A hand with only lands has nothing to exile.
        const lands = table(cards)
        lands.put(2, 'Island', 'island', 'handCards')
        castAndResolve(lands, name, 'sculler'); drain(lands, ['2'])
        expect(lands.seats[1].exileCards.length).toBe(0)
        expect(hand(lands, 1)).toEqual(['island'])
      })
    }

    it('Crypt Champion makes each player put a creature card with mana value 3 or less onto the battlefield, and is sacrificed unless {R} was spent', () => {
      const game = table(cards)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 1, green: 0, colorless: 2 }
      for (const [seat, name, id] of [[1, 'Grizzly Bears', 'bears'], [1, 'Serra Angel', 'angel'], [2, 'Hill Giant', 'giant'], [2, 'Llanowar Elves', 'elves']] as const) game.put(seat, name, id, 'graveyardCards')
      castAndResolve(game, 'Crypt Champion', 'champion'); drain(game)
      expect(game.onBattlefield(1, 'champion')).toBeTruthy()
      expect(game.onBattlefield(1, 'bears')).toBeTruthy(); expect(game.onBattlefield(2, 'elves')).toBeTruthy()
      expect(game.onBattlefield(1, 'angel')).toBeUndefined(); expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      const plain = table(cards)
      plain.seats[0].manaCounters = { white: 0, blue: 0, black: 4, red: 0, green: 0, colorless: 0 }
      plain.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      castAndResolve(plain, 'Crypt Champion', 'champion'); drain(plain)
      expect(plain.onBattlefield(1, 'champion')).toBeUndefined()
      expect(plain.onBattlefield(1, 'bears')).toBeTruthy()
    })

    it('Whirlpool Warrior shuffles your hand into your library and draws that many; sacrificing it does so for each player', () => {
      const game = table(cards)
      for (const id of ['a', 'b', 'c']) game.put(1, 'Grizzly Bears', id, 'handCards')
      castAndResolve(game, 'Whirlpool Warrior', 'warrior'); drain(game)
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.seats[0].mainDeck.length).toBe(4)
      for (const id of ['x', 'y']) game.put(2, 'Hill Giant', id, 'handCards')
      const wheel = game.activate('warrior', { index: 0 })
      expect(wheel.ok, wheel.error).toBe(true); drain(game)
      expect(game.onBattlefield(1, 'warrior')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(3); expect(game.seats[1].handCards.length).toBe(2)
      expect(game.seats[1].mainDeck.length).toBe(4)
      // Without {R} it can't be activated.
      const dry = table(cards)
      dry.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 0, green: 9, colorless: 9 }
      dry.put(1, 'Whirlpool Warrior', 'warrior')
      expect(dry.activate('warrior', { index: 0 }).ok).toBe(false)
      expect(dry.onBattlefield(1, 'warrior')).toBeTruthy()
    })

    it('Saradoc makes a Halfling for it and for other nontoken creatures with power 2 or less, and taps two other Halflings for +2/+0 and lifelink', () => {
      const game = table(cards)
      castAndResolve(game, 'Saradoc, Master of Buckland', 'saradoc'); drain(game)
      const halflings = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Halfling')
      expect(base('Saradoc, Master of Buckland')).toBeLessThanOrEqual(2)
      expect(halflings().length).toBe(1)
      castAndResolve(game, 'Grizzly Bears', 'bears'); drain(game)
      expect(halflings().length).toBe(2)
      castAndResolve(game, 'Hill Giant', 'giant'); drain(game)
      expect(halflings().length).toBe(2)
      game.put(2, 'Grizzly Bears', 'theirs'); game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      const saradoc = game.onBattlefield(1, 'saradoc')
      const pump = game.activate('saradoc', { index: 0, costPayments: [{ cardIds: halflings().map((card: any) => card.id) }] })
      expect(pump.ok, pump.error).toBe(true); drain(game)
      expect(game.view(saradoc).power).toBe(base('Saradoc, Master of Buckland') + 2)
      expect(game.view(saradoc).keywords ?? []).toContain('Lifelink')
      expect(halflings().every((card: any) => card.rotation === 90)).toBe(true)
      // One Halfling is not enough.
      const lone = table(cards)
      lone.put(1, 'Saradoc, Master of Buckland', 'saradoc')
      const only = lone.put(1, 'Grizzly Bears', 'halfling'); only.name = 'Halfling'; only.type_line = 'Token Creature — Halfling'
      expect(lone.activate('saradoc', { index: 0, costPayments: [{ cardIds: ['halfling'] }] }).ok).toBe(false)
    })

    it('Body Snatcher is exiled unless you discard a creature card, and when it dies exiles itself and reanimates a creature card', () => {
      const game = table(cards)
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      castAndResolve(game, 'Body Snatcher', 'snatcher'); drain(game, ['giant'])
      expect(game.onBattlefield(1, 'snatcher')).toBeTruthy()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['giant'])
      kill(game, 'snatcher'); drain(game, ['giant'])
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.ids(game.seats[0].exileCards)).toEqual(['snatcher'])
      expect(game.seats[0].graveyardCards.length).toBe(0)
      // Without a creature card to discard (or declining) it is exiled.
      const none = table(cards)
      none.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      castAndResolve(none, 'Body Snatcher', 'snatcher'); drain(none)
      expect(none.onBattlefield(1, 'snatcher')).toBeUndefined()
      expect(none.ids(none.seats[0].exileCards)).toEqual(['snatcher'])
      expect(none.ids(none.seats[0].handCards)).toEqual(['bolt'])
      const decline = table(cards)
      decline.put(1, 'Hill Giant', 'giant', 'handCards')
      castAndResolve(decline, 'Body Snatcher', 'snatcher'); drain(decline, [''])
      expect(decline.onBattlefield(1, 'snatcher')).toBeUndefined()
      expect(decline.ids(decline.seats[0].handCards)).toEqual(['giant'])
    })
  })
})

describe("c46c-authored-creatures-enter-die", () => {
  const table = makeTable
  const advance = __imp_advance_6
  const drain = __imp_drain_5
  // C46C: authored creatures that trigger when something enters, dies or leaves, played through the rules engine.
  const NAMES = ['Wilhelt, the Rotcleaver', "Drizzt Do'Urden", 'Hypnox', 'Frodo, Determined Hero', 'Walking Corpse', 'Grizzly Bears', 'Hill Giant',
    'Craw Wurm', 'Llanowar Elves', 'Island', 'Lightning Greaves', 'Bonesplitter', 'Lightning Bolt']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const base = (name: string) => Number(cards.get(name).power)
  const grab = (game: any, name: string) => game.seats[0].battlefieldCards.filter((card: any) => card.name === name)
  const hurt = (game: any, targetCardId: string, amount: number) => {
    const events: any[] = []
    dealDamageForRules(game.seats, game.state, { sourceCardId: 'src', controllerSeatId: 2 }, { sourceCardId: 'src', targetCardId }, events, () => amount)
    game.trigger(events)
  }

  describe('C46C enter and die triggers', () => {
    it("Wilhelt makes a decayed Zombie when another Zombie you control without decayed dies, and may sacrifice a Zombie at your end step to draw", () => {
      const game = table(cards)
      game.put(1, 'Wilhelt, the Rotcleaver', 'wilhelt'); game.put(1, 'Walking Corpse', 'corpse'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Walking Corpse', 'theirs')
      kill(game, 'corpse'); drain(game)
      const tokens = grab(game, 'Zombie')
      expect(tokens.length).toBe(1)
      expect(game.view(tokens[0]).keywords ?? []).toContain('Decayed')
      // The decayed token dying, a non-Zombie dying and an opponent's Zombie dying make nothing.
      kill(game, tokens[0].id); kill(game, 'bears'); kill(game, 'theirs'); drain(game)
      expect(grab(game, 'Zombie').length).toBe(0)
      // Wilhelt dying himself makes nothing: "another".
      kill(game, 'wilhelt'); drain(game)
      expect(grab(game, 'Zombie').length).toBe(0)
      // End step: sacrifice a Zombie to draw, or decline.
      const end = table(cards)
      end.put(1, 'Wilhelt, the Rotcleaver', 'wilhelt'); end.put(1, 'Walking Corpse', 'corpse')
      advance(end, 'postcombatMain'); drain(end, ['corpse'])
      expect(end.onBattlefield(1, 'corpse')).toBeUndefined()
      expect(end.seats[0].handCards.length).toBe(1)
      const decline = table(cards)
      decline.put(1, 'Wilhelt, the Rotcleaver', 'wilhelt'); decline.put(1, 'Walking Corpse', 'corpse')
      advance(decline, 'postcombatMain'); drain(decline, [''])
      expect(decline.onBattlefield(1, 'corpse')).toBeTruthy()
      expect(decline.seats[0].handCards.length).toBe(0)
      // Only at your own end step.
      const theirs = table(cards)
      theirs.put(1, 'Wilhelt, the Rotcleaver', 'wilhelt'); theirs.put(1, 'Walking Corpse', 'corpse')
      advance(theirs, 'postcombatMain', 2)
      expect(theirs.state.stack.length).toBe(0)
    })

    it("Drizzt makes Guenhwyvar and grows by the difference when a creature with greater power dies", () => {
      const game = table(cards)
      castAndResolve(game, "Drizzt Do'Urden", 'drizzt'); drain(game)
      const cat = grab(game, 'Guenhwyvar')[0]
      expect(cat).toBeTruthy()
      expect(game.view(cat).power).toBe(4); expect(game.view(cat).toughness).toBe(1)
      expect(game.view(cat).keywords ?? []).toContain('Trample')
      expect(game.view(cat).type_line ?? cat.type_line).toMatch(/Legendary/)
      const drizzt = game.onBattlefield(1, 'drizzt'); const start = base("Drizzt Do'Urden")
      game.put(2, 'Craw Wurm', 'wurm'); game.put(2, 'Hill Giant', 'giant')
      kill(game, 'wurm'); drain(game)
      expect(game.view(drizzt).power).toBe(start + (base('Craw Wurm') - start))
      // Power that is not greater (the Giant, then the Wurm's power matched) adds nothing.
      kill(game, 'giant'); drain(game)
      expect(game.view(drizzt).power).toBe(base('Craw Wurm'))
      game.put(1, 'Grizzly Bears', 'bears'); kill(game, 'bears'); drain(game)
      expect(game.view(drizzt).power).toBe(base('Craw Wurm'))
    })

    it("Hypnox exiles an opponent's whole hand when cast from your hand, and returns it when it leaves the battlefield", () => {
      const game = table(cards)
      for (const [name, id] of [['Lightning Bolt', 'bolt'], ['Island', 'island'], ['Hill Giant', 'giant']] as const) game.put(2, name, id, 'handCards')
      castAndResolve(game, 'Hypnox', 'hypnox'); drain(game, ['2'])
      expect(game.seats[1].handCards.length).toBe(0)
      expect(game.ids(game.seats[1].exileCards).sort()).toEqual(['bolt', 'giant', 'island'])
      kill(game, 'hypnox'); drain(game)
      expect(game.ids(game.seats[1].handCards).sort()).toEqual(['bolt', 'giant', 'island'])
      expect(game.seats[1].exileCards.length).toBe(0)
      // Put onto the battlefield without being cast, it exiles nothing.
      const put = table(cards)
      put.put(2, 'Island', 'island', 'handCards'); put.put(1, 'Hypnox', 'hypnox')
      put.trigger([{ type: 'permanent-entered', cardId: 'hypnox', seatId: 1 }])
      expect(put.state.stack.length).toBe(0)
      expect(put.seats[1].handCards.length).toBe(1)
    })

    it('Frodo may attach an Equipment with mana value 2 or 3 when it enters, and takes no damage during your turn', () => {
      const game = table(cards)
      game.put(1, 'Lightning Greaves', 'greaves'); game.put(1, 'Bonesplitter', 'splitter')
      castAndResolve(game, 'Frodo, Determined Hero', 'frodo')
      const asked = game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value ?? option.id) ?? []
      // Only the Equipment with mana value 2 or 3 can be chosen.
      expect(asked).toEqual(['greaves'])
      drain(game, ['greaves', 'yes'])
      const frodo = game.onBattlefield(1, 'frodo')
      expect(game.view(frodo).keywords ?? []).toContain('Shroud')
      // Declining leaves the Equipment alone.
      const decline = table(cards)
      decline.put(1, 'Lightning Greaves', 'greaves')
      castAndResolve(decline, 'Frodo, Determined Hero', 'frodo'); drain(decline, ['greaves', 'no'])
      expect(decline.view(decline.onBattlefield(1, 'frodo')).keywords ?? []).not.toContain('Shroud')
      // Damage is prevented during your turn only.
      const turn = table(cards)
      const mine = turn.put(1, 'Frodo, Determined Hero', 'frodo')
      turn.view(mine)
      hurt(turn, 'frodo', 1)
      expect(mine.damageMarked ?? 0).toBe(0)
      turn.state.activeSeatId = 2
      hurt(turn, 'frodo', 1)
      expect(turn.onBattlefield(1, 'frodo')?.damageMarked ?? 0).toBe(1)
    })
  })
})

describe("c46d-authored-creatures-enter-die", () => {
  const table = makeTable
  const attack = __imp_attack_4
  const drain = __imp_drain_5
  // C46D: authored creatures that trigger when something enters, dies or leaves, played through the rules engine.
  const NAMES = ['Bartz and Boko', 'Dreadhound', 'Cathedral Membrane', 'Storm Crow', 'Aven Fisher', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Island', 'Forest', 'Cloud, Ex-SOLDIER', 'Lightning Greaves', 'Bonesplitter']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  describe('C46D enter and die triggers', () => {
    it("Bartz and Boko has each other Bird you control deal its power to a creature an opponent controls, and affinity for Birds", () => {
      const game = table(cards)
      game.put(1, 'Storm Crow', 'crow'); game.put(1, 'Aven Fisher', 'fisher'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Storm Crow', 'theirs')
      castAndResolve(game, 'Bartz and Boko', 'bartz'); drain(game, ['giant'])
      // 1 + 2 damage from the two other Birds kills the 3/3; the opponent's Bird and Bartz himself deal nothing.
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(2, 'theirs')).toBeTruthy()
      expect(game.onBattlefield(1, 'crow')).toBeTruthy()
      // With no other Bird nothing is dealt.
      const alone = table(cards)
      alone.put(2, 'Hill Giant', 'giant')
      castAndResolve(alone, 'Bartz and Boko', 'bartz'); drain(alone)
      expect((alone.onBattlefield(2, 'giant')?.damageMarked ?? 0)).toBe(0)
      // Affinity: two Birds make it cost {1}{G}{G}.
      const cheap = table(cards)
      cheap.put(1, 'Storm Crow', 'crow'); cheap.put(1, 'Aven Fisher', 'fisher'); cheap.put(2, 'Hill Giant', 'giant')
      cheap.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 1 }
      expect(cheap.cast(1, 'Bartz and Boko', 'bartz').ok).toBe(true)
      const full = table(cards)
      full.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 1 }
      expect(full.cast(1, 'Bartz and Boko', 'bartz').ok).toBe(false)
    })

    it('Dreadhound mills three, and each opponent loses 1 life whenever a creature dies or a creature card is milled', () => {
      const game = table(cards)
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Island', 'm4'], ['Island', 'm3'], ['Hill Giant', 'm2'], ['Grizzly Bears', 'm1']] as const) game.put(1, name, id, 'mainDeck')
      castAndResolve(game, 'Dreadhound', 'hound'); drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['m1', 'm2', 'm3'])
      // The two milled creature cards drain twice; the Island does not.
      expect(game.seats[1].lifeTotal).toBe(18)
      game.put(2, 'Craw Wurm', 'wurm'); kill(game, 'wurm'); drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      game.put(1, 'Grizzly Bears', 'bears'); kill(game, 'bears'); drain(game)
      expect(game.seats[1].lifeTotal).toBe(16)
      // Without a creature in the milled cards nothing is lost.
      const lands = table(cards)
      castAndResolve(lands, 'Dreadhound', 'hound'); drain(lands)
      expect(lands.seats[0].graveyardCards.length).toBe(3)
      expect(lands.seats[1].lifeTotal).toBe(20)
    })

    it('Cathedral Membrane deals 6 damage to each creature it blocked when it dies during combat, and nothing outside combat', () => {
      const game = table(cards)
      game.put(1, 'Craw Wurm', 'wurm'); game.put(2, 'Cathedral Membrane', 'membrane'); game.put(1, 'Grizzly Bears', 'bystander')
      attack(game, 'wurm')
      block(game, 'membrane', 'wurm')
      kill(game, 'membrane'); drain(game)
      // Craw Wurm (6/4) takes 6 damage and dies; the bystander is untouched.
      expect(game.onBattlefield(1, 'wurm')).toBeUndefined()
      expect(game.onBattlefield(1, 'bystander')).toBeTruthy()
      const main = table(cards)
      main.put(1, 'Craw Wurm', 'wurm'); main.put(2, 'Cathedral Membrane', 'membrane')
      kill(main, 'membrane'); drain(main)
      expect(main.onBattlefield(1, 'wurm')).toBeTruthy()
      expect(main.onBattlefield(1, 'wurm').damageMarked ?? 0).toBe(0)
    })
    it('Cloud may attach an Equipment when it enters, draws for each equipped attacking creature, and makes two Treasures at power 7 or more', () => {
      const game = table(cards)
      game.put(1, 'Lightning Greaves', 'greaves')
      castAndResolve(game, 'Cloud, Ex-SOLDIER', 'cloud'); drain(game, ['greaves'])
      const cloud = game.onBattlefield(1, 'cloud')
      expect(game.view(cloud).keywords ?? []).toContain('Shroud')
      attack(game, 'cloud'); drain(game)
      // One equipped attacking creature: one card; power below 7: no Treasure.
      expect(game.seats[0].handCards.length).toBe(1)
      expect(names(game)).not.toContain('Treasure')
      // At power 7 or more two Treasures are made, and an unequipped Cloud draws nothing.
      const big = table(cards)
      const strong = big.put(1, 'Cloud, Ex-SOLDIER', 'cloud'); strong.plusOneCounters = 7
      attack(big, 'cloud'); drain(big)
      expect(big.seats[0].handCards.length).toBe(0)
      expect(names(big).filter((name: string) => name === 'Treasure').length).toBe(2)
      // Without an Equipment to attach, nothing happens on entering.
      const bare = table(cards)
      castAndResolve(bare, 'Cloud, Ex-SOLDIER', 'cloud'); drain(bare)
      expect(bare.view(bare.onBattlefield(1, 'cloud')).keywords ?? []).not.toContain('Shroud')
    })
  })
})
