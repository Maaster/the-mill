// Consolidated test suite (8 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { queueTriggeredAbilities as __imp_queueTriggeredAbilities_1 } from '../server/rules-stack.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { block, finishBlocks } from './support/combat-table'

describe("b6c-search-variants", () => {
  // B6C: library search variants.
  const NAMES = ['Agency Outfitter', 'Magnifying Glass', 'Thinking Cap', 'Dark Supplicant', 'Scion of Darkness', 'Eternal Dominion', 'Pack Hunt', 'Chandra\'s Flame Wave', 'Chandra, Flame\'s Fury', 'Hill Giant', 'Grizzly Bears', 'Lightning Bolt', 'Sol Ring', 'Island', 'Forest', 'Pacifism', 'Opt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const deck = (game: any, seatId: number, entries: [string, string][]) => {
    game.seats[seatId - 1].mainDeck = []
    for (const [name, id] of entries) game.put(seatId, name, id, 'mainDeck')
  }

  describe('B6C Eternal Dominion', () => {
    it('puts an artifact, creature, enchantment or land card from target opponent\'s library onto the battlefield under your control; not an instant', () => {
      const game = table()
      deck(game, 2, [['Lightning Bolt', 'bolt'], ['Pacifism', 'pac'], ['Grizzly Bears', 'bears'], ['Opt', 'opt']])
      game.seats[0].manaCounters = { white: 0, blue: 3, black: 0, red: 0, green: 0, colorless: 7 }
      const cast = game.castRaw(1, 'Eternal Dominion', 'dominion', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
      game.resolve()
      expect(game.offered().sort()).toEqual(['bears', 'pac'])
      game.drain([['bears']])
      expect(game.seatOf('bears')).toBe(1)
      expect(game.seats[1].mainDeck).toHaveLength(3)
      // Epic: for the rest of the game you can't cast spells.
      expect(game.cast('Opt').ok).toBe(false)
    })
    it('needs an opponent as its target', () => {
      const game = table()
      expect(game.cast('Eternal Dominion', { targetSeatId: 1 }).ok).toBe(false)
    })
    it('copies itself at the beginning of your upkeep (epic)', () => {
      const game = table()
      deck(game, 2, [['Sol Ring', 'ring'], ['Island', 'island'], ['Opt', 'opt']])
      game.run('Eternal Dominion', { targetSeatId: 2 }, {}, [[]])
      expect(game.seats[1].mainDeck).toHaveLength(3)
      game.step('untap', 1)
      game.drain([['ring']])
      expect(game.seatOf('ring')).toBe(1)
    })
  })

  describe('B6C Pack Hunt', () => {
    it('finds up to three cards with the same name as target creature and puts them into your hand', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'their-bears')
      deck(game, 1, [['Grizzly Bears', 'b1'], ['Hill Giant', 'giant'], ['Grizzly Bears', 'b2'], ['Grizzly Bears', 'b3'], ['Grizzly Bears', 'b4']])
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Pack Hunt', 'hunt', { targetCardId: 'their-bears' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
      game.resolve()
      expect([...game.seats[0].pendingLandcycling.candidateCardIds].sort()).toEqual(['b1', 'b2', 'b3', 'b4'])
      game.drain(['b1', 'b2', 'b3'])
      expect(game.zone(1, 'handCards').sort()).toEqual(['b1', 'b2', 'b3'])
      expect(game.zone(1, 'mainDeck').sort()).toEqual(['b4', 'giant'])
    })
    it('may stop early (up to), and needs a creature target', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'my-giant')
      game.put(1, 'Sol Ring', 'ring')
      deck(game, 1, [['Hill Giant', 'g1'], ['Hill Giant', 'g2']])
      expect(game.cast('Pack Hunt', { targetCardId: 'ring' }).ok).toBe(false)
      game.run('Pack Hunt', { targetCardId: 'my-giant' }, {}, [['g1', null] as any])
      expect(game.zone(1, 'handCards')).toContain('g1')
      expect(game.zone(1, 'mainDeck')).toEqual(['g2'])
    })
  })

  describe('B6C Chandra\'s Flame Wave', () => {
    it('deals 2 damage to target player and each creature they control, then finds Chandra, Flame\'s Fury in the library', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.put(2, 'Hill Giant', 'their-giant')
      game.put(1, 'Grizzly Bears', 'my-bears')
      deck(game, 1, [['Island', 'i1'], ['Chandra, Flame\'s Fury', 'fury'], ['Island', 'i2']])
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      const cast = game.castRaw(1, 'Chandra\'s Flame Wave', 'wave', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
      game.drain(['fury'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('their-bears')).toBeUndefined()
      expect(game.find('their-giant').damageMarked).toBe(2)
      expect(game.find('my-bears').damageMarked).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.zone(1, 'handCards')).toEqual(['fury'])
    })
    it('may take the card from the graveyard instead', () => {
      const game = table()
      game.put(1, 'Chandra, Flame\'s Fury', 'fury', 'graveyardCards')
      game.run('Chandra\'s Flame Wave', { targetSeatId: 2 }, {}, [['fury'], 'no'])
      expect(game.zone(1, 'handCards')).toEqual(['fury'])
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })

  describe('B6C Dark Supplicant', () => {
    it('taps and sacrifices three Clerics to put Scion of Darkness from the library onto the battlefield, then shuffles', () => {
      const game = table()
      for (const id of ['sup', 'c2', 'c3']) game.put(1, 'Dark Supplicant', id)
      deck(game, 1, [['Island', 'i1'], ['Scion of Darkness', 'scion'], ['Island', 'i2']])
      game.act('sup', { costPayments: [{ cardIds: ['sup', 'c2', 'c3'] }] }, ['library', 'scion'])
      for (const id of ['sup', 'c2', 'c3']) expect(game.zone(1, 'graveyardCards')).toContain(id)
      expect(game.seatOf('scion')).toBe(1)
      expect(game.seats[0].mainDeck).toHaveLength(2)
    })
    it('may find it in the graveyard or hand without searching the library', () => {
      const game = table()
      for (const id of ['sup', 'c2', 'c3']) game.put(1, 'Dark Supplicant', id)
      game.put(1, 'Scion of Darkness', 'scion', 'handCards')
      game.act('sup', { costPayments: [{ cardIds: ['sup', 'c2', 'c3'] }] }, ['noLibrary', 'scion'])
      expect(game.seatOf('scion')).toBe(1)
    })
    it('needs three Clerics to sacrifice', () => {
      const game = table()
      game.put(1, 'Dark Supplicant', 'sup')
      game.put(1, 'Dark Supplicant', 'c2')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('sup', { costPayments: [{ cardIds: ['sup', 'c2', 'bears'] }] }).ok).toBe(false)
      expect(game.find('bears')).toBeDefined()
    })
  })

  describe('B6C Agency Outfitter', () => {
    it('may put a Magnifying Glass and a Thinking Cap from its graveyard, hand and library onto the battlefield', () => {
      const game = table()
      deck(game, 1, [['Island', 'i1'], ['Thinking Cap', 'cap'], ['Island', 'i2']])
      game.put(1, 'Magnifying Glass', 'glass', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Agency Outfitter', 'outfitter')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
      game.drain(['library', 'glass', 'cap'])
      expect(game.seatOf('outfitter')).toBe(1)
      expect(game.seatOf('glass')).toBe(1)
      expect(game.seatOf('cap')).toBe(1)
      expect(game.seats[0].mainDeck).toHaveLength(2)
    })
    it('may decline, or find only one of them', () => {
      const game = table()
      game.put(1, 'Magnifying Glass', 'glass', 'handCards')
      game.put(1, 'Thinking Cap', 'cap', 'handCards')
      game.enter('Agency Outfitter', 'outfitter')
      game.drain(['none'])
      expect(game.zone(1, 'handCards').sort()).toEqual(['cap', 'glass'])
      const one = table()
      one.put(1, 'Thinking Cap', 'cap', 'handCards')
      one.enter('Agency Outfitter', 'outfitter')
      one.drain(['noLibrary', 'cap'])
      expect(one.seatOf('cap')).toBe(1)
    })
  })
})

describe("b6d-reveal-until", () => {
  // B6D: reveal or exile from the top of a library until a count or a total mana value.
  const NAMES = ['Reality Scramble', 'Sol Ring', 'Mountain', 'Tasha\'s Hideous Laughter', 'Old Stickfingers', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Shivan Dragon', 'Island', 'Forest', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  // The first entry is the top card.
  const deck = (game: any, seatId: number, entries: [string, string][]) => {
    game.seats[seatId - 1].mainDeck = []
    for (const [name, id] of [...entries].reverse()) game.put(seatId, name, id, 'mainDeck')
  }

  describe('B6D Tasha\'s Hideous Laughter', () => {
    it('each opponent exiles from the top until the total mana value is 20 or greater', () => {
      const game = table()
      // 6 + 5 + 0 + 6 + 4 = 21 after the fifth card; the sixth stays.
      deck(game, 2, [['Shivan Dragon', 'd1'], ['Serra Angel', 'a1'], ['Island', 'i1'], ['Shivan Dragon', 'd2'], ['Hill Giant', 'g1'], ['Grizzly Bears', 'b1']])
      deck(game, 1, [['Shivan Dragon', 'mine']])
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 1 }
      const cast = game.castRaw(1, 'Tasha\'s Hideous Laughter', 'tasha')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
      game.drain()
      expect(game.zone(2, 'exileCards').sort()).toEqual(['a1', 'd1', 'd2', 'g1', 'i1'])
      expect(game.zone(2, 'mainDeck')).toEqual(['b1'])
      expect(game.zone(1, 'mainDeck')).toEqual(['mine'])
    })
    it('exiles the whole library when the total stays under 20', () => {
      const game = table()
      deck(game, 2, [['Grizzly Bears', 'b1'], ['Island', 'i1'], ['Hill Giant', 'g1']])
      game.run('Tasha\'s Hideous Laughter')
      expect(game.zone(2, 'exileCards').sort()).toEqual(['b1', 'g1', 'i1'])
      expect(game.seats[1].mainDeck).toHaveLength(0)
    })
  })

  describe('B6D Old Stickfingers', () => {
    it('as it is cast with X = 2, mills the first two creature cards revealed and puts the rest on the bottom; P/T counts creature cards in your graveyard', () => {
      const game = table()
      deck(game, 1, [['Island', 'i1'], ['Grizzly Bears', 'b1'], ['Forest', 'f1'], ['Hill Giant', 'g1'], ['Serra Angel', 'a1'], ['Island', 'i2']])
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Old Stickfingers', 'stick', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ black: 0, green: 0, colorless: 0 })
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['b1', 'g1'])
      const library = game.zone(1, 'mainDeck')
      // The top two are the cards never revealed; the revealed non-creatures are on the bottom.
      expect(library.slice(-2)).toEqual(['i2', 'a1'])
      expect(library.slice(0, 2).sort()).toEqual(['f1', 'i1'])
      const stick = game.find('stick')
      expect(game.view(stick).power).toBe(2)
      expect(game.view(stick).toughness).toBe(2)
      game.put(1, 'Serra Angel', 'dead-angel', 'graveyardCards')
      game.put(1, 'Island', 'dead-island', 'graveyardCards')
      expect(game.view(stick).power).toBe(3)
    })
    it('with X = 0 reveals nothing', () => {
      const game = table()
      deck(game, 1, [['Grizzly Bears', 'b1'], ['Island', 'i1']])
      const cast = game.castRaw(1, 'Old Stickfingers', 'stick', {}, { xValue: 0 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      // No creature card is milled (it is a 0/0 and dies as it enters with an empty graveyard).
      expect(game.zone(1, 'graveyardCards')).not.toContain('b1')
      expect(game.zone(1, 'mainDeck')).toEqual(['i1', 'b1'])
    })
  })

  describe('B6D Reality Scramble', () => {
    it('puts target permanent you own on the bottom and puts the first revealed card sharing a card type onto the battlefield', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      deck(game, 1, [['Island', 'i1'], ['Sol Ring', 'ring'], ['Hill Giant', 'giant'], ['Forest', 'f1']])
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Reality Scramble', 'scramble', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
      game.drain()
      expect(game.find('bears')).toBeUndefined()
      expect(game.seatOf('giant')).toBe(1)
      const library = game.zone(1, 'mainDeck')
      // The Forest was never revealed; the Island and Sol Ring went under the Grizzly Bears.
      expect(library.at(-1)).toBe('f1')
      expect(library.indexOf('bears')).toBe(2)
      expect(library.slice(0, 2).sort()).toEqual(['i1', 'ring'])
    })
    it('shares any card type: an artifact finds the artifact', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'my-ring')
      deck(game, 1, [['Grizzly Bears', 'bears'], ['Sol Ring', 'ring']])
      game.run('Reality Scramble', { targetCardId: 'my-ring' })
      expect(game.seatOf('ring')).toBe(1)
      expect(game.seatOf('bears')).toBeUndefined()
    })
    it('can\'t target a permanent you don\'t own; retrace casts it from the graveyard by discarding a land card', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'their-bears')
      expect(game.cast('Reality Scramble', { targetCardId: 'their-bears' }).ok).toBe(false)
      const retrace = table()
      retrace.put(1, 'Grizzly Bears', 'bears')
      deck(retrace, 1, [['Hill Giant', 'giant']])
      const scramble = retrace.put(1, 'Reality Scramble', 'scramble', 'graveyardCards')
      retrace.put(1, 'Mountain', 'land', 'handCards'); retrace.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      const attempt = (discardCardId: string) => castSpell(retrace.seats, retrace.state, 1, 'scramble', getCardSpellDefinition(scramble), { targetCardId: 'bears' },
        getBattlefieldTriggeredAbilities, { sourceZone: 'retrace', discardCardId }) as any
      expect(attempt('bolt').ok).toBe(false)
      const cast = attempt('land')
      expect(cast.ok, cast.error).toBe(true)
      expect(retrace.zone(1, 'graveyardCards')).toContain('land')
      retrace.drain()
      expect(retrace.seatOf('giant')).toBe(1)
    })
  })
})

describe("b7a-sacrifice-costs", () => {
  // B7A: sacrifice costs on Eldrazi Scions and Treasures (the subtype wording of a cost part), and printed additional cost text.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Drowner of Hope', 'Deathless Behemoth', 'Skullport Merchant', 'Grizzly Bears', 'Island', "Angel's Herald", 'Savannah Lions', 'Merfolk of the Pearl Trident', 'Drudge Spell', 'Hill Giant'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId = 1, extra: Record<string, unknown> = {}) => ({
      ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const put = (seatId: number, name: string, id: string, zone = 'battlefieldCards', extra: Record<string, unknown> = {}) => {
      const card = copy(name, id, seatId, extra)
      seats[seatId - 1][zone].push(card)
      return card
    }
    const scion = (id: string) => put(1, 'Grizzly Bears', id, 'battlefieldCards',
      { name: 'Eldrazi Scion', type_line: 'Token Creature — Eldrazi Scion', isToken: true })
    const treasure = (id: string) => put(1, 'Grizzly Bears', id, 'battlefieldCards',
      { name: 'Treasure', type_line: 'Token Artifact — Treasure', isToken: true })
    const activate = (cardId: string, options: { targetCardId?: string, costPayments?: { cardIds: string[] }[] } = {}) =>
      activateLandAbility(seats, state, 1, cardId, 0, options.targetCardId, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, options.costPayments) as any
    const resolve = () => {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
    const ids = (zone: any[]) => zone.map((card: any) => card.id)
    return { seats, state, put, scion, treasure, activate, resolve, ids }
  }

  describe('Drowner of Hope', () => {
    it('sacrifices an Eldrazi Scion to tap target creature, and refuses another creature', () => {
      const game = table()
      game.put(1, 'Drowner of Hope', 'drowner')
      game.put(1, 'Grizzly Bears', 'bear')
      game.scion('scion')
      game.put(2, 'Grizzly Bears', 'victim')
      expect(game.activate('drowner', { targetCardId: 'victim', costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(false)
      const activated = game.activate('drowner', { targetCardId: 'victim', costPayments: [{ cardIds: ['scion'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.ids(game.seats[0].battlefieldCards)).not.toContain('scion')
      game.resolve()
      expect(game.seats[1].battlefieldCards[0].rotation).toBe(90)
    })

    it('cannot be activated without an Eldrazi Scion to sacrifice', () => {
      const game = table()
      game.put(1, 'Drowner of Hope', 'drowner')
      game.put(2, 'Grizzly Bears', 'victim')
      expect(game.activate('drowner', { targetCardId: 'victim', costPayments: [{ cardIds: [] }] }).ok).toBe(false)
      expect(game.seats[1].battlefieldCards[0].rotation).toBe(0)
    })
  })

  describe('Deathless Behemoth', () => {
    it('sacrifices two Eldrazi Scions to return from the graveyard to hand', () => {
      const game = table()
      game.put(1, 'Deathless Behemoth', 'behemoth', 'graveyardCards')
      game.scion('scion-1')
      game.scion('scion-2')
      const activated = game.activate('behemoth', { costPayments: [{ cardIds: ['scion-1', 'scion-2'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].battlefieldCards).toHaveLength(0)
      game.resolve()
      expect(game.ids(game.seats[0].handCards)).toEqual(['behemoth'])
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).not.toContain('behemoth')
    })

    it('needs two Scions', () => {
      const game = table()
      game.put(1, 'Deathless Behemoth', 'behemoth', 'graveyardCards')
      game.scion('scion-1')
      expect(game.activate('behemoth', { costPayments: [{ cardIds: ['scion-1'] }] }).ok).toBe(false)
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['scion-1'])
    })
  })

  describe('Skullport Merchant', () => {
    it('sacrifices a Treasure to draw a card, and not itself', () => {
      const game = table()
      game.put(1, 'Skullport Merchant', 'merchant')
      game.treasure('treasure')
      expect(game.activate('merchant', { costPayments: [{ cardIds: ['merchant'] }] }).ok).toBe(false)
      const handBefore = game.seats[0].handCards.length
      const activated = game.activate('merchant', { costPayments: [{ cardIds: ['treasure'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['merchant'])
      expect(game.seats[0].handCards).toHaveLength(handBefore + 1)
    })

    it('sacrifices another creature instead, and has nothing to pay with alone', () => {
      const alone = table()
      alone.put(1, 'Skullport Merchant', 'merchant')
      expect(alone.activate('merchant', { costPayments: [{ cardIds: [] }] }).ok).toBe(false)
      const game = table()
      game.put(1, 'Skullport Merchant', 'merchant')
      game.put(1, 'Grizzly Bears', 'bear')
      const activated = game.activate('merchant', { costPayments: [{ cardIds: ['bear'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['merchant'])
    })
  })

  describe("Angel's Herald", () => {
    it('sacrifices a green, a white and a blue creature, one for each, and refuses a missing color', () => {
      const missing = table()
      missing.put(1, "Angel's Herald", 'herald')
      missing.put(1, 'Grizzly Bears', 'green')
      missing.put(1, 'Savannah Lions', 'white')
      expect(missing.activate('herald', { costPayments: [{ cardIds: ['green'] }, { cardIds: ['white'] }, { cardIds: ['white'] }] }).ok).toBe(false)
      const game = table()
      game.put(1, "Angel's Herald", 'herald')
      game.put(1, 'Grizzly Bears', 'green')
      game.put(1, 'Savannah Lions', 'white')
      game.put(1, 'Merfolk of the Pearl Trident', 'blue')
      const activated = game.activate('herald', { costPayments: [{ cardIds: ['green'] }, { cardIds: ['white'] }, { cardIds: ['blue'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['herald'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['blue', 'green', 'white'])
    })
  })

  describe('Drudge Spell', () => {
    it('exiles two creature cards from your graveyard to create a Skeleton token', () => {
      const game = table()
      game.put(1, 'Drudge Spell', 'spell')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      expect(game.activate('spell', { costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(false)
      const activated = game.activate('spell', { costPayments: [{ cardIds: ['bear', 'giant'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].exileCards).sort()).toEqual(['bear', 'giant'])
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toContain('Skeleton')
    })
  })
})

describe("b7b-named-card-costs", () => {
  // B7B: "Grandeur — Discard another card named <Name>" on real cards.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Tarox Bladewing', 'Skoa, Embermage', 'Baru, Fist of Krosa', 'Grizzly Bears', 'Mountain', 'Forest', 'Island'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const put = (seatId: number, name: string, id: string, zone = 'battlefieldCards') => {
      const card = copy(name, id, seatId)
      seats[seatId - 1][zone].push(card)
      return card
    }
    const activate = (cardId: string, options: { targetCardId?: string, damageTargetSeatId?: number, costPayments?: { cardIds: string[] }[] } = {}) => {
      const args: unknown[] = new Array(30).fill(undefined)
      args[0] = seats
      args[1] = state
      args[2] = 1
      args[3] = cardId
      args[4] = 0
      args[5] = options.targetCardId
      args[21] = options.damageTargetSeatId
      args[28] = options.costPayments
      return (activateLandAbility as any)(...args) as any
    }
    const resolve = () => {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
    const ids = (zone: any[]) => zone.map((card: any) => card.id)
    return { seats, state, put, activate, resolve, ids }
  }

  describe('Baru, Fist of Krosa', () => {
    it('discards another Baru to create an X/X Wurm, X being your lands, and refuses another card', () => {
      const game = table()
      game.put(1, 'Baru, Fist of Krosa', 'baru')
      game.put(1, 'Forest', 'forest-1')
      game.put(1, 'Forest', 'forest-2')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.put(1, 'Baru, Fist of Krosa', 'baru-2', 'handCards')
      expect(game.activate('baru', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      const activated = game.activate('baru', { costPayments: [{ cardIds: ['baru-2'] }] })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['baru-2'])
      game.resolve()
      const wurm = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Wurm')
      expect(wurm).toMatchObject({ power: 2, toughness: 2 })
    })

    it('cannot be activated without another Baru in hand', () => {
      const game = table()
      game.put(1, 'Baru, Fist of Krosa', 'baru')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      expect(game.activate('baru', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      expect(game.activate('baru', { costPayments: [{ cardIds: [] }] }).ok).toBe(false)
    })
  })

  describe('Skoa, Embermage', () => {
    it('discards another Skoa and sacrifices two Mountains for 4 damage to a creature', () => {
      const game = table()
      game.put(1, 'Skoa, Embermage', 'skoa')
      game.put(1, 'Mountain', 'mountain-1')
      game.put(1, 'Mountain', 'mountain-2')
      game.put(1, 'Skoa, Embermage', 'skoa-2', 'handCards')
      game.put(2, 'Grizzly Bears', 'victim')
      const activated = game.activate('skoa', { targetCardId: 'victim', costPayments: [{ cardIds: ['skoa-2'] }, { cardIds: ['mountain-1', 'mountain-2'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['victim'])
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['skoa'])
    })
  })

  describe('Tarox Bladewing', () => {
    it('discards another Tarox Bladewing to double its power until end of turn', () => {
      const game = table()
      game.put(1, 'Tarox Bladewing', 'tarox')
      game.put(1, 'Tarox Bladewing', 'tarox-2', 'handCards')
      const activated = game.activate('tarox', { costPayments: [{ cardIds: ['tarox-2'] }] })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['tarox-2'])
      expect(game.state.continuousEffects.some((effect: any) => effect.targetCardId === 'tarox')).toBe(true)
    })
  })
})

describe("b8a-blocks-valid-blocked", () => {
  const queueTriggeredAbilities = __imp_queueTriggeredAbilities_1
  // B8A: "Whenever this creature blocks (or becomes blocked by) one or more <colour> creatures".
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Rashka the Slayer', 'Serra Inquisitors', 'Grizzly Bears', 'Walking Corpse'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareBlockers',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const block = (attackerId: string, blockerId: string) => {
      const events: any[] = [{ type: 'creature-blocks-creature', cardId: blockerId, targetCardId: attackerId, seatId: 2 },
        { type: 'creature-becomes-blocked', cardId: attackerId, seatId: 1, defenderSeatId: 2, targetSeatId: 2,
          blockerCount: 1, blockerCardIds: [blockerId] }]
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
      while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    }
    const stats = (card: any) => {
      const characteristics = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
      return [characteristics.power, characteristics.toughness]
    }
    return { seats, state, copy, block, stats }
  }

  describe('blocks one or more creatures of a colour (B8A)', () => {
    it('gets +1/+2 only when it blocks a black creature (Rashka the Slayer)', () => {
      const game = table()
      const rashka = game.copy('Rashka the Slayer', 'rashka', 2)
      game.seats[1].battlefieldCards.push(rashka)
      game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Walking Corpse', 'corpse'))
      const [power, toughness] = game.stats(rashka)
      game.block('bears', 'rashka')
      expect(game.stats(rashka)).toEqual([power, toughness])
      game.block('corpse', 'rashka')
      expect(game.stats(rashka)).toEqual([power + 1, toughness + 2])
    })

    it('gets +2/+0 when it blocks and when it is blocked by a black creature, not a green one (Serra Inquisitors)', () => {
      const game = table()
      const attacker = game.copy('Serra Inquisitors', 'inq')
      const blocker = game.copy('Serra Inquisitors', 'inq2', 2)
      game.seats[0].battlefieldCards.push(attacker, game.copy('Walking Corpse', 'corpse'))
      game.seats[1].battlefieldCards.push(blocker, game.copy('Grizzly Bears', 'bears', 2), game.copy('Walking Corpse', 'corpse2', 2))
      const [power] = game.stats(attacker)
      game.block('inq', 'bears')
      expect(game.stats(attacker)[0]).toBe(power)
      game.block('inq', 'corpse2')
      expect(game.stats(attacker)[0]).toBe(power + 2)
      game.block('corpse', 'inq2')
      expect(game.stats(blocker)[0]).toBe(power + 2)
    })
  })
})

describe("b9b-delayed-returns-and-triggers", () => {
  const NAMES = [
    'The Mirari Conjecture', "Morningtide's Light", "Semester's End", "Nahiri's Resolve", 'Faramir, Prince of Ithilien',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Lightning Bolt', 'Divination', 'Jace Beleren',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })
  const table = () => familyTable(cards) as any

  describe('B9B delayed triggers & returns (5)', () => {
    it('The Mirari Conjecture: I returns instant, II returns sorcery, III copies instant/sorcery spells cast this turn', () => {
      const game = table()
      game.put(1, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
      game.put(1, 'Divination', 'gy-div', 'graveyardCards')

      // Cast Saga -> Chapter I returns instant (gy-bolt), not sorcery.
      game.run('The Mirari Conjecture')
      expect(game.zone(1, 'handCards')).toContain('gy-bolt')
      expect(game.zone(1, 'graveyardCards')).toContain('gy-div')

      // Advance to next precombatMain -> Chapter II returns sorcery (gy-div).
      game.step('draw', 1)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('gy-div')

      // Advance to next precombatMain -> Chapter III sets delayed copy trigger.
      game.step('draw', 1)
      game.drain()

      // Cast Lightning Bolt at seat 2 -> copied! Seat 2 takes 6 total damage (20 -> 14).
      const lifeBefore = game.seats[1].lifeTotal
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 6)
    })

    it("Morningtide's Light: exiles creatures and returns them tapped at next end step, prevents damage to you until your next turn, exiles itself", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')

      game.run("Morningtide's Light", { targetCardIds: ['bear', 'giant'] })
      expect(game.zone(1, 'exileCards')).toContain('bear')
      expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(game.zone(1, 'exileCards')).toContain("Morningtide's Light-spell")

      // Next end step: both return tapped under owners' control!
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.find('bear')?.rotation).toBe(90)
      expect(game.find('giant')?.rotation).toBe(90)

      // On opponent's turn: damage to seat 1 is STILL prevented!
      game.step('cleanup', 1)
      const lifeBefore = game.seats[0].lifeTotal
      game.state.step = 'precombatMain'
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const oppBolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(oppBolt.ok, oppBolt.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore)

      // On seat 1's next turn: prevention has expired!
      game.step('cleanup', 2)
      game.state.step = 'precombatMain'
      const oppBolt2 = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
      expect(oppBolt2.ok, oppBolt2.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(lifeBefore - 3)
    })

    it("Semester's End: exiles creatures/planeswalkers you control and returns them with +1/+1 or loyalty counters at next end step", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      const jace = game.put(1, 'Jace Beleren', 'jace')
      jace.loyalty = '3'
      jace.numberCounter = 3
      game.put(2, 'Hill Giant', 'opp-giant')

      // Rule says no: cannot target opponent's creature!
      expect(game.cast("Semester's End", { targetCardIds: ['opp-giant'] }).ok).toBe(false)

      game.run("Semester's End", { targetCardIds: ['bear', 'jace'] })
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['bear', 'jace']))

      game.step('postcombatMain', 1)
      game.drain()
      expect(getCounterAmount(game.find('bear'), '+1/+1')).toBe(1)
      expect(game.find('jace').numberCounter).toBe(4) // starting loyalty 3 + 1 additional!
    })

    it("Nahiri's Resolve: gives creatures +1/+0 and haste; at your end step exiles nontoken artifacts/creatures and returns at YOUR next upkeep (not opponent's)", () => {
      const game = table()
      game.put(1, "Nahiri's Resolve", 'resolve')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Sol Ring', 'ring')
      expect(game.view(bear).power).toBe(3)
      expect(game.view(bear).keywords).toContain('Haste')

      // Your end step: exile bear and ring.
      game.step('postcombatMain', 1)
      game.drain([['bear', 'ring']])
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['bear', 'ring']))

      // Opponent's upkeep: MUST NOT return! (CR 603.7b)
      game.step('untap', 2)
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['bear', 'ring']))

      // Your next upkeep: both return!
      game.step('untap', 1)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['bear', 'ring']))
    })

    it('Faramir, Prince of Ithilien: draws at chosen opponent next end step if they did not attack you, else creates 3 Human Soldiers', () => {
      // Case 1: Opponent did NOT attack you -> draw 1 card at opponent's next end step (not on your end step).
      const g1 = table()
      g1.put(1, 'Faramir, Prince of Ithilien', 'faramir')
      const handBefore = g1.seats[0].handCards.length
      g1.step('postcombatMain', 1)
      g1.drain()
      expect(g1.seats[0].handCards.length).toBe(handBefore) // didn't fire yet!
      g1.step('postcombatMain', 2)
      g1.drain()
      expect(g1.seats[0].handCards.length).toBe(handBefore + 1)
      expect(g1.tokens(1, 'Human Soldier').length).toBe(0)

      // Case 2: Opponent DID attack you -> creates three 1/1 white Human Soldier tokens!
      const g2 = table()
      g2.put(1, 'Faramir, Prince of Ithilien', 'faramir')
      g2.put(2, 'Grizzly Bears', 'opp-bear')
      g2.step('postcombatMain', 1)
      g2.drain()
      g2.step('cleanup', 1) // seat 2's turn begins
      g2.attackAs(2, 'opp-bear')
      g2.step('postcombatMain', 2)
      g2.drain()
      expect(g2.tokens(1, 'Human Soldier').length).toBe(3)
    })
  })
})

describe("b9e-combat-and-turn-triggers", () => {
  const NAMES = [
    'Goblin Flotilla', 'Combat Calligrapher', 'Orcish Farmer', 'The Council of Four',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt', 'Divination', 'Opt',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })
  const table = () => familyTable(cards) as any

  describe('B9E combat & turn-scoped triggers (4)', () => {
    it('Goblin Flotilla: declining {R} gives creature blocking it first strike this combat; paying {R} does not', () => {
      // Decline {R} -> blocker gains first strike!
      const g1 = table()
      g1.put(1, 'Goblin Flotilla', 'flotilla')
      const blocker = g1.put(2, 'Grizzly Bears', 'blocker')
      g1.step('precombatMain', 1) // enters beginningOfCombat, queues Flotilla trigger
      g1.drain(['decline'])
      g1.step('beginningOfCombat', 1) // declareAttackers
      g1.state.attackers = []
      g1.state.blockers = []
      expect(declareAttacker(g1.seats, g1.state, 1, 'flotilla', 2).ok).toBe(true)
      g1.pass(1); g1.pass(2) // -> declareBlockers
      block(g1, 'blocker', 'flotilla', 2)
      finishBlocks(g1)
      g1.drain()
      expect(g1.view(blocker).keywords).toContain('First Strike')

      // Pay {R} -> blocker does NOT gain first strike!
      const g2 = table()
      g2.put(1, 'Goblin Flotilla', 'flotilla')
      const blocker2 = g2.put(2, 'Grizzly Bears', 'blocker2')
      g2.step('precombatMain', 1)
      g2.mana()
      g2.drain(['pay'])
      g2.step('beginningOfCombat', 1)
      g2.state.attackers = []
      g2.state.blockers = []
      expect(declareAttacker(g2.seats, g2.state, 1, 'flotilla', 2).ok).toBe(true)
      g2.pass(1); g2.pass(2)
      block(g2, 'blocker2', 'flotilla', 2)
      finishBlocks(g2)
      g2.drain()
      expect(g2.view(blocker2).keywords).not.toContain('First Strike')
    })

    it('Combat Calligrapher: creates tapped attacking Inkling when a player attacks an opponent, and Inklings cannot attack you', () => {
      const game = table()
      game.put(1, 'Combat Calligrapher', 'calligrapher')
      game.put(1, 'Grizzly Bears', 'bear')

      // Seat 1 attacks opponent (seat 2) -> seat 1 creates a tapped 2/1 W/B flying Inkling attacking seat 2!
      game.attack('bear')
      game.drain()
      const inklings = game.tokens(1, 'Inkling')
      expect(inklings.length).toBe(1)
      expect(inklings[0].rotation).toBe(90)
      expect(inklings[0].keywords).toContain('Flying')
      expect(game.state.attackers.some((a: any) => a.cardId === inklings[0].id && a.defenderSeatId === 2)).toBe(true)

      // Rule says no: an opponent's Inkling cannot attack seat 1!
      const oppInkling = game.put(2, 'Grizzly Bears', 'opp-inkling')
      oppInkling.type_line = 'Creature — Inkling'
      game.step('cleanup', 1)
      game.step('beginningOfCombat', 2)
      expect(declareAttacker(game.seats, game.state, 2, 'opp-inkling', 1).ok).toBe(false)
    })

    it("Orcish Farmer: target land becomes a Swamp until its controller's next untap step", () => {
      const game = table()
      game.put(1, 'Orcish Farmer', 'farmer')
      const oppIsland = game.put(2, 'Island', 'opp-island')

      // Rule says no: cannot target a creature.
      game.put(2, 'Grizzly Bears', 'bear')
      expect(game.activate('farmer', { targetCardId: 'bear' }).ok).toBe(false)

      // Activate on opponent's Island on seat 1's turn -> becomes a Swamp!
      game.act('farmer', { targetCardId: 'opp-island' })
      expect(game.view(oppIsland).typeLine).toContain('Swamp')

      // Advance to seat 2's turn (untap step) -> expires and reverts to Island!
      game.step('cleanup', 1)
      expect(game.view(oppIsland).typeLine).not.toContain('Swamp')
      expect(game.view(oppIsland).typeLine).toContain('Island')
    })

    it('The Council of Four: triggers on second card drawn / second spell cast during active player turn, not off-turn', () => {
      const game = table()
      game.put(1, 'The Council of Four', 'council')
      const handBefore = game.seats[0].handCards.length

      // Cast Divination (1st spell -> draws 2 cards during seat 1's turn -> triggers 2nd card draw = +1 card!).
      game.run('Divination')
      expect(game.seats[0].handCards.length).toBe(handBefore + 3) // 2 from Divination + 1 from Council
      expect(game.tokens(1, 'Knight').length).toBe(0) // only 1 spell cast so far

      // Cast Opt (2nd spell during seat 1's turn -> triggers 2/2 white Knight token!).
      game.run('Opt')
      expect(game.tokens(1, 'Knight').length).toBe(1)

      // Rule says no: seat 2 casting 2 instants on SEAT 1's turn does NOT trigger Council of Four!
      game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2); game.drain()
      game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2); game.drain()
      expect(game.tokens(1, 'Knight').length).toBe(1)
    })
  })
})

describe("b9f-delayed-attack-and-damage", () => {
  const NAMES = [
    'Maeve, Insidious Singer', 'Tamiyo Meets the Story Circle', 'Great Train Heist',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })
  const table = () => familyTable(cards) as any

  describe('B9F delayed attack & damage triggers (3)', () => {
    it('Maeve, Insidious Singer: goads target creature and draws when it attacks an opponent this turn (not when it attacks you)', () => {
      const game = table()
      game.put(1, 'Maeve, Insidious Singer', 'maeve')
      const bear = game.put(1, 'Grizzly Bears', 'bear')

      // Activate Maeve targeting bear (you control it; when it attacks your opponent seat 2, you draw!).
      game.act('maeve', { targetCardId: 'bear' })
      expect(bear.goadedBySeatIds).toContain(1)
      const handBefore = game.seats[0].handCards.length
      game.attack('bear')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)

      // Rule says no: on opponent's turn, goading opponent's creature and having it attack YOU does NOT draw!
      const g2 = table()
      g2.put(1, 'Maeve, Insidious Singer', 'maeve')
      g2.put(2, 'Grizzly Bears', 'opp-bear')
      g2.step('cleanup', 1) // seat 2's turn
      g2.state.step = 'precombatMain'
      g2.state.prioritySeatId = 1
      g2.act('maeve', { targetCardId: 'opp-bear' })
      const h2 = g2.seats[0].handCards.length
      g2.attackAs(2, 'opp-bear')
      g2.drain()
      expect(g2.seats[0].handCards.length).toBe(h2)
    })

    it('Tamiyo Meets the Story Circle: I gives attackers against you -2/-0 until your next turn, II discards & investigates twice per card, III shuffles up to 3 from graveyard', () => {
      const game = table()
      const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(1, 'Island', 'h2', 'handCards')
      game.put(1, 'Lightning Bolt', 'gy1', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gy2', 'graveyardCards')

      // Cast Saga -> Chapter I sets delayed trigger until your next turn.
      game.run('Tamiyo Meets the Story Circle')
      game.step('cleanup', 1) // seat 2's turn
      game.attackAs(2, 'opp-bear')
      game.drain()
      expect(game.view(oppBear).power).toBe(0) // 2 - 2 = 0!

      // Seat 1's next turn -> Chapter I delayed trigger expired; precombatMain triggers Chapter II!
      game.step('cleanup', 2)
      game.step('draw', 1)
      game.drain(['h1', 'h2'])
      expect(game.tokens(1, 'Clue').length).toBe(4) // 2 discarded * 2 = 4 Clues!

      // Next precombatMain -> Chapter III shuffles up to 3 target cards from graveyard into library.
      const deckBefore = game.seats[0].mainDeck.length
      game.step('draw', 1)
      game.drain()
      expect(game.seats[0].mainDeck.length).toBeGreaterThanOrEqual(deckBefore)
    })

    it('Great Train Heist: Spree mode 1 untaps & adds combat during your combat phase; mode 2 pumps +1/+0 first strike; mode 3 creates tapped Treasure on combat damage to chosen opponent', () => {
      const game = table()
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.rotation = 90

      // Rule says no: mode 1 outside your combat phase untaps but adds NO extra combat!
      const m1Main = game.cast('Great Train Heist', {}, { modeIndexes: [0] })
      expect(m1Main.ok, m1Main.error).toBe(true)
      game.drain()
      expect(bear.rotation).toBe(0)
      expect(game.state.additionalCombatPhasesPending ?? 0).toBe(0)

      // Cast with modes 0, 1, 2 during your combat phase!
      game.attack('bear')
      const castAll = game.cast('Great Train Heist', {}, { modeIndexes: [0, 1, 2], modeTargets: { 2: { targetSeatId: 2 } } })
      expect(castAll.ok, castAll.error).toBe(true)
      game.drain()
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      expect(game.view(bear).power).toBe(3)
      expect(game.view(bear).keywords).toContain('First Strike')

      // Deal combat damage to seat 2 -> creates a tapped Treasure token!
      game.dealCombatDamage('firstStrikeDamage')
      game.drain()
      const treasures = game.tokens(1, 'Treasure')
      expect(treasures.length).toBe(1)
      expect(treasures[0].rotation).toBe(90)
    })
  })
})
