// Consolidated test suite (23 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateLandAbility, cycleCard, resolvePendingKeywordChoice, castSpell as __imp_castSpell_1 } from '../server/rules-engine.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { exilePermanentForRules } from '../server/rules-state.mjs'
import { isPrepared } from '../server/faces/prepared.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'

describe("b19h-counter-and-name-costs", () => {
  // B19H: Sphinx of the Chimes (same-name discard), Tornado (life per velocity counter), Pursuit of Knowledge (optional draw
  // replacement, remove three study counters and sacrifice).
  const NAMES = ['Sphinx of the Chimes', 'Tornado', 'Pursuit of Knowledge', 'Shock', 'Opt', 'Island', 'Grizzly Bears', 'Hill Giant', 'Divination', 'Pacifism']
  let cards: Map<string, any>
  const ZERO = { generic: 0, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out keywordCosts (RULES.md §4.5): the catalog's cumulative upkeep {G}.
    cards.get('Tornado').keywordCosts = { 'Cumulative upkeep': { ...ZERO, green: 1 } }
  })

  describe('B19H Sphinx of the Chimes', () => {
    it('discards two nonland cards with the same name to draw four; different names or lands refused', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sphinx of the Chimes', 'sphinx')
      game.put(1, 'Shock', 's1', 'handCards'); game.put(1, 'Shock', 's2', 'handCards'); game.put(1, 'Opt', 'o1', 'handCards')
      game.put(1, 'Island', 'i1', 'handCards'); game.put(1, 'Island', 'i2', 'handCards')
      expect(game.activate('sphinx', { costPayments: [{ cardIds: ['s1', 'o1'] }] }).ok).toBe(false)
      expect(game.activate('sphinx', { costPayments: [{ cardIds: ['i1', 'i2'] }] }).ok).toBe(false)
      expect(game.activate('sphinx', { costPayments: [{ cardIds: ['s1'] }] }).ok).toBe(false)
      game.seats[0].mainDeck.push(...['a', 'b', 'c', 'd'].map((id) => ({ ...structuredClone(cards.get('Island')), id, ownerSeatId: 1 })))
      const deck = game.seats[0].mainDeck.length
      game.act('sphinx', { costPayments: [{ cardIds: ['s1', 's2'] }] })
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['s1', 's2']))
      expect(game.seats[0].mainDeck.length).toBe(deck - 4)
    })
  })

  describe('B19H Tornado', () => {
    it('{2}{G}, pay 3 life per velocity counter: destroy a permanent and add a counter; once each turn; life paid grows (0, 3, 6)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tornado', 'tornado'); for (const id of ['p1', 'p2', 'p3']) game.put(2, 'Pacifism', id)
      game.act('tornado', { targetCardId: 'p1' })
      expect(game.zone(2, 'graveyardCards')).toContain('p1')
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(getCounterAmount(game.find('tornado'), 'velocity')).toBe(1)
      expect(game.activate('tornado', { targetCardId: 'p2' }).ok).toBe(false)
      game.state.turnNumber += 1
      game.act('tornado', { targetCardId: 'p2' })
      expect(game.seats[0].lifeTotal).toBe(17)
      game.state.turnNumber += 1
      game.seats[0].lifeTotal = 5
      expect(game.activate('tornado', { targetCardId: 'p3' }).ok).toBe(false)
      game.seats[0].lifeTotal = 6
      game.act('tornado', { targetCardId: 'p3' })
      expect(game.seats[0].lifeTotal).toBe(0)
    })
  })

  describe('B19H Tornado cumulative upkeep', () => {
    it('pays {G} per age counter in your upkeep (two counters: {G}{G}); declining sacrifices it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tornado', 'tornado')
      const upkeep = (mana: Record<string, number>, answers: string[]) => { game.step('untap', 1); game.seats[0].manaCounters = { ...ZERO, ...mana }; game.drain(answers) }
      upkeep({ green: 1 }, ['pay'])
      expect(getCounterAmount(game.find('tornado'), 'age')).toBe(1)
      expect(game.seats[0].manaCounters.green).toBe(0)
      upkeep({ green: 2 }, ['pay'])
      expect(getCounterAmount(game.find('tornado'), 'age')).toBe(2)
      expect(game.seats[0].manaCounters.green).toBe(0)
      upkeep({ green: 3 }, ['decline'])
      expect(game.find('tornado')).toBeUndefined()
    })
  })

  describe('B19H Pursuit of Knowledge', () => {
    it('may put a study counter instead of each draw; remove three and sacrifice it: draw seven; two counters refused', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pursuit of Knowledge', 'pursuit')
      game.seats[0].mainDeck.push(...Array.from({ length: 10 }, (_, i) => ({ ...structuredClone(cards.get('Island')), id: `x${i}`, ownerSeatId: 1 })))
      const deck = game.seats[0].mainDeck.length
      const cast = game.cast('Divination')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['yes', 'no'])
      expect(game.seats[0].mainDeck.length).toBe(deck - 1)
      const counters = () => getCounterAmount(game.find('pursuit'), 'study')
      expect(counters()).toBe(1)
      const again = game.cast('Divination')
      game.trigger(again.events ?? []); game.drain(['yes', 'no'])
      expect(counters()).toBe(2)
      expect(game.activate('pursuit').ok).toBe(false)
      const third = game.cast('Divination')
      game.trigger(third.events ?? []); game.drain(['yes', 'yes'])
      expect(counters()).toBe(4)
      const before = game.seats[0].mainDeck.length
      game.act('pursuit')
      expect(game.zone(1, 'graveyardCards')).toContain('pursuit')
      expect(game.seats[0].mainDeck.length).toBe(before - 7)
    })
  })
})

describe("b19i-discard-named-and-reveal", () => {
  // B19I: Binding Negotiation, Linessa, Zephyr Mage (Grandeur).
  const NAMES = ['Binding Negotiation', 'Linessa, Zephyr Mage', 'Shock', 'Island', 'Grizzly Bears', 'Hill Giant', 'Ornithopter', 'Pacifism', 'Sol Ring', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('B19I Binding Negotiation', () => {
    it('discards the chosen nonland card; declined: a face-up exiled card they own goes to their graveyard (not a face-down one)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Shock', 'h1', 'handCards'); game.put(2, 'Island', 'h2', 'handCards')
      game.run('Binding Negotiation', { targetSeatId: 2 }, {}, [['h1']])
      expect(game.zone(2, 'graveyardCards')).toEqual(['h1'])
      expect(game.zone(2, 'handCards')).toEqual(['h2'])
      const fallback = familyTable(cards) as any
      fallback.put(2, 'Shock', 'h1', 'handCards'); fallback.put(2, 'Grizzly Bears', 'e1', 'exileCards')
      fallback.put(2, 'Hill Giant', 'e2', 'exileCards').faceDown = true
      fallback.run('Binding Negotiation', { targetSeatId: 2 }, {}, [[], ['e1']])
      expect(fallback.zone(2, 'graveyardCards')).toEqual(['e1'])
      expect(fallback.zone(2, 'handCards')).toEqual(['h1'])
      expect(fallback.zone(2, 'exileCards')).toEqual(['e2'])
    })
  })

  describe('B19I Linessa, Zephyr Mage', () => {
    it('{X}{U}{U}, {T}: returns a creature with mana value X (X = 2: Bears; not the Giant)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Linessa, Zephyr Mage', 'linessa'); game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('linessa', { xValue: 2, targetCardId: 'giant' }).ok).toBe(false)
      game.mana(); const before = total(game.seats[0])
      const result = game.activate('linessa', { xValue: 2, targetCardId: 'bear' })
      expect(result.ok, result.error).toBe(true)
      expect(before - total(game.seats[0])).toBe(4)
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('bear')
    })

    it('Grandeur: discard another Linessa; the target player returns a creature, an artifact, an enchantment and a land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Linessa, Zephyr Mage', 'linessa'); game.put(1, 'Shock', 'shock', 'handCards')
      for (const [name, id] of [['Grizzly Bears', 'bear'], ['Hill Giant', 'giant'], ['Sol Ring', 'ring'], ['Pacifism', 'ench'], ['Forest', 'land']]) game.put(2, name, id)
      expect(game.activate('linessa', { index: 1, targetSeatId: 2, costPayments: [{ cardIds: ['shock'] }] }).ok).toBe(false)
      game.put(1, 'Linessa, Zephyr Mage', 'other', 'handCards')
      game.act('linessa', { index: 1, targetSeatId: 2, costPayments: [{ cardIds: ['other'] }] }, [['giant']])
      expect(game.zone(1, 'graveyardCards')).toContain('other')
      expect(game.zone(2, 'handCards').sort()).toEqual(['ench', 'giant', 'land', 'ring'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(['bear'])
    })
  })
})

describe("b19j-tapped-for-mana", () => {
  // B19J: Vorinclex, Voice of Hunger and Treasure Nabber.
  const NAMES = ['Vorinclex, Voice of Hunger', 'Treasure Nabber', 'Forest', 'Mountain', 'Sol Ring', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const empty = (game: any) => { for (const seat of game.seats) seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
  const tap = (game: any, seatId: number, id: string) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const permanent = game.seats[seatId - 1].battlefieldCards.find((card: any) => card.id === id)
    game.state.prioritySeatId = seatId
    const result: any = /\bLand\b/.test(permanent.type_line) ? tapBasicLandForMana(game.seats, game.state, seatId, id, undefined, undefined)
      : (activateLandAbility as any)(game.seats, game.state, seatId, id, 0, ...new Array(25).fill(undefined))
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    // A mana ability on the stack resolves at once; its mana-produced event is what "taps ... for mana" sees.
    for (let guard = 0; guard < 5 && game.state.stack.length; guard += 1) { const resolved = game.resolve(); game.trigger(resolved.events ?? []) }
    game.drain()
    return result
  }

  describe('B19J Vorinclex, Voice of Hunger', () => {
    it('your land adds one more mana of the type it produced; an opponent\'s tapped land doesn\'t untap next untap step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vorinclex, Voice of Hunger', 'vorinclex'); game.put(1, 'Forest', 'forest'); game.put(2, 'Mountain', 'mountain'); game.put(2, 'Forest', 'other')
      empty(game)
      tap(game, 1, 'forest')
      expect(game.seats[0].manaCounters.green).toBe(2)
      tap(game, 2, 'mountain')
      expect(game.seats[1].manaCounters.red).toBe(1)
      expect(game.find('mountain').doesNotUntapNextTurn).toBe(true)
      expect(game.find('other').doesNotUntapNextTurn).toBeUndefined()
      // Your own land isn't locked.
      expect(game.find('forest').doesNotUntapNextTurn).toBeUndefined()
    })
  })

  describe('B19J Treasure Nabber', () => {
    it('gains control of an artifact an opponent taps for mana until the end of your next turn; not of a land or your own artifact', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Treasure Nabber', 'nabber'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Mountain', 'mountain'); game.put(1, 'Sol Ring', 'mine')
      tap(game, 2, 'mountain')
      expect(game.seatOf('mountain')).toBe(2)
      tap(game, 1, 'mine')
      expect(game.seatOf('mine')).toBe(1)
      tap(game, 2, 'ring')
      expect(game.seatOf('ring')).toBe(1)
      expect(game.seats[1].manaCounters.colorless).toBeGreaterThanOrEqual(2)
    })
  })
})

describe("b19k-graveyard-named-cost", () => {
  // B19K: Say Its Name.
  const NAMES = ['Say Its Name', 'Altanak, the Thrice-Called', 'Grizzly Bears', 'Forest', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const deck = (game: any, entries: [string, string][]) => { game.seats[0].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })) }

  describe('B19K Say Its Name', () => {
    it('mills three, then may return a creature or land card (not an instant) from the graveyard to hand', () => {
      const game = familyTable(cards) as any
      deck(game, [['Island', 'd0'], ['Shock', 'd1'], ['Grizzly Bears', 'd2'], ['Forest', 'd3']])
      game.run('Say Its Name', {}, {}, [['d2']])
      expect(game.zone(1, 'handCards')).toContain('d2')
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['d1', 'd3', 'Say Its Name-spell']))
      expect(game.zone(1, 'mainDeck')).toEqual(['d0'])
    })

    it('exile it and two other copies from the graveyard: Altanak from the library onto the battlefield (shuffled); two copies refused', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Say Its Name', 's1', 'graveyardCards'); game.put(1, 'Say Its Name', 's2', 'graveyardCards')
      deck(game, [['Island', 'd0'], ['Altanak, the Thrice-Called', 'altanak'], ['Forest', 'd2']])
      expect(game.activate('s1', { costPayments: [{ cardIds: ['s2'] }] }).ok).toBe(false)
      game.put(1, 'Say Its Name', 's3', 'graveyardCards')
      expect(game.activate('s1', { costPayments: [{ cardIds: ['s1', 's2'] }] }).ok).toBe(false)
      game.act('s1', { costPayments: [{ cardIds: ['s2', 's3'] }] }, ['library', 'altanak'])
      expect(game.zone(1, 'exileCards').sort()).toEqual(['s1', 's2', 's3'])
      expect(game.find('altanak')).toBeTruthy()
      expect(game.zone(1, 'mainDeck').sort()).toEqual(['d0', 'd2'])
    })

    it('finds Altanak in the hand without searching the library; only as a sorcery', () => {
      const game = familyTable(cards) as any
      for (const id of ['s1', 's2', 's3']) game.put(1, 'Say Its Name', id, 'graveyardCards')
      game.put(1, 'Altanak, the Thrice-Called', 'altanak', 'handCards')
      game.state.step = 'beginningOfCombat'
      expect(game.activate('s1', { costPayments: [{ cardIds: ['s2', 's3'] }] }).ok).toBe(false)
      game.state.step = 'precombatMain'
      game.act('s1', { costPayments: [{ cardIds: ['s2', 's3'] }] }, ['noLibrary', 'altanak'])
      expect(game.find('altanak')).toBeTruthy()
    })
  })
})

describe("b19l-defilers", () => {
  // B19L: the Defilers' optional 2-life payment for permanent spells of their color ({C} less, only that color's mana) and their cast triggers.
  const NAMES = ['Defiler of Dreams', 'Defiler of Faith', 'Defiler of Flesh', 'Phantom Monster', 'Opt', 'Serra Angel', 'Hypnotic Specter',
    'Grizzly Bears', 'Island', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }

  describe('B19L Defiler of Dreams', () => {
    it('pay 2 life: a blue permanent spell costs {U} less (Phantom Monster {3}{U} for {3}); draw a card on the cast', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Defiler of Dreams', 'defiler')
      pool(game, { colorless: 3 })
      const deck = game.seats[0].mainDeck.length
      const result = game.castRaw(1, 'Phantom Monster', 'monster', {}, { costs: { lifeCosts: ['defiler'] } })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[0].mainDeck.length).toBe(deck - 1)
      expect(game.find('monster')).toBeTruthy()
    })

    it('without paying life the full cost is due; not for an instant (Opt) nor a nonblue spell; can\'t pay with 1 life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Defiler of Dreams', 'defiler')
      pool(game, { colorless: 3 })
      expect(game.castRaw(1, 'Phantom Monster', 'monster', {}, {}).ok).toBe(false)
      pool(game, { blue: 1 })
      expect(game.castRaw(1, 'Opt', 'opt', {}, { costs: { lifeCosts: ['defiler'] } }).ok).toBe(false)
      pool(game, { colorless: 2 })
      expect(game.castRaw(1, 'Grizzly Bears', 'bear', {}, { costs: { lifeCosts: ['defiler'] } }).ok).toBe(false)
      game.seats[0].lifeTotal = 1
      pool(game, { colorless: 3 })
      expect(game.castRaw(1, 'Phantom Monster', 'monster2', {}, { costs: { lifeCosts: ['defiler'] } }).ok).toBe(false)
      expect(game.seats[0].lifeTotal).toBe(1)
      // The reduction takes only blue mana: generic mana can't be paid with the saved {U}.
      game.seats[0].lifeTotal = 20
      pool(game, { colorless: 2 })
      expect(game.castRaw(1, 'Phantom Monster', 'monster3', {}, { costs: { lifeCosts: ['defiler'] } }).ok).toBe(false)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('B19L Defiler of Faith and Defiler of Flesh', () => {
    it('Faith: Serra Angel {3}{W}{W} for {3}{W} and 2 life; a 1/1 Soldier on the cast', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Defiler of Faith', 'defiler')
      pool(game, { colorless: 3, white: 1 })
      const result = game.castRaw(1, 'Serra Angel', 'angel', {}, { costs: { lifeCosts: ['defiler'] } })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      game.trigger(result.events ?? []); game.drain()
      expect(game.tokens(1, 'Soldier').length).toBe(1)
    })

    it('Flesh: Hypnotic Specter {1}{B}{B} for {1}{B}; a creature you control gets +1/+1 and menace; two Defilers: two payments', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Defiler of Flesh', 'defiler'); game.put(1, 'Hill Giant', 'giant')
      pool(game, { colorless: 1, black: 1 })
      const result = game.castRaw(1, 'Hypnotic Specter', 'specter', {}, { costs: { lifeCosts: ['defiler'] } })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain([undefined as any])
      const pumped = ['giant', 'defiler'].map((id) => game.view(game.find(id))).find((view: any) => view.keywords?.includes('Menace') && view.power > 3)
      expect(pumped).toBeTruthy()
      const two = familyTable(cards) as any
      two.put(1, 'Defiler of Flesh', 'd1'); two.put(1, 'Defiler of Flesh', 'd2')
      pool(two, { colorless: 1 })
      const both = two.castRaw(1, 'Hypnotic Specter', 'specter', {}, { costs: { lifeCosts: ['d1', 'd2'] } })
      expect(both.ok, both.error).toBe(true)
      expect(two.seats[0].lifeTotal).toBe(16)
    })
  })
})

describe("b19m-rimefeather-owl", () => {
  // B19M: Rimefeather Owl.
  const NAMES = ['Rimefeather Owl', 'Grizzly Bears', 'Snow-Covered Island', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B19M Rimefeather Owl', () => {
    it('is as big as the snow permanents; {1}{S}: an ice counter makes a permanent snow (and the Owl bigger); {S} needs snow mana', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rimefeather Owl', 'owl'); game.put(1, 'Snow-Covered Island', 'snowy'); game.put(2, 'Grizzly Bears', 'bear'); game.put(1, 'Island', 'island')
      // The Owl itself and the snow land: 2.
      expect(game.view(game.find('owl'))).toMatchObject({ power: 2, toughness: 2 })
      game.seats[0].snowManaCounters = {}
      expect(game.activate('owl', { targetCardId: 'bear' }).ok).toBe(false)
      game.seats[0].snowManaCounters = { blue: 1 }
      game.act('owl', { targetCardId: 'bear' })
      expect(getCounterAmount(game.find('bear'), 'ice')).toBe(1)
      expect(game.view(game.find('bear')).typeLine).toMatch(/Snow/)
      expect(game.view(game.find('island')).typeLine).not.toMatch(/Snow/)
      expect(game.view(game.find('owl'))).toMatchObject({ power: 3, toughness: 3 })
      // An ice counter on a basic Island makes it a snow land too.
      game.seats[0].snowManaCounters = { blue: 1 }
      game.act('owl', { targetCardId: 'island' })
      expect(game.view(game.find('owl'))).toMatchObject({ power: 4, toughness: 4 })
    })
  })
})

describe("b19n-osgir", () => {
  // B19N: Osgir, the Reconstructor.
  const NAMES = ['Osgir, the Reconstructor', 'Sol Ring', 'Ornithopter', 'Juggernaut', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('B19N Osgir, the Reconstructor', () => {
    it('{1}, sacrifice an artifact: a creature you control gets +2/+0; a creature can\'t be sacrificed for it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Osgir, the Reconstructor', 'osgir'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('osgir', { targetCardId: 'bear', costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(false)
      game.act('osgir', { targetCardId: 'bear', costPayments: [{ cardIds: ['ring'] }] })
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
      expect(game.view(game.find('bear'))).toMatchObject({ power: 4, toughness: 2 })
    })

    it('{X}, {T}, exile an artifact card with mana value X: two token copies of it; another mana value refused; sorcery speed', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Osgir, the Reconstructor', 'osgir'); game.put(1, 'Juggernaut', 'jugg', 'graveyardCards'); game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      expect(game.activate('osgir', { index: 1, xValue: 3, costPayments: [{ cardIds: ['jugg'] }] }).ok).toBe(false)
      game.state.step = 'beginningOfCombat'
      expect(game.activate('osgir', { index: 1, xValue: 4, costPayments: [{ cardIds: ['jugg'] }] }).ok).toBe(false)
      game.state.step = 'precombatMain'
      game.mana(); const before = total(game.seats[0])
      const result = game.activate('osgir', { index: 1, xValue: 4, costPayments: [{ cardIds: ['jugg'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(before - total(game.seats[0])).toBe(4)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('jugg')
      expect(game.tokens(1, 'Juggernaut').length).toBe(2)
      expect(game.find('osgir').rotation).toBe(90)
    })
  })
})

describe("b19o-desolation", () => {
  // B19O: Desolation.
  const NAMES = ['Desolation', 'Plains', 'Swamp', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const tap = (game: any, seatId: number, id: string) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.prioritySeatId = seatId
    const result: any = tapBasicLandForMana(game.seats, game.state, seatId, id, undefined, undefined)
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain()
  }

  describe('B19O Desolation', () => {
    it('at each end step, each player who tapped a land for mana this turn sacrifices a land; 2 damage for a Plains; others untouched', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Desolation', 'desolation'); game.put(1, 'Swamp', 'swamp'); game.put(1, 'Island', 'island')
      game.put(2, 'Plains', 'plains'); game.put(2, 'Forest', 'forest')
      tap(game, 2, 'plains')
      // A step change before the end step: the fact is kept.
      game.step('precombatMain', 1)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain([['plains']])
      expect(game.zone(2, 'graveyardCards')).toEqual(['plains'])
      expect(game.seats[1].lifeTotal).toBe(18)
      // Seat 1 tapped no land: keeps both.
      expect(game.zone(1, 'battlefieldCards').sort()).toEqual(['desolation', 'island', 'swamp'])
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('a sacrificed non-Plains deals no damage; a player who tapped nothing sacrifices nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Desolation', 'desolation'); game.put(1, 'Swamp', 'swamp')
      game.put(2, 'Plains', 'plains'); game.put(2, 'Forest', 'forest')
      tap(game, 1, 'swamp')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(['swamp'])
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.zone(2, 'battlefieldCards').sort()).toEqual(['forest', 'plains'])
    })
  })
})

describe("b19p-elite-spellbinder", () => {
  // B19P: Elite Spellbinder.
  const NAMES = ['Elite Spellbinder', 'Hill Giant', 'Island', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('B19P Elite Spellbinder', () => {
    it('exiles a nonland card from the opponent\'s hand; its owner may still cast it for {2} more; a land can\'t be chosen', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant', 'handCards'); game.put(2, 'Island', 'land', 'handCards')
      game.enter('Elite Spellbinder', 'binder'); game.drain([undefined as any, ['giant']])
      expect(game.zone(2, 'exileCards')).toEqual(['giant'])
      expect(game.zone(2, 'handCards')).toEqual(['land'])
      // The owner casts it from exile on their turn: {3}{R} + {2}.
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2, turnNumber: 3 })
      game.mana(); const before = total(game.seats[1])
      const giant = game.seats[1].exileCards[0]
      const cast = castSpell(game.seats, game.state, 2, 'giant', getCardSpellDefinition(giant), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game.seats[1])).toBe(6)
      // The Spellbinder's controller can't cast it.
      const other = familyTable(cards) as any
      other.put(2, 'Hill Giant', 'giant', 'handCards')
      other.enter('Elite Spellbinder', 'binder'); other.drain([undefined as any, ['giant']])
      other.mana()
      const mine = castSpell(other.seats, other.state, 1, 'giant', getCardSpellDefinition(other.seats[1].exileCards[0]), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(mine.ok).toBe(false)
    })

    it('may exile nothing', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Shock', 'shock', 'handCards')
      game.enter('Elite Spellbinder', 'binder'); game.drain([undefined as any, []])
      expect(game.zone(2, 'handCards')).toEqual(['shock'])
    })
  })
})

describe("b20a-no-piece", () => {
  // B20A: Craftwork Crusher (a trigger choosing two modes), Atlantis Attacks (Teamwork: choose both instead).
  const NAMES = ['Craftwork Crusher', 'Atlantis Attacks', 'Storvald, Frost Giant Jarl', 'Shock', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const card of cards.values()) { const teamwork = /^Teamwork (\d+)/m.exec(card.oracle_text ?? ''); if (teamwork) card.keywordValues = { Teamwork: Number(teamwork[1]) } }
  })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B20A Craftwork Crusher', () => {
    it('costs {3}{R}{R}{G}{G}; entering, choose two modes: 4 damage and a Cadet token', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Craw Wurm', 'wurm')
      const cast = game.cast('Craftwork Crusher')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(7)
      game.resolve()
      // Exactly two modes: the three pairs are offered, never one or three.
      expect(game.offered()).toEqual(['0', '1', '2'])
      game.drain(['0', 'wurm'])
      expect(game.zone(2, 'graveyardCards')).toContain('wurm')
      const cadet = game.tokens(1, 'Cadet')
      expect(cadet).toHaveLength(1)
      expect(game.view(cadet[0])).toMatchObject({ power: 2, toughness: 2 })
      expect(game.zone(1, 'handCards')).toHaveLength(0)
    })
    it('token and a card when put onto the battlefield without being cast', () => {
      const game = familyTable(cards) as any
      game.enter('Craftwork Crusher', 'crusher')
      game.drain(['2'])
      expect(game.tokens(1, 'Cadet')).toHaveLength(1)
      expect(game.zone(1, 'handCards')).toHaveLength(1)
    })
  })

  describe('B20A Atlantis Attacks', () => {
    it('costs {5}{U}{U}; without teamwork only one mode: target player creates a 6/5 hexproof Leviathan', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Atlantis Attacks', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetSeatId: 2 }, 1: { targetCardIds: ['bears'] } } }).ok).toBe(false)
      game.run('Atlantis Attacks', {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 2 } } })
      expect(spent(game)).toBe(7)
      const leviathan = game.tokens(2, 'Leviathan')
      expect(leviathan).toHaveLength(1)
      expect(game.view(leviathan[0])).toMatchObject({ power: 6, toughness: 5 })
      expect(game.view(leviathan[0]).keywords).toContain('Hexproof')
    })
    it('returns one or two nonland permanents; with teamwork both modes', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Forest', 'forest')
      game.put(1, 'Craw Wurm', 'mate')
      expect(game.cast('Atlantis Attacks', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardIds: ['forest'] } } }).ok).toBe(false)
      const cast = game.cast('Atlantis Attacks', {}, { modeIndexes: [0, 1], teamworkCardIds: ['mate'], modeTargets: { 0: { targetSeatId: 1 }, 1: { targetCardIds: ['bears', 'ring'] } } })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.find('mate').rotation).toBe(90)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['bears', 'ring']))
      expect(game.tokens(1, 'Leviathan')).toHaveLength(1)
      const one = familyTable(cards) as any
      one.put(2, 'Grizzly Bears', 'bears')
      one.run('Atlantis Attacks', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardIds: ['bears'] } } })
      expect(one.zone(2, 'handCards')).toEqual(['bears'])
    })
  })

  describe('B20A Storvald, Frost Giant Jarl', () => {
    it('costs {4}{G}{W}{U}; entering, choose one or both: one target becomes 7/7, another 1/1 until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Craw Wurm', 'wurm')
      const cast = game.cast('Storvald, Frost Giant Jarl')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(7)
      game.resolve()
      expect(game.offered()).toEqual(['0', '1', '2'])
      game.drain(['2', 'bears', 'wurm'])
      expect(game.view(game.find('bears'))).toMatchObject({ power: 7, toughness: 7 })
      expect(game.view(game.find('wurm'))).toMatchObject({ power: 1, toughness: 1 })
    })
    it('attacking, one mode; other creatures you control have ward {3}, not the opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Storvald, Frost Giant Jarl', 'storvald')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Craw Wurm', 'wurm')
      game.attack('storvald')
      game.drain(['1', 'wurm'])
      expect(game.view(game.find('wurm'))).toMatchObject({ power: 1, toughness: 1 })
      expect(game.view(game.find('bears')).grantedWardAmounts).toEqual([3])
      expect(game.view(game.find('wurm')).grantedWardAmounts).toBeUndefined()
      expect(game.view(game.find('storvald')).keywords).toContain('Ward')
    })
  })
})

describe("b20b-cycling-costs", () => {
  // B20B: cycling costs read from the printed text — hybrid (Deadshot Minotaur, Glassdust Hulk), life (Street Wraith), sacrifice a land (Edge of Autumn).
  const NAMES = ['Deadshot Minotaur', 'Glassdust Hulk', 'Street Wraith', 'Edge of Autumn', 'Serra Angel', 'Grizzly Bears', 'Sol Ring', 'Forest', 'Swamp', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const cycle = (game: any, id: string, choices: any = {}) => {
    const result: any = cycleCard(game.seats, game.state, 1, id, getBattlefieldTriggeredAbilities, 'cycling', 0, choices)
    if (result.ok) game.drain()
    return result
  }

  describe('B20B hybrid cycling costs', () => {
    it('Deadshot Minotaur: cycling {R/G} is paid with red or green, not with blue', () => {
      for (const color of ['red', 'green']) {
        const game = familyTable(cards) as any
        game.put(1, 'Deadshot Minotaur', 'minotaur', 'handCards')
        game.seats[0].manaCounters = { ...EMPTY, [color]: 1 }
        const result = cycle(game, 'minotaur')
        expect(result.ok, result.error).toBe(true)
        expect(game.seats[0].manaCounters[color]).toBe(0)
        expect(game.zone(1, 'graveyardCards')).toContain('minotaur')
        expect(game.zone(1, 'handCards')).toHaveLength(1)
      }
      const game = familyTable(cards) as any
      game.put(1, 'Deadshot Minotaur', 'minotaur', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY, blue: 3, colorless: 3 }
      expect(cycle(game, 'minotaur').ok).toBe(false)
      expect(game.zone(1, 'handCards')).toEqual(['minotaur'])
    })
    it('Deadshot Minotaur: costs {3}{R}{G}; entering, 3 damage to target creature with flying only', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast('Deadshot Minotaur')
      expect(cast.ok, cast.error).toBe(true)
      expect(120 - Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(5)
      game.resolve()
      expect(game.offered()).not.toContain('bears')
      game.drain(['angel'])
      expect(game.find('angel').damageMarked).toBe(3)
    })
    it('Glassdust Hulk: cycling {W/U}; another artifact entering gives +1/+1 and unblockable this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Glassdust Hulk', 'hulk', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY, blue: 1 }
      expect(cycle(game, 'hulk').ok).toBe(true)
      const red = familyTable(cards) as any
      red.put(1, 'Glassdust Hulk', 'hulk', 'handCards')
      red.seats[0].manaCounters = { ...EMPTY, red: 1 }
      expect(cycle(red, 'hulk').ok).toBe(false)
      const board = familyTable(cards) as any
      board.put(1, 'Glassdust Hulk', 'hulk')
      board.enter('Sol Ring', 'ring')
      board.drain()
      expect(board.view(board.find('hulk'))).toMatchObject({ power: 4, toughness: 5 })
      expect(board.view(board.find('hulk')).keywords).toContain("Can't be blocked")
    })
  })

  describe('B20B non-mana cycling costs', () => {
    it('Street Wraith: cycling costs 2 life and no mana; refused at 1 life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Street Wraith', 'wraith', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY }
      const result = cycle(game, 'wraith')
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.zone(1, 'graveyardCards')).toContain('wraith')
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      const low = familyTable(cards) as any
      low.put(1, 'Street Wraith', 'wraith', 'handCards')
      low.seats[0].lifeTotal = 1
      expect(cycle(low, 'wraith').ok).toBe(false)
      expect(low.seats[0].lifeTotal).toBe(1)
    })
    it('Street Wraith: costs {3}{B}{B} and has swampwalk', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Street Wraith')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.view(game.find('Street Wraith-spell')).keywords).toContain('Swampwalk')
    })
    it('Edge of Autumn: cycling sacrifices a land you control; refused without one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Edge of Autumn', 'edge', 'handCards')
      game.put(1, 'Forest', 'forest')
      game.put(1, 'Sol Ring', 'ring')
      expect(cycle(game, 'edge').ok).toBe(false)
      expect(cycle(game, 'edge', { sacrificeCardId: 'ring' }).ok).toBe(false)
      expect(cycle(game, 'edge', { sacrificeCardId: 'forest' }).ok).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['edge', 'forest']))
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Edge of Autumn', 'edge', 'handCards')
      theirs.put(2, 'Forest', 'forest')
      expect(cycle(theirs, 'edge', { sacrificeCardId: 'forest' }).ok).toBe(false)
    })
    it('Edge of Autumn: costs {1}{G}; with four or fewer lands, a basic land enters tapped; not with five', () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 4; i += 1) game.put(1, 'Forest', `forest-${i}`)
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Swamp')), id: 'swamp', ownerSeatId: 1 })
      game.run('Edge of Autumn', {}, {}, ['swamp'])
      const swamp = game.find('swamp')
      expect(swamp).toBeTruthy()
      expect(swamp.rotation).toBe(90)
      const five = familyTable(cards) as any
      for (let i = 0; i < 5; i += 1) five.put(1, 'Forest', `forest-${i}`)
      five.seats[0].mainDeck.push({ ...structuredClone(cards.get('Swamp')), id: 'swamp', ownerSeatId: 1 })
      five.run('Edge of Autumn')
      expect(five.find('swamp')).toBeUndefined()
    })
  })
})

describe("b20c-monarch", () => {
  // B20C: Custodi Lich, Knights of the Black Rose, Archivist of Gondor (monarch triggers; monarch-changed events).
  const NAMES = ['Custodi Lich', 'Knights of the Black Rose', 'Archivist of Gondor', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B20C Custodi Lich', () => {
    it('costs {3}{B}{B}; entering, you become the monarch, then target player sacrifices a creature of their choice', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Custodi Lich')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(5)
      game.drain(['2', 'giant'])
      expect(game.state.monarchSeatId).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toEqual(['giant'])
      expect(game.find('bears')).toBeTruthy()
    })
    it('does not trigger when you already are the monarch; triggers again when you take the crown back by combat damage', () => {
      const game = familyTable(cards) as any
      game.state.monarchSeatId = 1
      game.put(2, 'Grizzly Bears', 'bears')
      game.enter('Custodi Lich', 'lich')
      game.drain()
      expect(game.find('bears')).toBeTruthy()
      // The opponent takes the crown, then the Lich deals combat damage to them: you become the monarch again.
      game.state.monarchSeatId = 2
      game.put(1, 'Grizzly Bears', 'mine')
      game.attack('mine')
      game.dealCombatDamage()
      expect(game.state.monarchSeatId).toBe(1)
      // Their only creature is sacrificed (no other choice).
      game.drain(['2'])
      expect(game.zone(2, 'graveyardCards')).toEqual(['bears'])
    })
  })

  describe('B20C Knights of the Black Rose', () => {
    it('costs {3}{W}{B}; an opponent taking the crown drains 2 when you were the monarch as the turn began', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Knights of the Black Rose')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(5)
      game.drain()
      expect(game.state.monarchSeatId).toBe(1)
      // Next turn (the opponent's), you were the monarch as it began; their bears deal combat damage to you.
      game.endTurn()
      game.state.turnNumber = 3
      game.put(2, 'Grizzly Bears', 'bears')
      game.attackAs(2, 'bears')
      game.dealCombatDamage()
      expect(game.state.monarchSeatId).toBe(2)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('no drain when you became the monarch only this turn (the fact survives the step changes)', () => {
      const game = familyTable(cards) as any
      game.state.monarchSeatId = 2
      game.enter('Knights of the Black Rose', 'knights')
      game.drain()
      expect(game.state.monarchSeatId).toBe(1)
      game.put(2, 'Grizzly Bears', 'bears')
      game.attackAs(2, 'bears')
      game.dealCombatDamage()
      expect(game.state.monarchSeatId).toBe(2)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].lifeTotal).toBe(18)
    })
  })

  describe('B20C Archivist of Gondor', () => {
    it('costs {2}{U}; your commander dealing combat damage makes you the monarch only if there is none', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Archivist of Gondor')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.drain()
      const commander = game.put(1, 'Hill Giant', 'cmd')
      commander.isCommander = true
      game.seats[0].commanderCard = commander
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.dealCombatDamage()
      game.drain()
      // A creature that isn't your commander: no monarch from the Archivist.
      expect(game.state.monarchSeatId).toBeUndefined()
      const second = familyTable(cards) as any
      second.put(1, 'Archivist of Gondor', 'archivist')
      const cmd = second.put(1, 'Hill Giant', 'cmd')
      cmd.isCommander = true
      second.seats[0].commanderCard = cmd
      second.attack('cmd')
      second.dealCombatDamage()
      second.drain()
      expect(second.state.monarchSeatId).toBe(1)
      // There is a monarch (you): the commander's damage doesn't trigger the Archivist ("if there is no monarch").
      const taken = familyTable(cards) as any
      taken.state.monarchSeatId = 1
      taken.put(1, 'Archivist of Gondor', 'archivist')
      const other = taken.put(1, 'Hill Giant', 'cmd')
      other.isCommander = true
      taken.seats[0].commanderCard = other
      taken.attack('cmd')
      taken.dealCombatDamage()
      expect(taken.state.stack).toHaveLength(0)
    })
    it("at the beginning of the monarch's end step (any player's), that player draws a card", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Archivist of Gondor', 'archivist')
      game.state.monarchSeatId = 2
      const before = game.zone(2, 'handCards').length
      game.step('postcombatMain', 2)
      game.drain()
      // The monarch's own end-step draw (725.2) and the Archivist's draw.
      expect(game.zone(2, 'handCards').length).toBe(before + 2)
      const notMonarch = familyTable(cards) as any
      notMonarch.put(1, 'Archivist of Gondor', 'archivist')
      notMonarch.state.monarchSeatId = 2
      notMonarch.step('postcombatMain', 1)
      notMonarch.drain()
      expect(notMonarch.zone(1, 'handCards')).toHaveLength(0)
      expect(notMonarch.zone(2, 'handCards')).toHaveLength(0)
    })
  })
})

describe("b20e-fights", () => {
  // B20E: Foe-Razer Regent, Neyith of the Dire Hunt (creature-fought events; fight or become blocked, once per batch).
  const NAMES = ['Foe-Razer Regent', 'Neyith of the Dire Hunt', "Rivals' Duel", 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Runeclaw Bear', 'Prey Upon', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)
  const plus = (game: any, id: string) => getCounterAmount(game.find(id), '+1/+1')

  describe('B20E Foe-Razer Regent', () => {
    it('costs {5}{G}{G}; entering, may fight a creature you don\'t control; at the next end step it gets two +1/+1 counters', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Foe-Razer Regent')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(7)
      // The answer's events are queued with the battlefield's triggers, as the table does.
      game.resolve()
      game.answer(1, { value: 'giant' })
      game.resolve()
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(['giant'])
      const regent = 'Foe-Razer Regent-spell'
      expect(game.find(regent).damageMarked).toBe(3)
      expect(plus(game, regent)).toBe(0)
      game.step('postcombatMain')
      game.drain()
      expect(plus(game, regent)).toBe(2)
    })
    it('declined, no fight and no counters; another creature you control fighting gets the counters, not the opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.enter('Foe-Razer Regent', 'regent')
      game.drain(['giant', 'no'])
      expect(game.find('giant').damageMarked).toBe(0)
      game.step('postcombatMain')
      game.drain()
      expect(plus(game, 'regent')).toBe(0)
      const fight = familyTable(cards) as any
      fight.put(1, 'Foe-Razer Regent', 'regent')
      fight.put(1, 'Craw Wurm', 'wurm')
      fight.put(2, 'Grizzly Bears', 'bears')
      fight.run('Prey Upon', { targetCardId: 'wurm', secondTargetCardId: 'bears' })
      fight.step('postcombatMain')
      fight.drain()
      expect(plus(fight, 'wurm')).toBe(2)
      expect(fight.zone(2, 'graveyardCards')).toEqual(['bears'])
    })
    it('a creature that left and came back is a new object: no counters (400.7)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Foe-Razer Regent', 'regent')
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Prey Upon', { targetCardId: 'wurm', secondTargetCardId: 'bears' })
      // Flicker: the Wurm is exiled and returns (a new object with the same card).
      const exiled: any = exilePermanentForRules(game.seats, game.state, 'wurm')
      expect(exiled).toBeTruthy()
      const seat = game.seats[0]
      const wurm = seat.exileCards.splice(seat.exileCards.findIndex((c: any) => c.id === 'wurm'), 1)[0]
      seat.battlefieldCards.push(wurm)
      expect(wurm.battlefieldExits).toBe(1)
      game.step('postcombatMain')
      game.drain()
      expect(plus(game, 'wurm')).toBe(0)
    })
    it('two Regents: each trigger puts two counters (four in all)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Foe-Razer Regent', 'regent')
      game.put(1, 'Foe-Razer Regent', 'regent-2')
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Prey Upon', { targetCardId: 'wurm', secondTargetCardId: 'bears' })
      game.step('postcombatMain')
      game.drain()
      expect(plus(game, 'wurm')).toBe(4)
    })
    it('a fight that does not happen (the other creature gone) is no fight', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Foe-Razer Regent', 'regent')
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast('Prey Upon', { targetCardId: 'wurm', secondTargetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.kill('bears')
      game.drain()
      game.step('postcombatMain')
      game.drain()
      expect(plus(game, 'wurm')).toBe(0)
    })
  })

  describe('B20E Neyith of the Dire Hunt', () => {
    it('costs {2}{G}{G}; one fight of two of your creatures draws one card', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Neyith of the Dire Hunt')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(4)
      game.drain()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.run("Rivals' Duel", { targetGroups: [{ cardId: 'bears' }, { cardId: 'giant' }] })
      expect(game.zone(1, 'handCards')).toHaveLength(1)
    })
    it('two creatures becoming blocked at once draw one card; an opponent\'s creatures fighting draw none', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Neyith of the Dire Hunt', 'neyith')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Craw Wurm', 'wurm')
      game.put(2, 'Runeclaw Bear', 'runeclaw')
      game.attack('bears', 'giant')
      game.drain()
      expect((declareBlocker(game.seats, game.state, 2, 'wurm', 'bears') as any).ok).toBe(true)
      expect((declareBlocker(game.seats, game.state, 2, 'runeclaw', 'giant') as any).ok).toBe(true)
      // The defending player is done declaring blockers: both attackers become blocked together.
      expect(game.state.step).toBe('declareBlockers')
      game.pass(1)
      game.pass(2)
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Neyith of the Dire Hunt', 'neyith')
      theirs.put(2, 'Grizzly Bears', 'bears')
      theirs.put(2, 'Hill Giant', 'giant')
      theirs.run("Rivals' Duel", { targetGroups: [{ cardId: 'bears' }, { cardId: 'giant' }] })
      expect(theirs.zone(1, 'handCards')).toHaveLength(0)
    })
    it('at the beginning of combat on your turn, pay {2}{R/G}: double target creature\'s power, it must be blocked this combat', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Neyith of the Dire Hunt', 'neyith')
      game.put(1, 'Hill Giant', 'giant')
      game.step('precombatMain')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
      game.drain(['giant', 'red'])
      expect(game.view(game.find('giant'))).toMatchObject({ power: 6, toughness: 3 })
      expect(game.view(game.find('giant')).keywords).toContain('Must be blocked if able')
      expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
      // Declined (or unpaid): nothing changes.
      const declined = familyTable(cards) as any
      declined.put(1, 'Neyith of the Dire Hunt', 'neyith')
      declined.put(1, 'Hill Giant', 'giant')
      declined.step('precombatMain')
      declined.drain(['giant', 'decline'])
      expect(declined.view(declined.find('giant'))).toMatchObject({ power: 3, toughness: 3 })
    })
  })
})

describe("b20f-kinship-elder", () => {
  const castSpell = __imp_castSpell_1
  // B20F: Leaf-Crowned Elder (Kinship: play the revealed card without paying its mana cost).
  const NAMES = ['Leaf-Crowned Elder', 'Treefolk Harbinger', 'Grizzly Bears', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const upkeep = (game: any) => { game.step('untap'); expect(game.state.stack).toHaveLength(1); game.resolve() }

  describe('B20F Leaf-Crowned Elder', () => {
    it('costs {2}{G}{G}; at your upkeep, reveal a Treefolk or Shaman on top and cast it without paying its mana cost', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Leaf-Crowned Elder')
      expect(cast.ok, cast.error).toBe(true)
      expect(120 - Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(4)
      game.drain()
      game.put(1, 'Treefolk Harbinger', 'harbinger', 'mainDeck')
      upkeep(game)
      game.answer(1, { value: 'yes' })
      game.answer(1, { cardIds: ['harbinger'], values: ['harbinger'] })
      expect(game.choice()?.decision?.type).toBe('castOffer')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const harbinger = game.seats[0].mainDeck.find((card: any) => card.id === 'harbinger')
      const free: any = castSpell(game.seats, game.state, 1, harbinger.id, getCardSpellDefinition(harbinger), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(free.ok, free.error).toBe(true)
      game.drain()
      expect(game.find('harbinger')).toBeTruthy()
    })
    it('a card sharing no creature type cannot be revealed; declining to look does nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Leaf-Crowned Elder', 'elder')
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      upkeep(game)
      game.answer(1, { value: 'yes' })
      expect(game.choice()).toBeFalsy()
      game.drain()
      expect(game.find('bears')).toBeUndefined()
      expect(game.seats[0].mainDeck.at(-1).id).toBe('bears')
      const declined = familyTable(cards) as any
      declined.put(1, 'Leaf-Crowned Elder', 'elder')
      declined.put(1, 'Treefolk Harbinger', 'harbinger', 'mainDeck')
      upkeep(declined)
      declined.drain(['no'])
      expect(declined.seats[0].mainDeck.at(-1).id).toBe('harbinger')
    })
  })
})

describe("b20g-okoye", () => {
  // B20G: Okoye, Mighty and Adored ("whenever that creature attacks the monarch this turn").
  const NAMES = ['Okoye, Mighty and Adored', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B20G Okoye, Mighty and Adored', () => {
    it('costs {2}{G}{W}; entering, you become the monarch', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Okoye, Mighty and Adored')
      expect(cast.ok, cast.error).toBe(true)
      expect(120 - Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(4)
      game.drain()
      expect(game.state.monarchSeatId).toBe(1)
    })
    it('beginning of combat: a +1/+1 counter; attacking the monarch, double strike and trample until end of turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Okoye, Mighty and Adored', 'okoye')
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.monarchSeatId = 2
      game.step('precombatMain')
      game.drain(['bears'])
      expect(game.view(game.find('bears')).keywords).not.toContain('Double strike')
      game.find('bears').enteredTurnNumber = 0
      const giant = game.put(1, 'Hill Giant', 'giant')
      giant.enteredTurnNumber = 0
      game.attack('bears', 'giant')
      game.drain()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
      const keywords = game.view(game.find('bears')).keywords
      expect(keywords).toEqual(expect.arrayContaining(['Double strike', 'Trample']))
      // Only that creature.
      expect(game.view(game.find('giant')).keywords).not.toContain('Double strike')
    })
    it('attacking a player who is not the monarch: no keywords', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Okoye, Mighty and Adored', 'okoye')
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.monarchSeatId = 1
      game.step('precombatMain')
      game.drain(['bears'])
      game.attack('bears')
      game.drain()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(1)
      expect(game.view(game.find('bears')).keywords).not.toContain('Double strike')
    })
  })
})

describe("b20h-cycling-rules", () => {
  // B20H: Tectonic Reformation, Rhet-Tomb Mystic, Homing Sliver, New Perspectives, Gavi, Spellpyre Phoenix.
  const NAMES = ['Tectonic Reformation', 'Rhet-Tomb Mystic', 'Homing Sliver', 'New Perspectives', 'Gavi, Nest Warden', 'Spellpyre Phoenix',
    'Forest', 'Grizzly Bears', 'Muscle Sliver', 'Island', 'Opt', 'Lightning Bolt', 'Decree of Justice', 'Street Wraith']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The catalog's keyword costs (loadCommanderCardMap leaves them out).
    cards.get('Tectonic Reformation').keywordValues = { Cycling: 2 }
    cards.get('Homing Sliver').keywordCosts = { Cycling: { generic: 3 }, Slivercycling: { generic: 3 } }
    cards.get('Decree of Justice').keywordCosts = { Cycling: { generic: 2, white: 1 } }
  })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const cycle = (game: any, id: string, ability = 'cycling', seatId = 1, choices: any = {}) => {
    game.state.prioritySeatId = seatId
    const result: any = cycleCard(game.seats, game.state, seatId, id, getBattlefieldTriggeredAbilities, ability, 0, choices)
    if (result.ok) game.drain()
    return result
  }
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B20H cycling granted to cards in hand', () => {
    it('Tectonic Reformation: costs {1}{R}; land cards in your hand cycle for {R}; its own cycling {2}', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Tectonic Reformation')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(2)
      game.drain()
      game.put(1, 'Forest', 'forest', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY, red: 1 }
      expect(cycle(game, 'bears').ok).toBe(false)
      const result = cycle(game, 'forest')
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters.red).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toContain('forest')
      // An opponent's land cards don't have it.
      game.put(2, 'Forest', 'their-forest', 'handCards')
      game.seats[1].manaCounters = { ...EMPTY, red: 5 }
      expect(cycle(game, 'their-forest', 'cycling', 2).ok).toBe(false)
      const own = familyTable(cards) as any
      own.put(1, 'Tectonic Reformation', 'tectonic', 'handCards')
      own.seats[0].manaCounters = { ...EMPTY, colorless: 2 }
      expect(cycle(own, 'tectonic').ok).toBe(true)
      // Without the enchantment on the battlefield, a land card has no cycling.
      own.put(1, 'Forest', 'forest', 'handCards')
      own.seats[0].manaCounters = { ...EMPTY, red: 1 }
      expect(cycle(own, 'forest').ok).toBe(false)
    })
    it('Rhet-Tomb Mystic: costs {1}{U}; creature cards in your hand cycle for {1}{U}', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Rhet-Tomb Mystic')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(2)
      game.drain()
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.put(1, 'Opt', 'opt', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY, blue: 1, colorless: 1 }
      expect(cycle(game, 'opt').ok).toBe(false)
      expect(cycle(game, 'bears').ok).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(1, 'handCards')).toHaveLength(2)
    })
    it("Homing Sliver: costs {2}{R}; each Sliver card in each player's hand has slivercycling {3}", () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Homing Sliver')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.drain()
      game.put(2, 'Muscle Sliver', 'muscle', 'handCards')
      game.seats[1].mainDeck.push({ ...structuredClone(cards.get('Muscle Sliver')), id: 'found', ownerSeatId: 2 })
      game.seats[1].manaCounters = { ...EMPTY, colorless: 3 }
      const result = cycle(game, 'muscle', 'slivercycling', 2)
      expect(result.ok, result.error).toBe(true)
      expect(game.zone(2, 'handCards')).toContain('found')
      expect(game.seats[1].manaCounters.colorless).toBe(0)
      // Its own slivercycling {3}.
      const own = familyTable(cards) as any
      own.put(1, 'Homing Sliver', 'homing', 'handCards')
      own.seats[0].mainDeck.push({ ...structuredClone(cards.get('Muscle Sliver')), id: 'found', ownerSeatId: 1 })
      own.seats[0].manaCounters = { ...EMPTY, colorless: 3 }
      expect(cycle(own, 'homing', 'slivercycling').ok).toBe(true)
      expect(own.zone(1, 'handCards')).toContain('found')
      // A non-Sliver card has none.
      game.put(2, 'Grizzly Bears', 'bears', 'handCards')
      game.seats[1].manaCounters = { ...EMPTY, colorless: 3 }
      expect(cycle(game, 'bears', 'slivercycling', 2).ok).toBe(false)
    })
  })

  describe('B20H {0} cycling costs', () => {
    it('New Perspectives: costs {5}{U}, draws three; with seven or more cards in hand, cycling costs {0} (also a life cost)', () => {
      const game = familyTable(cards) as any
      for (let i = 0; i < 4; i += 1) game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: `extra-${i}`, ownerSeatId: 1 })
      const cast = game.cast('New Perspectives')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(6)
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(3)
      game.put(1, 'Street Wraith', 'wraith', 'handCards')
      game.put(1, 'Decree of Justice', 'decree', 'handCards')
      // Five cards in hand: the cycling costs are paid.
      game.seats[0].manaCounters = { ...EMPTY }
      expect(cycle(game, 'decree').ok).toBe(false)
      for (let i = 0; i < 2; i += 1) game.put(1, 'Island', `island-${i}`, 'handCards')
      expect(game.zone(1, 'handCards')).toHaveLength(7)
      expect(cycle(game, 'decree').ok).toBe(true)
      // Still seven (one cycled, one drawn): Street Wraith cycles without paying 2 life.
      expect(cycle(game, 'wraith').ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it("Gavi, Nest Warden: costs {2}{U}{R}{W}; the first card you cycle each turn costs {0}; your second draw makes a 2/2 Dinosaur Cat", () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Gavi, Nest Warden')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(5)
      game.drain()
      game.put(1, 'Decree of Justice', 'decree', 'handCards')
      game.put(1, 'Street Wraith', 'wraith', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY }
      expect(cycle(game, 'decree').ok).toBe(true)
      // First draw of the turn: no token yet. The second card cycled pays its cost (2 life).
      expect(game.tokens(1, 'Dinosaur Cat')).toHaveLength(0)
      expect(cycle(game, 'wraith').ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      const cat = game.tokens(1, 'Dinosaur Cat')
      expect(cat).toHaveLength(1)
      expect(game.view(cat[0])).toMatchObject({ power: 2, toughness: 2 })
      // The count of cards cycled survives a step change and starts again next turn.
      game.step('precombatMain')
      game.put(1, 'Decree of Justice', 'decree-2', 'handCards')
      expect(cycle(game, 'decree-2').ok).toBe(false)
      game.state.turnNumber += 1
      expect(cycle(game, 'decree-2').ok).toBe(true)
    })
  })

  describe('B20H Spellpyre Phoenix', () => {
    it('costs {3}{R}{R}; entering, may return an instant or sorcery card with cycling (not one without)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Decree of Justice', 'decree', 'graveyardCards')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      const cast = game.cast('Spellpyre Phoenix')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(5)
      game.resolve()
      expect(game.offered()).toEqual(['decree'])
      game.drain(['decree', 'yes'])
      expect(game.zone(1, 'handCards')).toEqual(['decree'])
    })
    it('at the beginning of each end step, after two cards cycled this turn, it returns from your graveyard to your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Spellpyre Phoenix', 'phoenix', 'graveyardCards')
      game.put(1, 'Street Wraith', 'wraith-1', 'handCards')
      game.put(1, 'Street Wraith', 'wraith-2', 'handCards')
      expect(cycle(game, 'wraith-1').ok).toBe(true)
      game.step('postcombatMain')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('phoenix')
      const two = familyTable(cards) as any
      two.put(1, 'Spellpyre Phoenix', 'phoenix', 'graveyardCards')
      two.put(1, 'Street Wraith', 'wraith-1', 'handCards')
      two.put(1, 'Street Wraith', 'wraith-2', 'handCards')
      expect(cycle(two, 'wraith-1').ok).toBe(true)
      expect(cycle(two, 'wraith-2').ok).toBe(true)
      // On the opponent's end step too ("each end step").
      two.step('postcombatMain', 2)
      two.drain()
      expect(two.zone(1, 'handCards')).toContain('phoenix')
    })
  })
})

describe("b20i-fateseal", () => {
  // B20I: Spin into Myth (fateseal 2).
  const NAMES = ['Spin into Myth', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const top = (game: any, seatId: number, n: number) => game.seats[seatId - 1].mainDeck.slice(-n).reverse().map((card: any) => card.id)

  describe('B20I Spin into Myth', () => {
    it('costs {4}{U}; puts the creature on top of its owner\'s library, then fateseals 2: one to the bottom, the other stays on top', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      const before = top(game, 2, 2)
      const cast = game.cast('Spin into Myth', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      expect(120 - Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(5)
      game.resolve()
      // The giant is on top of seat 2's library; fateseal looks at the giant and the next card.
      expect(top(game, 2, 1)).toEqual(['giant'])
      // The only opponent is chosen for you; the giant goes to the bottom, the Island stays on top.
      game.drain([['giant'], [before[0], 'giant']])
      const deck = game.seats[1].mainDeck.map((card: any) => card.id)
      expect(deck[0]).toBe('giant')
      expect(deck.at(-1)).toBe(before[0])
      expect(deck).toHaveLength(5)
    })
  })

  describe('B20I fateseal order', () => {
    it('keeping both on top in the chosen order; none to the bottom', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      const second = top(game, 2, 1)[0]
      game.run('Spin into Myth', { targetCardId: 'bears' }, {}, [[], [second, 'bears']])
      expect(top(game, 2, 2)).toEqual([second, 'bears'])
      const kept = familyTable(cards) as any
      kept.put(2, 'Grizzly Bears', 'bears')
      kept.run('Spin into Myth', { targetCardId: 'bears' }, {}, [[], ['bears', second]])
      expect(top(kept, 2, 2)).toEqual(['bears', second])
    })
    it('your own creature goes on top of your library; the fateseal is an opponent\'s library', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      const theirTop = top(game, 2, 2)
      game.run('Spin into Myth', { targetCardId: 'mine' }, {}, [theirTop, theirTop])
      expect(top(game, 1, 1)).toEqual(['mine'])
      const deck = game.seats[1].mainDeck.map((card: any) => card.id)
      expect(deck.slice(0, 2).sort()).toEqual([...theirTop].sort())
    })
  })
})

describe("b20j-curse-of-the-werefox", () => {
  // B20J: Curse of the Werefox (a Monster Role, then a reflexive fight with up to one target).
  const NAMES = ['Curse of the Werefox', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B20J Curse of the Werefox', () => {
    it('costs {2}{G}; the Monster Role makes the creature +1/+1 with trample, then it fights the chosen creature you don\'t control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Craw Wurm', 'wurm')
      const cast = game.cast('Curse of the Werefox', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      expect(120 - Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(3)
      game.trigger(cast.events ?? [])
      game.drain([['bears']])
      expect(game.tokens(1, 'Monster Role')).toHaveLength(1)
      expect(game.view(game.find('giant'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(game.find('giant')).keywords).toContain('Trample')
      expect(game.zone(2, 'graveyardCards')).toEqual(['bears'])
      expect(game.find('giant').damageMarked).toBe(2)
      expect(game.find('wurm').damageMarked).toBe(0)
    })
    it('up to one: no creature to fight, the Role is still created; a creature you don\'t control cannot be the first target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Curse of the Werefox', { targetCardId: 'bears' })
      expect(game.tokens(1, 'Monster Role')).toHaveLength(1)
      expect(game.find('bears').damageMarked).toBe(0)
      const theirs = familyTable(cards) as any
      theirs.put(2, 'Hill Giant', 'giant')
      expect(theirs.cast('Curse of the Werefox', { targetCardId: 'giant' }).ok).toBe(false)
    })
  })
})

describe("b20l-yidaro", () => {
  // B20L: Yidaro, Wandering Monster (cycled four or more times this game).
  const NAMES = ['Yidaro, Wandering Monster', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Yidaro, Wandering Monster').keywordCosts = { Cycling: { generic: 1, red: 1 } }
  })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const cycle = (game: any, id: string) => {
    game.seats[0].manaCounters = { ...EMPTY, red: 1, colorless: 1 }
    const result: any = cycleCard(game.seats, game.state, 1, id, getBattlefieldTriggeredAbilities, 'cycling', 0)
    expect(result.ok, result.error).toBe(true)
    // The cycle trigger is on top of the cycling ability: it resolves first.
    expect(game.state.stack.at(-1).sourceCardId).toBe(id)
    game.drain()
    expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
  }

  describe('B20L Yidaro, Wandering Monster', () => {
    it('cycling {1}{R}: shuffled into your library from your graveyard the first three times, onto the battlefield the fourth', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Yidaro, Wandering Monster', 'yidaro', 'handCards')
      for (let time = 1; time <= 3; time += 1) {
        cycle(game, 'yidaro')
        expect(game.zone(1, 'graveyardCards')).not.toContain('yidaro')
        // Shuffled into the library (the cycling draw may have drawn it again).
        expect([...game.zone(1, 'mainDeck'), ...game.zone(1, 'handCards')]).toContain('yidaro')
        // Back to hand for the next cycle.
        const deck = game.seats[0].mainDeck
        const index = deck.findIndex((card: any) => card.id === 'yidaro')
        if (index >= 0) game.seats[0].handCards.push(deck.splice(index, 1)[0])
        game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: `refill-${time}`, ownerSeatId: 1 })
      }
      expect(game.seats[0].cycledCardNames['Yidaro, Wandering Monster']).toBe(3)
      cycle(game, 'yidaro')
      expect(game.find('yidaro')).toBeTruthy()
      const view = game.view(game.find('yidaro'))
      expect(view.keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
    })
    it('costs {5}{R}{R}', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Yidaro, Wandering Monster')
      expect(cast.ok, cast.error).toBe(true)
      expect(120 - Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(7)
    })
  })
})

describe("b20m-no-piece", () => {
  // B20M: Iron Monger, Nimble Obstructionist, Resounding Wave.
  const NAMES = ['Iron Monger, Sadistic Tycoon', 'Nimble Obstructionist', 'Resounding Wave', "Raffine's Informant", 'Elvish Visionary',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Extremis Elite', 'Biblioplex Tomekeeper', 'Adventurous Eater // Have a Bite']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Nimble Obstructionist').keywordCosts = { Cycling: { generic: 2, blue: 1 } }
    cards.get('Resounding Wave').keywordCosts = { Cycling: { generic: 5, white: 1, blue: 1, black: 1 } }
  })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const spent = (game: any, seatId = 1) => 120 - Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0)
  const cycle = (game: any, id: string, mana: any) => {
    game.seats[0].manaCounters = { ...EMPTY, ...mana }
    game.state.prioritySeatId = 1
    return cycleCard(game.seats, game.state, 1, id, getBattlefieldTriggeredAbilities, 'cycling', 0) as any
  }

  describe('B20M Iron Monger, Sadistic Tycoon', () => {
    it('costs {2}{B}; a creature you control conniving puts a +1/+1 counter on each Villain you control (two Villains)', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Iron Monger, Sadistic Tycoon')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.drain()
      game.put(1, 'Extremis Elite', 'villain-2')
      game.put(2, 'Extremis Elite', 'their-villain')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'discardable', 'handCards')
      const informant = game.cast("Raffine's Informant")
      expect(informant.ok, informant.error).toBe(true)
      for (let guard = 0; guard < 5 && !game.choice() && game.state.stack.length; guard += 1) game.resolve()
      expect(game.choice()).toBeTruthy()
      // The discard is answered as the table does it: the connive's events are queued with the battlefield's triggers.
      expect((resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'discardable' }, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      game.drain()
      const first = game.find('Iron Monger, Sadistic Tycoon-spell')
      expect(getCounterAmount(first, '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('villain-2'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('their-villain'), '+1/+1')).toBe(0)
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(0)
    })
  })

  describe('B20M Nimble Obstructionist', () => {
    it("costs {2}{U}; cycling {2}{U}; when cycled, counters an activated or triggered ability you don't control", () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Nimble Obstructionist')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.drain()
      const other = familyTable(cards) as any
      other.put(1, 'Nimble Obstructionist', 'nimble', 'handCards')
      other.enter('Elvish Visionary', 'visionary', 2)
      expect(other.state.stack).toHaveLength(1)
      const result = cycle(other, 'nimble', { blue: 1, colorless: 2 })
      expect(result.ok, result.error).toBe(true)
      other.drain()
      // Its enter trigger was countered: no card drawn by seat 2; seat 1 drew for cycling.
      expect(other.zone(2, 'handCards')).toHaveLength(0)
      expect(other.zone(1, 'handCards')).toHaveLength(1)
    })
    it('your own triggered ability cannot be the target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Nimble Obstructionist', 'nimble', 'handCards')
      game.enter('Elvish Visionary', 'visionary', 1)
      const result = cycle(game, 'nimble', { blue: 1, colorless: 2 })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      // The Visionary's draw resolved (plus the cycling draw).
      expect(game.zone(1, 'handCards')).toHaveLength(2)
    })
  })

  describe('B20M Resounding Wave', () => {
    it("costs {2}{U}: returns target permanent; cycling {5}{W}{U}{B} returns two target permanents", () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.run('Resounding Wave', { targetCardId: 'giant' })
      expect(spent(game)).toBe(3)
      expect(game.zone(2, 'handCards')).toEqual(['giant'])
      const cycled = familyTable(cards) as any
      cycled.put(1, 'Resounding Wave', 'wave', 'handCards')
      cycled.put(2, 'Hill Giant', 'giant')
      cycled.put(2, 'Sol Ring', 'ring')
      cycled.put(2, 'Grizzly Bears', 'bears')
      expect(cycle(cycled, 'wave', { colorless: 5, white: 1, blue: 1 }).ok).toBe(false)
      const result = cycle(cycled, 'wave', { colorless: 5, white: 1, blue: 1, black: 1 })
      expect(result.ok, result.error).toBe(true)
      cycled.drain([['giant', 'ring']])
      expect(cycled.zone(2, 'handCards').sort()).toEqual(['giant', 'ring'])
      expect(cycled.find('bears')).toBeTruthy()
    })
  })

  describe('B20M Biblioplex Tomekeeper', () => {
    it('costs {4}; entering, up to one: a creature with a prepare spell becomes prepared, or a prepared one unprepared', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Adventurous Eater // Have a Bite', 'eater')
      const cast = game.cast('Biblioplex Tomekeeper')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(4)
      game.resolve()
      expect(game.offered()).toEqual(['0', '1', '2'])
      game.drain(['0', 'eater'])
      expect(isPrepared(game.state, 'eater')).toBe(true)
      game.enter('Biblioplex Tomekeeper', 'tome-2')
      game.drain(['1', 'eater'])
      expect(isPrepared(game.state, 'eater')).toBe(false)
      // No mode chosen: nothing happens; a creature without a prepare spell can't become prepared.
      game.enter('Biblioplex Tomekeeper', 'tome-3')
      game.drain(['2'])
      game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Biblioplex Tomekeeper', 'tome-4')
      game.drain(['0', 'bears'])
      expect(isPrepared(game.state, 'bears')).toBe(false)
      expect(isPrepared(game.state, 'eater')).toBe(false)
    })
  })
})

describe("b20n-entry-choices", () => {
  // B20N: Lavabrink Venturer (odd or even as it enters; protection from each mana value of that quality).
  const NAMES = ['Lavabrink Venturer', "Greymond, Avacyn's Stalwart", 'Elite Vanguard', 'Shock', 'Lightning Bolt', 'Lava Spike', 'Searing Spear', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const castOn = (game: any, name: string) => game.cast(name, { targetCardId: 'venturer' }, {}, 2)

  describe('B20N Lavabrink Venturer', () => {
    it('costs {2}{W}; choosing odd, it has protection from mana value 1 (Shock) and 3, not from 2 (Searing Spear)', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Lavabrink Venturer')
      expect(cast.ok, cast.error).toBe(true)
      expect(120 - Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(3)
      game.resolve()
      expect(game.offered()).toEqual(expect.arrayContaining(['Odd', 'Even']))
      game.drain(['Odd'])
      const id = 'Lavabrink Venturer-spell'
      game.find(id).id = 'venturer'
      expect(castOn(game, 'Shock').ok).toBe(false)
      expect(castOn(game, 'Searing Spear').ok).toBe(true)
    })
    it('choosing even (entering without being cast): protection from mana value 2, not 1', () => {
      const game = familyTable(cards) as any
      game.enter('Lavabrink Venturer', 'venturer')
      game.drain(['Even'])
      expect(castOn(game, 'Searing Spear').ok).toBe(false)
      expect(castOn(game, 'Shock').ok).toBe(true)
    })
  })

  describe("B20N Greymond, Avacyn's Stalwart", () => {
    it('costs {2}{W}{W}; Humans you control have the two chosen abilities; +2/+2 with four or more Humans', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Elite Vanguard', 'human-1')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Elite Vanguard', 'their-human')
      const cast = game.cast("Greymond, Avacyn's Stalwart")
      expect(cast.ok, cast.error).toBe(true)
      expect(120 - Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(4)
      game.resolve()
      expect(game.offered()).toEqual(['First strike and vigilance', 'First strike and lifelink', 'Vigilance and lifelink'])
      game.drain(['First strike and lifelink'])
      const human = game.view(game.find('human-1'))
      expect(human.keywords).toEqual(expect.arrayContaining(['First Strike', 'Lifelink']))
      expect(human.keywords).not.toContain('Vigilance')
      expect(game.view(game.find('bears')).keywords).not.toContain('First Strike')
      expect(game.view(game.find('their-human')).keywords).not.toContain('First Strike')
      // Two Humans (Greymond and the Vanguard): no bonus; four: +2/+2.
      expect(human).toMatchObject({ power: 2, toughness: 1 })
      game.put(1, 'Elite Vanguard', 'human-2')
      game.put(1, 'Elite Vanguard', 'human-3')
      expect(game.view(game.find('human-1'))).toMatchObject({ power: 4, toughness: 3 })
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2, toughness: 2 })
    })
    it('entering without being cast still asks for the abilities', () => {
      const game = familyTable(cards) as any
      game.enter("Greymond, Avacyn's Stalwart", 'greymond')
      expect(game.offered()).toContain('Vigilance and lifelink')
      game.drain(['Vigilance and lifelink'])
      expect(game.view(game.find('greymond')).keywords).toEqual(expect.arrayContaining(['Vigilance', 'Lifelink']))
    })
  })
})

describe("b20o-coveted-prize", () => {
  const castSpell = __imp_castSpell_1
  // B20O: Coveted Prize (party cost reduction; search; full party: a free spell with mana value 4 or less).
  const NAMES = ['Coveted Prize', 'Hill Giant', 'Island', 'Grizzly Bears', 'Craw Wurm']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spent = (game: any) => 120 - Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0)
  // A creature of a party subtype (Hill Giant renamed is still a Giant: set the type line).
  const member = (game: any, id: string, subtype: string) => { const card = game.put(1, 'Grizzly Bears', id); card.type_line = `Creature — Human ${subtype}` }

  describe('B20O Coveted Prize', () => {
    it('costs {4}{B}, {1} less for each creature in your party; searches for a card', () => {
      const game = familyTable(cards) as any
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Hill Giant')), id: 'found', ownerSeatId: 1 })
      const cast = game.cast('Coveted Prize')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(5)
      game.drain(['found'])
      expect(game.zone(1, 'handCards')).toContain('found')
      const two = familyTable(cards) as any
      member(two, 'cleric', 'Cleric')
      member(two, 'rogue', 'Rogue')
      expect(two.cast('Coveted Prize').ok).toBe(true)
      expect(spent(two)).toBe(3)
    })
    it('with a full party, you may cast a spell with mana value 4 or less from your hand free; not a bigger one', () => {
      const game = familyTable(cards) as any
      for (const subtype of ['Cleric', 'Rogue', 'Warrior', 'Wizard']) member(game, subtype.toLowerCase(), subtype)
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.put(1, 'Craw Wurm', 'wurm', 'handCards')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: 'found', ownerSeatId: 1 })
      const cast = game.cast('Coveted Prize')
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(1)
      game.resolve()
      if (game.seats[0].pendingLandcycling) expect((resolveLandcycling(game.seats[0], 'found', Math.random, false, game.state, game.seats) as any).ok).toBe(true)
      expect(game.zone(1, 'handCards')).toContain('found')
      for (let guard = 0; guard < 3 && !game.choice() && game.state.stack.length; guard += 1) game.resolve()
      expect(game.choice()?.decision?.type).toBe('castOffer')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const wurm = game.seats[0].handCards.find((card: any) => card.id === 'wurm')
      expect((castSpell(game.seats, game.state, 1, 'wurm', getCardSpellDefinition(wurm), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any).ok).toBe(false)
      const giant = game.seats[0].handCards.find((card: any) => card.id === 'giant')
      const free: any = castSpell(game.seats, game.state, 1, 'giant', getCardSpellDefinition(giant), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(free.ok, free.error).toBe(true)
      game.drain()
      expect(game.find('giant')).toBeTruthy()
    })
  })
})

describe("b20p-last-light", () => {
  // B20P: Last Light of Durin's Day.
  const NAMES = ["Last Light of Durin's Day", 'Mountain', 'Forest', 'Shivan Dragon', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    Object.assign(cards.get("Last Light of Durin's Day"), { keywords: ['Mountaincycling', 'Landcycling', 'Typecycling', 'Cycling'],
      keywordCosts: { Mountaincycling: { generic: 2 } } })
  })
  const quests = (game: any) => getCounterAmount(game.find('light'), 'quest')

  describe("B20P Last Light of Durin's Day", () => {
    it('costs {1}{R}; each Mountain you control entering adds a quest counter (not a Forest, not an opponent\'s Mountain)', () => {
      const game = familyTable(cards) as any
      const cast = game.cast("Last Light of Durin's Day")
      expect(cast.ok, cast.error).toBe(true)
      expect(120 - Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(2)
      game.drain()
      game.find("Last Light of Durin's Day-spell").id = 'light'
      game.enter('Mountain', 'm1')
      game.enter('Mountain', 'm2')
      game.enter('Forest', 'f1')
      game.enter('Mountain', 'their-m', 2)
      game.drain()
      expect(quests(game)).toBe(2)
    })
    it('the sixth counter: sacrifice it, then a Dragon from your hand onto the battlefield (no shuffle)', () => {
      const game = familyTable(cards) as any
      const light = game.put(1, "Last Light of Durin's Day", 'light')
      light.counters = { quest: 5 }
      game.put(1, 'Shivan Dragon', 'hand-dragon', 'handCards')
      game.enter('Mountain', 'm6')
      game.drain(['hand', 'hand-dragon'])
      expect(game.find('light')).toBeUndefined()
      expect(game.find('hand-dragon')).toBeTruthy()
    })
    it('or search your library for a Dragon card', () => {
      const game = familyTable(cards) as any
      const light = game.put(1, "Last Light of Durin's Day", 'light')
      light.counters = { quest: 5 }
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Shivan Dragon')), id: 'deck-dragon', ownerSeatId: 1 })
      game.enter('Mountain', 'm6')
      game.drain(['library', 'deck-dragon'])
      expect(game.find('deck-dragon')).toBeTruthy()
    })
    it('five counters: nothing yet; Mountaincycling {2} finds a Mountain', () => {
      const game = familyTable(cards) as any
      const light = game.put(1, "Last Light of Durin's Day", 'light')
      light.counters = { quest: 4 }
      game.enter('Mountain', 'm5')
      game.drain()
      expect(quests(game)).toBe(5)
      const cycled = familyTable(cards) as any
      cycled.put(1, "Last Light of Durin's Day", 'card', 'handCards')
      cycled.seats[0].mainDeck.push({ ...structuredClone(cards.get('Mountain')), id: 'deck-mountain', ownerSeatId: 1 })
      cycled.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const result: any = cycleCard(cycled.seats, cycled.state, 1, 'card', getBattlefieldTriggeredAbilities, 'mountaincycling', 0)
      expect(result.ok, result.error).toBe(true)
      cycled.drain(['deck-mountain'])
      expect(cycled.zone(1, 'handCards')).toContain('deck-mountain')
      expect(cycled.seats[0].manaCounters.colorless).toBe(0)
    })
  })
})
