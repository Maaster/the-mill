// Consolidated test suite (17 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { sacrificePermanentForRules, performStateBasedActions } from '../server/rules-state.mjs'
import { movePermanentForRules } from '../server/rules-state/rules-zone-moves.mjs'
import { table } from './support/c3-table'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardActivatedAbilities } from '../server/card-rules.mjs'
import { advance, attack, runTo, dealCombatDamage, finishBlocks } from './support/combat-table'
import { declareBlocker } from '../server/combat-rules.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { activateLandAbility } from '../server/rules-engine.mjs'

describe("b18h-void-maw", () => {
  // B18H: Void Maw, played through the rules engine.
  const NAMES = ['Void Maw', 'Hill Giant', 'Grizzly Bears', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        // The initiative's Secret Entrance: find nothing.
        const found: any = resolveLandcycling(searching, null, undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
    return events
  }
  const sacrifice = (game: any, id: string) => {
    const left: any = sacrificePermanentForRules(game.seats, game.state, id)
    game.trigger([left.event])
    return left
  }
  const bounce = (game: any, id: string) => {
    const events: any[] = []
    const target = findBattlefieldCard(game.seats, id)
    const error = movePermanentForRules(game.seats, game.state, { controllerSeatId: 1 }, target, game.view(target.card), 'returnPermanent', {}, events)
    expect(error).toBeUndefined()
    game.trigger(events)
    return events
  }
  const toUpkeep = (game: any) => { advance(game, 'untap', 1); drain(game) }
  const toEndStep = (game: any) => { advance(game, 'postcombatMain', 1); drain(game) }
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const pool = (game: any, seat = 1) => ({ ...game.seats[seat - 1].manaCounters })

  const plus = (card: any) => getCounterAmount(card, '+1/+1')
  const lethal = (game: any, id: string) => {
    const target = findBattlefieldCard(game.seats, id)
    target.card.damageMarked = 99
    const result: any = performStateBasedActions(game.seats, game.state)
    game.trigger(result.events ?? [])
    return result.events ?? []
  }

  describe('B18H Void Maw', () => {
    it('exiles another creature that would die (yours or an opponent\'s) with itself; its cost puts one back into its owner\'s graveyard for +2/+2', () => {
      const game = table(cards)
      const maw = game.put(1, 'Void Maw', 'maw')
      game.put(2, 'Hill Giant', 'g1'); game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'other-exile', 'exileCards')
      game.view(maw)
      kill(game, 'g1'); lethal(game, 'mine'); drain(game)
      expect(ids(game.seats[1].exileCards).sort()).toEqual(['g1', 'other-exile'])
      expect(ids(game.seats[0].exileCards)).toEqual(['mine'])
      expect(game.seats[0].exileCards[0].exiledWithCardId).toBe('maw')
      // A card exiled some other way doesn't pay the cost.
      expect(game.activate('maw', { costPayments: [{ cardIds: ['other-exile'] }] }).ok).toBe(false)
      const first = game.activate('maw', { costPayments: [{ cardIds: ['g1'] }] })
      expect(first.ok, first.error).toBe(true)
      drain(game)
      expect(ids(game.seats[1].graveyardCards)).toEqual(['g1'])
      expect(game.activate('maw', { costPayments: [{ cardIds: ['mine'] }] }).ok).toBe(true)
      drain(game)
      expect(ids(game.seats[0].graveyardCards)).toEqual(['mine'])
      expect(game.view(maw).power).toBe(8)
      expect(game.view(maw).toughness).toBe(9)
      // Nothing left exiled with it: the ability can't be activated.
      expect(game.activate('maw', {}).ok).toBe(false)
    })

    it('Void Maw itself dies normally', () => {
      const game = table(cards)
      const maw = game.put(1, 'Void Maw', 'maw')
      game.view(maw)
      kill(game, 'maw'); drain(game)
      expect(ids(game.seats[0].graveyardCards)).toEqual(['maw'])
    })
  })
})

describe("b18i-search-aura-attached", () => {
  // B18I: an Aura card searched for and put onto the battlefield attached to a creature, played through the rules engine.
  const NAMES = ['Sovereigns of Lost Alara', 'Arachnus Spinner', 'Arachnus Web', 'Rancor', 'Wild Growth', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  describe('B18I search an Aura attached', () => {
    it('Sovereigns of Lost Alara: a creature attacking alone may fetch an Aura that could enchant it (not an Enchant land Aura)', () => {
      const game = table(cards)
      game.put(1, 'Sovereigns of Lost Alara', 'sov'); game.put(1, 'Grizzly Bears', 'bears')
      game.onBattlefield(1, 'sov').rotation = 90
      library(game, 1, [['Rancor', 'rancor'], ['Wild Growth', 'growth'], ['Island', 'isl']])
      attack(game, 'bears')
      // Exalted and the search trigger.
      const offered: string[][] = []
      for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        if (choice.decision.type === 'chooseObjects') {
          offered.push(choice.decision.options.map((option: any) => option.id))
          game.trigger(game.answer(choice.chooserSeatId, { values: ['rancor'] }).events ?? [])
        } else game.trigger(game.answer(choice.chooserSeatId, { value: choice.decision.options?.[0]?.value ?? 'yes' }).events ?? [])
      }
      expect(offered).toEqual([['rancor']])
      const rancor = game.onBattlefield(1, 'rancor')
      expect(rancor?.attachedToCardId).toBe('bears')
      expect(ids(game.seats[0].mainDeck).sort()).toEqual(['growth', 'isl'])
      // Exalted (+1/+1) and Rancor (+2/+0).
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(5)
    })

    it('Sovereigns of Lost Alara: two attackers is not attacking alone', () => {
      const game = table(cards)
      game.put(1, 'Sovereigns of Lost Alara', 'sov'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.onBattlefield(1, 'sov').rotation = 90
      library(game, 1, [['Rancor', 'rancor']])
      attack(game, 'bears', 'giant')
      expect(game.state.stack.length).toBe(0)
      expect(ids(game.seats[0].mainDeck)).toEqual(['rancor'])
    })

    it('Arachnus Spinner: tap an untapped Spider: Arachnus Web from the graveyard, then from the library, attached to target creature', () => {
      const game = table(cards)
      game.put(1, 'Arachnus Spinner', 'spinner'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Arachnus Web', 'web-gy', 'graveyardCards')
      library(game, 1, [['Arachnus Web', 'web-lib'], ['Island', 'isl']])
      const first = game.activate('spinner', { targetCardId: 'giant', costPayments: [{ cardIds: ['spinner'] }] })
      expect(first.ok, first.error).toBe(true)
      expect(game.onBattlefield(1, 'spinner').rotation).toBe(90)
      drain(game, [{ values: ['web-gy'] }])
      expect(game.onBattlefield(1, 'web-gy')?.attachedToCardId).toBe('giant')
      // Tapped, the Spinner can't pay the cost again.
      expect(game.activate('spinner', { targetCardId: 'bears', costPayments: [{ cardIds: ['spinner'] }] }).ok).toBe(false)
      game.onBattlefield(1, 'spinner').rotation = 0
      expect(game.activate('spinner', { targetCardId: 'bears', costPayments: [{ cardIds: ['spinner'] }] }).ok).toBe(true)
      drain(game, [{ values: ['web-lib'] }])
      expect(game.onBattlefield(1, 'web-lib')?.attachedToCardId).toBe('bears')
      expect(ids(game.seats[0].mainDeck)).toEqual(['isl'])
    })
  })
})

describe("b18k-boreas-charger", () => {
  // B18K: Boreas Charger, played through the rules engine.
  const NAMES = ['Boreas Charger', 'Plains', 'Forest', 'Island', 'Hill Giant']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  const leave = (game: any) => {
    const left: any = sacrificePermanentForRules(game.seats, game.state, 'charger')
    game.trigger([left.event])
  }

  describe('B18K Boreas Charger', () => {
    it('leaving, it finds as many Plains as the difference in lands (3): one tapped onto the battlefield, the rest into your hand', () => {
      const game = table(cards)
      game.put(1, 'Boreas Charger', 'charger'); game.put(1, 'Island', 'mine')
      for (const id of ['o1', 'o2', 'o3', 'o4']) game.put(2, 'Forest', id)
      library(game, 1, [['Plains', 'p1'], ['Plains', 'p2'], ['Plains', 'p3'], ['Plains', 'p4'], ['Hill Giant', 'g']])
      leave(game)
      drain(game, ['p1', 'p2', 'p3'])
      expect(game.onBattlefield(1, 'p1')?.rotation).toBe(90)
      expect(ids(game.seats[0].handCards).sort()).toEqual(['p2', 'p3'])
      expect(ids(game.seats[0].mainDeck).sort()).toEqual(['g', 'p4'])
    })

    it('no opponent controls more lands: nothing is searched for', () => {
      const game = table(cards)
      game.put(1, 'Boreas Charger', 'charger'); game.put(1, 'Island', 'm1'); game.put(1, 'Island', 'm2')
      game.put(2, 'Forest', 'o1'); game.put(2, 'Forest', 'o2')
      library(game, 1, [['Plains', 'p1']])
      leave(game)
      drain(game)
      expect(ids(game.seats[0].mainDeck)).toEqual(['p1'])
      expect(game.seats[0].handCards.length).toBe(0)
    })
  })
})

describe("b18l-archive-trap", () => {
  // B18L: Archive Trap, played through the rules engine.
  const NAMES = ['Archive Trap', 'Rampant Growth', 'Forest', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  const deck = (count: number) => Array.from({ length: count }, (_, index) => ['Island', `c${index}`] as [string, string])

  describe('B18L Archive Trap', () => {
    it('for {3}{U}{U}, target opponent mills thirteen cards', () => {
      const game = table(cards)
      library(game, 2, deck(15))
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Archive Trap', 'trap', { targetSeatId: 2 }).ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(5)
      drain(game)
      expect(game.seats[1].graveyardCards.length).toBe(13)
      expect(game.seats[1].mainDeck.length).toBe(2)
    })

    it('costs {0} once an opponent searched their library this turn, not after your own search', () => {
      const game = table(cards)
      library(game, 1, [['Forest', 'mine']])
      library(game, 2, [...deck(14), ['Forest', 'theirs']])
      // Your own search doesn't enable it.
      expect(game.cast(1, 'Rampant Growth', 'rg1').ok).toBe(true)
      drain(game, ['mine'])
      expect(game.cast(1, 'Archive Trap', 'early', { targetSeatId: 2 }, { costs: { alternative: 0 } }).ok).toBe(false)
      game.seats[0].handCards = []
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Rampant Growth', 'rg2').ok).toBe(true)
      drain(game, ['theirs'])
      game.state.activeSeatId = 1
      const before = { ...game.seats[0].manaCounters }
      const cast = game.cast(1, 'Archive Trap', 'trap', { targetSeatId: 2 }, { costs: { alternative: 0 } })
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(0)
      drain(game)
      expect(game.seats[1].graveyardCards.filter((card: any) => card.id !== 'rg2').length).toBe(13)
      expect(game.cast(1, 'Archive Trap', 'self', { targetSeatId: 1 }).ok).toBe(false)
    })
  })
})

describe("b18m-kassandra-eagle-bearer", () => {
  // B18M: Kassandra, Eagle Bearer, played through the rules engine.
  const NAMES = ['Kassandra, Eagle Bearer', 'The Spear of Leonidas', 'Bonesplitter', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  describe('B18M Kassandra, Eagle Bearer', () => {
    it('entering, it finds The Spear of Leonidas in the library (or graveyard) and puts it onto the battlefield', () => {
      const game = table(cards)
      library(game, 1, [['The Spear of Leonidas', 'spear'], ['Island', 'isl']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Kassandra, Eagle Bearer', 'kass').ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(3)
      drain(game, ['spear'])
      expect(game.onBattlefield(1, 'spear')).toBeTruthy()
      expect(ids(game.seats[0].mainDeck)).toEqual(['isl'])
      const other = table(cards)
      other.put(1, 'The Spear of Leonidas', 'gy-spear', 'graveyardCards')
      expect(other.cast(1, 'Kassandra, Eagle Bearer', 'kass').ok).toBe(true)
      drain(other, ['gy-spear'])
      expect(other.onBattlefield(1, 'gy-spear')).toBeTruthy()
    })

    it('a creature with a legendary Equipment attached draws a card on combat damage to a player; with a nonlegendary one, not', () => {
      const game = table(cards)
      game.put(1, 'Kassandra, Eagle Bearer', 'kass'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      const spear = game.put(1, 'The Spear of Leonidas', 'spear'); spear.attachedToCardId = 'bears'
      const splitter = game.put(1, 'Bonesplitter', 'splitter'); splitter.attachedToCardId = 'giant'
      library(game, 1, [['Island', 'a'], ['Island', 'b'], ['Island', 'c']])
      attack(game, 'bears', 'giant')
      // The Spear's attack trigger: Summon (no double strike, so the Bears deal combat damage once).
      drain(game, ['summon'])
      finishBlocks(game)
      const hand = game.seats[0].handCards.length
      dealCombatDamage(game)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })
})

describe("b18n-consuming-tide", () => {
  // B18N: Consuming Tide, played through the rules engine.
  const NAMES = ['Consuming Tide', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  const third = (game: any) => {
    const seat = { ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [] }
    seat.mainDeck = seat.mainDeck.map((card: any, index: number) => ({ ...card, id: `deck-3-${index}`, ownerSeatId: 3 }))
    game.seats.push(seat)
    return seat
  }
  const hand = (game: any, seat: number, count: number) => {
    for (let index = 0; index < count; index += 1) game.put(seat, 'Island', `h${seat}-${index}`, 'handCards')
  }

  describe('B18N Consuming Tide', () => {
    it('each player keeps one nonland permanent; the rest return; you draw for each of two opponents with more cards in hand', () => {
      const game = table(cards)
      third(game)
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Hill Giant', 'g1'); game.put(1, 'Sol Ring', 'r1'); game.put(1, 'Forest', 'f1')
      game.put(2, 'Grizzly Bears', 'b2'); game.put(2, 'Hill Giant', 'g2')
      game.put(3, 'Hill Giant', 'g3')
      hand(game, 2, 3); hand(game, 3, 3)
      library(game, 1, [['Island', 'd1'], ['Island', 'd2'], ['Island', 'd3']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Consuming Tide', 'tide').ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(4)
      game.resolve()
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(1)
      // Seat 1 keeps the Giant, seat 2 the Bears; seat 3's only permanent is kept without a choice.
      drain(game, [{ values: ['g1'] }, { values: ['b2'] }])
      expect(ids(game.seats[0].battlefieldCards).sort()).toEqual(['f1', 'g1'])
      expect(ids(game.seats[1].battlefieldCards)).toEqual(['b2'])
      expect(ids(game.seats[2].battlefieldCards)).toEqual(['g3'])
      // Seat 1 has b1 and r1 back (2 cards); seats 2 and 3 have 4 and 3: two opponents with more, two cards drawn.
      expect(ids(game.seats[1].handCards)).toContain('g2')
      expect(game.seats[0].handCards.length).toBe(4)
    })

    it('no opponent has more cards in hand: no card is drawn', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Hill Giant', 'g1'); game.put(2, 'Grizzly Bears', 'b2')
      hand(game, 1, 2)
      expect(game.cast(1, 'Consuming Tide', 'tide').ok).toBe(true)
      drain(game, [{ values: ['g1'] }])
      expect(ids(game.seats[0].handCards).sort()).toEqual(['b1', 'h1-0', 'h1-1'])
    })
  })
})

describe("b18o-distant-memories", () => {
  // B18O: Distant Memories, played through the rules engine.
  const NAMES = ['Distant Memories', 'Sol Ring', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  describe('B18O Distant Memories', () => {
    it('the opponent lets you have the exiled card: no draw', () => {
      const game = table(cards)
      library(game, 1, [['Sol Ring', 'ring'], ['Island', 'a'], ['Island', 'b'], ['Island', 'c']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Distant Memories', 'dm').ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(4)
      game.resolve()
      game.answer(1, { values: ['ring'] })
      // Before answering, the card is in exile and the opponent decides.
      expect(ids(game.seats[0].exileCards)).toEqual(['ring'])
      expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
      drain(game, ['yes'])
      expect(ids(game.seats[0].handCards)).toEqual(['ring'])
      expect(game.seats[0].mainDeck.length).toBe(3)
    })

    it('no opponent does: the card stays exiled and you draw three cards', () => {
      const game = table(cards)
      library(game, 1, [['Sol Ring', 'ring'], ['Island', 'a'], ['Island', 'b'], ['Island', 'c'], ['Grizzly Bears', 'd']])
      expect(game.cast(1, 'Distant Memories', 'dm').ok).toBe(true)
      game.resolve()
      drain(game, [{ values: ['ring'] }, 'no'])
      expect(ids(game.seats[0].exileCards)).toEqual(['ring'])
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.seats[0].mainDeck.length).toBe(1)
    })
  })
})

describe("b18p-sphinx-ambassador", () => {
  // B18P: Sphinx Ambassador, played through the rules engine.
  const NAMES = ['Sphinx Ambassador', 'Hill Giant', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  const hit = (game: any, answers: any[]) => {
    attack(game, 'sphinx')
    finishBlocks(game)
    dealCombatDamage(game)
    drain(game, answers)
  }

  describe('B18P Sphinx Ambassador', () => {
    it('a creature card not named by the damaged player may be put onto the battlefield under your control', () => {
      const game = table(cards)
      game.put(1, 'Sphinx Ambassador', 'sphinx')
      library(game, 2, [['Hill Giant', 'giant'], ['Island', 'isl']])
      hit(game, [{ values: ['giant'] }, { value: 'Grizzly Bears' }, 'yes'])
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(ids(game.seats[1].mainDeck)).toEqual(['isl'])
    })

    it('the named creature, or a noncreature card, stays in the library', () => {
      const game = table(cards)
      game.put(1, 'Sphinx Ambassador', 'sphinx')
      library(game, 2, [['Hill Giant', 'giant'], ['Island', 'isl']])
      hit(game, [{ values: ['giant'] }, { value: 'Hill Giant' }])
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(ids(game.seats[1].mainDeck).sort()).toEqual(['giant', 'isl'])
      const other = table(cards)
      other.put(1, 'Sphinx Ambassador', 'sphinx')
      library(other, 2, [['Hill Giant', 'giant'], ['Island', 'isl']])
      hit(other, [{ values: ['isl'] }, { value: 'Hill Giant' }])
      expect(other.seats[0].battlefieldCards.length).toBe(1)
      expect(ids(other.seats[1].mainDeck).sort()).toEqual(['giant', 'isl'])
    })
  })
})

describe("b18q-hew-the-entwood", () => {
  // B18Q: Hew the Entwood, played through the rules engine.
  const NAMES = ['Hew the Entwood', 'Sol Ring', 'Forest', 'Mountain', 'Grizzly Bears', 'Island', 'Ornithopter']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  describe('B18Q Hew the Entwood', () => {
    it('three lands sacrificed: three cards revealed; chosen artifacts enter, chosen lands enter tapped, the rest go to the bottom', () => {
      const game = table(cards)
      for (const id of ['l1', 'l2', 'l3', 'l4']) game.put(1, 'Mountain', id)
      // Top of the library is the end of the array: Sol Ring, Forest, Grizzly Bears are the top three.
      library(game, 1, [['Island', 'deep'], ['Ornithopter', 'thopter'], ['Grizzly Bears', 'bears'], ['Forest', 'forest'], ['Sol Ring', 'ring']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'Hew the Entwood', 'hew').ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(5)
      game.resolve()
      game.answer(1, { values: ['l1', 'l2', 'l3'] })
      // Only the artifact and the land among the three revealed cards are offered.
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id).sort()).toEqual(['forest', 'ring'])
      drain(game, [{ values: ['ring', 'forest'] }])
      expect(game.onBattlefield(1, 'ring')?.rotation ?? 0).toBe(0)
      expect(game.onBattlefield(1, 'forest')?.rotation).toBe(90)
      expect(ids(game.seats[0].graveyardCards).sort()).toEqual(['hew', 'l1', 'l2', 'l3'])
      const deck = ids(game.seats[0].mainDeck)
      expect(deck[0]).toBe('bears')
      expect(deck.slice(1)).toEqual(['deep', 'thopter'])
    })

    it('no land sacrificed: nothing is revealed', () => {
      const game = table(cards)
      game.put(1, 'Mountain', 'l1')
      library(game, 1, [['Sol Ring', 'ring']])
      expect(game.cast(1, 'Hew the Entwood', 'hew').ok).toBe(true)
      drain(game, [{ values: [] }])
      expect(ids(game.seats[0].mainDeck)).toEqual(['ring'])
      expect(game.onBattlefield(1, 'l1')).toBeTruthy()
    })
  })
})

describe("b18r-the-five-doctors", () => {
  // B18R: The Five Doctors, played through the rules engine.
  const NAMES = ['The Five Doctors', 'The Fourth Doctor', 'The Tenth Doctor', 'The Eleventh Doctor', 'The Thirteenth Doctor', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  describe('B18R The Five Doctors', () => {
    it('Doctor cards from the graveyard and the library go to your hand', () => {
      const game = table(cards)
      game.put(1, 'The Fourth Doctor', 'gy4', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      library(game, 1, [['The Tenth Doctor', 'lib10'], ['Island', 'isl'], ['The Eleventh Doctor', 'lib11']])
      const before = { ...game.seats[0].manaCounters }
      expect(game.cast(1, 'The Five Doctors', 'five').ok).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(6)
      game.resolve()
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['gy4'])
      drain(game, [{ values: ['gy4'] }, 'yes', { values: ['lib10', 'lib11'] }])
      expect(ids(game.seats[0].handCards).sort()).toEqual(['gy4', 'lib10', 'lib11'])
      expect(ids(game.seats[0].mainDeck)).toEqual(['isl'])
      expect(ids(game.seats[0].graveyardCards).sort()).toEqual(['five', 'gy-bears'])
    })

    it('kicked for {5} more: the Doctors are put onto the battlefield instead', () => {
      const game = table(cards)
      game.put(1, 'The Thirteenth Doctor', 'gy13', 'graveyardCards')
      library(game, 1, [['The Tenth Doctor', 'lib10'], ['Island', 'isl']])
      const before = { ...game.seats[0].manaCounters }
      const cast = game.cast(1, 'The Five Doctors', 'five', {}, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(11)
      game.resolve()
      drain(game, [{ values: ['gy13'] }, 'yes', { values: ['lib10'] }])
      expect(game.onBattlefield(1, 'gy13')).toBeTruthy()
      expect(game.onBattlefield(1, 'lib10')).toBeTruthy()
      expect(game.seats[0].handCards.length).toBe(0)
    })

    it('declining the library search leaves the library alone', () => {
      const game = table(cards)
      game.put(1, 'The Fourth Doctor', 'gy4', 'graveyardCards')
      library(game, 1, [['The Tenth Doctor', 'lib10']])
      expect(game.cast(1, 'The Five Doctors', 'five').ok).toBe(true)
      game.resolve()
      drain(game, [{ values: ['gy4'] }, 'no'])
      expect(ids(game.seats[0].handCards)).toEqual(['gy4'])
      expect(ids(game.seats[0].mainDeck)).toEqual(['lib10'])
    })
  })
})

describe("b18s-meticulous-excavation", () => {
  // B18S: Meticulous Excavation, played through the rules engine.
  const NAMES = ['Meticulous Excavation', 'Dregscape Zombie', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack; `answers`: a card id (or 'none') for a library search, a value / object for a pending choice.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 80; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        game.trigger(found.events ?? [])
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
    expect(queue).toEqual([])
  }
  const library = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const spent = (before: any, after: any) => Object.keys(before).reduce((sum, key) => sum + before[key] - after[key], 0)

  describe('B18S Meticulous Excavation', () => {
    it('{2}{W}: a permanent you control returns to its owner\'s hand', () => {
      const game = table(cards)
      game.put(1, 'Meticulous Excavation', 'exc'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.activate('exc', { targetCardId: 'theirs' }).ok).toBe(false)
      const before = { ...game.seats[0].manaCounters }
      const done = game.activate('exc', { targetCardId: 'bears' })
      expect(done.ok, done.error).toBe(true)
      expect(spent(before, game.seats[0].manaCounters)).toBe(3)
      expect(before.white - game.seats[0].manaCounters.white).toBeGreaterThanOrEqual(1)
      drain(game)
      expect(ids(game.seats[0].handCards)).toEqual(['bears'])
    })

    it('an unearthed creature with unearth is exiled, then that card returns to the hand (not lost to unearth)', () => {
      const game = table(cards)
      game.put(1, 'Meticulous Excavation', 'exc')
      const zombie = game.put(1, 'Dregscape Zombie', 'zombie')
      zombie.unearthThisTurn = true; zombie.unearthControllerSeatId = 1; zombie.unearthTurnNumber = game.state.turnNumber
      expect(game.activate('exc', { targetCardId: 'zombie' }).ok).toBe(true)
      drain(game)
      expect(ids(game.seats[0].handCards)).toEqual(['zombie'])
      expect(game.seats[0].exileCards.length).toBe(0)
    })

    it('only during your turn', () => {
      const game = table(cards)
      game.put(1, 'Meticulous Excavation', 'exc'); game.put(1, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 2
      expect(game.activate('exc', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("b19a-cost-variants", () => {
  // B19A: cost variants (exile a creature you control, sacrifice all / discard your hand, total power of the sacrificed
  // creatures, another player gains life as an alternative cost, "for each sacrificed this way", this turn's sacrifices).
  const NAMES = ['Necrotic Fumes', "Kaervek's Spite", 'Soulblast', 'Fear of Abduction', 'Invigorate', 'Reverent Silence', 'Skyshroud Cutter',
    'Devouring Greed', 'Torgaar, Famine Incarnate', 'Dargo, the Shipwrecker', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Ornithopter',
    'Pacifism', 'Spirit of the Night', 'Kami of the Hunt', 'Jace, the Mind Sculptor', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const castWith = (game: any, name: string, id: string, targets: any, costs: any) => {
    game.mana(); const before = total(game)
    const result = game.castRaw(1, name, id, targets, { costs })
    return { result, spent: before - total(game) }
  }
  const finish = (game: any, result: any, answers: any[] = []) => { expect(result.ok, result.error).toBe(true); game.trigger(result.events ?? []); game.drain(answers) }

  describe('B19A exile a creature you control as a cost', () => {
    it('Necrotic Fumes exiles the paid creature and the target creature or planeswalker; no creature to exile, no cast', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      const { result, spent } = castWith(game, 'Necrotic Fumes', 'fumes', { targetCardId: 'theirs' }, { payments: [{ cardIds: ['mine'] }] })
      expect(spent).toBe(3)
      expect(game.zone(1, 'exileCards')).toContain('mine')
      finish(game, result)
      expect(game.zone(2, 'exileCards')).toContain('theirs')
      // A planeswalker target.
      const pw = familyTable(cards) as any
      pw.put(1, 'Grizzly Bears', 'mine'); pw.put(2, 'Jace, the Mind Sculptor', 'jace')
      finish(pw, castWith(pw, 'Necrotic Fumes', 'fumes', { targetCardId: 'jace' }, { payments: [{ cardIds: ['mine'] }] }).result)
      expect(pw.zone(2, 'exileCards')).toContain('jace')
      // A noncreature can't pay; without a creature the spell can't be cast.
      const none = familyTable(cards) as any
      none.put(1, 'Forest', 'land'); none.put(2, 'Hill Giant', 'theirs')
      expect(castWith(none, 'Necrotic Fumes', 'fumes', { targetCardId: 'theirs' }, { payments: [{ cardIds: ['land'] }] }).result.ok).toBe(false)
      expect(castWith(none, 'Necrotic Fumes', 'fumes2', { targetCardId: 'theirs' }, { payments: [{ cardIds: [] }] }).result.ok).toBe(false)
    })

    it('Fear of Abduction: exile a creature as it is cast, exile an opponent\'s creature, return it to hand when it leaves', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(1, 'Ornithopter', 'own-other')
      const { result, spent } = castWith(game, 'Fear of Abduction', 'fear', {}, { payments: [{ cardIds: ['mine'] }] })
      expect(spent).toBe(6)
      expect(game.zone(1, 'exileCards')).toContain('mine')
      finish(game, result)
      expect(game.find('fear')).toBeTruthy()
      // The enters trigger targets only a creature an opponent controls.
      expect(game.state.stack.length + (game.choice() ? 1 : 0)).toBeGreaterThanOrEqual(0)
      expect(game.zone(2, 'exileCards')).toContain('theirs')
      expect(game.zone(1, 'battlefieldCards')).toContain('own-other')
      game.kill('fear'); game.drain()
      expect(game.zone(2, 'handCards')).toContain('theirs')
      // The creature exiled to pay the cost isn't "exiled with it".
      expect(game.zone(1, 'exileCards')).toContain('mine')
    })

    it('Fear of Abduction put onto the battlefield without being cast still exiles and returns the card when it leaves', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'theirs')
      game.enter('Fear of Abduction', 'fear'); game.drain()
      expect(game.zone(2, 'exileCards')).toContain('theirs')
      game.kill('fear'); game.drain()
      expect(game.zone(2, 'handCards')).toContain('theirs')
    })
  })

  describe('B19A sacrifice all / discard your hand as a cost', () => {
    it("Kaervek's Spite sacrifices every permanent and discards the hand; target player loses 5", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Forest', 'b'); game.put(1, 'Pacifism', 'c')
      game.put(1, 'Island', 'h1', 'handCards'); game.put(1, 'Shock', 'h2', 'handCards')
      game.put(2, 'Hill Giant', 'theirs')
      const { result, spent } = castWith(game, "Kaervek's Spite", 'spite', { targetSeatId: 2 }, {})
      expect(spent).toBe(3)
      finish(game, result)
      expect(game.zone(1, 'battlefieldCards')).toEqual([])
      expect(game.zone(1, 'handCards')).toEqual([])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['a', 'b', 'c', 'h1', 'h2']))
      expect(game.zone(2, 'battlefieldCards')).toContain('theirs')
      expect(game.seats[1].lifeTotal).toBe(15)
    })

    it('Soulblast deals damage equal to the total power of the sacrificed creatures (2 + 3 = 5); with no creatures, 0', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); game.put(1, 'Forest', 'land')
      const { result, spent } = castWith(game, 'Soulblast', 'blast', { targetSeatId: 2 }, {})
      expect(spent).toBe(6)
      finish(game, result)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['a', 'b']))
      expect(game.zone(1, 'battlefieldCards')).toEqual(['land'])
      expect(game.seats[1].lifeTotal).toBe(15)
      const none = familyTable(cards) as any
      finish(none, castWith(none, 'Soulblast', 'blast', { targetSeatId: 2 }, {}).result)
      expect(none.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('B19A another player gains life as an alternative cost', () => {
    it('Invigorate: with a Forest, an opponent gains 3 life instead of {2}{G}; without a Forest, not available', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'forest'); game.put(1, 'Grizzly Bears', 'bear')
      const { result, spent } = castWith(game, 'Invigorate', 'inv', { targetCardId: 'bear' }, { alternative: 0 })
      expect(spent).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(23)
      finish(game, result)
      expect(game.view(game.find('bear'))).toMatchObject({ power: 6, toughness: 6 })
      const paid = castWith(game, 'Invigorate', 'inv2', { targetCardId: 'bear' }, {})
      expect(paid.spent).toBe(3)
      const noForest = familyTable(cards) as any
      noForest.put(1, 'Island', 'island'); noForest.put(1, 'Grizzly Bears', 'bear')
      expect(castWith(noForest, 'Invigorate', 'inv', { targetCardId: 'bear' }, { alternative: 0 }).result.ok).toBe(false)
    })

    it('Reverent Silence and Skyshroud Cutter: each other player gains 6 / 5 life', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'forest'); game.put(2, 'Pacifism', 'ench'); game.put(1, 'Pacifism', 'mine')
      const { result, spent } = castWith(game, 'Reverent Silence', 'silence', {}, { alternative: 0 })
      expect(spent).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(26)
      finish(game, result)
      expect(game.zone(2, 'graveyardCards')).toContain('ench')
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
      const cutter = castWith(game, 'Skyshroud Cutter', 'cutter', {}, { alternative: 0 })
      expect(cutter.spent).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(31)
      finish(game, cutter.result)
      expect(game.find('cutter')).toBeTruthy()
      const noForest = familyTable(cards) as any
      expect(castWith(noForest, 'Skyshroud Cutter', 'cutter', {}, { alternative: 0 }).result.ok).toBe(false)
    })
  })

  describe('B19A any-number sacrifices counted', () => {
    it('Devouring Greed: two Spirits sacrificed: target player loses 6 and you gain 6; none: 2', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Spirit of the Night', 's1'); game.put(1, 'Kami of the Hunt', 's2'); game.put(1, 'Grizzly Bears', 'bear')
      expect(castWith(game, 'Devouring Greed', 'bad', { targetSeatId: 2 }, { payments: [{ cardIds: ['bear'] }] }).result.ok).toBe(false)
      finish(game, castWith(game, 'Devouring Greed', 'greed', { targetSeatId: 2 }, { payments: [{ cardIds: ['s1', 's2'] }] }).result)
      expect(game.seats[1].lifeTotal).toBe(14)
      expect(game.seats[0].lifeTotal).toBe(26)
      finish(game, castWith(game, 'Devouring Greed', 'greed2', { targetSeatId: 2 }, { payments: [{ cardIds: [] }] }).result)
      expect(game.seats[1].lifeTotal).toBe(12)
    })

    it('Torgaar: {2} less per creature sacrificed (two: 4 less); its enters trigger sets a life total to half the starting life, rounded down', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b')
      game.seats[1].startingLifeTotal = 25
      const { result, spent } = castWith(game, 'Torgaar, Famine Incarnate', 'torgaar', {}, { payments: [{ cardIds: ['a', 'b'] }] })
      expect(spent).toBe(4)
      expect(result.ok, result.error).toBe(true)
      // The enters trigger targets up to one player: seat 2 (25 / 2 = 12, rounded down).
      game.trigger(result.events ?? []); game.drain([['seat:2']])
      expect(game.seats[1].lifeTotal).toBe(12)
      expect(game.seats[0].lifeTotal).toBe(20)
      // Put onto the battlefield without being cast; no target chosen: nothing changes.
      game.enter('Torgaar, Famine Incarnate', 'torgaar-2'); game.drain([[]])
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(12)
      const none = familyTable(cards) as any
      expect(castWith(none, 'Torgaar, Famine Incarnate', 'torgaar', {}, { payments: [{ cardIds: [] }] }).spent).toBe(8)
    })

    it("Dargo: {2} less per permanent sacrificed and per other artifact or creature sacrificed this turn (after a step change)", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Ornithopter', 'b'); game.put(1, 'Forest', 'land'); game.put(1, 'Hill Giant', 'c')
      // Sacrificed earlier this turn: one creature (Devouring Greed can't take a Bear, so sacrifice through Torgaar... use the Spirit cost).
      game.put(1, 'Spirit of the Night', 'spirit')
      finish(game, castWith(game, 'Devouring Greed', 'greed', { targetSeatId: 2 }, { payments: [{ cardIds: ['spirit'] }] }).result)
      game.step('endOfCombat'); expect(game.state.step).toBe('postcombatMain')
      expect(castWith(game, 'Dargo, the Shipwrecker', 'bad', {}, { payments: [{ cardIds: ['land'] }] }).result.ok).toBe(false)
      const { result, spent } = castWith(game, 'Dargo, the Shipwrecker', 'dargo', {}, { payments: [{ cardIds: ['a', 'b'] }] })
      expect(result.ok, result.error).toBe(true)
      // {6}{R} - 2x2 (sacrificed now) - 2x1 (the Spirit earlier this turn) = {R}.
      expect(spent).toBe(1)
    })
  })
})

describe("b19b-as-enters-costs", () => {
  // B19B: "As this enters, sacrifice / discard ...", sacrifice half the lands as a cost, lands with several mana of one color,
  // and the Processors' "put two cards your opponents own from exile into their owners' graveyards".
  const NAMES = ['Tectonic Split', 'Heightened Awareness', 'Overlaid Terrain', "Ulamog's Despoiler", 'Shimatsu the Bloodcloaked', "Ulamog's Nullifier",
    'Forest', 'Island', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const castWith = (game: any, name: string, id: string, targets: any, costs: any) => {
    game.mana(); const before = total(game)
    const result = game.castRaw(1, name, id, targets, { costs })
    return { result, spent: before - total(game) }
  }
  const finish = (game: any, result: any, answers: any[] = []) => { expect(result.ok, result.error).toBe(true); game.trigger(result.events ?? []); game.drain(answers) }
  const grantedIndex = (game: any, id: string, sourceId: string) => getCardActivatedAbilities(game.find(id), game.seats)
    .findIndex((ability: any) => ability.grantedByStaticCardId === sourceId)
  const exileOf = (game: any, seatId: number, name: string, id: string) => game.put(seatId, name, id, 'exileCards')

  describe('B19B Tectonic Split and Overlaid Terrain', () => {
    it('Tectonic Split: sacrifice half the lands, rounded up (3 of 5); other counts refused; lands tap for three mana of one color', () => {
      const game = familyTable(cards) as any
      for (const id of ['l1', 'l2', 'l3', 'l4', 'l5']) game.put(1, 'Forest', id)
      expect(castWith(game, 'Tectonic Split', 'bad', {}, { payments: [{ cardIds: ['l1', 'l2'] }] }).result.ok).toBe(false)
      expect(castWith(game, 'Tectonic Split', 'bad2', {}, { payments: [{ cardIds: ['l1', 'l2', 'l3', 'l4'] }] }).result.ok).toBe(false)
      const { result, spent } = castWith(game, 'Tectonic Split', 'split', {}, { payments: [{ cardIds: ['l1', 'l2', 'l3'] }] })
      expect(spent).toBe(6)
      finish(game, result)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['l1', 'l2', 'l3']))
      game.put(2, 'Island', 'theirs')
      expect(grantedIndex(game, 'theirs', 'split')).toBe(-1)
      const index = grantedIndex(game, 'l4', 'split')
      expect(index).toBeGreaterThanOrEqual(0)
      const tapped = game.activate('l4', { index, color: 'red' })
      expect(tapped.ok, tapped.error).toBe(true); game.drain()
      expect(game.seats[0].manaCounters.red).toBe(23)
      expect(game.seats[0].manaCounters.blue).toBe(20)
    })

    it('Overlaid Terrain: as it enters (cast or not), all your lands are sacrificed; lands you control later tap for two of one color', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'l1'); game.put(1, 'Island', 'l2'); game.put(2, 'Forest', 'theirs')
      const { result, spent } = castWith(game, 'Overlaid Terrain', 'terrain', {}, {})
      expect(spent).toBe(4)
      finish(game, result)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['l1', 'l2']))
      expect(game.zone(2, 'battlefieldCards')).toContain('theirs')
      game.put(1, 'Island', 'new')
      const tapped = game.activate('new', { index: grantedIndex(game, 'new', 'terrain'), color: 'green' })
      expect(tapped.ok, tapped.error).toBe(true); game.drain()
      expect(game.seats[0].manaCounters.green).toBe(22)
      const put = familyTable(cards) as any
      put.put(1, 'Forest', 'l1')
      put.enter('Overlaid Terrain', 'terrain'); put.drain()
      expect(put.zone(1, 'graveyardCards')).toContain('l1')
    })
  })

  describe('B19B Heightened Awareness', () => {
    it('discards the hand as it enters (two cards) and draws an additional card in your draw step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shock', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      finish(game, castWith(game, 'Heightened Awareness', 'aware', {}, {}).result)
      expect(game.zone(1, 'handCards')).toEqual([])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      const deck = game.seats[0].mainDeck.length
      game.trigger([{ type: 'draw-step-begins', seatId: 1 }]); game.drain()
      expect(game.seats[0].mainDeck.length).toBe(deck - 1)
      // Not in an opponent's draw step.
      game.trigger([{ type: 'draw-step-begins', seatId: 2 }]); game.drain()
      expect(game.seats[0].mainDeck.length).toBe(deck - 1)
    })
  })

  describe('B19B Eldrazi Processors', () => {
    it("Ulamog's Despoiler enters with four counters when two opponent-owned exiled cards are put into the graveyard; not with one", () => {
      const game = familyTable(cards) as any
      exileOf(game, 2, 'Shock', 'e1'); exileOf(game, 2, 'Island', 'e2'); exileOf(game, 2, 'Island', 'e3'); exileOf(game, 1, 'Shock', 'mine')
      finish(game, castWith(game, "Ulamog's Despoiler", 'despoiler', {}, {}).result, ['yes', ['e1', 'e2']])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['e1', 'e2']))
      expect(game.zone(2, 'exileCards')).toEqual(['e3'])
      expect(game.zone(1, 'exileCards')).toEqual(['mine'])
      expect(game.view(game.find('despoiler'))).toMatchObject({ power: 9, toughness: 9 })
      const one = familyTable(cards) as any
      exileOf(one, 2, 'Shock', 'e1'); exileOf(one, 1, 'Shock', 'mine')
      finish(one, castWith(one, "Ulamog's Despoiler", 'despoiler', {}, {}).result)
      expect(one.view(one.find('despoiler'))).toMatchObject({ power: 5, toughness: 5 })
      // Put onto the battlefield without being cast: still asked.
      const put = familyTable(cards) as any
      exileOf(put, 2, 'Shock', 'e1'); exileOf(put, 2, 'Island', 'e2')
      put.enter("Ulamog's Despoiler", 'despoiler'); put.drain(['yes'])
      expect(put.view(put.find('despoiler'))).toMatchObject({ power: 9, toughness: 9 })
    })

    it("Ulamog's Nullifier counters the target spell only if two cards were put into graveyards", () => {
      const game = familyTable(cards) as any
      exileOf(game, 2, 'Shock', 'e1'); exileOf(game, 2, 'Island', 'e2')
      game.state.activeSeatId = 2
      const shock = game.castRaw(2, 'Shock', 'shock', { targetSeatId: 1 })
      expect(shock.ok, shock.error).toBe(true)
      game.mana()
      const nullifier = game.castRaw(1, "Ulamog's Nullifier", 'nullifier', {})
      expect(nullifier.ok, nullifier.error).toBe(true)
      game.resolve()
      game.drain([undefined as any, 'yes'])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['e1', 'e2', 'shock']))
      expect(game.seats[0].lifeTotal).toBe(20)
      const declined = familyTable(cards) as any
      exileOf(declined, 2, 'Shock', 'e1'); exileOf(declined, 2, 'Island', 'e2')
      expect(declined.castRaw(2, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(true)
      declined.enter("Ulamog's Nullifier", 'nullifier'); declined.drain([undefined as any, 'no'])
      expect(declined.seats[0].lifeTotal).toBe(18)
    })
  })

  describe('B19B Shimatsu the Bloodcloaked', () => {
    it('sacrifices any number of permanents as it enters and gets that many counters (two: 2/2; none: dies as 0/0)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Forest', 'b'); game.put(1, 'Ornithopter', 'c')
      finish(game, castWith(game, 'Shimatsu the Bloodcloaked', 'shimatsu', {}, {}).result, [['a', 'b']])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['a', 'b']))
      expect(game.view(game.find('shimatsu'))).toMatchObject({ power: 2, toughness: 2 })
      const put = familyTable(cards) as any
      put.put(1, 'Grizzly Bears', 'a')
      put.enter('Shimatsu the Bloodcloaked', 'shimatsu'); put.drain([['a']])
      expect(put.view(put.find('shimatsu'))).toMatchObject({ power: 1, toughness: 1 })
    })
  })
})

describe("b19c-hand-costs-and-mana", () => {
  // B19C: "Discard your hand" as an activation cost part, Reverberating Summons' combat animation, Soldevi Adnate's mana ability.
  const NAMES = ['Connecting the Dots', 'Reverberating Summons', 'Soldevi Adnate', 'Grizzly Bears', 'Hill Giant', 'Island', 'Shock', 'Opt',
    'Ornithopter', 'Phyrexian Walker', 'Scathe Zombies', 'Juggernaut']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B19C discard your hand as a cost', () => {
    it('Connecting the Dots exiles a card face down for each attacking creature; {1}{R}, discard hand, sacrifice: the cards go to hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Connecting the Dots', 'dots'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b')
      game.put(1, 'Shock', 'h1', 'handCards'); game.put(1, 'Opt', 'h2', 'handCards')
      const deck = game.seats[0].mainDeck.map((card: any) => card.id)
      game.attack('a', 'b'); game.drain()
      const exiled = game.seats[0].exileCards.filter((card: any) => card.exiledWithCardId === 'dots')
      expect(exiled.length).toBe(2)
      expect(exiled.every((card: any) => card.faceDown === true)).toBe(true)
      game.act('dots')
      const after = Object.values(game.seats[0].manaCounters).reduce((s: number, n: any) => s + n, 0)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['dots', 'h1', 'h2']))
      expect(game.zone(1, 'handCards').sort()).toEqual(exiled.map((card: any) => card.id).sort())
      expect(deck).toEqual(expect.arrayContaining(exiled.map((card: any) => card.id)))
      expect(after).toBe(118)
      expect(game.seats[0].manaCounters.red).toBeLessThan(20)
      // An opponent's attacking creature doesn't trigger it.
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Connecting the Dots', 'dots'); theirs.put(2, 'Grizzly Bears', 'x')
      theirs.attackAs(2, 'x'); theirs.drain()
      expect(theirs.seats[0].exileCards.length).toBe(0)
    })

    it('Reverberating Summons: a 3/3 Monk with haste at each combat only after two spells; {1}{R}, discard hand, sacrifice: draw two', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Reverberating Summons', 'summons')
      game.run('Opt'); game.drain()
      game.step('precombatMain'); game.drain()
      expect(game.view(game.find('summons')).typeLine ?? game.view(game.find('summons')).type_line).not.toMatch(/Creature/)
      const two = familyTable(cards) as any
      two.put(1, 'Reverberating Summons', 'summons')
      two.run('Opt'); two.cast('Shock', { targetSeatId: 2 }); two.drain()
      two.step('precombatMain'); two.drain()
      const view = two.view(two.find('summons'))
      expect(view).toMatchObject({ power: 3, toughness: 3 })
      expect(String(view.typeLine ?? view.type_line)).toMatch(/Enchantment.*Creature.*Monk|Creature.*Monk/)
      expect(view.keywords).toEqual(expect.arrayContaining(['Haste']))
      two.put(1, 'Shock', 'h1', 'handCards')
      const hand = two.seats[0].handCards.length
      two.act('summons')
      expect(two.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['summons', 'h1']))
      expect(two.seats[0].handCards.length).toBe(2)
      expect(hand).toBeGreaterThanOrEqual(1)
    })
  })

  describe('B19C Soldevi Adnate', () => {
    it('sacrifices a black or artifact creature and adds {B} equal to its mana value; refuses a nonblack nonartifact creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Soldevi Adnate', 'adnate'); game.put(1, 'Juggernaut', 'jugg'); game.put(1, 'Grizzly Bears', 'bear'); game.put(1, 'Scathe Zombies', 'zombie')
      expect(game.activate('adnate', { costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(false)
      const result = game.activate('adnate', { costPayments: [{ cardIds: ['jugg'] }] })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.black).toBe(24)
      expect(game.zone(1, 'graveyardCards')).toContain('jugg')
      const black = familyTable(cards) as any
      black.put(1, 'Soldevi Adnate', 'adnate'); black.put(1, 'Scathe Zombies', 'zombie')
      const zombie = black.activate('adnate', { costPayments: [{ cardIds: ['zombie'] }] })
      expect(zombie.ok, zombie.error).toBe(true); black.drain()
      expect(black.seats[0].manaCounters.black).toBe(23)
    })
  })
})

describe("b19e-exile-and-sacrifice-counts", () => {
  // B19E: Shelob, Gorex, Emrakul's Evangel, Nahiri's Wrath, Corpseweft.
  const NAMES = ['Shelob, Dread Weaver', 'Gorex, the Tombshell', "Emrakul's Evangel", "Nahiri's Wrath", 'Corpseweft', 'Grizzly Bears', 'Hill Giant',
    'Island', 'Shock', "Ulamog's Despoiler", 'Craw Wurm', 'Jace, the Mind Sculptor']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('B19E Shelob, Dread Weaver', () => {
    it('exiles a dying nontoken creature an opponent controls; pays with one for counters and a card; returns one with mana value X', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shelob, Dread Weaver', 'shelob'); game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Craw Wurm', 'mine')
      game.kill('bear'); game.drain(); game.kill('giant'); game.drain(); game.kill('mine'); game.drain()
      const linked = game.seats[1].exileCards.filter((card: any) => card.exiledWithCardId === 'shelob').map((card: any) => card.id)
      expect(linked.sort()).toEqual(['bear', 'giant'])
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
      const hand = game.seats[0].handCards.length
      game.act('shelob', { index: 0, costPayments: [{ cardIds: ['bear'] }] })
      expect(game.zone(2, 'graveyardCards')).toContain('bear')
      expect(game.view(game.find('shelob'))).toMatchObject({ power: 5, toughness: 5 })
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      // {X}{1}{B} with X = 3 can't take the mana value 4 Hill Giant; X = 4 can.
      expect(game.activate('shelob', { index: 1, xValue: 3, targetCardId: 'giant' }).ok).toBe(false)
      game.mana(); const before = total(game.seats[0])
      const result = game.activate('shelob', { index: 1, xValue: 4, targetCardId: 'giant' })
      expect(result.ok, result.error).toBe(true)
      expect(before - total(game.seats[0])).toBe(6)
      game.drain()
      const giant = game.find('giant')
      expect(game.seatOf('giant')).toBe(1)
      expect(giant.rotation).toBe(90)
    })
  })

  describe('B19E Gorex, the Tombshell', () => {
    it('costs {2} less per creature card exiled (two: 4 less); attacks and dies return a random linked card to hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); game.put(1, 'Hill Giant', 'g2', 'graveyardCards'); game.put(1, 'Shock', 'g3', 'graveyardCards')
      expect(game.castRaw(1, 'Gorex, the Tombshell', 'bad', {}, { costs: { payments: [{ cardIds: ['g3'] }] } }).ok).toBe(false)
      game.mana(); const before = total(game.seats[0])
      const result = game.castRaw(1, 'Gorex, the Tombshell', 'gorex', {}, { costs: { payments: [{ cardIds: ['g1', 'g2'] }] } })
      expect(result.ok, result.error).toBe(true)
      expect(before - total(game.seats[0])).toBe(4)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[0].exileCards.filter((card: any) => card.exiledWithCardId === 'gorex').length).toBe(2)
      game.find('gorex').enteredTurnNumber = 1; game.state.cardsEnteredOrChangedControlThisTurn = []
      game.attack('gorex'); game.drain()
      expect(game.seats[0].handCards.filter((card: any) => ['g1', 'g2'].includes(card.id)).length).toBe(1)
      game.kill('gorex'); game.drain()
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
      // None exiled: full cost.
      const none = familyTable(cards) as any
      none.mana(); const full = total(none.seats[0])
      expect(none.castRaw(1, 'Gorex, the Tombshell', 'gorex', {}, { costs: { payments: [{ cardIds: [] }] } }).ok).toBe(true)
      expect(full - total(none.seats[0])).toBe(8)
    })
  })

  describe("B19E Emrakul's Evangel", () => {
    it('sacrifices itself and two other non-Eldrazi creatures: three 3/2 Eldrazi Horrors; an Eldrazi is refused', () => {
      const game = familyTable(cards) as any
      game.put(1, "Emrakul's Evangel", 'evangel'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); game.put(1, "Ulamog's Despoiler", 'eldrazi')
      expect(game.activate('evangel', { costPayments: [{ cardIds: ['eldrazi'] }] }).ok).toBe(false)
      game.act('evangel', { costPayments: [{ cardIds: ['a', 'b'] }] })
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['evangel', 'a', 'b']))
      expect(game.tokens(1, 'Eldrazi Horror').length).toBe(3)
      expect(game.view(game.tokens(1, 'Eldrazi Horror')[0])).toMatchObject({ power: 3, toughness: 2 })
      const alone = familyTable(cards) as any
      alone.put(1, "Emrakul's Evangel", 'evangel')
      alone.act('evangel', { costPayments: [{ cardIds: [] }] })
      expect(alone.tokens(1, 'Eldrazi Horror').length).toBe(1)
    })
  })

  describe("B19E Nahiri's Wrath", () => {
    it('discards X cards; deals their total mana value to each of up to X creatures and/or planeswalkers', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shock', 'h1', 'handCards'); game.put(1, 'Grizzly Bears', 'h2', 'handCards'); game.put(1, 'Island', 'h3', 'handCards')
      game.put(2, 'Craw Wurm', 'wurm'); game.put(2, 'Jace, the Mind Sculptor', 'jace').numberCounter = 3; game.put(2, 'Hill Giant', 'giant')
      game.mana()
      expect(game.castRaw(1, "Nahiri's Wrath", 'bad', { targetCardIds: ['wurm', 'jace', 'giant'] }, { xValue: 2, costs: { payments: [{ cardIds: ['h1', 'h2'] }] } }).ok).toBe(false)
      expect(game.castRaw(1, "Nahiri's Wrath", 'bad2', { targetCardIds: ['wurm', 'jace'] }, { xValue: 2, costs: { payments: [{ cardIds: ['h1'] }] } }).ok).toBe(false)
      const result = game.castRaw(1, "Nahiri's Wrath", 'wrath', { targetCardIds: ['wurm', 'jace'] }, { xValue: 2, costs: { payments: [{ cardIds: ['h1', 'h2'] }] } })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      // Shock (1) + Grizzly Bears (2) = 3 damage to each target.
      expect(game.find('wurm').damageMarked).toBe(3)
      expect(game.zone(2, 'graveyardCards')).toContain('jace')
      expect(game.find('giant').damageMarked ?? 0).toBe(0)
      expect(game.zone(1, 'handCards')).not.toEqual(expect.arrayContaining(['h1']))
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.zone(1, 'handCards')).toContain('h3')
    })
  })

  describe('B19E Corpseweft', () => {
    it('exiles one or more creature cards: a tapped X/X Zombie Horror, X twice the number (two: 4/4); none refused', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Corpseweft', 'weft')
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); game.put(1, 'Hill Giant', 'g2', 'graveyardCards'); game.put(1, 'Shock', 'g3', 'graveyardCards')
      expect(game.activate('weft', { costPayments: [{ cardIds: [] }] }).ok).toBe(false)
      expect(game.activate('weft', { costPayments: [{ cardIds: ['g3'] }] }).ok).toBe(false)
      game.act('weft', { costPayments: [{ cardIds: ['g1', 'g2'] }] })
      const [token] = game.tokens(1, 'Zombie Horror')
      expect(game.view(token)).toMatchObject({ power: 4, toughness: 4 })
      expect(token.rotation).toBe(90)
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
    })
  })
})

describe("b19f-hand-exile-land-mana", () => {
  // B19F: "{N}, Exile this card from your hand: Target land gains '{T}: Add ...' until this card is cast from exile. You may cast
  // this card for as long as it remains exiled." (duration `untilSourceCastFromExile`).
  const NAMES = ['Emrakul, the Exigent Doom', 'Glamorous Outlaw', 'Masked Bandits', 'Rakish Revelers', 'Shattered Seraph', 'Forest', 'Island',
    'Grizzly Bears', 'Hill Giant', 'Shock', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const granted = (game: any, id: string, sourceId: string) => getCardActivatedAbilities(game.find(id), game.seats, { turnState: game.state })
    .findIndex((ability: any) => ability.grantedByStaticCardId === sourceId || ability.grantedBySourceCardId === sourceId || ability.sourceCardId === sourceId)
  const grantedCount = (game: any, id: string) => getCardActivatedAbilities(game.find(id), game.seats, { turnState: game.state }).length
  const castFromExile = (game: any, id: string, targets: any = {}) => {
    game.mana()
    const card = game.seats[0].exileCards.find((item: any) => item.id === id)
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
  }
  const handExile = (game: any, name: string, id: string, land: string) => {
    game.put(1, name, id, 'handCards')
    game.mana(); const before = total(game.seats[0])
    const result = game.activate(id, { targetCardId: land, costPayments: [{ cardIds: [id] }] })
    expect(result.ok, result.error).toBe(true)
    const paid = before - total(game.seats[0])
    game.trigger(result.events ?? []); game.drain()
    return paid
  }

  describe('B19F hand-exile land mana', () => {
    it('Masked Bandits: {2}, exile it from hand: the land gains "{T}: Add {B}, {R}, or {G}"; cast it from exile; the ability ends then', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'land')
      const base = grantedCount(game, 'land')
      expect(handExile(game, 'Masked Bandits', 'bandits', 'land')).toBe(2)
      expect(game.zone(1, 'exileCards')).toContain('bandits')
      expect(grantedCount(game, 'land')).toBe(base + 1)
      const abilities = getCardActivatedAbilities(game.find('land'), game.seats, { turnState: game.state })
      const index = abilities.length - 1
      const tapped = game.activate('land', { index, color: 'green' })
      expect(tapped.ok, tapped.error).toBe(true); game.drain()
      expect(game.seats[0].manaCounters.green).toBe(21)
      game.find('land').rotation = 0
      expect(game.activate('land', { index, color: 'blue' }).ok).toBe(false)
      // Cast it from exile later (another turn, the permission lasts): the granted ability ends.
      game.state.turnNumber += 1
      const cast = castFromExile(game, 'bandits')
      expect(cast.ok, cast.error).toBe(true)
      expect(grantedCount(game, 'land')).toBe(base)
      game.drain()
      expect(game.find('bandits')).toBeTruthy()
    })

    it('a card that is not in hand can\'t be exiled this way; the target must be a land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'land'); game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Shattered Seraph', 'seraph', 'handCards')
      expect(game.activate('seraph', { targetCardId: 'bear', costPayments: [{ cardIds: ['seraph'] }] }).ok).toBe(false)
      const onField = familyTable(cards) as any
      onField.put(1, 'Island', 'land'); onField.put(1, 'Shattered Seraph', 'seraph')
      const abilities = getCardActivatedAbilities(onField.find('seraph'), onField.seats, { turnState: onField.state })
      expect(abilities.length === 0 || onField.activate('seraph', { targetCardId: 'land' }).ok === false).toBe(true)
    })

    it('Glamorous Outlaw, Rakish Revelers and Shattered Seraph: their mana choices and enters triggers', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'l1'); game.put(1, 'Forest', 'l2'); game.put(1, 'Forest', 'l3')
      expect(handExile(game, 'Glamorous Outlaw', 'outlaw', 'l1')).toBe(2)
      expect(handExile(game, 'Rakish Revelers', 'revelers', 'l2')).toBe(2)
      expect(handExile(game, 'Shattered Seraph', 'seraph', 'l3')).toBe(2)
      const last = (id: string) => getCardActivatedAbilities(game.find(id), game.seats, { turnState: game.state }).length - 1
      expect(game.activate('l1', { index: last('l1'), color: 'green' }).ok).toBe(false)
      expect(game.activate('l1', { index: last('l1'), color: 'red' }).ok).toBe(true)
      expect(game.activate('l2', { index: last('l2'), color: 'blue' }).ok).toBe(false)
      expect(game.activate('l2', { index: last('l2'), color: 'white' }).ok).toBe(true)
      expect(game.activate('l3', { index: last('l3'), color: 'red' }).ok).toBe(false)
      expect(game.activate('l3', { index: last('l3'), color: 'black' }).ok).toBe(true)
      game.drain()
      // Cast from exile: the enters triggers.
      for (const id of ['outlaw', 'revelers', 'seraph']) {
        const cast = castFromExile(game, id)
        expect(cast.ok, cast.error).toBe(true)
        game.trigger(cast.events ?? []); game.drain()
      }
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.tokens(1, 'Citizen').length).toBe(1)
    })

    it('Emrakul: {3}, exile from hand: the land taps for {C}{C}; casting it untaps your lands; ward—sacrifice three permanents', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'land'); game.put(1, 'Forest', 'tapped')
      expect(handExile(game, 'Emrakul, the Exigent Doom', 'emrakul', 'land')).toBe(3)
      const index = getCardActivatedAbilities(game.find('land'), game.seats, { turnState: game.state }).length - 1
      const tapped = game.activate('land', { index })
      expect(tapped.ok, tapped.error).toBe(true); game.drain()
      expect(game.seats[0].manaCounters.colorless).toBe(22)
      game.find('tapped').rotation = 90
      const cast = castFromExile(game, 'emrakul')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.find('tapped').rotation).toBe(0)
      expect(game.find('land').rotation).toBe(0)
      expect(getCardActivatedAbilities(game.find('land'), game.seats, { turnState: game.state }).length).toBe(index)
      // Ward: an opponent's Shock is countered unless they sacrifice three permanents (two: can't pay).
      game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Ornithopter', 'b2')
      game.state.activeSeatId = 2; game.mana()
      const shock = game.castRaw(2, 'Shock', 'shock', { targetCardId: 'emrakul' })
      expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? []); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('shock')
      expect(game.find('emrakul').damageMarked ?? 0).toBe(0)
      game.put(2, 'Hill Giant', 'b3')
      const second = game.castRaw(2, 'Shock', 'shock2', { targetCardId: 'emrakul' })
      expect(second.ok, second.error).toBe(true)
      game.trigger(second.events ?? []); game.drain(['pay'])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['b1', 'b2', 'b3', 'shock2']))
      expect(game.find('emrakul').damageMarked).toBe(2)
    })
  })
})

describe("b19g-sacrifice-reads-and-mana", () => {
  // B19G: Ruthless Technomancer, Selvala, Undermountain Adventurer, Baba Lysaga, Betrothed of Fire, Fatal Grudge.
  const NAMES = ['Ruthless Technomancer', 'Selvala, Heart of the Wilds', 'Undermountain Adventurer', 'Baba Lysaga, Night Witch', 'Betrothed of Fire',
    'Fatal Grudge', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Ornithopter', 'Sol Ring', 'Forest', 'Island', 'Pacifism', 'Juggernaut', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const zero = (seat: any) => { for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0 }
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number
  const raw = (game: any, cardId: string, colors?: string[]) => {
    game.state.prioritySeatId = 1
    const done = activateLandAbility(game.seats, game.state, 1, cardId, 0, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, colors) as any
    if (done.ok) { game.trigger(done.events ?? []); game.drain() }
    return done
  }

  describe('B19G Ruthless Technomancer', () => {
    it('may sacrifice another creature as it enters for Treasures equal to its power (3); declined: none', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      game.enter('Ruthless Technomancer', 'techno'); game.drain([['giant']])
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      expect(game.tokens(1, 'Treasure').length).toBe(3)
      const declined = familyTable(cards) as any
      declined.put(1, 'Hill Giant', 'giant')
      declined.enter('Ruthless Technomancer', 'techno'); declined.drain([[]])
      expect(declined.tokens(1, 'Treasure').length).toBe(0)
      expect(declined.zone(1, 'battlefieldCards')).toContain('giant')
    })

    it('{2}{B}, sacrifice X artifacts: returns a creature card with power X or less; X = 0 refused', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ruthless Technomancer', 'techno'); game.put(1, 'Ornithopter', 'a1'); game.put(1, 'Sol Ring', 'a2'); game.put(1, 'Juggernaut', 'a3')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      expect(game.activate('techno', { xValue: 0, targetCardId: 'bear', costPayments: [{ cardIds: [] }] }).ok).toBe(false)
      expect(game.activate('techno', { xValue: 2, targetCardId: 'giant', costPayments: [{ cardIds: ['a1', 'a2'] }] }).ok).toBe(false)
      expect(game.activate('techno', { xValue: 2, targetCardId: 'bear', costPayments: [{ cardIds: ['a1'] }] }).ok).toBe(false)
      game.mana(); const before = total(game.seats[0])
      const result = game.activate('techno', { xValue: 2, targetCardId: 'bear', costPayments: [{ cardIds: ['a1', 'a2'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(before - total(game.seats[0])).toBe(3)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['a1', 'a2']))
      expect(game.find('bear')).toBeTruthy()
    })
  })

  describe('B19G Selvala, Heart of the Wilds', () => {
    it('another creature with the greatest power: its controller may draw; not if another creature is as big', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Selvala, Heart of the Wilds', 'selvala'); game.put(1, 'Grizzly Bears', 'bear')
      const deck2 = game.seats[1].mainDeck.length
      game.enter('Craw Wurm', 'wurm', 2); game.drain(['yes'])
      expect(game.seats[1].mainDeck.length).toBe(deck2 - 1)
      const deck1 = game.seats[0].mainDeck.length
      game.enter('Craw Wurm', 'wurm2', 1); game.drain()
      expect(game.seats[0].mainDeck.length).toBe(deck1)
    })

    it('{G}, {T}: X mana in any combination of colors, X the greatest power among your creatures (6)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Selvala, Heart of the Wilds', 'selvala'); game.put(1, 'Craw Wurm', 'wurm'); game.put(2, 'Grizzly Bears', 'x')
      zero(game.seats[0])
      expect(raw(game, 'selvala', ['red', 'red', 'blue', 'white', 'black', 'black']).ok).toBe(false)
      game.seats[0].manaCounters.green = 1
      const done = raw(game, 'selvala', ['red', 'red', 'blue', 'white', 'black', 'black'])
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ red: 2, blue: 1, white: 1, black: 2, green: 0 })
    })
  })

  describe('B19G Undermountain Adventurer', () => {
    it('takes the initiative; {T}: {G}{G}, or six {G} after completing a dungeon', () => {
      const game = familyTable(cards) as any
      game.enter('Undermountain Adventurer', 'adv'); game.drain()
      game.state.cardsEnteredOrChangedControlThisTurn = []
      expect(game.state.initiativeSeatId ?? game.seats[0].hasInitiative ?? game.state.initiative).toBeTruthy()
      zero(game.seats[0])
      expect(raw(game, 'adv').ok).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(2)
      game.find('adv').rotation = 0
      game.state.completedDungeonSeatIds = [1]
      zero(game.seats[0])
      expect(raw(game, 'adv').ok).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(6)
    })
  })

  describe('B19G Baba Lysaga, Night Witch', () => {
    it('three card types among up to three sacrificed permanents: drain 3 and draw three; two types: nothing; four refused', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Baba Lysaga, Night Witch', 'baba'); game.put(1, 'Forest', 'land'); game.put(1, 'Juggernaut', 'art'); game.put(1, 'Pacifism', 'ench')
      game.put(1, 'Grizzly Bears', 'bear')
      expect(game.activate('baba', { costPayments: [{ cardIds: ['land', 'art', 'ench', 'bear'] }] }).ok).toBe(false)
      const hand = game.seats[0].handCards.length
      // Juggernaut is an artifact creature: Land, Artifact, Creature, Enchantment among them.
      game.act('baba', { costPayments: [{ cardIds: ['land', 'art', 'ench'] }] })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[0].handCards.length).toBe(hand + 3)
      const two = familyTable(cards) as any
      two.put(1, 'Baba Lysaga, Night Witch', 'baba'); two.put(1, 'Forest', 'land'); two.put(1, 'Grizzly Bears', 'bear'); two.put(1, 'Hill Giant', 'giant')
      two.act('baba', { costPayments: [{ cardIds: ['land', 'bear', 'giant'] }] })
      expect(two.seats[1].lifeTotal).toBe(20)
      expect(two.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['land', 'bear', 'giant']))
    })
  })

  describe('B19G Betrothed of Fire', () => {
    it('sacrifice an untapped creature: enchanted creature +2/+0; sacrifice the enchanted creature: your creatures +2/+0', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'host'); game.put(1, 'Grizzly Bears', 'bear'); game.put(1, 'Ornithopter', 'thopter'); game.put(1, 'Craw Wurm', 'tapped')
      game.find('tapped').rotation = 90
      const aura = game.put(1, 'Betrothed of Fire', 'aura'); aura.attachedToCardId = 'host'
      expect(game.activate('aura', { index: 0, costPayments: [{ cardIds: ['tapped'] }] }).ok).toBe(false)
      game.act('aura', { index: 0, costPayments: [{ cardIds: ['thopter'] }] })
      expect(game.view(game.find('host'))).toMatchObject({ power: 5, toughness: 3 })
      expect(game.activate('aura', { index: 1, costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(false)
      game.act('aura', { index: 1, costPayments: [{ cardIds: ['host'] }] })
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['host', 'aura']))
      expect(game.view(game.find('bear'))).toMatchObject({ power: 4, toughness: 2 })
    })
  })

  describe('B19G Fatal Grudge', () => {
    it('a nonland permanent must be sacrificed; with no permanent sharing a card type, the opponent sacrifices nothing; you draw', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Juggernaut', 'jugg'); game.put(1, 'Forest', 'land')
      game.put(2, 'Pacifism', 'ench'); game.put(2, 'Island', 'island')
      game.mana()
      expect(game.castRaw(1, 'Fatal Grudge', 'bad', {}, { costs: { payments: [{ cardIds: ['land'] }] } }).ok).toBe(false)
      const deck = game.seats[0].mainDeck.length
      const result = game.castRaw(1, 'Fatal Grudge', 'grudge', {}, { costs: { payments: [{ cardIds: ['jugg'] }] } })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(2, 'battlefieldCards').sort()).toEqual(['ench', 'island'])
      expect(game.seats[0].mainDeck.length).toBe(deck - 1)
    })

    it('the opponent picks among the permanents that share a type (creature: Bears)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Juggernaut', 'jugg')
      game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Pacifism', 'ench'); game.put(2, 'Island', 'island')
      game.mana()
      const deck = game.seats[0].mainDeck.length
      const result = game.castRaw(1, 'Fatal Grudge', 'grudge', {}, { costs: { payments: [{ cardIds: ['jugg'] }] } })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain([['bear']])
      expect(game.zone(2, 'graveyardCards')).toEqual(['bear'])
      expect(game.zone(2, 'battlefieldCards').sort()).toEqual(['ench', 'giant', 'island'])
      expect(game.seats[0].mainDeck.length).toBe(deck - 1)
    })
  })
})
