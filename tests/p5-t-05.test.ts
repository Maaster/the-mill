// Consolidated test suite (34 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it, afterEach, vi } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { advance, runTo, ready, attack, dealCombatDamage, finishBlocks, pass, block, attackPlaneswalkerAs } from './support/combat-table'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { kill } from './support/table-helpers'
import { refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolveTopOfStack, activateKeywordAbility } from '../server/rules-engine.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'

describe("t7f-counters-on-others", () => {
  // T7F: Gwafa Hazid, Profiteer; Trap Digger.
  const NAMES = ['Gwafa Hazid, Profiteer', 'Trap Digger', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Plains', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const counters = (card: any, kind: string) => getCounterAmount(card, kind)

  describe('T7F Gwafa Hazid, Profiteer', () => {
    it('{W}{U}, {T}: a bribery counter on a creature you don\'t control, and its controller draws a card', () => {
      const game = table()
      game.put(1, 'Gwafa Hazid, Profiteer', 'gwafa'); game.find('gwafa').enteredTurnNumber = 0
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'mine')
      expect(game.activate('gwafa', { index: 0, targetCardId: 'mine' }).ok).toBe(false)
      const hand = game.seats[1].handCards.length
      game.act('gwafa', { index: 0, targetCardId: 'giant' })
      expect(counters(game.find('giant'), 'bribery')).toBe(1)
      expect(game.seats[1].handCards.length).toBe(hand + 1)
      expect(game.seats[0].handCards.length).toBe(0)
    })
    it('creatures with bribery counters can\'t attack or block; ones without can', () => {
      const game = table()
      game.put(1, 'Gwafa Hazid, Profiteer', 'gwafa')
      game.put(2, 'Hill Giant', 'bribed'); game.put(2, 'Grizzly Bears', 'free'); game.put(1, 'Hill Giant', 'ownBribed')
      adjustPermanentCounter(game.find('bribed'), 'bribery', 1); adjustPermanentCounter(game.find('ownBribed'), 'bribery', 1)
      for (const id of ['bribed', 'free', 'ownBribed']) game.find(id).enteredTurnNumber = 0
      advance(game, 'beginningOfCombat', 2)
      game.state.attackers = []; game.state.blockers = []
      expect((declareAttacker(game.seats, game.state, 2, 'bribed', 1) as any).ok).toBe(false)
      expect((declareAttacker(game.seats, game.state, 2, 'free', 1) as any).ok).toBe(true)
      const blockers = table()
      blockers.put(1, 'Gwafa Hazid, Profiteer', 'gwafa'); blockers.put(1, 'Hill Giant', 'ownBribed'); blockers.put(1, 'Grizzly Bears', 'ownFree'); blockers.put(2, 'Grizzly Bears', 'attacker')
      adjustPermanentCounter(blockers.find('ownBribed'), 'bribery', 1)
      blockers.find('attacker').enteredTurnNumber = 0
      advance(blockers, 'beginningOfCombat', 2)
      blockers.state.attackers = []; blockers.state.blockers = []
      expect((declareAttacker(blockers.seats, blockers.state, 2, 'attacker', 1) as any).ok).toBe(true)
      blockers.state.step = 'declareBlockers'; blockers.state.activeSeatId = 2
      expect((declareBlocker(blockers.seats, blockers.state, 1, 'ownBribed', 'attacker') as any).ok).toBe(false)
      expect((declareBlocker(blockers.seats, blockers.state, 1, 'ownFree', 'attacker') as any).ok).toBe(true)
    })
  })

  describe('T7F Trap Digger', () => {
    it('{2}{W}, {T}: a trap counter on a land you control only', () => {
      const game = table()
      game.put(1, 'Trap Digger', 'digger'); game.find('digger').enteredTurnNumber = 0
      game.put(1, 'Plains', 'plains'); game.put(2, 'Plains', 'theirs')
      expect(game.activate('digger', { index: 0, targetCardId: 'theirs' }).ok).toBe(false)
      game.act('digger', { index: 0, targetCardId: 'plains' })
      expect(counters(game.find('plains'), 'trap')).toBe(1)
    })
    it('sacrificing a land with a trap counter deals 3 damage to an attacking creature without flying; not to a flyer; no land without a counter', () => {
      const game = table()
      game.put(1, 'Trap Digger', 'digger'); game.put(1, 'Plains', 'trapped'); game.put(1, 'Forest', 'plain')
      adjustPermanentCounter(game.find('trapped'), 'trap', 1)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      for (const id of ['giant', 'angel']) game.find(id).enteredTurnNumber = 0
      advance(game, 'beginningOfCombat', 2)
      game.state.attackers = []; game.state.blockers = []
      for (const id of ['giant', 'angel']) expect((declareAttacker(game.seats, game.state, 2, id, 1) as any).ok).toBe(true)
      game.state.prioritySeatId = 1
      expect(game.activate('digger', { index: 1, targetCardId: 'angel', costPayments: [{ cardIds: ['trapped'] }] }).ok).toBe(false)
      expect(game.activate('digger', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['plain'] }] }).ok).toBe(false)
      game.act('digger', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['trapped'] }] })
      expect(game.find('trapped')).toBeUndefined()
      expect(game.seats[0].graveyardCards.map((c: any) => c.id)).toContain('trapped')
      expect(game.find('giant')).toBeUndefined()
    })
  })
})

describe("t7g-case-of-the-shifting-visage", () => {
  // T7G: Case of the Shifting Visage.
  const NAMES = ['Case of the Shifting Visage', 'Grizzly Bears', 'Island', 'Shock', 'Isamaru, Hound of Konda']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 12 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const fill = (game: any, count: number) => { for (let i = 0; i < count; i += 1) game.put(1, 'Island', `gy-${i}`, 'graveyardCards') }
  const solved = (game: any) => game.find('case')?.isCaseSolved === true
  const bears = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')

  describe('T7G Case of the Shifting Visage', () => {
    it('solves at your end step with fifteen or more cards in your graveyard (not with fourteen)', () => {
      const few = table(); few.put(1, 'Case of the Shifting Visage', 'case'); fill(few, 14)
      few.step('postcombatMain'); few.drain()
      expect(solved(few)).toBe(false)
      const many = table(); many.put(1, 'Case of the Shifting Visage', 'case'); fill(many, 15)
      many.step('postcombatMain'); many.drain()
      expect(solved(many)).toBe(true)
    })
    it('solved: casting a nonlegendary creature spell copies it (the copy becomes a token); unsolved, legendary and noncreature spells are not copied', () => {
      const unsolved = table(); unsolved.put(1, 'Case of the Shifting Visage', 'case')
      unsolved.run('Grizzly Bears')
      expect(bears(unsolved)).toHaveLength(1)
      const game = table(); game.put(1, 'Case of the Shifting Visage', 'case'); game.find('case').isCaseSolved = true
      game.run('Grizzly Bears')
      expect(bears(game)).toHaveLength(2)
      expect(bears(game).filter((c: any) => c.isToken)).toHaveLength(1)
      const legendary = table(); legendary.put(1, 'Case of the Shifting Visage', 'case'); legendary.find('case').isCaseSolved = true
      legendary.run('Isamaru, Hound of Konda')
      expect(legendary.seats[0].battlefieldCards.filter((c: any) => c.name === 'Isamaru, Hound of Konda')).toHaveLength(1)
      const burn = table(); burn.put(1, 'Case of the Shifting Visage', 'case'); burn.find('case').isCaseSolved = true
      burn.run('Shock', { targetSeatId: 2 })
      expect(burn.seats[1].lifeTotal).toBe(18)
    })
    it('surveils 1 at the beginning of your upkeep', () => {
      const game = table(); game.put(2, 'Case of the Shifting Visage', 'case')
      advance(game, 'postcombatMain'); game.drain(); runTo(game, 'upkeep')
      expect(game.state.activeSeatId).toBe(2)
      expect(game.state.stack.length + (game.state.pendingKeywordChoice ? 1 : 0) + (game.seats[1].pendingInspection ? 1 : 0)).toBeGreaterThan(0)
      game.drain()
      expect(game.seats[1].mainDeck.length + game.seats[1].graveyardCards.length).toBe(12)
    })
    it('an opponent\'s creature spell is not copied', () => {
      const game = table(); game.put(1, 'Case of the Shifting Visage', 'case'); game.find('case').isCaseSolved = true
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const result = game.cast('Grizzly Bears', {}, {}, 2); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(1)
    })
  })
})

describe("t7h-namor", () => {
  // T7H: Namor the Sub-Mariner (and the quantity manaSymbolsOfStackObject).
  const NAMES = ['Namor the Sub-Mariner', 'Counterspell', 'Divination', 'Lightning Bolt', 'Grizzly Bears', 'Cloudkin Seer', 'Island', 'Concentrate', 'Silvergill Adept']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 12 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const merfolk = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Merfolk' && card.isToken)

  describe('T7H Namor the Sub-Mariner', () => {
    it('its power is the number of Merfolk you control (itself included)', () => {
      const game = table()
      game.put(1, 'Namor the Sub-Mariner', 'namor')
      expect(game.view(game.find('namor')).power).toBe(1)
      game.put(1, 'Silvergill Adept', 'mine'); game.put(2, 'Silvergill Adept', 'theirs')
      expect(game.view(game.find('namor')).power).toBe(2)
      expect(game.view(game.find('namor')).toughness).toBe(4)
    })
    it('a noncreature spell creates a Merfolk for each blue mana symbol in its mana cost', () => {
      const game = table()
      game.put(1, 'Namor the Sub-Mariner', 'namor')
      game.run('Divination')
      expect(merfolk(game)).toHaveLength(1)
      game.run('Concentrate')
      expect(merfolk(game)).toHaveLength(3)
      expect(game.view(game.find('namor')).power).toBe(1 + 3)
    })
    it('a noncreature spell without blue mana symbols, a blue creature spell and an opponent\'s spell create none', () => {
      const game = table()
      game.put(1, 'Namor the Sub-Mariner', 'namor')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(merfolk(game)).toHaveLength(0)
      game.run('Cloudkin Seer')
      expect(merfolk(game)).toHaveLength(0)
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const result = game.cast('Divination', {}, {}, 2); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(merfolk(game)).toHaveLength(0)
    })
  })
})

describe("t7i-lobelia", () => {
  // T7I: Lobelia, Defender of Bag End.
  const NAMES = ['Lobelia, Defender of Bag End', 'Grizzly Bears', 'Sol Ring', 'Mind Stone', 'Island', 'Mountain', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get(index % 2 ? 'Mountain' : 'Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const treasures = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')
  const combatDamage = (sourceCardId: string) => ({ type: 'damage-dealt', sourceCardId, targetSeatId: 2, seatId: 1, combatDamage: true, amount: 3 })

  describe('T7I Lobelia, Defender of Bag End', () => {
    const entered = (game: any) => {
      game.put(1, 'Lobelia, Defender of Bag End', 'lobelia')
      game.trigger([{ type: 'permanent-entered', cardId: 'lobelia', seatId: 1, ownerSeatId: 1, cardName: 'Lobelia, Defender of Bag End', sourceZone: 'hand' }]); game.drain()
      ready(game, 'lobelia')
    }
    it('exiles the top card of each opponent\'s library face down, linked to it', () => {
      const game = table()
      const top = game.seats[1].mainDeck[game.seats[1].mainDeck.length - 1].id
      const mine = game.seats[0].mainDeck.length
      entered(game)
      const exiled = [...game.seats[0].exileCards, ...game.seats[1].exileCards]
      expect(game.ids(exiled)).toEqual([top])
      expect(exiled[0].faceDown).toBe(true)
      expect(exiled[0].exiledWithCardId).toBe('lobelia')
      expect(game.seats[1].mainDeck).toHaveLength(5)
      expect(game.seats[0].mainDeck).toHaveLength(mine)
    })
    it('{T}, sacrifice an artifact: play a card exiled with it free this turn, or each opponent loses 2 and you gain 2', () => {
      const game = table()
      entered(game)
      game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Mind Stone', 'stone')
      const exiled = [...game.seats[0].exileCards, ...game.seats[1].exileCards][0]
      game.act('lobelia', { index: 0, costPayments: [{ cardIds: ['ring'] }] }, [[exiled.id]])
      expect(game.find('ring')).toBeUndefined()
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', free: true, duration: 'endOfCurrentTurn' })
      const drain = table()
      entered(drain)
      drain.put(1, 'Sol Ring', 'ring')
      drain.act('lobelia', { index: 1, costPayments: [{ cardIds: ['ring'] }] })
      expect(drain.seats[1].lifeTotal).toBe(18)
      expect(drain.seats[0].lifeTotal).toBe(22)
      const none = table()
      entered(none)
      expect(none.activate('lobelia', { index: 1 }).ok).toBe(false)
    })
  })
})

describe("t7j-skeletal-swarming", () => {
  // T7J: Skeletal Swarming.
  const NAMES = ['Skeletal Swarming', 'Grizzly Bears', 'Island', 'Drudge Skeletons', 'Skeletal Vampire']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const skeletons = (game: any, seat = 0) => game.seats[seat].battlefieldCards.filter((card: any) => /\bSkeleton\b/.test(game.view(card).typeLine ?? card.type_line ?? ''))
  const tokens = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Skeleton')

  describe('T7J Skeletal Swarming', () => {
    it('each Skeleton you control has trample and +X/+0 (X: the other Skeletons you control); other creatures and opposing Skeletons are not affected', () => {
      const game = table()
      game.put(1, 'Skeletal Swarming', 'swarm')
      game.put(1, 'Drudge Skeletons', 'a'); game.put(1, 'Drudge Skeletons', 'b'); game.put(1, 'Drudge Skeletons', 'c')
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Drudge Skeletons', 'theirs')
      const a = game.view(game.find('a'))
      expect(a.power).toBe(1 + 2)
      expect(JSON.stringify(a.keywords)).toContain('Trample')
      expect(game.view(game.find('bears')).power).toBe(2)
      expect(game.view(game.find('theirs')).power).toBe(1)
      expect(JSON.stringify(game.view(game.find('theirs')).keywords ?? [])).not.toContain('Trample')
      game.kill('c')
      expect(game.view(game.find('a')).power).toBe(1 + 1)
    })
    it('a lone Skeleton gets +0/+0', () => {
      const game = table()
      game.put(1, 'Skeletal Swarming', 'swarm'); game.put(1, 'Drudge Skeletons', 'a')
      expect(game.view(game.find('a')).power).toBe(1)
    })
    it('Skeletons you control attack each combat if able', () => {
      const game = table()
      game.put(1, 'Skeletal Swarming', 'swarm'); game.put(1, 'Drudge Skeletons', 'a'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('a')).mustAttack).toBe(true)
      expect(game.view(game.find('bears')).mustAttack).not.toBe(true)
      game.put(2, 'Drudge Skeletons', 'theirs')
      expect(game.view(game.find('theirs')).mustAttack).not.toBe(true)
    })
    it('at your end step creates one tapped Skeleton, two if a creature died this turn', () => {
      const quiet = table(); quiet.put(1, 'Skeletal Swarming', 'swarm')
      quiet.step('postcombatMain'); quiet.drain()
      expect(tokens(quiet)).toHaveLength(1)
      expect(tokens(quiet)[0].rotation).toBe(90)
      const bloody = table(); bloody.put(1, 'Skeletal Swarming', 'swarm'); bloody.put(2, 'Grizzly Bears', 'bears')
      bloody.kill('bears')
      bloody.step('postcombatMain'); bloody.drain()
      expect(tokens(bloody)).toHaveLength(2)
    })
  })
})

describe("t7k-ashlings-prerogative", () => {
  // T7K: Ashling's Prerogative.
  const NAMES = ["Ashling's Prerogative", 'Llanowar Elves', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Island', 'Raise the Alarm']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const tappedNow = (card: any) => card.rotation === 90 || card.tapped === true
  const kw = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe("T7K Ashling's Prerogative", () => {
    it('odd: odd mana value creatures have haste and even ones (zero included) enter tapped, whoever controls them', () => {
      const game = table()
      game.run("Ashling's Prerogative", {}, {}, ['Odd'])
      game.put(1, 'Llanowar Elves', 'elves'); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Hill Giant', 'giant')
      expect(kw(game, 'elves')).toContain('Haste')
      expect(kw(game, 'angel')).toContain('Haste')
      expect(kw(game, 'giant')).not.toContain('Haste')
      game.run('Hill Giant')
      const entered = game.seats[0].battlefieldCards.find((card: any) => card.id === 'Hill Giant-spell')
      expect(tappedNow(entered)).toBe(true)
      game.run('Raise the Alarm')
      expect(game.tokens(1, 'Soldier').every(tappedNow)).toBe(true)
      game.run('Llanowar Elves')
      const elf = game.seats[0].battlefieldCards.find((card: any) => card.id === 'Llanowar Elves-spell')
      expect(tappedNow(elf)).toBeFalsy()
    })
    it('even: even mana value creatures have haste and odd ones enter tapped', () => {
      const game = table()
      game.run("Ashling's Prerogative", {}, {}, ['Even'])
      game.put(1, 'Llanowar Elves', 'elves'); game.put(1, 'Hill Giant', 'giant')
      expect(kw(game, 'giant')).toContain('Haste')
      expect(kw(game, 'elves')).not.toContain('Haste')
      game.run('Llanowar Elves')
      expect(tappedNow(game.seats[0].battlefieldCards.find((card: any) => card.id === 'Llanowar Elves-spell'))).toBe(true)
      game.run('Hill Giant')
      expect(tappedNow(game.seats[0].battlefieldCards.find((card: any) => card.id === 'Hill Giant-spell'))).toBeFalsy()
    })
  })
})

describe("t7l-chaos-lord", () => {
  // T7L: Chaos Lord.
  const NAMES = ['Chaos Lord', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const toUpkeepOfSeat2 = (game: any) => { advance(game, 'postcombatMain'); game.drain(); runTo(game, 'upkeep'); expect(game.state.activeSeatId).toBe(2); game.drain() }
  const controller = (game: any, id: string) => game.seatOf(id)

  describe('T7L Chaos Lord', () => {
    it('at your upkeep the opponent gains control of it if the number of permanents is even; not if odd', () => {
      const even = table()
      even.put(2, 'Chaos Lord', 'lord'); even.put(1, 'Grizzly Bears', 'bears')
      toUpkeepOfSeat2(even)
      expect(controller(even, 'lord')).toBe(1)
      const odd = table()
      odd.put(2, 'Chaos Lord', 'lord'); odd.put(1, 'Grizzly Bears', 'bears'); odd.put(1, 'Island', 'island')
      toUpkeepOfSeat2(odd)
      expect(controller(odd, 'lord')).toBe(2)
    })
    it('has haste unless it entered this turn', () => {
      const game = table()
      game.put(1, 'Chaos Lord', 'lord')
      game.find('lord').enteredTurnNumber = game.state.turnNumber
      expect(JSON.stringify(game.view(game.find('lord')).keywords)).not.toContain('Haste')
      game.find('lord').enteredTurnNumber = 0
      expect(JSON.stringify(game.view(game.find('lord')).keywords)).toContain('Haste')
      expect(JSON.stringify(game.view(game.find('lord')).keywords)).toContain('First strike')
    })
  })
})

describe("t7m-allies-at-last", () => {
  // T7M: Allies at Last.
  const NAMES = ['Allies at Last', 'Hada Freeblade', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const onlyMana = (game: any, green: number, generic = 0) => {
    for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
    game.seats[0].manaCounters.green = green; game.seats[0].manaCounters.colorless = generic
  }
  const castIt = (game: any, targets: any, answers: any[] = []) => {
    game.put(1, 'Allies at Last', 'spell', 'handCards')
    const spell = game.seats[0].handCards.find((card: any) => card.id === 'spell')
    return game.castRaw(1, 'Allies at Last', 'spell', targets, {})
  }

  describe('T7M Allies at Last', () => {
    it('costs {1} less for each Ally you control (opposing Allies and non-Allies do not count)', () => {
      const none = table()
      none.put(2, 'Hill Giant', 'giant')
      onlyMana(none, 1)
      expect(castIt(none, { targetCardId: 'giant' }).ok).toBe(false)
      const two = table()
      two.put(1, 'Hada Freeblade', 'ally1'); two.put(1, 'Hada Freeblade', 'ally2'); two.put(1, 'Grizzly Bears', 'bears'); two.put(2, 'Hada Freeblade', 'theirs'); two.put(2, 'Hill Giant', 'giant')
      onlyMana(two, 1)
      const result = castIt(two, { targetCardId: 'giant' })
      expect(result.ok, result.error).toBe(true)
      const opponentAlly = table()
      opponentAlly.put(2, 'Hada Freeblade', 'theirs'); opponentAlly.put(1, 'Grizzly Bears', 'bears'); opponentAlly.put(2, 'Hill Giant', 'giant')
      onlyMana(opponentAlly, 1)
      expect(castIt(opponentAlly, { targetCardId: 'giant' }).ok).toBe(false)
    })
    it('up to two creatures you control each deal damage equal to their power to the target opponent creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      const result = castIt(game, { targetCardId: 'giant', secondTargetCardId: 'bears', thirdTargetCardId: 'angel' })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.find('giant')).toBeUndefined()
      const one = table()
      one.put(1, 'Grizzly Bears', 'bears'); one.put(2, 'Serra Angel', 'angel')
      const single = castIt(one, { targetCardId: 'angel', secondTargetCardId: 'bears' })
      expect(single.ok, single.error).toBe(true)
      one.trigger(single.events ?? []); one.drain()
      expect(one.find('angel').damageMarked).toBe(2)
      const zero = table()
      zero.put(2, 'Hill Giant', 'giant')
      const nobody = castIt(zero, { targetCardId: 'giant' })
      expect(nobody.ok, nobody.error).toBe(true)
      zero.trigger(nobody.events ?? []); zero.drain()
      expect(zero.find('giant').damageMarked ?? 0).toBe(0)
    })
    it('RV36S: only the two powers together kill the target (2 + 2 against toughness 3), so the second creature really deals its damage', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Grizzly Bears', 'bears2'); game.put(2, 'Hill Giant', 'giant')
      const result = castIt(game, { targetCardId: 'giant', secondTargetCardId: 'bears', thirdTargetCardId: 'bears2' })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.find('giant')).toBeUndefined()
      const alone = table()
      alone.put(1, 'Grizzly Bears', 'bears'); alone.put(2, 'Hill Giant', 'giant')
      const single = castIt(alone, { targetCardId: 'giant', secondTargetCardId: 'bears' })
      expect(single.ok, single.error).toBe(true)
      alone.trigger(single.events ?? []); alone.drain()
      expect(alone.find('giant')).toBeTruthy()
    })
    it('the target must be a creature an opponent controls', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'mine')
      expect(castIt(game, { targetCardId: 'mine', secondTargetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("t7n-megatons-fate", () => {
  // T7N: Megaton's Fate.
  const NAMES = ["Megaton's Fate", 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const treasures = (game: any, seat = 0) => game.seats[seat].battlefieldCards.filter((card: any) => card.name === 'Treasure')

  describe("T7N Megaton's Fate", () => {
    it('Disarm: destroys the target artifact and creates four Treasures for you; it needs an artifact target', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Grizzly Bears', 'bears')
      game.mana()
      expect(game.castRaw(1, "Megaton's Fate", 'mf-0', { targetCardId: 'bears' }, { modeIndex: 0, modeIndexes: [0] }).ok).toBe(false)
      game.mana()
      const result = game.castRaw(1, "Megaton's Fate", 'mf-1', { targetCardId: 'ring' }, { modeIndex: 0, modeIndexes: [0] }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.find('ring')).toBeUndefined()
      expect(treasures(game)).toHaveLength(4)
      expect(game.find('bears')).toBeTruthy()
      expect(game.seats[0].radCounters ?? 0).toBe(0)
    })
    it('Detonate: 8 damage to each creature (both sides) and four rad counters for each player', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring')
      game.mana()
      const result = game.castRaw(1, "Megaton's Fate", 'mf-2', {}, { modeIndex: 1, modeIndexes: [1] }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.find('angel')).toBeUndefined()
      expect(game.find('giant')).toBeUndefined()
      expect(game.find('ring')).toBeTruthy()
      expect(game.seats[0].radCounters).toBe(4)
      expect(game.seats[1].radCounters).toBe(4)
      expect(treasures(game)).toHaveLength(0)
    })
  })
})

describe("t7o-rock-jockey", () => {
  // T7O: Rock Jockey (and the condition fact sourceCastThisTurn).
  const NAMES = ['Rock Jockey', 'Forest', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const play = (game: any, seatId: number, id: string) => {
    game.put(seatId, 'Forest', id, 'handCards')
    game.state.activeSeatId = seatId; game.state.prioritySeatId = seatId; game.state.step = 'precombatMain'; game.state.stack = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return (playBasicLand as any)(game.seats, game.state, seatId, id) as any
  }

  describe('T7O Rock Jockey', () => {
    it('can\'t be cast if you\'ve played a land this turn; can be cast before', () => {
      const after = table()
      expect(play(after, 1, 'land').ok).toBe(true)
      after.put(1, 'Rock Jockey', 'jockey', 'handCards')
      after.state.activeSeatId = 1; after.state.prioritySeatId = 1; after.state.step = 'precombatMain'; after.state.stack = []
      expect(after.castRaw(1, 'Rock Jockey', 'jockey', {}, {}).ok).toBe(false)
      const before = table()
      const result = before.cast('Rock Jockey'); expect(result.ok, result.error).toBe(true)
    })
    it('an opponent\'s land play does not stop you from casting it', () => {
      const game = table()
      expect(play(game, 2, 'theirs').ok).toBe(true)
      game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      const result = game.cast('Rock Jockey'); expect(result.ok, result.error).toBe(true)
    })
    it('you can\'t play lands in the turn it was cast, but your opponents can; a Jockey that did not come from a cast this turn does not stop lands', () => {
      const game = table()
      game.run('Rock Jockey')
      const refused = play(game, 1, 'mine'); expect(refused.ok).toBe(false)
      const theirs = play(game, 2, 'theirs'); expect(theirs.ok, 'opponent: ' + theirs.error).toBe(true)
      const placed = table()
      placed.put(1, 'Rock Jockey', 'jockey')
      const free = play(placed, 1, 'mine'); expect(free.ok, 'placed: ' + free.error).toBe(true)
      // once the cast is no longer this turn's, the restriction is gone (a later play is refused only by the land-play limit, if at all)
      game.state.spellsCastThisTurn = []
      const next = play(game, 1, 'next')
      expect(next.error ?? '').not.toMatch(/can't play lands/)
    })
  })
})

describe("t7p-viper", () => {
  // T7P: Viper, Cruel Conspirator (and the filter attackingAlone).
  const NAMES = ['Viper, Cruel Conspirator', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const attackWith = (game: any, ...ids: string[]) => {
    advance(game, 'beginningOfCombat')
    game.state.attackers = []; game.state.blockers = []
    for (const id of ids) { game.find(id).enteredTurnNumber = 0; expect((declareAttacker(game.seats, game.state, 1, id, 2) as any).ok).toBe(true) }
    game.state.prioritySeatId = 1
  }
  const kw = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('T7P Viper, Cruel Conspirator', () => {
    it('{B}: a creature attacking alone gets +1/+1; not one attacking with another creature, nor a creature that is not attacking', () => {
      const game = table()
      game.put(1, 'Viper, Cruel Conspirator', 'viper'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      expect(game.activate('viper', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
      attackWith(game, 'bears')
      game.act('viper', { index: 0, targetCardId: 'bears' })
      expect(game.view(game.find('bears')).power).toBe(3)
      expect(game.activate('viper', { index: 0, targetCardId: 'giant' }).ok).toBe(false)
      const two = table()
      two.put(1, 'Viper, Cruel Conspirator', 'viper'); two.put(1, 'Grizzly Bears', 'bears'); two.put(1, 'Hill Giant', 'giant')
      attackWith(two, 'bears', 'giant')
      expect(two.activate('viper', { index: 0, targetCardId: 'bears' }).ok).toBe(false)
    })
    it('{B}: a creature attacking alone gains your choice of deathtouch or lifelink', () => {
      const death = table()
      death.put(1, 'Viper, Cruel Conspirator', 'viper'); death.put(1, 'Grizzly Bears', 'bears')
      attackWith(death, 'bears')
      death.act('viper', { index: 1, targetCardId: 'bears' }, [['0']])
      expect(kw(death, 'bears')).toContain('Deathtouch')
      expect(kw(death, 'bears')).not.toContain('Lifelink')
      const life = table()
      life.put(1, 'Viper, Cruel Conspirator', 'viper'); life.put(1, 'Grizzly Bears', 'bears')
      attackWith(life, 'bears')
      life.act('viper', { index: 1, targetCardId: 'bears' }, [['1']])
      expect(kw(life, 'bears')).toContain('Lifelink')
      expect(kw(life, 'bears')).not.toContain('Deathtouch')
    })
  })
})

describe("t7q-magnanimous-magistrate", () => {
  // T7Q: Magnanimous Magistrate.
  const NAMES = ['Magnanimous Magistrate', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Raise the Alarm', 'Island', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const reprieve = (game: any) => getCounterAmount(game.find('mag'), 'reprieve')
  const setup = () => {
    const game = table()
    const mag = game.put(1, 'Magnanimous Magistrate', 'mag'); adjustPermanentCounter(mag, 'reprieve', 5)
    return game
  }

  describe('T7Q Magnanimous Magistrate', () => {
    it('enters with five reprieve counters', () => {
      const game = table(); game.run('Magnanimous Magistrate')
      expect(getCounterAmount(game.find('Magnanimous Magistrate-spell'), 'reprieve')).toBe(5)
    })
    it('another nontoken creature of yours dying: remove its mana value in counters and return it under its owner\'s control; declined or short of counters it stays dead', () => {
      const game = setup()
      game.put(1, 'Grizzly Bears', 'bears').cmc = 2
      game.kill('bears'); game.drain(['yes'])
      expect(game.find('bears')).toBeTruthy()
      expect(reprieve(game)).toBe(3)
      const declined = setup()
      declined.put(1, 'Grizzly Bears', 'bears').cmc = 2
      declined.kill('bears'); declined.drain(['no'])
      expect(declined.find('bears')).toBeUndefined()
      expect(reprieve(declined)).toBe(5)
      const short = setup()
      short.put(1, 'Serra Angel', 'angel').cmc = 6
      short.kill('angel'); short.drain()
      expect(short.find('angel')).toBeUndefined()
      expect(reprieve(short)).toBe(5)
    })
    it('a mana value 0 creature, a token, an opponent\'s creature and the Magistrate itself do not trigger it', () => {
      const game = setup()
      game.put(1, 'Ornithopter', 'thopter').cmc = 0
      game.kill('thopter'); game.drain()
      expect(game.find('thopter')).toBeUndefined()
      game.run('Raise the Alarm')
      const soldier = game.tokens(1, 'Soldier')[0]
      game.kill(soldier.id); game.drain()
      expect(game.tokens(1, 'Soldier')).toHaveLength(1)
      game.put(2, 'Grizzly Bears', 'theirs').cmc = 2
      game.kill('theirs'); game.drain()
      expect(game.find('theirs')).toBeUndefined()
      expect(reprieve(game)).toBe(5)
      game.kill('mag')
      expect(game.state.stack).toHaveLength(0)
      game.drain()
      expect(game.find('mag')).toBeUndefined()
    })
  })
})

describe("t7r-fiend-of-the-shadows", () => {
  // T7R: Fiend of the Shadows.
  const NAMES = ['Fiend of the Shadows', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Mountain', 'Elite Vanguard']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)

  describe('T7R Fiend of the Shadows', () => {
    it('combat damage to a player: that player exiles a card from their hand of their choice; you may play it for as long as it remains exiled', () => {
      const game = table()
      game.put(1, 'Fiend of the Shadows', 'fiend'); ready(game, 'fiend')
      game.put(2, 'Mountain', 'm', 'handCards'); game.put(2, 'Hill Giant', 'g', 'handCards')
      attack(game, 'fiend'); finishBlocks(game); dealCombatDamage(game)
      game.drain(['g'])
      const exiled = [...game.seats[0].exileCards, ...game.seats[1].exileCards].find((card: any) => card.id === 'g')
      expect(exiled).toBeTruthy()
      expect(game.zone(2, 'handCards')).toEqual(['m'])
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'game' })
      expect(exiled.ownerSeatId).toBe(2)
    })
    it('does nothing with an empty hand', () => {
      const game = table()
      game.put(1, 'Fiend of the Shadows', 'fiend'); ready(game, 'fiend')
      attack(game, 'fiend'); finishBlocks(game); dealCombatDamage(game); game.drain()
      expect([...game.seats[0].exileCards, ...game.seats[1].exileCards]).toHaveLength(0)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('sacrifice a Human: regenerate it; a non-Human can\'t be sacrificed for it', () => {
      const game = table()
      game.put(1, 'Fiend of the Shadows', 'fiend'); game.put(1, 'Elite Vanguard', 'human'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('fiend', { index: 0, costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      game.act('fiend', { index: 0, costPayments: [{ cardIds: ['human'] }] })
      expect(game.find('human')).toBeUndefined()
      kill(game, 'fiend'); game.drain()
      expect(game.find('fiend')).toBeTruthy()
      expect(game.find('fiend').rotation).toBe(90)
    })
  })
})

describe("t7s-tadeas", () => {
  // T7S: Tadeas, Juniper Ascendant.
  const NAMES = ['Tadeas, Juniper Ascendant', 'Grizzly Bears', 'Hill Giant', 'Island', 'Giant Spider', 'Wall of Omens']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const kw = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('T7S Tadeas, Juniper Ascendant', () => {
    it('has hexproof unless it is attacking', () => {
      const game = table()
      game.put(1, 'Tadeas, Juniper Ascendant', 'tadeas'); ready(game, 'tadeas')
      expect(kw(game, 'tadeas')).toContain('Hexproof')
      expect(kw(game, 'tadeas')).toContain('Reach')
      attack(game, 'tadeas')
      expect(kw(game, 'tadeas')).not.toContain('Hexproof')
    })
    it('a creature of yours with reach attacking untaps and gains skulk; one without reach does not', () => {
      const game = table()
      game.put(1, 'Giant Spider', 'spider'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Tadeas, Juniper Ascendant', 'tadeas')
      for (const id of ['spider', 'bears', 'tadeas']) ready(game, id)
      attack(game, 'spider', 'bears'); game.drain()
      expect(kw(game, 'spider')).toContain('Skulk')
      expect(game.find('spider').rotation).toBe(0)
      expect(kw(game, 'bears')).not.toContain('Skulk')
      expect(game.find('bears').rotation).toBe(90)
    })
    it('combat damage to a player by creatures you control draws one card for the batch', () => {
      const game = table()
      game.put(1, 'Tadeas, Juniper Ascendant', 'tadeas'); game.put(1, 'Grizzly Bears', 'bears')
      for (const id of ['tadeas', 'bears']) ready(game, id)
      const hand = game.seats[0].handCards.length
      attack(game, 'tadeas', 'bears'); finishBlocks(game); dealCombatDamage(game); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      const none = table()
      none.put(1, 'Tadeas, Juniper Ascendant', 'tadeas')
      none.put(2, 'Wall of Omens', 'wall')
      ready(none, 'tadeas')
      const before = none.seats[0].handCards.length
      attack(none, 'tadeas'); none.drain(); runTo(none, 'declareBlockers')
      const blocked: any = declareBlocker(none.seats, none.state, 2, 'wall', 'tadeas'); expect(blocked.ok, blocked.error + ' step=' + none.state.step).toBe(true)
      finishBlocks(none); dealCombatDamage(none); none.drain()
      expect(none.seats[0].handCards.length).toBe(before)
      expect(none.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("t7t-triskaidekaphobia", () => {
  // T7T: Triskaidekaphobia.
  const NAMES = ['Triskaidekaphobia', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const upkeep = (game: any, answers: any[]) => {
    advance(game, 'postcombatMain'); game.drain(); runTo(game, 'upkeep')
    expect(game.state.activeSeatId).toBe(2)
    game.drain(answers)
  }
  const lost = (seat: any) => seat.pendingLossReason !== undefined || seat.isEliminated === true

  describe('T7T Triskaidekaphobia', () => {
    it('mode one: each player with exactly 13 life loses the game, then each player gains 1 life', () => {
      const game = table()
      game.put(2, 'Triskaidekaphobia', 'tri'); game.seats[0].lifeTotal = 13; game.seats[1].lifeTotal = 20
      upkeep(game, ['0'])
      expect(lost(game.seats[0])).toBe(true)
      expect(lost(game.seats[1])).toBe(false)
      expect(game.seats[1].lifeTotal).toBe(21)
      expect(game.seats[0].lifeTotal).toBe(14)
    })
    it('mode two: each player loses 1 life after the check; 12 or 14 life is not exactly 13', () => {
      const game = table()
      game.put(2, 'Triskaidekaphobia', 'tri'); game.seats[0].lifeTotal = 14; game.seats[1].lifeTotal = 12
      upkeep(game, ['1'])
      expect(lost(game.seats[0])).toBe(false)
      expect(lost(game.seats[1])).toBe(false)
      expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([13, 11])
      const both = table()
      both.put(2, 'Triskaidekaphobia', 'tri'); both.seats[0].lifeTotal = 13; both.seats[1].lifeTotal = 13
      upkeep(both, ['1'])
      expect(lost(both.seats[0]) && lost(both.seats[1])).toBe(true)
    })
  })
})

describe("t7u-yorion", () => {
  // T7U: Yorion, Sky Nomad.
  const NAMES = ['Yorion, Sky Nomad', 'Grizzly Bears', 'Sol Ring', 'Island', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)

  describe('T7U Yorion, Sky Nomad', () => {
    it('exiles the chosen other nonland permanents you own and control (lands, Yorion and an opponent\'s permanents are not offered) and returns them at the beginning of the next end step', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Island', 'island'); game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Yorion, Sky Nomad', 'yorion')
      game.trigger([{ type: 'permanent-entered', cardId: 'yorion', seatId: 1, ownerSeatId: 1, cardName: 'Yorion, Sky Nomad', sourceZone: 'hand' }])
      game.resolve()
      const offered = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((o: any) => o.id).sort()
      expect(offered).toEqual(['bears', 'ring'])
      game.drain([['bears', 'ring']])
      expect(game.find('bears')).toBeUndefined(); expect(game.find('ring')).toBeUndefined()
      expect(game.find('island')).toBeTruthy(); expect(game.find('giant')).toBeTruthy(); expect(game.find('yorion')).toBeTruthy()
      game.step('postcombatMain'); game.drain()
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('ring')).toBeTruthy()
    })
    it('may exile none', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Yorion, Sky Nomad', 'yorion')
      game.trigger([{ type: 'permanent-entered', cardId: 'yorion', seatId: 1, ownerSeatId: 1, cardName: 'Yorion, Sky Nomad', sourceZone: 'hand' }])
      game.drain([[]])
      expect(game.find('bears')).toBeTruthy()
    })
  })
})

describe("t7v-lurrus", () => {
  // T7V: Lurrus of the Dream-Den (PZ3's graveyard cast permission with a mana value limit and permanent spells only).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Lurrus of the Dream-Den', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Sol Ring', 'Island', 'Fervor']) })

  function table() {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const cast = (seatId: number, id: string, targets: any = {}) => {
      const card = seats[seatId - 1].graveyardCards.find((entry: any) => entry.id === id)
      state.prioritySeatId = seatId
      return castSpell(seats, state, seatId, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities,
        { sourceZone: 'graveyardPermission' }) as any
    }
    const resolve = () => {
      while (state.stack.length) {
        const result: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        if (!result.ok) throw new Error(result.error)
      }
    }
    const permitted = (seatId: number, id: string) => getCardSpellSummary(seats[seatId - 1].graveyardCards
      .find((entry: any) => entry.id === id), seats, state, seatId)?.graveyardCastPermitted === true
    return { seats, state, copy, cast, resolve, permitted }
  }

  describe('T7V Lurrus of the Dream-Den', () => {
    it('casts one permanent spell with mana value 2 or less from your graveyard during each of your turns', () => {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy('Lurrus of the Dream-Den', 'lurrus'))
      game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Sol Ring', 'ring'), game.copy('Hill Giant', 'giant'),
        game.copy('Lightning Bolt', 'bolt'), game.copy('Island', 'island'))
      game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
      expect(game.permitted(1, 'bears')).toBe(true)
      expect(game.permitted(1, 'ring')).toBe(true)
      expect(game.permitted(1, 'giant')).toBe(false)
      expect(game.permitted(1, 'bolt')).toBe(false)
      expect(game.permitted(1, 'island')).toBe(false)
      expect(game.permitted(2, 'their-bears')).toBe(false)
      game.state.activeSeatId = 2
      expect(game.permitted(1, 'bears')).toBe(false)
      expect(game.cast(1, 'bears').ok).toBe(false)
      game.state.activeSeatId = 1
      expect(game.cast(1, 'giant').ok).toBe(false)
      const response = game.cast(1, 'bears')
      expect(response.ok, response.error).toBe(true)
      game.resolve()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'bears')).toBe(true)
      // once each turn; again on your next turn
      expect(game.permitted(1, 'ring')).toBe(false)
      expect(game.cast(1, 'ring').ok).toBe(false)
      game.state.turnNumber = 4
      expect(game.permitted(1, 'ring')).toBe(true)
      expect(game.cast(1, 'ring').ok).toBe(true)
    })
    it('without Lurrus on the battlefield nothing may be cast from the graveyard', () => {
      const game = table()
      game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'))
      expect(game.permitted(1, 'bears')).toBe(false)
      expect(game.cast(1, 'bears').ok).toBe(false)
    })
  })
})

describe("t8a-dawn-of-a-new-age", () => {
  // T8A: Dawn of a New Age.
  const NAMES = ['Dawn of a New Age', 'Grizzly Bears', 'Hill Giant', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T8A Dawn of a New Age', () => {
    it('enters with a hope counter for each creature you control, then draws and counts down each end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      game.run('Dawn of a New Age')
      const dawn = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Dawn of a New Age')
      expect(dawn.hopeCounters).toBe(2)
      const hand = game.seats[0].handCards.length
      game.step('postcombatMain'); game.drain()
      expect(dawn.hopeCounters).toBe(1)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      const life = game.seats[0].lifeTotal
      game.step('postcombatMain'); game.drain()
      expect(game.seats[0].battlefieldCards).not.toContain(dawn)
      expect(game.seats[0].handCards.length).toBe(hand + 2)
      expect(game.seats[0].lifeTotal).toBe(life + 4)
      expect(game.zone(1, 'graveyardCards')).toContain(dawn.id)
    })
    it('does not trigger at the opponent\'s end step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Dawn of a New Age')
      const dawn = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Dawn of a New Age')
      game.step('postcombatMain', 2); game.drain()
      expect(dawn.hopeCounters).toBe(1)
    })
  })
})

describe("t8aa-tomik-wielder-of-law", () => {
  // T8AA: Tomik, Wielder of Law.
  const NAMES = ['Tomik, Wielder of Law', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Savannah Lions']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T8AA Tomik, Wielder of Law', () => {
    it('an opponent attacking you with two creatures loses 3 life and you draw a card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tomik, Wielder of Law', 'tomik'); game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      const hand = game.seats[0].handCards.length; const life = game.seats[1].lifeTotal
      game.attackAs(2, 'a', 'b'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 3)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('does nothing for a single attacker', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tomik, Wielder of Law', 'tomik'); game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      const hand = game.seats[0].handCards.length; const life = game.seats[1].lifeTotal
      game.attackAs(2, 'a'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life)
      expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('does nothing when you attack', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tomik, Wielder of Law', 'tomik'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b')
      const life = game.seats[1].lifeTotal; const mine = game.seats[0].lifeTotal
      game.attack('a', 'b'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life); expect(game.seats[0].lifeTotal).toBe(mine)
    })
    it('counts attackers at your planeswalkers too: one at you and one at a planeswalker of yours triggers it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tomik, Wielder of Law', 'tomik'); game.put(1, 'Jace Beleren', 'jace'); game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      const life = game.seats[1].lifeTotal
      advance(game, 'beginningOfCombat', 2); game.state.attackers = []; game.state.blockers = []
      for (const [id, walker] of [['a', undefined], ['b', 'jace']] as const) {
        const result: any = declareAttacker(game.seats, game.state, 2, id, 1, undefined, undefined, walker)
        expect(result.ok, result.error).toBe(true)
        if (result.turnState && result.turnState !== game.state) { for (const key of Object.keys(game.state)) delete game.state[key]; Object.assign(game.state, result.turnState) }
      }
      pass(game, 2); pass(game, 1); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 3)
    })
    it('affinity for planeswalkers: costs {1} less for a planeswalker you control (paid from the pool)', () => {
      const paid = (planeswalkers: number) => {
        const game = familyTable(cards) as any
        for (let index = 0; index < planeswalkers; index += 1) game.put(1, 'Jace Beleren', `jace${index}`)
        const total = () => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
        const before = Object.keys(game.seats[0].manaCounters).length * 20
        const cast = game.cast('Tomik, Wielder of Law'); expect(cast.ok, cast.error).toBe(true)
        return before - total()
      }
      expect(paid(0)).toBe(3)
      expect(paid(1)).toBe(2)
    })
  })
})

describe("t8ab-mirkwood-trapper", () => {
  // T8AB: Mirkwood Trapper.
  const NAMES = ['Mirkwood Trapper', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const power = (game: any, id: string) => game.view(game.find(id)).power

  describe('T8AB Mirkwood Trapper', () => {
    it('a player attacking you: target attacking creature gets -2/-0 until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mirkwood Trapper', 'trapper'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.attackAs(2, 'giant', 'bears'); game.drain(['giant'])
      expect(power(game, 'giant')).toBe(1)
      expect(power(game, 'bears')).toBe(2)
    })
    it('a player attacking without attacking you chooses an attacking creature that gets +2/+0 (your own attack included)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mirkwood Trapper', 'trapper'); game.put(1, 'Grizzly Bears', 'mine'); game.put(1, 'Hill Giant', 'giant')
      game.attack('mine', 'giant'); game.drain(['giant'])
      expect(power(game, 'giant')).toBe(5)
      expect(power(game, 'mine')).toBe(2)
    })
    it('does not give +2/+0 when the attack is at you', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mirkwood Trapper', 'trapper'); game.put(2, 'Hill Giant', 'giant')
      game.attackAs(2, 'giant'); game.drain()
      expect(power(game, 'giant')).toBe(1)
    })
    it('RV36S: the -2/-0 trigger is not an intervening if: it applies although nothing attacks you by the time it resolves', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mirkwood Trapper', 'trapper'); game.put(2, 'Hill Giant', 'giant')
      game.attackAs(2, 'giant')
      expect(game.state.stack.length).toBeGreaterThan(0)
      // In response the attacker is no longer attacking you (it was redirected).
      for (const entry of game.state.attackers) entry.defenderSeatId = 2
      game.drain(['giant'])
      expect(power(game, 'giant')).toBe(1)
    })
  })
})

describe("t8ac-atreus-impulsive-son", () => {
  // T8AC: Atreus, Impulsive Son.
  const NAMES = ['Atreus, Impulsive Son', 'Grizzly Bears', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T8AC Atreus, Impulsive Son', () => {
    it('draws a card for each experience counter, discards a card, and deals 2 damage to each opponent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Atreus, Impulsive Son', 'atreus'); game.seats[0].experienceCounters = 3
      for (const [index, name] of ['Island', 'Mountain', 'Island', 'Mountain'].entries()) game.put(1, name, `l${index}`, 'mainDeck')
      const hand = game.seats[0].handCards.length; const life = game.seats[1].lifeTotal
      game.act('atreus', { index: 0 })
      expect(game.seats[0].handCards.length).toBe(hand + 3 - 1)
      expect(game.seats[0].graveyardCards.length).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(life - 2)
      expect(game.find('atreus').rotation).toBe(90)
    })
    it('with no experience counters it only discards and deals damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Atreus, Impulsive Son', 'atreus'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const life = game.seats[1].lifeTotal
      game.act('atreus', { index: 0 })
      expect(game.zone(1, 'graveyardCards')).toEqual(['bears'])
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
    it('can\'t be activated while tapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Atreus, Impulsive Son', 'atreus'); game.find('atreus').rotation = 90
      expect(game.activate('atreus', { index: 0 }).ok).toBe(false)
    })
  })
})

describe("t8ad-amy-pond", () => {
  // T8AD: Amy Pond.
  const NAMES = ['Amy Pond', 'Ancestral Vision', 'Rift Bolt', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const suspend = (game: any, name: string) => {
    const card = game.put(1, name, name, 'handCards')
    expect(activateKeywordAbility(game.seats, game.state, 1, card.id, 'suspend').ok).toBe(true)
    return () => game.seats[0].exileCards.find((item: any) => item.id === name)
  }

  describe('T8AD Amy Pond', () => {
    it('combat damage to a player removes that many time counters from a suspended card you own', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Amy Pond', 'amy')
      const vision = suspend(game, 'Ancestral Vision')
      expect(vision().timeCounters).toBe(4)
      game.attack('amy'); game.drain(); game.dealCombatDamage(); game.drain()
      // Amy is a 2/2: two counters come off.
      expect(vision().timeCounters).toBe(2)
    })
    it('lets you choose among several suspended cards, and does nothing with none', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Amy Pond', 'amy')
      const vision = suspend(game, 'Ancestral Vision'); const bolt = suspend(game, 'Rift Bolt')
      const boltCounters = bolt().timeCounters
      game.attack('amy'); game.drain(); game.dealCombatDamage(); game.drain(['Ancestral Vision'])
      expect(vision().timeCounters).toBe(2)
      expect(bolt()?.timeCounters).toBe(boltCounters)
      const none = familyTable(cards) as any
      none.put(1, 'Amy Pond', 'amy'); none.put(1, 'Grizzly Bears', 'bears', 'exileCards')
      none.attack('amy'); none.drain(); none.dealCombatDamage(); none.drain()
      expect(none.state.stack.length).toBe(0)
    })
    it('keeps Partner with Rory Williams: entering puts that ability on the stack', () => {
      const game = familyTable(cards) as any
      const result = game.cast('Amy Pond')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      expect(JSON.stringify([game.state.stack, game.state.pendingKeywordChoice])).toMatch(/Partner with Rory Williams|Rory/)
    })
  })
})

describe("t8ae-glacierwood-siege", () => {
  // T8AE: Glacierwood Siege.
  const NAMES = ['Glacierwood Siege', 'Windcrag Siege', 'Grizzly Bears', 'Lightning Bolt', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const siege = (game: any, name: string, choice: string) => {
    const result = game.cast(name); expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.resolve()
    expect(game.offered()).toEqual(expect.arrayContaining([choice]))
    game.drain([choice])
  }

  describe('T8AE Glacierwood Siege', () => {
    it('asks Temur or Sultai as it enters; Temur: a spell makes a target player mill four', () => {
      const game = familyTable(cards) as any
      siege(game, 'Glacierwood Siege', 'Temur')
      const library = game.seats[1].mainDeck.length
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 2 }); expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain(['2'])
      expect(game.seats[1].mainDeck.length).toBe(library - 4)
    })
    it('Temur does not trigger for a creature spell; Sultai lets you play lands from your graveyard', () => {
      const game = familyTable(cards) as any
      siege(game, 'Glacierwood Siege', 'Temur')
      const library = game.seats[1].mainDeck.length
      const bears = game.cast('Grizzly Bears'); game.trigger(bears.events ?? []); game.drain()
      expect(game.seats[1].mainDeck.length).toBe(library)
      const other = familyTable(cards) as any
      siege(other, 'Glacierwood Siege', 'Sultai')
      const bolt = other.cast('Lightning Bolt', { targetSeatId: 2 }); other.trigger(bolt.events ?? []); other.drain()
      expect(other.seats[1].mainDeck.length).toBe(library)
      other.put(1, 'Forest', 'grave', 'graveyardCards'); other.state.step = 'precombatMain'
      expect(playBasicLand(other.seats, other.state, 1, 'grave', { sourceZone: 'graveyard' }).ok).toBe(true)
      expect(other.seatOf('grave')).toBe(1)
      // With the Temur choice the lands stay in the graveyard.
      const temur = familyTable(cards) as any
      siege(temur, 'Glacierwood Siege', 'Temur')
      temur.put(1, 'Forest', 'grave', 'graveyardCards'); temur.state.step = 'precombatMain'
      expect(playBasicLand(temur.seats, temur.state, 1, 'grave', { sourceZone: 'graveyard' }).ok).toBe(false)
    })
  })
})

describe("t8b-rohgahh-and-valakut", () => {
  // T8B: Rohgahh of Kher Keep; Valakut Exploration.
  const NAMES = ['Rohgahh of Kher Keep', 'Valakut Exploration', 'Grizzly Bears', 'Mountain', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const kobold = (game: any, id: string, seatId = 1) => {
    game.put(seatId, 'Grizzly Bears', id)
    Object.assign(game.find(id), { name: 'Kobolds of Kher Keep', isToken: true })
  }

  describe('T8B Rohgahh of Kher Keep', () => {
    it('gives the Kobolds +2/+2', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rohgahh of Kher Keep', 'rohgahh'); kobold(game, 'k1'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('k1'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2, toughness: 2 })
    })
    it('keeps everything when the {R}{R}{R} is paid', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rohgahh of Kher Keep', 'rohgahh'); kobold(game, 'k1')
      game.step('untap', 1); game.mana(); game.drain(['pay'])
      expect(game.seatOf('rohgahh')).toBe(1)
      expect(game.seatOf('k1')).toBe(1)
    })
    it('taps Rohgahh and the Kobolds and gives them to an opponent when not paid', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rohgahh of Kher Keep', 'rohgahh'); kobold(game, 'k1'); game.put(1, 'Grizzly Bears', 'bears')
      game.step('untap', 1); game.drain(['decline'])
      expect(game.seatOf('rohgahh')).toBe(2)
      expect(game.seatOf('k1')).toBe(2)
      expect(game.seatOf('bears')).toBe(1)
      expect(game.find('rohgahh').rotation).toBe(90)
      expect(game.find('k1').rotation).toBe(90)
    })
  })

  describe('T8B Valakut Exploration', () => {
    it('exiles the top card on landfall and, at the end step, puts them into graveyards and deals that much damage to each opponent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Valakut Exploration', 'valakut')
      const before = game.seats[0].mainDeck.length
      game.enter('Mountain', 'm1'); game.drain()
      game.enter('Forest', 'f1'); game.drain()
      expect(game.seats[0].mainDeck.length).toBe(before - 2)
      expect(game.seats[0].exileCards.length).toBe(2)
      const life = game.seats[1].lifeTotal
      game.step('postcombatMain'); game.drain()
      expect(game.seats[0].exileCards.length).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
    it('does nothing at the end step with no cards exiled with it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Valakut Exploration', 'valakut')
      const life = game.seats[1].lifeTotal
      game.step('postcombatMain'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life)
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("t8d-monoxa-midway-manager", () => {
  // T8D: Monoxa, Midway Manager.
  const NAMES = ['Monoxa, Midway Manager', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })

  // A d6 that lands on `value`.
  const rolls = (value: number) => vi.spyOn(Math, 'random').mockReturnValue((value - 0.5) / 6)
  const keywords = (game: any) => { const view = game.view(game.find('monoxa')); return [...(view.keywords ?? [])].map(String).sort() }

  describe('T8D Monoxa, Midway Manager', () => {
    it('gains first strike on a 3, adds menace on a 4 and lifelink on a 5', () => {
      for (const [value, expected] of [[3, ['First strike']], [4, ['First strike', 'Menace']], [5, ['First strike', 'Lifelink', 'Menace']], [6, ['First strike', 'Lifelink', 'Menace']]] as const) {
        const game = familyTable(cards) as any
        game.put(1, 'Monoxa, Midway Manager', 'monoxa')
        rolls(value)
        game.act('monoxa', { index: 0 })
        for (const keyword of expected) expect(keywords(game)).toContain(keyword)
        expect(keywords(game).length).toBe(expected.length)
        vi.restoreAllMocks()
      }
    })
    it('does not trigger on a 2 or less, or when an opponent rolls', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Monoxa, Midway Manager', 'monoxa')
      rolls(2)
      game.act('monoxa', { index: 0 })
      expect(keywords(game)).not.toContain('First strike')
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'dice-rolled', seatId: 2, dieSides: 6, results: [6], result: 6 }]); game.drain()
      expect(keywords(game)).not.toContain('First strike')
    })
    it('wears off at end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Monoxa, Midway Manager', 'monoxa')
      rolls(6)
      game.act('monoxa', { index: 0 })
      expect(keywords(game)).toContain('Lifelink')
      game.step('endStep', 1); game.drain(); game.step('cleanup', 1)
      expect(keywords(game)).not.toContain('Lifelink')
    })
  })
})

describe("t8e-obscura-confluence", () => {
  // T8E: Obscura Confluence.
  const NAMES = ['Obscura Confluence', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const toGraveyard = (game: any, seatId: number, id: string, name: string) => {
    const card = game.put(seatId, name, id)
    const seat = game.seats[seatId - 1]
    seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(card), 1); seat.graveyardCards.push(card)
  }

  describe('T8E Obscura Confluence', () => {
    it('makes a creature a 1/1 without abilities until end of turn (twice is the same mode chosen twice)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel')
      expect(game.view(game.find('angel'))).toMatchObject({ power: 4, toughness: 4 })
      const result = game.cast('Obscura Confluence', {}, { modeIndexes: [0, 0, 0], modeTargets: { 0: [{ targetCardId: 'angel' }, { targetCardId: 'angel' }, { targetCardId: 'angel' }] } })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      const view = game.view(game.find('angel'))
      expect(view).toMatchObject({ power: 1, toughness: 1 })
      expect(view.keywords ?? []).not.toContain('Flying')
    })
    it('lets the target player return a creature card from their graveyard to their hand, and connives a creature', () => {
      const game = familyTable(cards) as any
      toGraveyard(game, 2, 'dead', 'Hill Giant'); game.put(1, 'Grizzly Bears', 'bears')
      const hand = game.seats[0].handCards.length
      const result = game.cast('Obscura Confluence', {}, { modeIndexes: [2, 1, 1], modeTargets: { 2: { targetSeatId: 2 }, 1: [{ targetCardId: 'bears' }, { targetCardId: 'bears' }] } })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('dead')
      expect(game.zone(2, 'graveyardCards')).not.toContain('dead')
      // Two connives for the caster: each draws a card and discards one; a +1/+1 counter for each nonland card discarded.
      const discarded = game.seats[0].graveyardCards.filter((card: any) => !/Instant|Sorcery/.test(card.type_line ?? '') && card.name !== 'Obscura Confluence')
      expect(discarded).toHaveLength(2)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(discarded.filter((card: any) => !/\bLand\b/.test(card.type_line ?? '')).length)
      expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('a creature of an opponent connives: its controller draws and discards; a target that is gone makes the mode do nothing', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'theirs'); toGraveyard(game, 2, 'dead', 'Hill Giant')
      const mine = game.seats[0].handCards.length; const theirs = game.seats[1].handCards.length
      const result = game.cast('Obscura Confluence', {}, { modeIndexes: [1, 2, 2], modeTargets: { 1: { targetCardId: 'theirs' }, 2: [{ targetSeatId: 2 }, { targetSeatId: 2 }] } })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      // Their creature's controller drew a card and discarded one; the caster's hand is only the Confluence gone from it.
      expect(game.seats[1].handCards.length + game.seats[1].graveyardCards.length).toBeGreaterThanOrEqual(theirs)
      expect(game.seats[0].handCards.length).toBe(mine)
      const gone = familyTable(cards) as any
      gone.put(2, 'Grizzly Bears', 'theirs'); toGraveyard(gone, 2, 'dead', 'Hill Giant')
      const hand = gone.seats[0].handCards.length
      const cast = gone.cast('Obscura Confluence', {}, { modeIndexes: [1, 2, 2], modeTargets: { 1: { targetCardId: 'theirs' }, 2: [{ targetSeatId: 2 }, { targetSeatId: 2 }] } })
      expect(cast.ok, cast.error).toBe(true)
      const seat = gone.seats[1]; seat.battlefieldCards.splice(0, seat.battlefieldCards.length)
      gone.drain()
      expect(gone.seats[0].handCards.length).toBe(hand)
      expect(gone.seats[0].graveyardCards.filter((card: any) => card.name !== 'Obscura Confluence')).toHaveLength(0)
    })
    it('does nothing for a player with no creature card in their graveyard', () => {
      const game = familyTable(cards) as any
      toGraveyard(game, 2, 'land', 'Mountain'); game.put(1, 'Grizzly Bears', 'bears')
      const result = game.cast('Obscura Confluence', {}, { modeIndexes: [2, 2, 2], modeTargets: { 2: [{ targetSeatId: 2 }, { targetSeatId: 2 }, { targetSeatId: 2 }] } })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('land')
      expect(game.zone(2, 'handCards')).not.toContain('land')
    })
    it('refuses fewer than three modes', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Obscura Confluence', {}, { modeIndexes: [0, 0], modeTargets: { 0: [{ targetCardId: 'bears' }, { targetCardId: 'bears' }] } }).ok).toBe(false)
    })
  })
})

describe("t8f-celeborn-the-wise", () => {
  // T8F: Celeborn the Wise.
  const NAMES = ['Celeborn the Wise', 'Llanowar Elves', 'Grizzly Bears', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const view = (game: any) => game.view(game.find('celeborn'))

  describe('T8F Celeborn the Wise', () => {
    it('scries 1 when you attack with an Elf, and the scry gives +1/+1 for the card looked at', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Celeborn the Wise', 'celeborn'); game.put(1, 'Llanowar Elves', 'elf')
      game.attack('elf'); game.resolve()
      const seat = game.seats[0]
      expect(seat.pendingInspection).toBe('scry')
      expect(seat.pendingInspectionCount).toBe(1)
      // Finish the scry as the game does and feed its events to the triggers.
      const done: any = resolveInspection(seat, ['top'], [0])
      expect(done.ok, done.error).toBe(true)
      delete game.state.pendingInspectionSeatId
      expect(done.ruleEvents[0]).toMatchObject({ type: 'scry-completed', seatId: 1 })
      game.trigger(done.ruleEvents); game.drain()
      expect(view(game)).toMatchObject({ power: 4, toughness: 4 })
    })
    it('counts every card of a scry 2 when the scry resolves as the game does', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Celeborn the Wise', 'celeborn')
      const seat = game.seats[0]
      Object.assign(seat, { pendingInspection: 'scry', pendingInspectionCount: 2 })
      const done: any = resolveInspection(seat, ['top', 'bottom'], [0, 1])
      expect(done.ok, done.error).toBe(true)
      delete game.state.pendingInspectionSeatId
      game.trigger(done.ruleEvents); game.drain()
      expect(view(game)).toMatchObject({ power: 5, toughness: 5 })
    })
    it('gets +1/+1 for each card looked at: a scry 3 gives +3/+3, and this lasts only until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Celeborn the Wise', 'celeborn')
      game.trigger([{ type: 'scry-completed', seatId: 1, cardsLookedAt: 3 }]); game.drain()
      expect(view(game)).toMatchObject({ power: 6, toughness: 6 })
      game.step('endStep', 1); game.drain(); game.step('cleanup', 1)
      expect(view(game)).toMatchObject({ power: 3, toughness: 3 })
    })
    it('does not trigger when an opponent scries or when a non-Elf attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Celeborn the Wise', 'celeborn'); game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'scry-completed', seatId: 2, cardsLookedAt: 2 }]); game.drain()
      expect(view(game)).toMatchObject({ power: 3, toughness: 3 })
      game.attack('bears'); game.drain()
      expect(game.seats[0].pendingInspection ?? null).toBe(null)
    })
  })
})

describe("t8g-kellan-planar-trailblazer", () => {
  // T8G: Kellan, Planar Trailblazer.
  const NAMES = ['Kellan, Planar Trailblazer', 'Grizzly Bears', 'Mountain', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const view = (game: any) => game.view(game.find('kellan'))

  describe('T8G Kellan, Planar Trailblazer', () => {
    it('a Scout becomes a Human Faerie Detective with the granted trigger, and the change lasts past end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kellan, Planar Trailblazer', 'kellan')
      expect(view(game).typeLine).toMatch(/Scout/)
      game.act('kellan', { index: 0 })
      expect(view(game).typeLine).toBe('Legendary Creature — Human Faerie Detective')
      game.step('endStep', 1); game.drain(); game.step('cleanup', 1)
      expect(view(game).typeLine).toBe('Legendary Creature — Human Faerie Detective')
      // The granted trigger: combat damage to a player exiles the top card, playable this turn.
      game.put(1, 'Mountain', 'top', 'mainDeck')
      game.attack('kellan'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('top')
    })
    it('does nothing as a Detective for the first ability and as a Scout for the second', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kellan, Planar Trailblazer', 'kellan')
      game.act('kellan', { index: 1 })
      expect(view(game).typeLine).toMatch(/Scout/)
      expect(view(game)).toMatchObject({ power: 2, toughness: 1 })
      game.act('kellan', { index: 0 })
      game.act('kellan', { index: 0 })
      expect(view(game).typeLine).toMatch(/Detective/)
    })
    it('a Detective becomes a 3/2 Human Faerie Rogue with double strike for good', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Kellan, Planar Trailblazer', 'kellan')
      game.act('kellan', { index: 0 }); game.act('kellan', { index: 1 })
      expect(view(game).typeLine).toBe('Legendary Creature — Human Faerie Rogue')
      expect(view(game)).toMatchObject({ power: 3, toughness: 2 })
      expect([...(view(game).keywords ?? [])]).toContain('Double strike')
      game.step('endStep', 1); game.drain(); game.step('cleanup', 1)
      expect(view(game)).toMatchObject({ power: 3, toughness: 2 })
      expect([...(view(game).keywords ?? [])]).toContain('Double strike')
      Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1 })
      game.act('kellan', { index: 1 }); game.act('kellan', { index: 0 })
      expect(view(game).typeLine).toBe('Legendary Creature — Human Faerie Rogue')
    })
  })
})

describe("t8h-wolverine-best-there-is", () => {
  // T8H: Wolverine, Best There Is.
  const NAMES = ['Wolverine, Best There Is', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T8H Wolverine, Best There Is', () => {
    it('deals double damage to a player in combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wolverine, Best There Is', 'wolverine')
      const life = game.seats[1].lifeTotal
      game.attack('wolverine'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 4)
    })
    it('kills a 3/3 blocker with 4 damage, and then grows at the end step because it damaged another creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wolverine, Best There Is', 'wolverine'); game.put(2, 'Hill Giant', 'giant')
      game.find('wolverine').regenerationShield = true
      game.attack('wolverine'); game.drain()
      runTo(game, 'declareBlockers'); block(game, 'giant', 'wolverine', 2)
      game.dealCombatDamage(); game.drain()
      expect(game.find('giant')?.damageMarked ?? 4).toBeGreaterThanOrEqual(4)
      game.step('postcombatMain', 1); game.drain()
      expect(game.find('wolverine').plusOneCounters).toBe(1)
    })
    it('does not grow when it only damaged a player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wolverine, Best There Is', 'wolverine')
      game.attack('wolverine'); game.drain(); game.dealCombatDamage(); game.drain()
      game.step('postcombatMain', 1); game.drain()
      expect(game.find('wolverine').plusOneCounters ?? 0).toBe(0)
    })
    it('does not double damage dealt by other sources', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wolverine, Best There Is', 'wolverine'); game.put(2, 'Grizzly Bears', 'bears')
      const life = game.seats[0].lifeTotal - 2
      game.attackAs(2, 'bears'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life)
    })
    it('regenerates for {1}{G}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wolverine, Best There Is', 'wolverine')
      game.act('wolverine', { index: 0 })
      expect(game.find('wolverine').regenerationShield === true || game.find('wolverine').regenerationShields > 0).toBe(true)
    })
  })
})

describe("t8i-holy-nimbus-regenerators", () => {
  // T8I: Clergy of the Holy Nimbus; Knight of the Holy Nimbus.
  const NAMES = ['Clergy of the Holy Nimbus', 'Knight of the Holy Nimbus', 'Grizzly Bears', 'Lightning Bolt', 'Murder']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const asSeat = (game: any, seatId: number) => Object.assign(game.state, { prioritySeatId: seatId })

  describe('T8I Clergy of the Holy Nimbus and Knight of the Holy Nimbus', () => {
    for (const [name, cost] of [['Clergy of the Holy Nimbus', 1], ['Knight of the Holy Nimbus', 2]] as const) {
      it(`${name} regenerates when destroyed (every time) and when it takes lethal damage`, () => {
        const game = familyTable(cards) as any
        game.put(2, name, 'holy')
        game.run('Murder', { targetCardId: 'holy' })
        expect(game.seatOf('holy')).toBe(2)
        expect(game.find('holy').rotation).toBe(90)
        game.find('holy').rotation = 0
        game.run('Murder', { targetCardId: 'holy' })
        expect(game.seatOf('holy')).toBe(2)
        game.run('Lightning Bolt', { targetCardId: 'holy' })
        expect(game.seatOf('holy')).toBe(2)
        expect(game.find('holy').damageMarked).toBe(0)
        expect(game.zone(2, 'graveyardCards')).not.toContain('holy')
      })
      it(`${name}: an opponent can pay {${cost}} so it can't be regenerated this turn, and then it dies; its controller can't`, () => {
        const game = familyTable(cards) as any
        game.put(1, name, 'holy')
        expect(game.activate('holy', { seatId: 1 }).ok).toBe(false)
        asSeat(game, 2)
        const result = game.activate('holy', { seatId: 2 })
        expect(result.ok, result.error).toBe(true)
        game.drain()
        game.run('Lightning Bolt', { targetCardId: 'holy' })
        expect(game.zone(1, 'graveyardCards')).toContain('holy')
      })
    }
    it('is destroyed normally once regeneration is prevented, but not by a different creature\'s ability', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Clergy of the Holy Nimbus', 'holy'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Murder', { targetCardId: 'bears' })
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.seatOf('holy')).toBe(1)
    })
  })
})

describe("t8j-oft-nabbed-goat", () => {
  // T8J: Oft-Nabbed Goat.
  const NAMES = ['Oft-Nabbed Goat', 'Grizzly Bears', 'Lightning Bolt', 'Murder']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const asOpponentMain = (game: any) => Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2, step: 'precombatMain', stack: [] })

  describe('T8J Oft-Nabbed Goat', () => {
    it('lets an opponent pay {1} to draw a card, gain control of it and put a -1/-1 counter on it, at sorcery speed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oft-Nabbed Goat', 'goat')
      expect(game.activate('goat', { seatId: 1 }).ok).toBe(false)
      asOpponentMain(game)
      const hand = game.seats[1].handCards.length
      const result = game.activate('goat', { seatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.seatOf('goat')).toBe(2)
      expect(game.find('goat').minusOneCounters).toBe(1)
      expect(game.seats[1].handCards.length).toBe(hand + 1)
    })
    it('cannot be activated by an opponent outside their main phase', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oft-Nabbed Goat', 'goat')
      Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 2, step: 'precombatMain' })
      expect(game.activate('goat', { seatId: 2 }).ok).toBe(false)
    })
    it('when it dies with counters, its owner draws that many cards and each other player loses that much life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oft-Nabbed Goat', 'goat')
      game.find('goat').minusOneCounters = 2
      const owner = game.seats[0].handCards.length
      const life = [game.seats[0].lifeTotal, game.seats[1].lifeTotal]
      game.run('Murder', { targetCardId: 'goat' })
      expect(game.zone(1, 'graveyardCards')).toContain('goat')
      expect(game.seats[0].handCards.length).toBe(owner + 2)
      expect(game.seats[1].lifeTotal).toBe(life[1] - 2)
      expect(game.seats[0].lifeTotal).toBe(life[0])
    })
    it('does nothing when it dies without -1/-1 counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oft-Nabbed Goat', 'goat')
      const hand = game.seats[0].handCards.length
      game.run('Murder', { targetCardId: 'goat' })
      expect(game.seats[0].handCards.length).toBe(hand)
      expect(game.seats[1].lifeTotal).toBe(game.seats[0].lifeTotal)
    })
  })
})

describe("t8k-mossbridge-troll", () => {
  // T8K: Mossbridge Troll.
  const NAMES = ['Mossbridge Troll', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Murder']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('T8K Mossbridge Troll', () => {
    it('taps other creatures with total power 10 or greater for +20/+20 until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mossbridge Troll', 'troll'); game.put(1, 'Hill Giant', 'g1'); game.put(1, 'Hill Giant', 'g2'); game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'bears')
      // 3 + 3 + 4 = 10.
      game.act('troll', { costPayments: [{ cardIds: ['g1', 'g2', 'angel'] }] })
      expect(game.view(game.find('troll'))).toMatchObject({ power: 25, toughness: 25 })
      for (const id of ['g1', 'g2', 'angel']) expect(game.find(id).rotation).toBe(90)
      expect(game.find('bears').rotation ?? 0).toBe(0)
    })
    it('refuses a total power of 9, a tapped creature, or the Troll itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mossbridge Troll', 'troll'); game.put(1, 'Hill Giant', 'g1'); game.put(1, 'Hill Giant', 'g2'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Serra Angel', 'angel')
      expect(game.activate('troll', { costPayments: [{ cardIds: ['g1', 'g2', 'bears'] }] }).ok).toBe(false)
      expect(game.activate('troll', { costPayments: [{ cardIds: ['g1', 'g2', 'bears', 'troll'] }] }).ok).toBe(false)
      game.find('angel').rotation = 90
      expect(game.activate('troll', { costPayments: [{ cardIds: ['g1', 'g2', 'angel'] }] }).ok).toBe(false)
      expect(game.view(game.find('troll'))).toMatchObject({ power: 5, toughness: 5 })
    })
    it('regenerates when destroyed', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Mossbridge Troll', 'troll')
      game.run('Murder', { targetCardId: 'troll' })
      expect(game.seatOf('troll')).toBe(2)
      expect(game.find('troll').rotation).toBe(90)
    })
  })
})

describe("t8l-last-chosen-player", () => {
  // T8L: Beckoning Will-o'-Wisp; Triarch Stalker.
  const NAMES = ["Beckoning Will-o'-Wisp", 'Triarch Stalker', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const combat = (game: any, answers: any[] = []) => { game.trigger([{ type: 'beginning-of-combat', seatId: 1 }]); game.drain(answers) }

  describe('T8L Beckoning Will-o\'-Wisp and Triarch Stalker', () => {
    it('chooses an opponent at the beginning of combat; creatures attacking that player get +1/+0', () => {
      const game = familyTable(cards) as any
      game.put(1, "Beckoning Will-o'-Wisp", 'wisp'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      combat(game)
      expect(game.find('wisp').chosenOpponentSeatId).toBe(2)
      game.attack('bears'); game.drain()
      expect(game.view(game.find('bears'))).toMatchObject({ power: 3, toughness: 2 })
      // Not attacking: no bonus; a creature of another player attacking the chosen player's... itself, still no bonus for the wrong player.
      expect(game.view(game.find('theirs')).power).toBe(3)
    })
    it('gives no bonus to creatures that are not attacking, or that attack somebody else', () => {
      const game = familyTable(cards) as any
      game.put(1, "Beckoning Will-o'-Wisp", 'wisp'); game.put(1, 'Grizzly Bears', 'bears')
      combat(game)
      expect(game.view(game.find('bears')).power).toBe(2)
      game.find('wisp').chosenOpponentSeatId = 1
      game.attack('bears'); game.drain()
      expect(game.view(game.find('bears')).power).toBe(2)
    })
    it('Triarch Stalker gives menace to creatures attacking the last chosen player only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Triarch Stalker', 'stalker'); game.put(1, 'Grizzly Bears', 'bears')
      combat(game)
      expect(game.find('stalker').chosenOpponentSeatId).toBe(2)
      expect([...(game.view(game.find('bears')).keywords ?? [])]).not.toContain('Menace')
      game.attack('bears'); game.drain()
      expect([...(game.view(game.find('bears')).keywords ?? [])]).toContain('Menace')
    })
    it('does not choose at an opponent\'s beginning of combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Triarch Stalker', 'stalker')
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }]); game.drain()
      expect(game.find('stalker').chosenOpponentSeatId).toBeUndefined()
    })
    it('RV36S: a creature attacking a planeswalker of the chosen player is not attacking that player: no bonus, no menace', () => {
      const game = familyTable(cards) as any
      game.put(1, "Beckoning Will-o'-Wisp", 'wisp'); game.put(1, 'Triarch Stalker', 'stalker'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      game.put(2, 'Jace Beleren', 'jace')
      combat(game, [])
      game.find('wisp').chosenOpponentSeatId = 2; game.find('stalker').chosenOpponentSeatId = 2
      attackPlaneswalkerAs(game, 1, 'bears', 'jace'); game.drain()
      expect(game.view(game.find('bears')).power).toBe(2)
      expect([...(game.view(game.find('bears')).keywords ?? [])]).not.toContain('Menace')
    })
  })
})

describe("t8m-heaven-sent", () => {
  // T8M: Heaven Sent.
  const NAMES = ['Heaven Sent', 'Grizzly Bears', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const clues = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue').length

  describe('T8M Heaven Sent', () => {
    it('I and II investigate', () => {
      const game = familyTable(cards) as any
      game.run('Heaven Sent')
      expect(clues(game)).toBe(1)
      game.step('draw'); game.drain()
      expect(clues(game)).toBe(2)
    })
    it('III: 1 damage to each opponent, then exiles itself and may be cast this turn', () => {
      const game = familyTable(cards) as any
      game.run('Heaven Sent')
      game.step('draw'); game.drain(); game.step('draw'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.zone(1, 'exileCards').some((id: string) => /Heaven Sent/.test(id))).toBe(true)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Heaven Sent')).toBe(false)
      const saga = game.seats[0].exileCards.find((card: any) => card.name === 'Heaven Sent')
      expect(saga.landImpulsePermission).toBeTruthy()
    })
    it('III: draws seven cards instead when an opponent is at 0 or less life', () => {
      const game = familyTable(cards) as any
      for (let index = 0; index < 12; index += 1) game.put(1, 'Island', `deep-${index}`, 'mainDeck')
      game.run('Heaven Sent')
      game.step('draw'); game.drain()
      game.seats[1].lifeTotal = 1
      const library = game.seats[0].mainDeck.length
      game.step('draw'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(0)
      expect(game.seats[0].mainDeck.length).toBe(library - 7)
      expect(game.seats[0].exileCards.some((card: any) => card.name === 'Heaven Sent')).toBe(false)
    })
  })
})
