// Consolidated test suite (15 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects, getCardSpellDefinition } from '../server/card-rules.mjs'
import { declareAttacker, passPriority } from '../server/combat-rules.mjs'
import { activateLandAbility, castSpell, cycleCard } from '../server/rules-engine.mjs'
import { advance } from './support/combat-table'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { clientCastOptions, clientCastTargets, findCastCard } from '../server/rules-casting/client-cast.mjs'
import { addTargetGroup } from '../src/features/target-group-prompt'
import { chooseTargetGroup } from './support/target-group-sync'

describe("b30t-mathemagics", () => {
  // B30T: Mathemagics (B30's powerOfTwo quantity).
  const NAMES = ['Mathemagics', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const library = (game: any, seatId: number, count: number) => {
    game.seats[seatId - 1].mainDeck = []
    for (let index = 0; index < count; index += 1) game.put(seatId, 'Island', `d${seatId}-${index}`, 'mainDeck')
  }

  describe('B30T Mathemagics', () => {
    it('{X}{X}{U}{U} with X = 3 (eight mana): target player draws 2³ = 8 cards', () => {
      const game: any = familyTable(cards)
      library(game, 2, 10)
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 5 }
      expect(game.castRaw(1, 'Mathemagics', 'short', { targetSeatId: 2 }, { xValue: 3 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 6 }
      const cast = game.castRaw(1, 'Mathemagics', 'math', { targetSeatId: 2 }, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.seats[1].handCards).toHaveLength(8)
      expect(game.seats[1].mainDeck).toHaveLength(2)
    })
    it('X = 0: 2⁰ = 1 card; X = 1: two', () => {
      const zero: any = familyTable(cards)
      library(zero, 1, 5)
      zero.run('Mathemagics', { targetSeatId: 1 }, { xValue: 0 })
      expect(zero.seats[0].handCards.filter((card: any) => card.id.startsWith('d1'))).toHaveLength(1)
      const one: any = familyTable(cards)
      library(one, 1, 5)
      one.run('Mathemagics', { targetSeatId: 1 }, { xValue: 1 })
      expect(one.seats[0].handCards.filter((card: any) => card.id.startsWith('d1'))).toHaveLength(2)
    })
  })
})

describe("b31a-open-sweep", () => {
  // B31A (round 47): Bartel Runeaxe, Magus of the Balance, Keldon Megaliths, Veteran Soldier, Popular Entertainer.
  const NAMES = ['Bartel Runeaxe', 'Magus of the Balance', 'Keldon Megaliths', 'Veteran Soldier', 'Popular Entertainer',
    'Pacifism', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Plains', 'Swamp', 'Mountain', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const applyTurn = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) {
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, result.turnState)
    }
  }
  const rawActivate = (game: any, cardId: string, options: any = {}) => (activateLandAbility as any)(game.seats, game.state, 1, cardId, options.index ?? 0,
    options.targetCardId, undefined, options.targetSeatId)
  const addSeat3 = (game: any, life = 20) => {
    game.seats.push({ id: 3, resumeToken: 'seat-3', lifeTotal: life, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [], manaCounters: { ...none }, commanderDamage: {} })
  }
  // Seat 1 declares `ids` attacking `defender`, every seat passes, the triggers resolve.
  const attackWith = (game: any, defender: number, ...ids: string[]) => {
    advance(game, 'beginningOfCombat', 1)
    game.state.attackers = []
    game.state.blockers = []
    for (const id of ids) applyTurn(game, declareAttacker(game.seats, game.state, 1, id, defender))
    for (const seat of game.seats) applyTurn(game, passPriority(game.seats, game.state, seat.id, getBattlefieldTriggeredAbilities))
  }

  describe('B31A Bartel Runeaxe', () => {
    it('has vigilance; can\'t be the target of Aura spells; other spells may target it', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Bartel Runeaxe', 'bartel')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('bartel')).keywords ?? game.find('bartel').keywords).toContain('Vigilance')
      expect(game.cast('Pacifism', { targetCardId: 'bartel' }).ok).toBe(false)
      expect(game.cast('Pacifism', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.cast('Lightning Bolt', { targetCardId: 'bartel' }).ok).toBe(true)
    })
  })

  describe('B31A Magus of the Balance', () => {
    it('{4}{W}, {T}, sacrifice: lands, then cards in hand, then creatures down to the fewest; the cost is paid', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Magus of the Balance', 'magus')
      for (const id of ['l1', 'l2', 'l3']) game.put(1, 'Plains', id)
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Hill Giant', 'b2')
      game.put(2, 'Forest', 'f1')
      game.put(2, 'Grizzly Bears', 'their-bears')
      for (const id of ['h1', 'h2', 'h3']) game.put(1, 'Island', id, 'handCards')
      game.put(2, 'Island', 'their-hand', 'handCards')
      // Not without {4}{W}; then paid exactly.
      game.seats[0].manaCounters = { ...none, white: 1, colorless: 3 }
      expect(rawActivate(game, 'magus').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, white: 1, colorless: 4 }
      const result: any = rawActivate(game, 'magus')
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toContain('magus')
      // Seat 1 keeps l2 (one land), keeps b2 (one creature); the hand goes down to one card.
      game.resolve()
      game.answer(1, { values: ['l2'], cardIds: ['l2'] })
      game.drain(['h1', 'h2', ['b2']])
      expect(game.zone(1, 'battlefieldCards').sort()).toEqual(['b2', 'l2'])
      expect(game.zone(1, 'handCards')).toEqual(['h3'])
      expect(game.zone(2, 'battlefieldCards').sort()).toEqual(['f1', 'their-bears'])
      expect(game.zone(2, 'handCards')).toEqual(['their-hand'])
    })
    it('can\'t be activated while tapped', () => {
      const game: any = familyTable(cards)
      const tapped = game.put(1, 'Magus of the Balance', 'tapped-magus')
      tapped.rotation = 90
      expect(game.activate('tapped-magus').ok).toBe(false)
    })
  })

  describe('B31A Keldon Megaliths', () => {
    it('enters tapped, taps for {R}; hellbent {1}{R}, {T}: 1 damage to any target only with no cards in hand', () => {
      const game: any = familyTable(cards)
      const land = game.put(1, 'Keldon Megaliths', 'megaliths')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'card-in-hand', 'handCards')
      expect(game.activate('megaliths', { targetCardId: 'bears' }).ok).toBe(false)
      game.seats[0].handCards = []
      land.rotation = 0
      game.seats[0].manaCounters = { ...none, red: 1 }
      expect(rawActivate(game, 'megaliths', { targetSeatId: 2 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 1 }
      const result: any = rawActivate(game, 'megaliths', { targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.zone(1, 'graveyardCards')).toEqual([])
      expect(game.find('megaliths').rotation).toBe(90)
    })
  })

  describe('B31A Veteran Soldier', () => {
    const setup = (seat3Life = 20) => {
      const game: any = familyTable(cards)
      addSeat3(game, seat3Life)
      const commander = game.put(1, 'Grizzly Bears', 'commander')
      game.seats[0].commanderCard = { id: commander.id }
      game.put(1, 'Hill Giant', 'other')
      game.put(1, 'Veteran Soldier', 'veteran')
      return game
    }
    const soldiers = (game: any) => game.tokens(1, 'Soldier')
    it('your commander attacking the player with the most life: a tapped Soldier attacking each opponent (two opponents)', () => {
      const game = setup()
      attackWith(game, 2, 'commander')
      game.drain()
      const made = soldiers(game)
      expect(made).toHaveLength(2)
      expect(made.every((token: any) => token.rotation === 90)).toBe(true)
      const attacked = made.map((token: any) => game.state.attackers.find((entry: any) => entry.cardId === token.id)?.targetSeatId
        ?? game.state.attackers.find((entry: any) => entry.cardId === token.id)?.defenderSeatId).sort()
      expect(attacked).toEqual([2, 3])
    })
    it('not when another opponent has more life, nor for a creature that is not your commander', () => {
      const rich = setup(30)
      attackWith(rich, 2, 'commander')
      rich.drain()
      expect(soldiers(rich)).toHaveLength(0)
      const plain = setup()
      attackWith(plain, 2, 'other')
      plain.drain()
      expect(soldiers(plain)).toHaveLength(0)
    })
  })

  describe('B31A Popular Entertainer', () => {
    it('your commander dealing combat damage: goad target creature the damaged player controls; costs {1}{R}', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 1 }
      const cast: any = game.castRaw(1, 'Popular Entertainer', 'entertainer')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      const commander = game.put(1, 'Grizzly Bears', 'commander')
      game.seats[0].commanderCard = { id: commander.id }
      game.put(2, 'Hill Giant', 'their-giant')
      game.put(1, 'Serra Angel', 'mine')
      attackWith(game, 2, 'commander')
      game.runTo('combatDamage')
      game.dealCombatDamage()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      // Only their creature is a legal target (not my own).
      expect(game.state.stack.length + (game.state.pendingKeywordChoice ? 1 : 0)).toBeGreaterThan(0)
      game.drain(['their-giant'])
      const giant = game.find('their-giant')
      expect(JSON.stringify(game.state.combatRequirements ?? giant.combatRequirements ?? giant)).toMatch(/goad/i)
    })
    it('a creature that is not your commander dealing damage does nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Popular Entertainer', 'entertainer')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'their-giant')
      attackWith(game, 2, 'bears')
      game.runTo('combatDamage')
      game.dealCombatDamage()
      expect(game.state.stack).toHaveLength(0)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
    })
  })
})

describe("b31b-open-sweep", () => {
  // B31B (round 47): Shameless Charlatan, Gourmand's Talent, Jeong Jeong, the Deserter, Progenitor Mimic.
  const NAMES = ['Shameless Charlatan', "Gourmand's Talent", 'Jeong Jeong, the Deserter', 'Progenitor Mimic',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Ornithopter', 'Introduction to Prophecy', 'Divination', 'Island', 'Forest', 'Healing Salve']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const raw = (game: any, cardId: string, options: any = {}) => (activateLandAbility as any)(game.seats, game.state, options.seatId ?? 1, cardId, options.index ?? 0,
    options.targetCardId, undefined, options.targetSeatId)
  const library = (game: any, seatId: number, count: number) => {
    game.seats[seatId - 1].mainDeck = []
    for (let index = 0; index < count; index += 1) game.put(seatId, 'Island', `lib-${seatId}-${index}`, 'mainDeck')
  }

  describe('B31B Shameless Charlatan', () => {
    it('your commander has "{2}{U}: becomes a copy of another target creature"; paid; not itself; a non-commander lacks it', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Shameless Charlatan', 'charlatan')
      const commander = game.put(1, 'Grizzly Bears', 'commander')
      game.seats[0].commanderCard = { id: commander.id }
      game.put(1, 'Grizzly Bears', 'plain')
      game.put(2, 'Serra Angel', 'angel')
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 1 }
      expect(raw(game, 'commander', { targetCardId: 'angel' }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 2 }
      expect(raw(game, 'commander', { targetCardId: 'commander' }).ok).toBe(false)
      expect(raw(game, 'plain', { targetCardId: 'angel' }).ok).toBe(false)
      const result: any = raw(game, 'commander', { targetCardId: 'angel' })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      const copy = game.find('commander')
      expect(copy.name).toBe('Serra Angel')
      // No duration: still a copy on the next turn.
      game.step('cleanup')
      expect(game.find('commander').name).toBe('Serra Angel')
    })
  })

  describe("B31B Gourmand's Talent", () => {
    it('during your turn your artifacts are Foods with "{2}, {T}, sacrifice: gain 3 life"; not during an opponent\'s turn', () => {
      const game: any = familyTable(cards)
      game.put(1, "Gourmand's Talent", 'talent')
      game.put(1, 'Ornithopter', 'ring')
      game.state.activeSeatId = 1
      game.refresh?.()
      expect(game.view(game.find('ring')).type_line ?? game.view(game.find('ring')).typeLine).toMatch(/Food/)
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      const result: any = raw(game, 'ring', { index: 0 })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      const theirTurn: any = familyTable(cards)
      theirTurn.put(1, "Gourmand's Talent", 'talent')
      theirTurn.put(1, 'Ornithopter', 'ring')
      theirTurn.state.activeSeatId = 2
      theirTurn.state.prioritySeatId = 1
      expect(String(theirTurn.view(theirTurn.find('ring')).type_line ?? theirTurn.view(theirTurn.find('ring')).typeLine)).not.toMatch(/Food/)
      theirTurn.seats[0].manaCounters = { ...none, colorless: 2 }
      expect(raw(theirTurn, 'ring', { index: 0 }).ok).toBe(false)
    })
    it('level 2 ({2}{G}): a 3/3 Raccoon the first time you gain life each turn (not the second); level 3 ({3}{G}): counters on each creature', () => {
      const game: any = familyTable(cards)
      game.put(1, "Gourmand's Talent", 'talent')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      // Level 1: no Raccoon.
      game.run('Healing Salve', { targetSeatId: 1 }, { modeIndexes: [0] })
      expect(game.tokens(1, 'Raccoon')).toHaveLength(0)
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 1 }
      expect(raw(game, 'talent', { index: 0 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 2 }
      const level2: any = raw(game, 'talent', { index: 0 })
      expect(level2.ok, level2.error).toBe(true)
      game.drain()
      game.step('cleanup')
      Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1, step: 'precombatMain' })
      game.run('Healing Salve', { targetSeatId: 1 }, { modeIndexes: [0] })
      game.run('Healing Salve', { targetSeatId: 1 }, { modeIndexes: [0] })
      expect(game.tokens(1, 'Raccoon')).toHaveLength(1)
      expect(game.tokens(1, 'Raccoon')[0].power ?? game.view(game.tokens(1, 'Raccoon')[0]).power).toBe(3)
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 3 }
      const level3: any = raw(game, 'talent', { index: 1 })
      expect(level3.ok, level3.error).toBe(true)
      game.drain()
      game.step('cleanup')
      Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1, step: 'precombatMain' })
      game.run('Healing Salve', { targetSeatId: 1 }, { modeIndexes: [0] })
      expect(game.tokens(1, 'Raccoon')).toHaveLength(2)
      const counters = (id: string) => Number(game.find(id).counters?.['+1/+1'] ?? game.find(id).plusOneCounters ?? 0)
      expect([counters('bears'), counters('giant')]).toEqual([1, 1])
    })
  })

  describe('B31B Jeong Jeong, the Deserter', () => {
    it('exhaust {3}: a +1/+1 counter; the next Lesson spell this turn is copied (only the next one); only once', () => {
      const game: any = familyTable(cards)
      library(game, 1, 8)
      game.put(1, 'Jeong Jeong, the Deserter', 'jeong')
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      expect(raw(game, 'jeong').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, colorless: 3 }
      const result: any = raw(game, 'jeong')
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(Number(game.find('jeong').counters?.['+1/+1'] ?? game.find('jeong').plusOneCounters ?? 0)).toBe(1)
      game.seats[0].manaCounters = { ...none, colorless: 3 }
      expect(raw(game, 'jeong').ok).toBe(false)
      // A non-Lesson spell isn't copied and doesn't use it up.
      game.run('Divination')
      expect(game.zone(1, 'handCards')).toHaveLength(2)
      game.run('Introduction to Prophecy')
      expect(game.zone(1, 'handCards')).toHaveLength(4)
      game.run('Introduction to Prophecy')
      expect(game.zone(1, 'handCards')).toHaveLength(5)
    })
    it('the delayed copy ends with the turn', () => {
      const game: any = familyTable(cards)
      library(game, 1, 8)
      game.put(1, 'Jeong Jeong, the Deserter', 'jeong')
      game.act('jeong')
      game.step('cleanup')
      Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1, step: 'precombatMain' })
      game.run('Introduction to Prophecy')
      expect(game.zone(1, 'handCards')).toHaveLength(1)
    })
  })

  describe('B31B Progenitor Mimic', () => {
    it('enters as a copy with "at your upkeep, if this isn\'t a token, create a token copy"; two upkeeps make two tokens (the tokens don\'t copy)', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { ...none, green: 1, blue: 1, colorless: 3 }
      expect(game.castRaw(1, 'Progenitor Mimic', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, green: 1, blue: 1, colorless: 4 }
      const cast: any = game.castRaw(1, 'Progenitor Mimic', 'mimic')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.drain(['giant'])
      expect(game.find('mimic').name).toBe('Hill Giant')
      game.step('untap')
      game.drain()
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(1)
      game.step('cleanup')
      game.step('untap')
      game.drain()
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(2)
      // An opponent's upkeep does nothing.
      game.step('cleanup')
      game.step('untap', 2)
      game.drain()
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(2)
    })
  })
})

describe("b31c-open-sweep", () => {
  // B31C (round 47): War Tax, Velomachus Lorehold, Amber Gristle O'Maul, Emperor of Bones.
  const NAMES = ['War Tax', 'Velomachus Lorehold', "Amber Gristle O'Maul", 'Emperor of Bones',
    'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Time Stretch', 'Island', 'Forest', 'Divination', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const applyTurn = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) {
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, result.turnState)
    }
  }
  const addSeat3 = (game: any) => {
    game.seats.push({ id: 3, resumeToken: 'seat-3', lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [], manaCounters: { ...none }, commanderDamage: {} })
  }
  const startAttacks = (game: any) => {
    advance(game, 'beginningOfCombat', 1)
    game.state.attackers = []
    game.state.blockers = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
  }
  const passAll = (game: any) => { for (const seat of game.seats) applyTurn(game, passPriority(game.seats, game.state, seat.id, getBattlefieldTriggeredAbilities)) }
  const raw = (game: any, cardId: string, options: any = {}) => (activateLandAbility as any)(game.seats, game.state, options.seatId ?? 1, cardId, options.index ?? 0,
    options.targetCardId, options.xValue, options.targetSeatId)

  describe('B31C War Tax', () => {
    it('{X}{U}: this turn each attacking creature costs {X}; two attackers cost twice; it ends with the turn', () => {
      const game: any = familyTable(cards)
      game.put(2, 'War Tax', 'tax')
      game.put(1, 'Grizzly Bears', 'a1')
      game.put(1, 'Hill Giant', 'a2')
      game.state.prioritySeatId = 2
      game.seats[1].manaCounters = { ...none, blue: 1, colorless: 1 }
      expect(raw(game, 'tax', { seatId: 2, xValue: 2 }).ok).toBe(false)
      const activated: any = raw(game, 'tax', { seatId: 2, xValue: 1 })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[1].manaCounters.blue + game.seats[1].manaCounters.colorless).toBe(0)
      game.drain()
      // It applies to the active player's creatures although an opponent activated it.
      game.seats[0].manaCounters = { ...none }
      startAttacks(game)
      expect((declareAttacker(game.seats, game.state, 1, 'a1', 2) as any).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      expect((declareAttacker(game.seats, game.state, 1, 'a1', 2) as any).ok).toBe(true)
      expect((declareAttacker(game.seats, game.state, 1, 'a2', 2) as any).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      expect((declareAttacker(game.seats, game.state, 1, 'a2', 2) as any).ok).toBe(true)
      // Next turn: no tax.
      game.step('cleanup')
      game.step('cleanup', 2)
      game.seats[0].manaCounters = { ...none }
      startAttacks(game)
      game.find('a1').rotation = 0
      expect((declareAttacker(game.seats, game.state, 1, 'a1', 2) as any).ok).toBe(true)
    })
  })

  describe('B31C Velomachus Lorehold', () => {
    it('attacks: a free instant or sorcery with mana value up to its power from the top seven; the rest to the bottom', () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = []
      // Top of the library is the end of the list.
      for (const [index, name] of ['Island', 'Island', 'Forest', 'Grizzly Bears', 'Time Stretch', 'Divination', 'Lightning Bolt', 'Island'].entries()) {
        game.put(1, name, `lib-${index}`, 'mainDeck')
      }
      game.put(1, 'Velomachus Lorehold', 'velo')
      game.attack('velo')
      game.resolve()
      // Time Stretch (mana value 10) and the creature card are not offered.
      expect(game.offered().filter((id: string) => id !== null && id !== 'decline' && id !== '')).toEqual(expect.arrayContaining(['lib-6', 'lib-5']))
      expect(game.offered()).not.toContain('lib-4')
      expect(game.offered()).not.toContain('lib-3')
      const bolt = game.seats[0].mainDeck.find((entry: any) => entry.id === 'lib-6')
      game.state.prioritySeatId = 1
      // No mana: the cast is free.
      game.seats[0].manaCounters = { ...none }
      const cast: any = (castSpell as any)(game.seats, game.state, 1, 'lib-6', getCardSpellDefinition(bolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'mainDeck')).toHaveLength(7)
      expect(game.zone(1, 'mainDeck').at(-1)).toBe('lib-0')
      expect(game.zone(1, 'mainDeck')).not.toContain('lib-6')
    })
  })

  describe("B31C Amber Gristle O'Maul", () => {
    it('attacks: you may discard your hand; then a card for each player being attacked (two players)', () => {
      const game: any = familyTable(cards)
      addSeat3(game)
      game.seats[0].mainDeck = []
      for (let index = 0; index < 5; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      game.put(1, "Amber Gristle O'Maul", 'amber')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Forest', 'h1', 'handCards')
      game.put(1, 'Forest', 'h2', 'handCards')
      startAttacks(game)
      applyTurn(game, declareAttacker(game.seats, game.state, 1, 'amber', 2))
      applyTurn(game, declareAttacker(game.seats, game.state, 1, 'bears', 3))
      passAll(game)
      game.drain(['yes'])
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['h1', 'h2'])
      expect(game.zone(1, 'handCards')).toHaveLength(2)
    })
    it('declining keeps the hand and draws nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, "Amber Gristle O'Maul", 'amber')
      game.put(1, 'Forest', 'h1', 'handCards')
      game.attack('amber')
      game.drain(['no'])
      expect(game.zone(1, 'handCards')).toEqual(['h1'])
    })
  })

  describe('B31C Emperor of Bones', () => {
    it('exiles a graveyard card at your combat; adapt ({1}{B}) returns it with finality and haste; sacrificed (exiled) at the end step', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Emperor of Bones', 'emperor')
      game.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      advance(game, 'precombatMain', 1)
      game.drain()
      expect(game.zone(2, 'exileCards')).toEqual(['angel'])
      game.seats[0].manaCounters = { ...none, black: 1 }
      expect(raw(game, 'emperor').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 1 }
      const adapted: any = raw(game, 'emperor')
      expect(adapted.ok, adapted.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
      game.trigger(adapted.events ?? [])
      game.drain()
      game.drain()
      const angel = game.find('angel')
      expect(angel).toBeTruthy()
      expect(game.seatOf('angel')).toBe(1)
      expect(getCounterAmount(angel, 'finality')).toBe(1)
      expect(game.view(angel).keywords).toContain('Haste')
      // Adapt again: it has counters, so nothing happens.
      game.act('emperor')
      expect(getCounterAmount(game.find('emperor'), '+1/+1')).toBe(2)
      game.step('postcombatMain')
      game.drain()
      expect(game.find('angel')).toBeFalsy()
      expect(game.zone(2, 'exileCards')).toEqual(['angel'])
    })
    it('up to one target: none is fine; with nothing exiled with it, the counter trigger does nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Emperor of Bones', 'emperor')
      game.act('emperor')
      expect(game.seats[0].battlefieldCards).toHaveLength(1)
    })
  })
})

describe("b31d-open-sweep", () => {
  // B31D (round 47): Lightwheel Enhancements, Into the Pit, Charge of the Forever-Beast, Draconic Intervention, Flawless Forgery.
  const NAMES = ['Lightwheel Enhancements', 'Into the Pit', 'Charge of the Forever-Beast', 'Draconic Intervention', 'Flawless Forgery',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Shivan Dragon', 'Craw Wurm', 'Lightning Bolt', 'Divination', 'Shock', 'Forest', 'Island', 'Sol Ring',
    'Ajani Goldmane', 'Smuggler\'s Copter', 'Counterspell']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  // The browser's cast request: `askTargetGroups`, each prompt answered from `answers`, through client-cast (r45-target-group-casts).
  function clientCast(g: any, cardId: string, sourceZone: string, answers: (string | null)[], extra: any = {}) {
    let targets: any = {}; let options: any = extra
    for (let guard = 0; guard < 8; guard += 1) {
      const payload = { cardId, ...targets, ...options, askTargetGroups: true }
      g.state.prioritySeatId = 1
      const card = findCastCard(g.seats, g.state, g.seats[0], sourceZone, cardId)
      if (!card) return { response: { ok: false, error: 'no card' } as any }
      const response: any = castSpell(g.seats, g.state, 1, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(payload), sourceZone } as any)
      if (!response.targetGroupChoice) return { response }
      const value: any = chooseTargetGroup(response.targetGroupChoice, 'the spell', (seatId) => `Player ${seatId}`, () => (answers.length ? answers.shift()! : '1'))
      if (value === 'cancelled' || value === 'invalid') return { response: { ok: false, error: value } as any }
      ;[targets, options] = addTargetGroup(targets, options, response.targetGroupChoice, value)
    }
    throw new Error('The cast never finished.')
  }
  const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }

  describe('B31D Lightwheel Enhancements', () => {
    it('{W}: enchants a creature (+1/+1, vigilance) or a Vehicle; not a land', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, "Smuggler's Copter", 'copter')
      game.put(1, 'Forest', 'land')
      game.put(1, 'Lightwheel Enhancements', 'aura', 'handCards')
      game.seats[0].manaCounters = { ...none, white: 1 }
      expect(clientCast(game, 'aura', 'hand', [], { targetCardId: 'land' }).response.ok).toBe(false)
      const cast = clientCast(game, 'aura', 'hand', [], { targetCardId: 'bears' }).response
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.white).toBe(0)
      game.drain()
      expect(pt(game, 'bears')).toEqual([3, 3])
      expect(game.view(game.find('bears')).keywords).toContain('Vigilance')
      game.put(1, 'Lightwheel Enhancements', 'aura2', 'handCards')
      game.seats[0].manaCounters = { ...none, white: 1 }
      expect(clientCast(game, 'aura2', 'hand', [], { targetCardId: 'copter' }).response.ok).toBe(true)
    })
    it('max speed: cast from your graveyard through the browser request; not below max speed', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Lightwheel Enhancements', 'aura', 'graveyardCards')
      game.seats[0].speed = 3
      game.seats[0].manaCounters = { ...none, white: 1 }
      expect(clientCast(game, 'aura', 'graveyard', [], { targetCardId: 'bears' }).response.ok).toBe(false)
      game.seats[0].speed = 4
      const cast = clientCast(game, 'aura', 'graveyard', [], { targetCardId: 'bears' }).response
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(pt(game, 'bears')).toEqual([3, 3])
      expect(game.zone(1, 'graveyardCards')).toEqual([])
    })
  })

  describe('B31D Into the Pit', () => {
    it('casts the top spell of your library by sacrificing a nonland permanent (browser request with the payment); not a land, not without it', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Into the Pit', 'pit')
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Forest', 'land')
      game.seats[0].mainDeck = []
      game.put(1, 'Grizzly Bears', 'top-bears', 'mainDeck')
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 1 }
      expect(clientCast(game, 'top-bears', 'libraryTop', []).response.ok).toBe(false)
      expect(clientCast(game, 'top-bears', 'libraryTop', [], { costs: { payments: [{ cardIds: ['land'] }] } }).response.ok).toBe(false)
      const cast = clientCast(game, 'top-bears', 'libraryTop', [], { costs: { payments: [{ cardIds: ['ring'] }] } }).response
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toEqual(['ring'])
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.find('top-bears')).toBeTruthy()
    })
    it('without Into the Pit the top card can\'t be cast', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Sol Ring', 'ring')
      game.seats[0].mainDeck = []
      game.put(1, 'Grizzly Bears', 'top-bears', 'mainDeck')
      expect(clientCast(game, 'top-bears', 'libraryTop', [], { costs: { payments: [{ cardIds: ['ring'] }] } }).response.ok).toBe(false)
    })
  })

  describe('B31D Charge of the Forever-Beast', () => {
    it('reveal a creature card (browser request): damage equal to its power to a creature or planeswalker; not a land reveal, not a player', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Ajani Goldmane', 'ajani')
      game.put(1, 'Craw Wurm', 'wurm', 'handCards')
      game.put(1, 'Forest', 'hand-land', 'handCards')
      game.put(1, 'Charge of the Forever-Beast', 'charge', 'handCards')
      game.seats[0].manaCounters = { ...none, green: 1, colorless: 2 }
      expect(clientCast(game, 'charge', 'hand', [], { targetCardId: 'angel' }).response.ok).toBe(false)
      expect(clientCast(game, 'charge', 'hand', [], { targetCardId: 'angel', costs: { payments: [{ cardIds: ['hand-land'] }] } }).response.ok).toBe(false)
      expect(clientCast(game, 'charge', 'hand', [], { targetSeatId: 2, costs: { payments: [{ cardIds: ['wurm'] }] } }).response.ok).toBe(false)
      const cast = clientCast(game, 'charge', 'hand', [], { targetCardId: 'angel', costs: { payments: [{ cardIds: ['wurm'] }] } }).response
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      // Craw Wurm's power is 6: the 4/4 angel dies; the Wurm stays in hand.
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.zone(1, 'handCards')).toContain('wurm')
    })
    it('a planeswalker target loses loyalty equal to the power (two cards revealed are not allowed: one)', () => {
      const game: any = familyTable(cards)
      const ajani = game.put(2, 'Ajani Goldmane', 'ajani')
      ajani.numberCounter = 4
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.put(1, 'Charge of the Forever-Beast', 'charge', 'handCards')
      const cast = clientCast(game, 'charge', 'hand', [], { targetCardId: 'ajani', costs: { payments: [{ cardIds: ['bears'] }] } }).response
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('ajani').numberCounter).toBe(2)
      expect(ajani.id).toBe('ajani')
    })
  })

  describe('B31D Draconic Intervention', () => {
    it('exile an instant or sorcery from your graveyard (browser request): X = its mana value to each non-Dragon creature; the dead are exiled; the spell is exiled', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Shivan Dragon', 'dragon')
      game.put(1, 'Divination', 'div', 'graveyardCards')
      game.put(1, 'Forest', 'gy-land', 'graveyardCards')
      game.put(1, 'Draconic Intervention', 'di', 'handCards')
      game.seats[0].manaCounters = { ...none, red: 2, colorless: 2 }
      expect(clientCast(game, 'di', 'hand', []).response.ok).toBe(false)
      expect(clientCast(game, 'di', 'hand', [], { costs: { payments: [{ cardIds: ['gy-land'] }] } }).response.ok).toBe(false)
      const cast = clientCast(game, 'di', 'hand', [], { costs: { payments: [{ cardIds: ['div'] }] } }).response
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      // X = 3: the 2/2 dies and is exiled; the 4/4 Angel survives with damage; the Dragon is untouched.
      expect(game.zone(1, 'exileCards').sort()).toEqual(['bears', 'di', 'div'])
      expect(game.find('angel').damage ?? game.find('angel').damageMarked).toBe(3)
      expect(game.find('dragon').damage ?? game.find('dragon').damageMarked ?? 0).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toEqual(['gy-land'])
    })
  })

  describe('B31D Flawless Forgery', () => {
    it('exiles an instant from an opponent\'s graveyard and casts a free copy; not from your own graveyard', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Lightning Bolt', 'their-bolt', 'graveyardCards')
      game.put(1, 'Shock', 'my-shock', 'graveyardCards')
      game.put(1, 'Flawless Forgery', 'ff', 'handCards')
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 3 }
      expect(clientCast(game, 'ff', 'hand', [], { targetCardId: 'my-shock' }).response.ok).toBe(false)
      const cast = clientCast(game, 'ff', 'hand', [], { targetCardId: 'their-bolt' }).response
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      expect(game.zone(2, 'exileCards')).toEqual(['their-bolt'])
      expect(game.choice()?.decision?.type).toBe('castOffer')
    })
    it('casualty 3: sacrifice a creature with power 3 or more (browser request) copies it with a new target; not a 2/2', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Lightning Bolt', 'bolt-1', 'graveyardCards')
      game.put(2, 'Shock', 'shock-2', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Flawless Forgery', 'ff', 'handCards')
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 3 }
      expect(clientCast(game, 'ff', 'hand', [], { targetCardId: 'bolt-1', casualtySacrificeCardId: 'bears' }).response.ok).toBe(false)
      const cast = clientCast(game, 'ff', 'hand', [], { targetCardId: 'bolt-1', casualtySacrificeCardId: 'giant' }).response
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      game.trigger(cast.events ?? [])
      for (let guard = 0; guard < 12 && (game.state.stack.length || game.choice()); guard += 1) {
        const choice = game.choice()
        if (!choice) { game.resolve(); continue }
        if (choice.decision?.type === 'castOffer') game.answer(1, { cardId: null, value: 'decline' })
        else game.answer(choice.chooserSeatId, { value: game.offered().includes('shock-2') ? 'shock-2' : game.offered()[0] ?? 'yes' })
      }
      // The copy has a new target: both cards are exiled.
      expect(game.zone(2, 'exileCards').sort()).toEqual(['bolt-1', 'shock-2'])
    })
  })
})

describe("b31e-open-sweep", () => {
  // B31E (round 47): Zaffai, Thunder Conductor, Jo Grant, The Ruinous Powers.
  const NAMES = ['Zaffai, Thunder Conductor', 'Jo Grant', 'The Ruinous Powers',
    'Divination', 'Opportunity', 'Time Stretch', 'Sol Ring', 'Grizzly Bears', 'Island', 'Forest', 'Lightning Bolt', 'Craw Wurm']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const addSeat3 = (game: any) => {
    game.seats.push({ id: 3, resumeToken: 'seat-3', lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [], manaCounters: { ...none }, commanderDamage: {} })
  }
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    // The last name is the top card.
    names.forEach((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
  }

  describe('B31E Zaffai, Thunder Conductor', () => {
    it('magecraft: scry 1 for a small spell; a 4/4 Elemental at mana value 5+; and 10 damage to a random opponent at 10+', () => {
      const game: any = familyTable(cards)
      addSeat3(game)
      library(game, 1, ['Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island'])
      game.put(1, 'Zaffai, Thunder Conductor', 'zaffai')
      game.run('Divination')
      expect(game.tokens(1, 'Elemental')).toHaveLength(0)
      game.run('Opportunity', { targetSeatId: 1 })
      expect(game.tokens(1, 'Elemental')).toHaveLength(1)
      expect(game.view(game.tokens(1, 'Elemental')[0]).power).toBe(4)
      expect(game.seats[1].lifeTotal + game.seats[2].lifeTotal).toBe(40)
      game.run('Time Stretch', { targetSeatId: 1 })
      expect(game.tokens(1, 'Elemental')).toHaveLength(2)
      // One opponent (chosen at random) took 10; never you.
      expect(game.seats[1].lifeTotal + game.seats[2].lifeTotal).toBe(30)
      expect([game.seats[1].lifeTotal, game.seats[2].lifeTotal].sort()).toEqual([10, 20])
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('an opponent\'s spell does not trigger it', () => {
      const game: any = familyTable(cards)
      library(game, 2, ['Island', 'Island', 'Island', 'Island', 'Island'])
      game.put(1, 'Zaffai, Thunder Conductor', 'zaffai')
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const cast: any = game.cast('Opportunity', { targetSeatId: 2 }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.tokens(1, 'Elemental')).toHaveLength(0)
    })
  })

  describe('B31E Jo Grant', () => {
    it('historic cards in your hand have cycling {2}{W}; each cycle puts a +1/+1 counter on it (twice: two)', () => {
      const game: any = familyTable(cards)
      library(game, 1, ['Island', 'Island', 'Island'])
      game.put(1, 'Jo Grant', 'jo')
      game.put(1, 'Sol Ring', 'ring', 'handCards')
      game.put(1, 'Sol Ring', 'ring2', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const cycle = (id: string) => { game.state.prioritySeatId = 1; const result: any = cycleCard(game.seats, game.state, 1, id, getBattlefieldTriggeredAbilities, 'cycling', 0, {}); if (result.ok) { game.trigger(result.events ?? []); game.drain() } return result }
      game.seats[0].manaCounters = { ...none, white: 1, colorless: 2 }
      expect(cycle('bears').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, white: 1, colorless: 1 }
      expect(cycle('ring').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, white: 1, colorless: 2 }
      const first = cycle('ring')
      expect(first.ok, first.error).toBe(true)
      expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      expect(getCounterAmount(game.find('jo'), '+1/+1')).toBe(1)
      game.seats[0].manaCounters = { ...none, white: 1, colorless: 2 }
      expect(cycle('ring2').ok).toBe(true)
      expect(getCounterAmount(game.find('jo'), '+1/+1')).toBe(2)
    })
  })

  describe('B31E The Ruinous Powers', () => {
    it('your upkeep: a random opponent\'s top card exiled; you may cast it with any color of mana; its owner loses life equal to its mana value', () => {
      const game: any = familyTable(cards)
      library(game, 2, ['Island', 'Craw Wurm'])
      game.put(1, 'The Ruinous Powers', 'powers')
      game.step('untap')
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(['lib-2-1'])
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      // Craw Wurm costs {4}{G}{G}: paid with blue mana.
      game.seats[0].manaCounters = { ...none, blue: 6 }
      const wurm = game.seats[0].exileCards.find((card: any) => card.id === 'lib-2-1')
      const cast: any = castSpell(game.seats, game.state, 1, 'lib-2-1', getCardSpellDefinition(wurm), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.find('lib-2-1')).toBeTruthy()
      expect(game.seatOf('lib-2-1')).toBe(1)
    })
    it('not on an opponent\'s upkeep; the permission ends with the turn', () => {
      const game: any = familyTable(cards)
      library(game, 2, ['Island', 'Craw Wurm'])
      game.put(1, 'The Ruinous Powers', 'powers')
      game.step('untap', 2)
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual([])
      game.step('untap')
      game.drain()
      game.step('cleanup')
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      game.seats[0].manaCounters = { ...none, blue: 6 }
      const wurm = game.seats[0].exileCards.find((card: any) => card.id === 'lib-2-1')
      const cast: any = castSpell(game.seats, game.state, 1, 'lib-2-1', getCardSpellDefinition(wurm), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok).toBe(false)
    })
  })
})

describe("b31f-open-sweep", () => {
  // B31F (round 47): Sakashima's Will, Soul Strings, Numot, the Devastator, Rampaging War Mammoth, Ray of Command.
  const NAMES = ["Sakashima's Will", 'Soul Strings', 'Numot, the Devastator', 'Rampaging War Mammoth', 'Ray of Command',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Craw Wurm', 'Forest', 'Island', 'Mountain', 'Sol Ring', 'Ornithopter', 'Mind Stone']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The catalog's cycling cost is not carried by the test loader (RULES.md §4.5).
  })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const endTurn = (game: any, seatId = 1) => { game.step('endStep', seatId); game.drain(); game.step('cleanup', seatId) }

  // The browser's cast request (r45-target-group-casts): `askTargetGroups`, the prompts answered from `answers`.
  function clientCast(g: any, cardId: string, answers: string[], extra: any = {}) {
    let targets: any = {}; let options: any = extra
    for (let guard = 0; guard < 8; guard += 1) {
      const payload = { cardId, ...targets, ...options, askTargetGroups: true }
      g.state.prioritySeatId = 1
      const card = findCastCard(g.seats, g.state, g.seats[0], 'hand', cardId)
      const response: any = castSpell(g.seats, g.state, 1, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(payload), sourceZone: 'hand' } as any)
      if (!response.targetGroupChoice) return response
      const value: any = chooseTargetGroup(response.targetGroupChoice, 'the spell', (seatId) => `Player ${seatId}`, () => (answers.length ? answers.shift()! : '1'))
      if (value === 'cancelled' || value === 'invalid') return { ok: false, error: value }
      ;[targets, options] = addTargetGroup(targets, options, response.targetGroupChoice, value)
    }
    throw new Error('The cast never finished.')
  }

  describe("B31F Sakashima's Will", () => {
    it('mode 1: the target opponent chooses a creature they control; you gain control of it for good', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.put(2, 'Serra Angel', 'their-angel')
      game.put(1, "Sakashima's Will", 'will', 'handCards')
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 3 }
      const cast = clientCast(game, 'will', [], { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 2 } } })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      expect(game.choice()?.chooserSeatId).toBe(2)
      game.drain([['their-bears']])
      expect(game.seatOf('their-bears')).toBe(1)
      expect(game.seatOf('their-angel')).toBe(2)
      endTurn(game)
      expect(game.seatOf('their-bears')).toBe(1)
    })
    it('mode 2: each other creature you control becomes a copy of the chosen one until end of turn; both modes only with a commander', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Ornithopter', 'thopter')
      game.put(2, 'Hill Giant', 'their-giant')
      game.put(1, "Sakashima's Will", 'will', 'handCards')
      expect(clientCast(game, 'will', [], { modeIndexes: [0, 1], modeTargets: { 0: { targetSeatId: 2 } } }).ok).toBe(false)
      const cast = clientCast(game, 'will', [], { modeIndexes: [1] })
      expect(cast.ok, cast.error).toBe(true)
      game.drain([['angel']])
      expect([game.find('bears').name, game.find('thopter').name]).toEqual(['Serra Angel', 'Serra Angel'])
      expect(game.find('their-giant').name).toBe('Hill Giant')
      endTurn(game)
      expect([game.find('bears').name, game.find('thopter').name]).toEqual(['Grizzly Bears', 'Ornithopter'])
    })
    it('with a commander you control, both modes', () => {
      const game: any = familyTable(cards)
      const commander = game.put(1, 'Serra Angel', 'angel')
      game.seats[0].commanderCard = { id: commander.id }
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'their-giant')
      game.put(1, "Sakashima's Will", 'will', 'handCards')
      const cast = clientCast(game, 'will', [], { modeIndexes: [0, 1], modeTargets: { 0: { targetSeatId: 2 } } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain([['angel']])
      expect(game.seatOf('their-giant')).toBe(1)
      expect(game.find('bears').name).toBe('Serra Angel')
    })
  })

  describe('B31F Soul Strings', () => {
    it('{X}{B}: two creature cards return unless a player pays {X}; with X = 2 and nobody paying, both return', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.put(1, 'Craw Wurm', 'gy-wurm', 'graveyardCards')
      game.put(1, 'Soul Strings', 'strings', 'handCards')
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 2 }
      const cast = clientCast(game, 'strings', [], { targetCardIds: ['gy-bears', 'gy-wurm'], xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
      game.seats[1].manaCounters = { ...none }
      game.resolve()
      // Seat 1 (the active player) is asked first and declines; seat 2 can't pay {2}.
      expect(game.choice()?.chooserSeatId).toBe(1)
      game.drain(['decline', 'decline'])
      expect(game.zone(1, 'handCards').sort()).toEqual(['gy-bears', 'gy-wurm'])
    })
    it('an opponent who pays {X} stops it', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.put(1, 'Craw Wurm', 'gy-wurm', 'graveyardCards')
      game.put(1, 'Soul Strings', 'strings', 'handCards')
      const cast = clientCast(game, 'strings', [], { targetCardIds: ['gy-bears', 'gy-wurm'], xValue: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.seats[1].manaCounters = { ...none, colorless: 1 }
      game.drain(['decline', 'pay'])
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['gy-bears', 'gy-wurm', 'strings'])
      expect(game.seats[1].manaCounters.colorless).toBe(0)
    })
    it('needs two targets', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.put(1, 'Soul Strings', 'strings', 'handCards')
      expect(clientCast(game, 'strings', [], { targetCardIds: ['gy-bears'], xValue: 1 }).ok).toBe(false)
    })
  })

  describe('B31F Numot, the Devastator', () => {
    it('combat damage to a player: pay {2}{R} once to destroy up to two target lands', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Numot, the Devastator', 'numot')
      game.put(2, 'Forest', 'l1')
      game.put(2, 'Island', 'l2')
      game.put(2, 'Mountain', 'l3')
      game.attack('numot')
      game.runTo('combatDamage')
      game.dealCombatDamage()
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 2 }
      game.drain([['l1', 'l2'], 'pay'])
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['l1', 'l2'])
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(14)
    })
    it('declining destroys nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Numot, the Devastator', 'numot')
      game.put(2, 'Forest', 'l1')
      game.attack('numot')
      game.runTo('combatDamage')
      game.dealCombatDamage()
      game.drain([['l1'], 'decline'])
      expect(game.zone(2, 'graveyardCards')).toEqual([])
    })
  })

  describe('B31F Rampaging War Mammoth', () => {
    it('cycling {X}{2}{R} with X = 2: destroy up to two target artifacts (not a third)', () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'draw', 'mainDeck')
      game.put(2, 'Sol Ring', 'a1')
      game.put(2, 'Ornithopter', 'a2')
      game.put(2, 'Mind Stone', 'a3')
      game.put(1, 'Rampaging War Mammoth', 'mammoth', 'handCards')
      game.state.prioritySeatId = 1
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 3 }
      expect((cycleCard as any)(game.seats, game.state, 1, 'mammoth', getBattlefieldTriggeredAbilities, 'cycling', 2, {}).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 4 }
      const cycled: any = (cycleCard as any)(game.seats, game.state, 1, 'mammoth', getBattlefieldTriggeredAbilities, 'cycling', 2, {})
      expect(cycled.ok, cycled.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      game.trigger(cycled.events ?? [])
      game.drain([['a1', 'a2']])
      expect(game.zone(1, 'handCards')).toEqual(['draw'])
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['a1', 'a2'])
      expect(game.find('a3')).toBeTruthy()
    })
  })

  describe('B31F Ray of Command', () => {
    it('untaps and steals an opponent\'s creature with haste until end of turn; when control returns, it is tapped', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Serra Angel', 'angel').rotation = 90
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(1, 'Ray of Command', 'ray', 'handCards')
      // Cast on the opponent's turn (an instant), so no untap step of theirs follows the return of control.
      Object.assign(game.state, { activeSeatId: 2, step: 'precombatMain' })
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 3 }
      expect(clientCast(game, 'ray', [], { targetCardId: 'mine' }).ok).toBe(false)
      const cast = clientCast(game, 'ray', [], { targetCardId: 'angel' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.seatOf('angel')).toBe(1)
      expect(game.find('angel').rotation).toBe(0)
      expect(game.view(game.find('angel')).keywords).toContain('Haste')
      endTurn(game, 2)
      game.drain()
      expect(game.seatOf('angel')).toBe(2)
      expect(game.find('angel').rotation).toBe(90)
    })
  })
})

describe("b31g-open-sweep", () => {
  // B31G (round 47): Reap the Past, Curtain of Light, Endless Ranks of HYDRA, Victor, Valgavoth's Seneschal, Isareth the Awakener.
  const NAMES = ['Reap the Past', 'Curtain of Light', 'Endless Ranks of HYDRA', "Victor, Valgavoth's Seneschal", 'Isareth the Awakener',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Glorious Anthem', 'Island', 'Forest', 'Lightning Bolt', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const addSeat3 = (game: any) => {
    game.seats.push({ id: 3, resumeToken: 'seat-3', lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [], manaCounters: { ...none }, commanderDamage: {} })
  }
  const library = (game: any, seatId: number, count: number) => {
    game.seats[seatId - 1].mainDeck = []
    for (let index = 0; index < count; index += 1) game.put(seatId, 'Island', `lib-${seatId}-${index}`, 'mainDeck')
  }
  // The browser's cast request: `askTargetGroups` through client-cast.
  function clientCast(g: any, cardId: string, extra: any = {}) {
    const payload = { cardId, ...extra, askTargetGroups: true }
    g.state.prioritySeatId = 1
    const card = findCastCard(g.seats, g.state, g.seats[0], 'hand', cardId)
    return castSpell(g.seats, g.state, 1, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
  }

  describe('B31G Reap the Past', () => {
    it('{X}{R}{G} with X = 2: two cards at random from your graveyard to your hand; the spell is exiled', () => {
      const game: any = familyTable(cards)
      for (const id of ['g1', 'g2', 'g3']) game.put(1, 'Grizzly Bears', id, 'graveyardCards')
      game.put(1, 'Reap the Past', 'reap', 'handCards')
      game.seats[0].manaCounters = { ...none, red: 1, green: 1, colorless: 1 }
      expect(clientCast(game, 'reap', { xValue: 2 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 1, green: 1, colorless: 2 }
      const cast = clientCast(game, 'reap', { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(2)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(1)
      expect(game.zone(1, 'exileCards')).toEqual(['reap'])
    })
  })

  describe('B31G Curtain of Light', () => {
    it('only during combat after blockers: an unblocked attacker becomes blocked (no damage); draw a card', () => {
      const game: any = familyTable(cards)
      library(game, 2, 3)
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Curtain of Light', 'curtain', 'handCards')
      // Not in a main phase.
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 2
      expect(game.cast('Curtain of Light', { targetCardId: 'giant' }, {}, 2).ok).toBe(false)
      game.attack('giant')
      game.runTo('declareBlockers')
      game.state.prioritySeatId = 2
      game.seats[1].manaCounters = { ...none, white: 1, colorless: 1 }
      // T2-B4: not before blockers are finalized in declareBlockers.
      expect(game.castRaw(2, 'Curtain of Light', 'curtain', { targetCardId: 'giant' }).ok).toBe(false)
      game.state.blockersFinalized = true
      const cast: any = game.castRaw(2, 'Curtain of Light', 'curtain', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[1].manaCounters.white + game.seats[1].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.zone(2, 'mainDeck')).toHaveLength(2)
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('B31G Endless Ranks of HYDRA', () => {
    it('a 2/1 menace Villain for each opponent (two); from the graveyard, your commander entering or attacking: pay {1}{B} to return it', () => {
      const game: any = familyTable(cards)
      addSeat3(game)
      game.put(1, 'Endless Ranks of HYDRA', 'ranks', 'handCards')
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 3 }
      const cast = clientCast(game, 'ranks')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const villains = game.tokens(1, 'Villain')
      expect(villains).toHaveLength(2)
      expect(game.view(villains[0]).keywords).toContain('Menace')
      expect(game.zone(1, 'graveyardCards')).toEqual(['ranks'])
      // A commander entering: pay {1}{B}.
      game.seats[0].commanderCard = { id: 'commander' }
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 1 }
      game.enter('Serra Angel', 'commander')
      game.drain(['pay'])
      expect(game.zone(1, 'handCards')).toEqual(['ranks'])
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
    })
    it('your commander attacking; a creature that is not your commander does nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Endless Ranks of HYDRA', 'ranks', 'graveyardCards')
      game.put(1, 'Hill Giant', 'other')
      game.enter('Grizzly Bears', 'bears')
      expect(game.state.stack).toHaveLength(0)
      const commander = game.put(1, 'Serra Angel', 'commander')
      game.seats[0].commanderCard = { id: commander.id }
      game.attack('commander')
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 1 }
      game.drain(['pay'])
      expect(game.zone(1, 'handCards')).toEqual(['ranks'])
    })
  })

  describe("B31G Victor, Valgavoth's Seneschal", () => {
    it('first resolution: surveil 2; second: each opponent discards; third: a creature card from a graveyard onto the battlefield', () => {
      const game: any = familyTable(cards)
      addSeat3(game)
      library(game, 1, 4)
      game.put(1, "Victor, Valgavoth's Seneschal", 'victor')
      game.put(2, 'Forest', 'h2', 'handCards')
      game.put(3, 'Forest', 'h3', 'handCards')
      game.put(2, 'Serra Angel', 'their-angel', 'graveyardCards')
      game.enter('Glorious Anthem', 'anthem-1')
      game.drain()
      expect(game.zone(2, 'handCards')).toEqual(['h2'])
      game.enter('Glorious Anthem', 'anthem-2')
      game.drain()
      expect(game.zone(2, 'handCards')).toEqual([])
      expect(game.zone(3, 'handCards')).toEqual([])
      game.enter('Glorious Anthem', 'anthem-3')
      game.drain()
      expect(game.seatOf('their-angel')).toBe(1)
      // An opponent's enchantment entering does not trigger it.
      game.enter('Glorious Anthem', 'their-anthem', 2)
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('B31G Isareth the Awakener', () => {
    it('attacks: pay {X} = 2; when you do, a creature card with mana value 2 returns with a corpse counter; it is exiled if it would leave', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Isareth the Awakener', 'isareth')
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards')
      game.attack('isareth')
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      game.drain(['yes', '2', 'pay', 'gy-bears'])
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.find('gy-bears')).toBeTruthy()
      expect(getCounterAmount(game.find('gy-bears'), 'corpse')).toBe(1)
      expect(game.find('gy-angel')).toBeFalsy()
      game.kill('gy-bears')
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('gy-bears')
      expect(game.zone(1, 'graveyardCards')).not.toContain('gy-bears')
    })
    it('declining returns nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Isareth the Awakener', 'isareth')
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.attack('isareth')
      game.drain(['no'])
      expect(game.zone(1, 'graveyardCards')).toEqual(['gy-bears'])
    })
  })
})

describe("b31h-open-sweep", () => {
  // B31H (round 47): Frostpyre Arcanist, An Unearthly Child, Daghatar the Adamant, Spectral Shield, Simic Manipulator.
  const NAMES = ['Frostpyre Arcanist', 'An Unearthly Child', 'Daghatar the Adamant', 'Spectral Shield', 'Simic Manipulator',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Divination', 'Shock', 'Island', 'Forest', "Smuggler's Copter", 'Jo Grant',
    'Pacifism', 'Prodigal Sorcerer', 'Giant Growth']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }
  function clientCast(g: any, cardId: string, extra: any = {}) {
    const payload = { cardId, ...extra, askTargetGroups: true }
    g.state.prioritySeatId = 1
    const card = findCastCard(g.seats, g.state, g.seats[0], 'hand', cardId)
    return castSpell(g.seats, g.state, 1, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
  }

  describe('B31H Frostpyre Arcanist', () => {
    it('costs {1} less with a Wizard; enters: finds an instant or sorcery named like a card in your graveyard', () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = []
      game.put(1, 'Shock', 'lib-shock', 'mainDeck')
      game.put(1, 'Lightning Bolt', 'lib-bolt', 'mainDeck')
      game.put(1, 'Divination', 'lib-div', 'mainDeck')
      game.put(1, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
      game.put(1, 'Frostpyre Arcanist', 'arcanist', 'handCards')
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 3 }
      expect(clientCast(game, 'arcanist').ok).toBe(false)
      game.put(1, 'Prodigal Sorcerer', 'wizard')
      const cast = clientCast(game, 'arcanist')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      game.trigger([{ type: 'permanent-entered', cardId: 'arcanist', seatId: 1, ownerSeatId: 1, cardName: 'Frostpyre Arcanist', sourceZone: 'hand' }])
      game.resolve()
      expect(game.offered()).toContain('lib-bolt')
      expect(game.offered()).not.toContain('lib-shock')
      expect(game.offered()).not.toContain('lib-div')
      game.drain(['lib-bolt'])
      expect(game.zone(1, 'handCards')).toEqual(['lib-bolt'])
    })
  })

  describe('B31H An Unearthly Child', () => {
    it('each chapter: reveal until a Doctor card, a doctor\'s companion card or a Vehicle; it goes to your hand, the rest to the bottom', () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = []
      // The last card put is the top.
      for (const [id, name] of [['v', "Smuggler's Copter"], ['i2', 'Island'], ['jo', 'Jo Grant'], ['i1', 'Island'], ['bears', 'Grizzly Bears']]) game.put(1, name, id, 'mainDeck')
      game.put(1, 'An Unearthly Child', 'child', 'handCards')
      game.seats[0].manaCounters = { ...none, blue: 2, colorless: 1 }
      const cast = clientCast(game, 'child')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['jo'])
      expect(game.zone(1, 'mainDeck').slice(-2).sort()).toEqual(['i2', 'v'])
      expect(game.zone(1, 'mainDeck').slice(0, 2).sort()).toEqual(['bears', 'i1'])
    })
  })

  describe('B31H Daghatar the Adamant', () => {
    it('enters with four +1/+1 counters; {1}{B/G}{B/G}: moves a +1/+1 counter from one target creature to a second', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Daghatar the Adamant', 'daghatar', 'handCards')
      game.seats[0].manaCounters = { ...none, white: 1, colorless: 3 }
      const cast = clientCast(game, 'daghatar')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(getCounterAmount(game.find('daghatar'), '+1/+1')).toBe(4)
      expect(pt(game, 'daghatar')).toEqual([4, 4])
      game.put(2, 'Grizzly Bears', 'bears')
      game.state.prioritySeatId = 1
      const raw = () => (activateLandAbility as any)(game.seats, game.state, 1, 'daghatar', 0, 'daghatar', undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, 'bears', undefined, undefined, undefined, ['black', 'green'])
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 1 }
      expect(raw().ok).toBe(false)
      // Paid with {1}{B}{G}.
      game.seats[0].manaCounters = { ...none, black: 1, green: 1, colorless: 1 }
      const moved: any = raw()
      expect(moved.ok, moved.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(getCounterAmount(game.find('daghatar'), '+1/+1')).toBe(3)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
    })
  })

  describe('B31H Spectral Shield', () => {
    it('+0/+2; the enchanted creature can\'t be the target of spells (an ability may still target it)', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Prodigal Sorcerer', 'pinger')
      game.put(1, 'Spectral Shield', 'shield', 'handCards')
      game.seats[0].manaCounters = { ...none, white: 1, blue: 1, colorless: 1 }
      const cast = clientCast(game, 'shield', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(pt(game, 'bears')).toEqual([2, 4])
      expect(game.cast('Lightning Bolt', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast('Pacifism', { targetCardId: 'bears' }).ok).toBe(false)
      const pinged: any = game.activate('pinger', { targetCardId: 'bears' })
      expect(pinged.ok, pinged.error).toBe(true)
    })
  })

  describe('B31H Simic Manipulator', () => {
    it('{T}, remove two +1/+1 counters: gain control of a creature with power 2 or less; not power 4; not with too few counters', () => {
      const game: any = familyTable(cards)
      const manipulator = game.put(1, 'Simic Manipulator', 'manipulator')
      adjustPermanentCounter(manipulator, '+1/+1', 2)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'angel')
      expect(game.activate('manipulator', { xValue: 2, targetCardId: 'angel', costPayments: [{ cardIds: ['manipulator', 'manipulator'] }] }).ok).toBe(false)
      expect(game.activate('manipulator', { xValue: 3, targetCardId: 'bears', costPayments: [{ cardIds: ['manipulator', 'manipulator', 'manipulator'] }] }).ok).toBe(false)
      const result: any = game.activate('manipulator', { xValue: 2, targetCardId: 'bears', costPayments: [{ cardIds: ['manipulator', 'manipulator'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(getCounterAmount(game.find('manipulator'), '+1/+1')).toBe(0)
      expect(game.find('manipulator').rotation).toBe(90)
      game.drain()
      expect(game.seatOf('bears')).toBe(1)
    })
    it('evolve: a bigger creature entering puts a counter on it', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Simic Manipulator', 'manipulator')
      game.enter('Grizzly Bears', 'bears')
      game.drain()
      expect(getCounterAmount(game.find('manipulator'), '+1/+1')).toBe(1)
    })
  })
})

describe("b31i-fork-technomancer", () => {
  // B31I (round 47): Fork (`copySpellWithColors`), Technomancer.
  const NAMES = ['Fork', 'Technomancer', 'Opportunity', 'Lightning Bolt', 'Island', 'Ornithopter', 'Steel Overseer', 'Solemn Simulacrum',
    'Wurmcoil Engine', 'Grizzly Bears', 'Reverberate']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const library = (game: any, seatId: number, count: number) => {
    game.seats[seatId - 1].mainDeck = []
    for (let index = 0; index < count; index += 1) game.put(seatId, 'Island', `lib-${seatId}-${index}`, 'mainDeck')
  }
  function clientCast(g: any, seatId: number, cardId: string, extra: any = {}) {
    const payload = { cardId, ...extra, askTargetGroups: true }
    g.state.prioritySeatId = seatId
    const card = findCastCard(g.seats, g.state, g.seats[seatId - 1], 'hand', cardId)
    return castSpell(g.seats, g.state, seatId, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
  }

  describe('B31I Fork', () => {
    it('{R}{R}: copies an opponent\'s blue instant; the copy is yours and red, with a new target; the original resolves too', () => {
      const game: any = familyTable(cards)
      library(game, 1, 6)
      library(game, 2, 6)
      game.put(2, 'Opportunity', 'opp', 'handCards')
      game.put(1, 'Fork', 'fork', 'handCards')
      game.state.activeSeatId = 2
      const theirs = clientCast(game, 2, 'opp', { targetSeatId: 2 })
      expect(theirs.ok, theirs.error).toBe(true)
      const original = game.state.stack.at(-1)
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 1 }
      expect(clientCast(game, 1, 'fork', { stackObjectId: original.id }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 2 }
      const fork = clientCast(game, 1, 'fork', { stackObjectId: original.id })
      expect(fork.ok, fork.error).toBe(true)
      expect(game.seats[0].manaCounters.red).toBe(0)
      game.resolve()
      const copy = game.state.stack.find((item: any) => item.spellCopy === true)
      expect(copy.controllerSeatId).toBe(1)
      expect(copy.cardSnapshot.colors).toEqual(['R'])
      expect(original.cardSnapshot.colors).toEqual(['U'])
      // New target: you.
      for (let guard = 0; guard < 10 && (game.state.stack.length || game.choice()); guard += 1) {
        const choice = game.choice()
        if (!choice) { game.resolve(); continue }
        const options = game.offered()
        game.answer(choice.chooserSeatId, { value: options.includes('1') ? '1' : options.find((value: any) => String(value).includes('1')) ?? options[0], seatId: 1, targetSeatId: 1 })
      }
      expect(game.zone(2, 'handCards')).toHaveLength(4)
      expect(game.zone(1, 'handCards').length + game.zone(2, 'handCards').length).toBe(8)
    })
    it('a copy of the red copy is red too (the color is a copy exception)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Fork', 'fork', 'handCards')
      game.put(1, 'Reverberate', 'rev', 'handCards')
      game.put(2, 'Opportunity', 'opp', 'handCards')
      library(game, 2, 10)
      const theirs = clientCast(game, 2, 'opp', { targetSeatId: 2 })
      expect(theirs.ok, theirs.error).toBe(true)
      const original = game.state.stack.at(-1)
      expect(clientCast(game, 1, 'fork', { stackObjectId: original.id }).ok).toBe(true)
      game.resolve()
      if (game.choice()) game.answer(game.choice().chooserSeatId, { value: game.offered()[0] })
      const copy = game.state.stack.find((item: any) => item.spellCopy === true)
      expect(clientCast(game, 1, 'rev', { stackObjectId: copy.id }).ok).toBe(true)
      game.resolve()
      if (game.choice()) game.answer(game.choice().chooserSeatId, { value: game.offered()[0] })
      const copies = game.state.stack.filter((item: any) => item.spellCopy === true)
      expect(copies).toHaveLength(2)
      expect(copies.every((item: any) => JSON.stringify(item.cardSnapshot.colors) === '["R"]')).toBe(true)
    })
  })

  describe('B31I Technomancer', () => {
    it('enters: mill three, then any number of artifact creature cards with total mana value 6 or less return', () => {
      const game: any = familyTable(cards)
      library(game, 1, 5)
      for (const [id, name] of [['thopter', 'Ornithopter'], ['overseer', 'Steel Overseer'], ['solemn', 'Solemn Simulacrum'], ['wurmcoil', 'Wurmcoil Engine'], ['bears', 'Grizzly Bears']]) {
        game.put(1, name, id, 'graveyardCards')
      }
      game.enter('Technomancer', 'techno')
      game.resolve()
      expect(game.zone(1, 'graveyardCards')).toHaveLength(8)
      expect(game.offered()).toEqual(expect.arrayContaining(['thopter', 'overseer', 'solemn', 'wurmcoil']))
      expect(game.offered()).not.toContain('bears')
      game.answer(1, { values: ['solemn'], cardIds: ['solemn'] })
      // 2 left: Wurmcoil (6) is no longer offered.
      expect(game.offered()).not.toContain('wurmcoil')
      expect(game.offered()).not.toContain('solemn')
      game.answer(1, { values: ['overseer'], cardIds: ['overseer'] })
      expect(game.offered()).toContain('thopter')
      game.answer(1, { values: ['thopter'], cardIds: ['thopter'] })
      game.drain()
      expect(['solemn', 'overseer', 'thopter'].every((id) => game.seatOf(id) === 1)).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['wurmcoil', 'bears']))
    })
    it('you may stop early (none returned)', () => {
      const game: any = familyTable(cards)
      library(game, 1, 5)
      game.put(1, 'Ornithopter', 'thopter', 'graveyardCards')
      game.enter('Technomancer', 'techno')
      game.resolve()
      game.answer(1, { values: [], cardIds: [] })
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('thopter')
    })
  })
})

describe("b31j-trigger-families", () => {
  // B31J (round 47): Deeproot Pilgrimage (`permanentsTappedTogether`), Spiritual Focus (`youDiscardByOpponent`).
  const NAMES = ['Deeproot Pilgrimage', 'Spiritual Focus', 'Merfolk of the Pearl Trident', 'Coral Merfolk', 'Grizzly Bears', 'Mind Rot', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const applyTurn = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) {
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, result.turnState)
    }
  }
  const attackWith = (game: any, seatId: number, ...ids: string[]) => {
    advance(game, 'beginningOfCombat', seatId)
    game.state.attackers = []
    game.state.blockers = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
    for (const id of ids) applyTurn(game, declareAttacker(game.seats, game.state, seatId, id, seatId === 1 ? 2 : 1))
    for (const seatToPass of [seatId, seatId === 1 ? 2 : 1]) applyTurn(game, passPriority(game.seats, game.state, seatToPass, getBattlefieldTriggeredAbilities))
  }

  describe('B31J Deeproot Pilgrimage', () => {
    it('two nontoken Merfolk you control tapped together: one 1/1 hexproof Merfolk; a non-Merfolk does nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Deeproot Pilgrimage', 'pilgrimage')
      game.put(1, 'Merfolk of the Pearl Trident', 'm1')
      game.put(1, 'Coral Merfolk', 'm2')
      game.put(1, 'Grizzly Bears', 'bears')
      attackWith(game, 1, 'm1', 'm2', 'bears')
      game.drain()
      const tokens = game.tokens(1, 'Merfolk')
      expect(tokens).toHaveLength(1)
      expect(game.view(tokens[0]).keywords).toContain('Hexproof')
      expect([game.view(tokens[0]).power, game.view(tokens[0]).toughness].map(Number)).toEqual([1, 1])
    })
    it('an opponent\'s Merfolk, or a Merfolk token, becoming tapped does not trigger it', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Deeproot Pilgrimage', 'pilgrimage')
      game.put(2, 'Coral Merfolk', 'theirs')
      attackWith(game, 2, 'theirs')
      game.drain()
      expect(game.tokens(1, 'Merfolk')).toHaveLength(0)
      const tokenGame: any = familyTable(cards)
      tokenGame.put(1, 'Deeproot Pilgrimage', 'pilgrimage')
      const token = tokenGame.put(1, 'Coral Merfolk', 'token-merfolk')
      token.isToken = true
      attackWith(tokenGame, 1, 'token-merfolk')
      tokenGame.drain()
      expect(tokenGame.seats[0].battlefieldCards.filter((card: any) => card.name === 'Merfolk')).toHaveLength(0)
    })
  })

  describe('B31J Spiritual Focus', () => {
    it('an opponent\'s spell makes you discard two cards: 2 life and a may-draw for each (two triggers)', () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = []
      for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Island', id, 'mainDeck')
      game.put(1, 'Spiritual Focus', 'focus')
      game.put(1, 'Forest', 'h1', 'handCards')
      game.put(1, 'Forest', 'h2', 'handCards')
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const cast: any = game.cast('Mind Rot', { targetSeatId: 1 }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      const r1: any = game.answer(1, { value: 'h1' })
      const r2: any = game.answer(1, { value: 'h2' })
      expect(r1.ok).toBe(true)
      game.trigger(r2.events ?? [])
      expect(game.state.stack).toHaveLength(2)
      game.drain(['yes', 'no'])
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.zone(1, 'handCards')).toHaveLength(1)
    })
    it('your own spell making you discard does not trigger it', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Spiritual Focus', 'focus')
      game.put(1, 'Forest', 'h1', 'handCards')
      game.put(1, 'Forest', 'h2', 'handCards')
      const cast: any = game.cast('Mind Rot', { targetSeatId: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.answer(1, { value: 'h1' })
      const done: any = game.answer(1, { value: 'h2' })
      game.trigger(done.events ?? [])
      expect(game.state.stack).toHaveLength(0)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("b31k-urborg-scavengers", () => {
  // B31K (round 47): Urborg Scavengers (B31's `linkedExileWithKeyword` quantity).
  const NAMES = ['Urborg Scavengers', 'Serra Angel', 'Grizzly Bears', 'Lightning Bolt', 'Ornithopter', 'Island', 'Colossal Dreadmaw']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const keywords = (game: any) => game.view(game.find('scavengers')).keywords ?? []

  describe('B31K Urborg Scavengers', () => {
    it('enters: exiles target card from a graveyard and gets a +1/+1 counter; has flying and vigilance from an exiled Serra Angel, not trample', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Serra Angel', 'gy-angel', 'graveyardCards')
      game.enter('Urborg Scavengers', 'scavengers')
      game.drain(['gy-angel'])
      expect(game.zone(2, 'exileCards')).toEqual(['gy-angel'])
      expect(getCounterAmount(game.find('scavengers'), '+1/+1')).toBe(1)
      expect(keywords(game)).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
      expect(keywords(game)).not.toContain('Trample')
      expect(keywords(game)).not.toContain('Lifelink')
    })
    it('attacks: exiles a second card (two counters in all) and adds its keywords; a card exiled by something else gives nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Urborg Scavengers', 'scavengers')
      game.put(2, 'Colossal Dreadmaw', 'gy-ape', 'graveyardCards')
      game.put(2, 'Serra Angel', 'other-exile', 'exileCards')
      expect(keywords(game)).not.toContain('Flying')
      game.attack('scavengers')
      game.drain(['gy-ape'])
      expect(game.zone(2, 'exileCards')).toContain('gy-ape')
      expect(keywords(game)).toContain('Trample')
      expect(getCounterAmount(game.find('scavengers'), '+1/+1')).toBe(1)
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.enter('Urborg Scavengers', 'scavengers2')
      game.drain(['gy-bears'])
      expect(keywords(game)).not.toContain('Flying')
    })
  })
})

describe("b31l-price-of-betrayal", () => {
  // B31L (round 47): Price of Betrayal (B31's `removePlayerCountersUpTo`).
  const NAMES = ['Price of Betrayal', 'Grizzly Bears', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  function clientCast(g: any, cardId: string, extra: any = {}) {
    const payload = { cardId, ...extra, askTargetGroups: true }
    g.state.prioritySeatId = 1
    const card = findCastCard(g.seats, g.state, g.seats[0], 'hand', cardId)
    return castSpell(g.seats, g.state, 1, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
  }

  describe('B31L Price of Betrayal', () => {
    it('{B}: an opponent with three poison and three energy counters loses five, chosen one at a time', () => {
      const game: any = familyTable(cards)
      adjustPermanentCounter(game.seats[1], 'poison', 3)
      adjustPermanentCounter(game.seats[1], 'energy', 3)
      game.put(1, 'Price of Betrayal', 'price', 'handCards')
      game.seats[0].manaCounters = { ...none }
      expect(clientCast(game, 'price', { targetSeatId: 2 }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, black: 1 }
      // Not yourself.
      expect(clientCast(game, 'price', { targetSeatId: 1 }).ok).toBe(false)
      const cast = clientCast(game, 'price', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black).toBe(0)
      game.drain(['poison', 'poison', 'poison', 'energy', 'energy'])
      expect(getCounterAmount(game.seats[1], 'poison')).toBe(0)
      expect(getCounterAmount(game.seats[1], 'energy')).toBe(1)
    })
    it('a creature with six +1/+1 counters loses up to five; you may stop early; a land can\'t be targeted', () => {
      const game: any = familyTable(cards)
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      adjustPermanentCounter(bears, '+1/+1', 6)
      game.put(2, 'Forest', 'land')
      game.put(1, 'Price of Betrayal', 'price', 'handCards')
      expect(clientCast(game, 'price', { targetCardId: 'land' }).ok).toBe(false)
      const cast = clientCast(game, 'price', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['+1/+1', '+1/+1', '+1/+1', '+1/+1', '+1/+1'])
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
      const early: any = familyTable(cards)
      adjustPermanentCounter(early.seats[1], 'poison', 4)
      early.put(1, 'Price of Betrayal', 'price', 'handCards')
      expect(clientCast(early, 'price', { targetSeatId: 2 }).ok).toBe(true)
      early.resolve()
      early.answer(1, { value: 'poison' })
      early.answer(1, { value: early.offered().at(-1) })
      early.drain()
      expect(getCounterAmount(early.seats[1], 'poison')).toBe(3)
    })
  })
})

describe("b31m-flameblast-dragon", () => {
  // B31M (round 47): Flameblast Dragon (B31's `payManaPlusX`).
  const NAMES = ['Flameblast Dragon', 'Serra Angel', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B31M Flameblast Dragon', () => {
    it('attacks: pay {X}{R} with X = 4: 4 damage to the target creature; the mana is spent', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Flameblast Dragon', 'dragon')
      game.put(2, 'Serra Angel', 'angel')
      game.attack('dragon')
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 4 }
      game.drain(['angel', '4', 'pay'])
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
    })
    it('a player target; declining, or not having the mana, deals nothing', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Flameblast Dragon', 'dragon')
      game.attack('dragon')
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 2 }
      // X = 3 needs {3}{R}: only three mana, so it can't be paid.
      game.answer(1, { value: '2' })
      game.resolve()
      game.answer(1, { value: '3', number: 3 })
      expect(game.choice()?.decision?.canPay).toBe(false)
      game.drain(['decline'])
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(3)
      const declined: any = familyTable(cards)
      declined.put(1, 'Flameblast Dragon', 'dragon')
      declined.attack('dragon')
      declined.seats[0].manaCounters = { ...none, red: 1, colorless: 2 }
      declined.drain(['2', '2', 'decline'])
      expect(declined.seats[1].lifeTotal).toBe(20)
      const paid: any = familyTable(cards)
      paid.put(1, 'Flameblast Dragon', 'dragon')
      paid.attack('dragon')
      paid.seats[0].manaCounters = { ...none, red: 1, colorless: 2 }
      paid.drain(['2', '2', 'pay'])
      expect(paid.seats[1].lifeTotal).toBe(18)
    })
  })
})

describe("b31o-activated-sleeper", () => {
  // B31O (round 47): Activated Sleeper.
  const NAMES = ['Activated Sleeper', 'Serra Angel', 'Hill Giant', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B31O Activated Sleeper', () => {
    it('{2}{B}: may enter as a copy of a creature card put into a graveyard from the battlefield this turn, a Phyrexian too', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'old-giant', 'graveyardCards')
      game.kill('angel')
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('angel')
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 1 }
      expect(game.castRaw(1, 'Activated Sleeper', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 2 }
      const cast: any = game.castRaw(1, 'Activated Sleeper', 'sleeper')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      expect(game.offered()).toContain('angel')
      expect(game.offered()).not.toContain('old-giant')
      game.drain(['angel'])
      const sleeper = game.find('sleeper')
      expect(sleeper.name).toBe('Serra Angel')
      expect(String(game.view(sleeper).typeLine ?? sleeper.type_line)).toMatch(/Phyrexian/)
      expect(String(game.view(sleeper).typeLine ?? sleeper.type_line)).toMatch(/Angel/)
    })
    it('a creature card that died on an earlier turn is not offered', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Serra Angel', 'angel')
      game.kill('angel')
      game.drain()
      game.step('cleanup')
      Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1, step: 'precombatMain' })
      const cast: any = game.cast('Activated Sleeper')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.offered()).not.toContain('angel')
      game.drain()
      // Not a copy: a 0/0 that dies.
      expect(game.zone(1, 'graveyardCards')).toContain('Activated Sleeper-spell')
    })
  })
})
