// Consolidated test suite (25 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardKeywordAbilitySummary, refreshBattlefieldRuleEffects, getCardActivatedAbilities } from '../server/card-rules.mjs'
import { castSpell, activateLandAbility, activateKeywordAbility } from '../server/rules-engine.mjs'
import { castOfferTable as b24Table } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getClassLevel } from '../shared/class-level.ts'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { clientCastOptions, clientCastTargets, findCastCard } from '../server/rules-casting/client-cast.mjs'
import { familyTable } from './support/family-table'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'

describe("b24i-exile-as-resolves", () => {
  // B24I: Lilah, Undefeated Slickshot and Goliath Daydreamer.
  const NAMES = ['Lilah, Undefeated Slickshot', 'Goliath Daydreamer', 'Lightning Helix', 'Lightning Bolt', 'Divination', 'Counterspell', 'Grizzly Bears',
    'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => {
    const game = b24Table(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const exiled = (game: any, id: string) => game.seats[0].exileCards.find((card: any) => card.id === id)

  describe('B24I Lilah, Undefeated Slickshot', () => {
    it('a multicolored instant cast from your hand is exiled as it resolves and becomes plotted; cast free on a later turn as a sorcery', () => {
      const game = table()
      game.put(1, 'Lilah, Undefeated Slickshot', 'lilah')
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Lightning Helix', { targetCardId: 'bears' })
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(exiled(game, 'Lightning Helix-spell')?.landImpulsePermission).toMatchObject({ plotted: true, free: true })
      expect(game.zone(1, 'graveyardCards')).not.toContain('Lightning Helix-spell')
      // Prowess: +1/+1 for the noncreature spell.
      expect(game.view(game.find('lilah')).power).toBe(4)
      const card = exiled(game, 'Lightning Helix-spell')
      const cast = () => castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(cast().ok).toBe(false)
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 1, step: 'precombatMain', prioritySeatId: 1 })
      const life = game.seats[1].lifeTotal
      const again = cast()
      expect(again.ok, again.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 3)
    })
    it('a monocolored spell is not exiled; a countered multicolored spell goes to the graveyard', () => {
      const game = table()
      game.put(1, 'Lilah, Undefeated Slickshot', 'lilah')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.zone(1, 'graveyardCards')).toContain('Lightning Bolt-spell')
      const cast = game.cast('Lightning Helix', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const spell = game.state.stack.find((item: any) => item.kind === 'spell')
      game.state.prioritySeatId = 2
      const counter = game.castRaw(2, 'Counterspell', 'counter', { stackObjectId: spell.id })
      expect(counter.ok, counter.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('Lightning Helix-spell')
      expect(exiled(game, 'Lightning Helix-spell')).toBeUndefined()
    })
  })

  describe('B24I Goliath Daydreamer', () => {
    it('instants and sorceries from your hand are exiled with a dream counter; attacking, it casts one free', () => {
      const game = table()
      game.put(1, 'Goliath Daydreamer', 'goliath')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(exiled(game, 'Lightning Bolt-spell')?.counters?.dream).toBe(1)
      game.run('Divination')
      expect(exiled(game, 'Divination-spell')?.counters?.dream).toBe(1)
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 1 })
      game.find('goliath').enteredTurnNumber = 0
      game.put(2, 'Hill Giant', 'giant')
      game.attack('goliath')
      game.drain()
      game.castOffer('Lightning Bolt-spell', { targetCardId: 'giant' })
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      // It was cast from exile, not from the hand: it goes to the graveyard.
      expect(game.zone(1, 'graveyardCards')).toContain('Lightning Bolt-spell')
    })
    it('a creature spell is not exiled, and a countered instant goes to the graveyard', () => {
      const game = table()
      game.put(1, 'Goliath Daydreamer', 'goliath')
      game.run('Grizzly Bears')
      expect(game.find('Grizzly Bears-spell')).toBeDefined()
      const bolt = game.cast('Lightning Bolt', { targetSeatId: 2 })
      expect(bolt.ok, bolt.error).toBe(true)
      game.resolve()
      const spell = game.state.stack.find((item: any) => item.kind === 'spell')
      game.state.prioritySeatId = 2
      const counter = game.castRaw(2, 'Counterspell', 'counter', { stackObjectId: spell.id })
      expect(counter.ok, counter.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('Lightning Bolt-spell')
      expect(exiled(game, 'Lightning Bolt-spell')).toBeUndefined()
    })
  })
})

describe("b24j-maelstrom-nexus", () => {
  // B24J: Maelstrom Nexus.
  const NAMES = ['Maelstrom Nexus', 'Hill Giant', 'Grizzly Bears', 'Ornithopter', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => {
    const game = b24Table(cards)
    game.seats[0].mainDeck = ['Island', 'Ornithopter', 'Island', 'Ornithopter'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
    return game
  }
  const cascades = (game: any) => game.state.stack.filter((item: any) => /cascade/i.test(item.label ?? '')).length

  describe('B24J Maelstrom Nexus', () => {
    it('your first spell each turn has cascade; the second does not', () => {
      const game = table()
      game.put(1, 'Maelstrom Nexus', 'nexus')
      const first = game.cast('Grizzly Bears')
      expect(first.ok, first.error).toBe(true)
      expect(cascades(game)).toBe(1)
      expect((resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      expect(game.seats[0].pendingCascade).toMatchObject({ card: { name: 'Ornithopter' } })
      delete game.seats[0].pendingCascade
      game.state.stack = []
      const second = game.cast('Hill Giant')
      expect(second.ok, second.error).toBe(true)
      expect(cascades(game)).toBe(0)
    })
    it('the first spell of the next turn has cascade again; an opponent\'s spells don\'t', () => {
      const game = table()
      game.put(1, 'Maelstrom Nexus', 'nexus')
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      expect(game.castRaw(2, 'Lightning Bolt', 'their-bolt', { targetSeatId: 1 }).ok).toBe(true)
      expect(cascades(game)).toBe(0)
      game.state.stack = []
      game.state.spellsCastThisTurn = []
      game.state.spellCastCountsBySeatThisTurn = {}
      game.state.activeSeatId = 1
      expect(game.cast('Hill Giant').ok).toBe(true)
      expect(cascades(game)).toBe(1)
    })
  })
})

describe("b24k-lunar-hatchling", () => {
  // B24K: Lunar Hatchling.
  const NAMES = ['Lunar Hatchling', 'Island', 'Forest', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => {
    const game = b24Table(cards)
    const hatchling = game.put(1, 'Lunar Hatchling', 'hatchling', 'graveyardCards')
    const others = ['a', 'b', 'c', 'd', 'e'].map((id) => game.put(1, 'Grizzly Bears', `gy-${id}`, 'graveyardCards').id)
    game.put(1, 'Forest', 'forest')
    return { game, hatchling, others }
  }
  const escape = (game: any, card: any, payments: string[][], mana: Record<string, number>) => {
    game.seats[0].manaCounters = { ...none, ...mana }
    return castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities,
      { sourceZone: 'graveyard', costs: { payments: payments.map((cardIds) => ({ cardIds })) } }) as any
  }

  describe('B24K Lunar Hatchling', () => {
    it('escapes for {4}{G}{U}, a land you control and five other cards from your graveyard; it has flying and trample', () => {
      const { game, hatchling, others } = table()
      expect(escape(game, hatchling, [['forest'], others.slice(0, 4)], { green: 1, blue: 1, colorless: 4 }).ok).toBe(false)
      expect(escape(game, hatchling, [[], others], { green: 1, blue: 1, colorless: 4 }).ok).toBe(false)
      expect(escape(game, hatchling, [['forest'], others], { green: 1, blue: 1, colorless: 3 }).ok).toBe(false)
      const cast = escape(game, hatchling, [['forest'], others], { green: 1, blue: 1, colorless: 4 })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['forest', ...others].sort())
      game.drain()
      const view = game.view(game.find('hatchling'))
      expect(view.keywords).toEqual(expect.arrayContaining(['Flying', 'Trample']))
    })
    it('basic landcycling {2} finds a basic land', () => {
      const game = b24Table(cards)
      game.seats[0].mainDeck = [{ ...structuredClone(cards.get('Island')), id: 'island', ownerSeatId: 1 }]
      const card = game.put(1, 'Lunar Hatchling', 'hand-hatchling', 'handCards')
      // The catalog's keyword costs (loadCommanderCardMap leaves them out).
      const two = { generic: 2, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      card.keywordCosts = { Cycling: two, Landcycling: two, 'Basic landcycling': two }
      const [name]: any = Object.entries(getCardKeywordAbilitySummary(card, game.seats) ?? {}).find(([, entry]: any) => entry.sourceZone === 'hand' && entry.searchKind) ?? []
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      expect((cycleCard(game.seats, game.state, 1, card.id, getBattlefieldTriggeredAbilities, name) as any).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      const cycled: any = cycleCard(game.seats, game.state, 1, card.id, getBattlefieldTriggeredAbilities, name)
      expect(cycled.ok, cycled.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('hand-hatchling')
      const pending = game.seats[0].pendingLandcycling ?? game.state.stack.length
      expect(pending).toBeTruthy()
    })
  })
})

describe("b24l-conspiracy", () => {
  // B24L: Conspiracy.
  const NAMES = ['Conspiracy', 'Grizzly Bears', 'Hill Giant', 'Changeling Outcast', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const typeLine = (game: any, card: any) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return String((deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state) as any).typeLine)
  }

  describe('B24L Conspiracy', () => {
    it('creatures you control, and creature cards you own off the battlefield, are only the chosen type', () => {
      const game = b24Table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears'); const theirs = game.put(2, 'Hill Giant', 'giant')
      const inHand = game.put(1, 'Hill Giant', 'hand-giant', 'handCards'); const inGraveyard = game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      const inLibrary = game.put(1, 'Grizzly Bears', 'lib-bears', 'mainDeck'); const inExile = game.put(1, 'Hill Giant', 'ex-giant', 'exileCards')
      const theirHand = game.put(2, 'Grizzly Bears', 'their-hand', 'handCards')
      const changeling = game.put(1, 'Changeling Outcast', 'outcast')
      expect(typeLine(game, bears)).toContain('Bear')
      game.run('Conspiracy', {}, {}, ['Elf'])
      expect(game.find('Conspiracy-spell').chosenCreatureType).toBe('Elf')
      for (const card of [bears, inHand, inGraveyard, inLibrary, inExile, changeling]) expect(typeLine(game, card)).toMatch(/Creature — Elf$/)
      expect(typeLine(game, theirs)).toContain('Giant')
      expect(typeLine(game, theirHand)).toContain('Bear')
    })
    it('a creature spell you cast is the chosen type on the stack; the effect ends when Conspiracy leaves', () => {
      const game = b24Table(cards)
      game.run('Conspiracy', {}, {}, ['Elf'])
      const cast = game.cast('Grizzly Bears')
      expect(cast.ok, cast.error).toBe(true)
      const spell = game.state.stack.find((item: any) => item.kind === 'spell')
      expect(typeLine(game, spell.cardSnapshot)).toMatch(/— Elf$/)
      game.drain()
      const bears = game.find('Grizzly Bears-spell')
      expect(typeLine(game, bears)).toMatch(/— Elf$/)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'Conspiracy-spell')
      expect(typeLine(game, bears)).toContain('Bear')
    })
    it('entering without being cast, it still asks for the creature type', () => {
      const game = b24Table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Conspiracy', 'conspiracy')
      game.drain(['Goblin'])
      expect(game.find('conspiracy').chosenCreatureType).toBe('Goblin')
      expect(typeLine(game, bears)).toMatch(/— Goblin$/)
    })
  })
})

describe("b24m-rogue-class", () => {
  // B24M: Rogue Class.
  const NAMES = ['Rogue Class', 'Grizzly Bears', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => {
    const game = b24Table(cards)
    game.seats[1].mainDeck = [{ ...structuredClone(cards.get('Island')), id: 'their-island', ownerSeatId: 2 },
      { ...structuredClone(cards.get('Serra Angel')), id: 'their-angel', ownerSeatId: 2 }]
    game.run('Rogue Class')
    return game
  }
  const levelUp = (game: any, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { ...none, ...mana }
    const klass = game.find('Rogue Class-spell')
    const index = getClassLevel(klass) === 1 ? 0 : 1
    return activateLandAbility(game.seats, game.state, 1, klass.id, index) as any
  }

  describe('B24M Rogue Class', () => {
    it('combat damage to a player exiles the top card of that player\'s library face down, linked to the Class', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      const exiled = game.seats[1].exileCards.find((card: any) => card.id === 'their-angel')
      expect(exiled).toMatchObject({ faceDown: true, exiledWithCardId: 'Rogue Class-spell' })
    })
    it('level 2 ({1}{U}{B}) gives your creatures menace; level 3 ({2}{U}{B}) lets you cast the exiled cards with any mana', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('bears')).keywords ?? []).not.toContain('Menace')
      expect(levelUp(game, { blue: 1, black: 1 }).ok).toBe(false)
      const two = levelUp(game, { blue: 1, black: 1, colorless: 1 })
      expect(two.ok, two.error).toBe(true)
      game.drain()
      expect(game.view(game.find('bears')).keywords).toContain('Menace')
      const angel = game.put(2, 'Serra Angel', 'exiled-angel', 'exileCards')
      Object.assign(angel, { faceDown: true, exiledWithCardId: 'Rogue Class-spell' })
      const cast = () => {
        game.seats[0].manaCounters = { ...none, red: 5 }
        game.state.prioritySeatId = 1
        return castSpell(game.seats, game.state, 1, angel.id, getCardSpellDefinition(angel), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      }
      expect(cast().ok).toBe(false)
      const three = levelUp(game, { blue: 1, black: 1, colorless: 2 })
      expect(three.ok, three.error).toBe(true)
      game.drain()
      const ok = cast()
      expect(ok.ok, ok.error).toBe(true)
      const spell = game.state.stack.find((item: any) => item.kind === 'spell')
      expect(spell.cardSnapshot.faceDown).toBeUndefined()
      game.drain()
      expect(game.find('exiled-angel')).toBeDefined()
    })
  })
})

describe("b24n-enhanced-surveillance", () => {
  // B24N: Enhanced Surveillance.
  const NAMES = ['Enhanced Surveillance', 'Consider', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = () => {
    const game = b24Table(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }
  const surveilCount = (game: any, seatId: number) => game.seats[seatId - 1].pendingInspectionCount ?? game.seats[seatId - 1].pendingInspection?.length

  describe('B24N Enhanced Surveillance', () => {
    it('you look at two more cards each time you surveil; an opponent does not', () => {
      const game = table()
      game.put(1, 'Enhanced Surveillance', 'surveillance')
      const cast = game.cast('Consider')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(surveilCount(game, 1)).toBe(3)
      const other = table()
      other.put(1, 'Enhanced Surveillance', 'surveillance')
      other.state.activeSeatId = 2
      other.state.prioritySeatId = 2
      expect(other.castRaw(2, 'Consider', 'their-consider', {}).ok).toBe(true)
      other.resolve()
      expect(surveilCount(other, 2)).toBe(1)
    })
    it('exile it: shuffle your graveyard into your library', () => {
      const game = table()
      game.put(1, 'Enhanced Surveillance', 'surveillance')
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.act('surveillance')
      expect(game.zone(1, 'exileCards')).toContain('surveillance')
      expect(game.zone(1, 'graveyardCards')).toEqual([])
      expect(game.zone(1, 'mainDeck')).toContain('gy-bears')
      expect(game.seats[0].mainDeck.length).toBe(7)
    })
  })
})

describe("b24o-sparas-adjudicators", () => {
  // B24O: Spara's Adjudicators.
  const NAMES = ["Spara's Adjudicators", 'Hill Giant', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe("B24O Spara's Adjudicators", () => {
    it('entering, target creature an opponent controls can\'t attack or block until your next turn', () => {
      const game = b24Table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'mine')
      game.run("Spara's Adjudicators", {}, {}, ['giant'])
      expect(game.view(game.find('giant')).keywords).toEqual(expect.arrayContaining(["Can't attack", "Can't block"]))
      expect(game.view(game.find('mine')).keywords ?? []).not.toContain("Can't attack")
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 1, activeSeatId: 2, step: 'declareAttackers', prioritySeatId: 2, attackers: [], blockers: [] })
      game.state.cardsEnteredOrChangedControlThisTurn = []
      expect((declareAttacker(game.seats, game.state, 2, 'giant', 1) as any).ok).toBe(false)
      // Your next turn begins: the effect ends.
      game.step('cleanup', 2)
      expect(game.state.activeSeatId).toBe(1)
      expect(game.view(game.find('giant')).keywords ?? []).not.toContain("Can't attack")
    })
    it('{2}, exile it from your hand: target land gains "{T}: Add {G}, {W}, or {U}"; cast it from exile later', () => {
      const game = b24Table(cards)
      game.put(1, 'Island', 'land')
      const base = getCardActivatedAbilities(game.find('land'), game.seats, { turnState: game.state }).length
      game.put(1, "Spara's Adjudicators", 'spara', 'handCards')
      game.mana(); const before = total(game.seats[0])
      const result = game.activate('spara', { targetCardId: 'land', costPayments: [{ cardIds: ['spara'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(before - total(game.seats[0])).toBe(2)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('spara')
      expect(getCardActivatedAbilities(game.find('land'), game.seats, { turnState: game.state }).length).toBe(base + 1)
      game.state.turnNumber += 1
      game.mana()
      const card = game.seats[0].exileCards.find((item: any) => item.id === 'spara')
      const cast: any = castSpell(game.seats, game.state, 1, 'spara', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
      expect(getCardActivatedAbilities(game.find('land'), game.seats, { turnState: game.state }).length).toBe(base)
    })
    it('can\'t target your own creature', () => {
      const game = b24Table(cards)
      game.put(1, 'Grizzly Bears', 'mine')
      game.run("Spara's Adjudicators")
      expect(game.view(game.find('mine')).keywords ?? []).not.toContain("Can't attack")
    })
  })
})

describe("b24p-calamity-of-the-titans", () => {
  // B24P: Calamity of the Titans.
  const NAMES = ['Calamity of the Titans', 'Solemn Simulacrum', 'Grizzly Bears', 'Hill Giant', 'Liliana of the Veil', 'Ornithopter', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const cast = (game: any, reveal: string[], mana?: Record<string, number>) => {
    const card = game.put(1, 'Calamity of the Titans', `calamity-${reveal.join('-')}-${Math.random()}`, 'handCards')
    game.seats[0].manaCounters = mana ? { ...none, ...mana } : { ...none, white: 4, colorless: 2 }
    return castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { costs: { payments: [{ cardIds: reveal }] } }) as any
  }

  describe('B24P Calamity of the Titans', () => {
    it('revealing Solemn Simulacrum (4) exiles each creature and planeswalker with mana value less than 4', () => {
      const game = b24Table(cards)
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Liliana of the Veil', 'lili').numberCounter = 3
      game.put(1, 'Ornithopter', 'thopter')
      game.put(1, 'Solemn Simulacrum', 'solemn', 'handCards')
      const result = cast(game, ['solemn'])
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'exileCards').sort()).toEqual(['bears', 'lili'])
      expect(game.zone(1, 'exileCards')).toEqual(['thopter'])
      expect(game.find('giant')).toBeDefined()
      expect(game.zone(1, 'handCards')).toContain('solemn')
    })
    it('a colored creature card can\'t be revealed, nor none; {C}{C} must be colorless mana', () => {
      const game = b24Table(cards)
      game.put(1, 'Grizzly Bears', 'hand-bears', 'handCards'); game.put(1, 'Solemn Simulacrum', 'solemn', 'handCards')
      expect(cast(game, ['hand-bears']).ok).toBe(false)
      expect(cast(game, []).ok).toBe(false)
      expect(cast(game, ['solemn'], { white: 6 }).ok).toBe(false)
    })
  })
})

describe("b24q-corpse-cobble", () => {
  // B24Q: Corpse Cobble.
  const NAMES = ['Corpse Cobble', 'Grizzly Bears', 'Hill Giant', 'Island', 'Giant Growth']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const castFrom = (game: any, id: string, zone: string, sacrificed: string[], mana: Record<string, number>) => {
    const card = [...game.seats[0].handCards, ...game.seats[0].graveyardCards].find((entry: any) => entry.id === id)
    game.seats[0].manaCounters = { ...none, ...mana }
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities,
      { sourceZone: zone, costs: { payments: [{ cardIds: sacrificed }] } }) as any
  }

  describe('B24Q Corpse Cobble', () => {
    it('sacrificing two creatures (2 + 3 power, pumped Bears 5) makes an X/X Zombie with menace', () => {
      const game = b24Table(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.run('Giant Growth', { targetCardId: 'bears' })
      game.put(1, 'Corpse Cobble', 'cobble', 'handCards')
      const cast = castFrom(game, 'cobble', 'hand', ['bears', 'giant'], { blue: 1, black: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const [zombie] = game.tokens(1, 'Zombie')
      const view = game.view(zombie)
      expect([view.power, view.toughness]).toEqual([8, 8])
      expect(view.keywords).toContain('Menace')
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['bears', 'giant', 'cobble']))
    })
    it('with no creature sacrificed the token is 0/0; flashback {3}{U}{B} from the graveyard exiles it', () => {
      const game = b24Table(cards)
      game.put(1, 'Corpse Cobble', 'cobble', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant')
      expect(castFrom(game, 'cobble', 'graveyard', ['giant'], { blue: 1, black: 1, colorless: 2 }).ok).toBe(false)
      const cast = castFrom(game, 'cobble', 'graveyard', ['giant'], { blue: 1, black: 1, colorless: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.view(game.tokens(1, 'Zombie')[0]).power).toBe(3)
      expect(game.zone(1, 'exileCards')).toContain('cobble')
      const other = b24Table(cards)
      other.put(1, 'Corpse Cobble', 'cobble', 'handCards')
      expect(castFrom(other, 'cobble', 'hand', [], { blue: 1, black: 1 }).ok).toBe(true)
      other.drain()
      expect(other.tokens(1, 'Zombie').length).toBe(0)
    })
  })
})

describe("b24r-allure-of-the-unknown", () => {
  // B24R: Allure of the Unknown.
  const NAMES = ['Allure of the Unknown', 'Lightning Bolt', 'Grizzly Bears', 'Island', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = (names: string[]) => {
    const game = b24Table(cards)
    game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
    return game
  }

  describe('B24R Allure of the Unknown', () => {
    it('the opponent exiles a nonland card among the top six, the rest go to your hand; that opponent may cast it free', () => {
      // The top of the library is the end of the list.
      const game = table(['Hill Giant', 'Island', 'Island', 'Grizzly Bears', 'Island', 'Lightning Bolt', 'Island'])
      game.put(2, 'Hill Giant', 'their-giant')
      expect(game.cast('Allure of the Unknown').ok).toBe(true)
      game.drain([['lib-5']])
      expect(game.zone(1, 'exileCards')).toEqual(['lib-5'])
      expect(game.zone(1, 'handCards').sort()).toEqual(['lib-1', 'lib-2', 'lib-3', 'lib-4', 'lib-6'])
      expect(game.zone(1, 'mainDeck')).toEqual(['lib-0'])
      const choice = game.state.pendingKeywordChoice
      expect(choice?.chooserSeatId).toBe(2)
      expect(choice?.decision?.type).toBe('castOffer')
      game.state.prioritySeatId = 2
      game.castOffer('lib-5', { targetSeatId: 1 })
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(17)
    })
    it('the opponent may decline; a land can\'t be chosen', () => {
      const game = table(['Island', 'Grizzly Bears', 'Island'])
      expect(game.cast('Allure of the Unknown').ok).toBe(true)
      game.drain()
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? [])
      expect(game.zone(1, 'exileCards')).toEqual(['lib-1'])
      expect(options.map((option: any) => option.id)).toEqual(['lib-1'])
      game.castOffer(null)
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(['lib-1'])
      expect(game.zone(1, 'handCards').sort()).toEqual(['lib-0', 'lib-2'])
    })
  })
})

describe("b24s-granted-foretell", () => {
  // B24S: Dream Devourer, Bohn, Beguiling Balladeer.
  const NAMES = ['Dream Devourer', 'Bohn, Beguiling Balladeer', 'Serra Angel', 'Island', 'Doomskar', 'Grizzly Bears', 'Hill Giant', 'Ethereal Valkyrie', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const foretell = (game: any, id: string, mana: Record<string, number> = { colorless: 2 }) => {
    game.seats[0].manaCounters = { ...none, ...mana }
    return activateKeywordAbility(game.seats, game.state, 1, id, 'foretell', undefined, getBattlefieldTriggeredAbilities) as any
  }
  const castForetold = (game: any, id: string, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { ...none, ...mana }
    game.state.prioritySeatId = 1
    const card = game.seats[0].exileCards.find((entry: any) => entry.id === id)
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'foretell' }) as any
  }

  describe('B24S Dream Devourer', () => {
    it('a nonland card in your hand has foretell for {2}, cast later for its mana cost reduced by {2}; foretelling pumps it +2/+0', () => {
      const game = b24Table(cards)
      game.put(1, 'Dream Devourer', 'devourer')
      game.put(1, 'Serra Angel', 'angel', 'handCards')
      expect(foretell(game, 'angel', { colorless: 1 }).ok).toBe(false)
      const result = foretell(game, 'angel')
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.view(game.find('devourer')).power).toBe(2)
      game.state.turnNumber += 1
      expect(castForetold(game, 'angel', { white: 2 }).ok).toBe(false)
      const cast = castForetold(game, 'angel', { white: 2, colorless: 1 })
      expect(cast.ok, cast.error).toBe(true)
    })
    it('a land has no foretell, nor a card without Dream Devourer; a card made foretold by an effect does not trigger it', () => {
      const game = b24Table(cards)
      game.put(1, 'Dream Devourer', 'devourer')
      game.put(1, 'Island', 'land', 'handCards')
      expect(foretell(game, 'land').ok).toBe(false)
      const other = b24Table(cards)
      other.put(1, 'Serra Angel', 'angel', 'handCards')
      expect(foretell(other, 'angel').ok).toBe(false)
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.enter('Ethereal Valkyrie', 'valkyrie')
      game.drain(['bears'])
      expect(game.seats[0].exileCards.find((card: any) => card.id === 'bears')?.isForetoldFaceDown).toBe(true)
      expect(game.view(game.find('devourer')).power).toBe(0)
    })
  })

  describe('B24S Bohn, Beguiling Balladeer', () => {
    it('grants foretell; your second spell each turn goads target creature an opponent controls', () => {
      const game = b24Table(cards)
      game.put(1, 'Bohn, Beguiling Balladeer', 'bohn')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'hand-bears', 'handCards')
      expect(foretell(game, 'hand-bears').ok).toBe(true)
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.find('giant').goadedBySeatIds ?? []).toEqual([])
      const second = game.cast('Grizzly Bears')
      expect(second.ok, second.error).toBe(true)
      game.drain(['giant'])
      expect(game.find('giant').goadedBySeatIds).toContain(1)
    })
  })
})

describe("b24t-fblthp", () => {
  // B24T: Fblthp, Lost on the Range.
  const NAMES = ['Fblthp, Lost on the Range', 'Hill Giant', 'Island', 'Aloe Alchemist', 'Grizzly Bears', 'Doc Aurlock, Grizzled Genius']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = (top: string) => {
    const game = b24Table(cards)
    game.seats[0].mainDeck = ['Island', top].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
    game.put(1, 'Fblthp, Lost on the Range', 'fblthp')
    return game
  }
  const plot = (game: any, id: string, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { ...none, ...mana }
    return activateKeywordAbility(game.seats, game.state, 1, id, 'plot', undefined, getBattlefieldTriggeredAbilities) as any
  }

  describe('B24T Fblthp, Lost on the Range', () => {
    it('plots the nonland top card of your library for its mana cost; it is cast free on a later turn', () => {
      const game = table('Hill Giant')
      expect(plot(game, 'lib-1', { red: 1, colorless: 2 }).ok).toBe(false)
      const plotted = plot(game, 'lib-1', { red: 1, colorless: 3 })
      expect(plotted.ok, plotted.error).toBe(true)
      expect(game.zone(1, 'mainDeck')).toEqual(['lib-0'])
      expect(game.zone(1, 'exileCards')).toEqual(['lib-1'])
      game.state.turnNumber += 1
      const card = game.seats[0].exileCards[0]
      game.seats[0].manaCounters = { ...none }
      const cast: any = castSpell(game.seats, game.state, 1, 'lib-1', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
      expect(cast.ok, cast.error).toBe(true)
    })
    it('a land on top can\'t be plotted; a card below the top can\'t; only as a sorcery; without Fblthp it can\'t', () => {
      const game = table('Island')
      expect(plot(game, 'lib-1', { colorless: 5 }).ok).toBe(false)
      const deeper = table('Hill Giant')
      expect(plot(deeper, 'lib-0', { colorless: 5 }).ok).toBe(false)
      deeper.state.step = 'declareAttackers'
      expect(plot(deeper, 'lib-1', { red: 1, colorless: 3 }).ok).toBe(false)
      const none2 = table('Hill Giant')
      none2.seats[0].battlefieldCards = []
      expect(plot(none2, 'lib-1', { red: 1, colorless: 3 }).ok).toBe(false)
    })
    it('a card with its own plot on top uses its mana cost; Doc Aurlock\'s reduction is for plotting from your hand only', () => {
      const game = table('Aloe Alchemist')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Doc Aurlock, Grizzled Genius', 'doc')
      expect(plot(game, 'lib-1', { green: 1 }).ok).toBe(false)
      const plotted = plot(game, 'lib-1', { green: 1, colorless: 1 })
      expect(plotted.ok, plotted.error).toBe(true)
      game.drain(['bears'])
      expect(game.view(game.find('bears')).power).toBe(5)
    })
  })
})

describe("b24u-the-face-of-boe", () => {
  // B24U: The Face of Boe.
  const NAMES = ['The Face of Boe', 'Rift Bolt', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B24U The Face of Boe', () => {
    it('{T}: cast a spell with suspend from your hand for its suspend cost ({R} for Rift Bolt)', () => {
      const game = b24Table(cards)
      game.put(1, 'The Face of Boe', 'boe')
      game.put(1, 'Rift Bolt', 'bolt', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'boe', 0)
      expect(activated.ok, activated.error).toBe(true)
      game.drain()
      const options = game.state.pendingKeywordChoice.decision.options
      expect(options.map((option: any) => option.id)).toEqual(['bolt'])
      expect(options[0].manaCost).toMatchObject({ red: 1 })
      game.seats[0].manaCounters = { ...none, red: 1 }
      game.castOffer('bolt', { targetSeatId: 2 })
      expect(game.seats[0].manaCounters.red).toBe(0)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('only as a sorcery', () => {
      const game = b24Table(cards)
      game.put(1, 'The Face of Boe', 'boe')
      game.state.step = 'declareAttackers'
      expect((activateLandAbility(game.seats, game.state, 1, 'boe', 0) as any).ok).toBe(false)
    })
  })
})

describe("b24v-anrakyr", () => {
  // B24V: Anrakyr the Traveller.
  const NAMES = ['Anrakyr the Traveller', 'Solemn Simulacrum', 'Sol Ring', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const attack = (game: any) => {
    game.find('anrakyr').enteredTurnNumber = 0
    game.attack('anrakyr')
    game.drain()
  }

  describe('B24V Anrakyr the Traveller', () => {
    it('attacking, casts an artifact spell from your hand by paying life equal to its mana value', () => {
      const game = b24Table(cards)
      game.put(1, 'Anrakyr the Traveller', 'anrakyr')
      game.put(1, 'Solemn Simulacrum', 'solemn', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      attack(game)
      const options = game.state.pendingKeywordChoice.decision.options
      expect(options.map((option: any) => option.id)).toEqual(['solemn'])
      expect(options[0]).toMatchObject({ free: true, lifeCost: 4 })
      game.seats[0].manaCounters = { ...none }
      game.castOffer('solemn')
      expect(game.seats[0].lifeTotal).toBe(16)
      game.drain(['no'])
      expect(game.find('solemn')).toBeDefined()
    })
    it('from your graveyard too (Sol Ring, 1 life); you may decline', () => {
      const game = b24Table(cards)
      game.put(1, 'Anrakyr the Traveller', 'anrakyr')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      attack(game)
      game.castOffer('ring')
      expect(game.seats[0].lifeTotal).toBe(19)
      game.drain()
      expect(game.find('ring')).toBeDefined()
      const other = b24Table(cards)
      other.put(1, 'Anrakyr the Traveller', 'anrakyr')
      other.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      attack(other)
      other.castOffer(null)
      other.drain()
      expect(other.seats[0].lifeTotal).toBe(20)
      expect(other.zone(1, 'graveyardCards')).toContain('ring')
    })
  })
})

describe("b24w-primal-prayers", () => {
  // B24W: Primal Prayers.
  const NAMES = ['Primal Prayers', 'Grizzly Bears', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const castFromHand = (game: any, name: string, id: string, choices: any = {}) => {
    const card = game.put(1, name, id, 'handCards')
    game.seats[0].manaCounters = { ...none }
    game.state.prioritySeatId = 1
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, choices) as any
  }

  describe('B24W Primal Prayers', () => {
    it('enters with {E}{E}; a creature spell with mana value 3 or less is cast for {E}, even at instant speed', () => {
      const game = b24Table(cards)
      game.run('Primal Prayers')
      expect(game.seats[0].energyCounters).toBe(2)
      Object.assign(game.state, { activeSeatId: 2, step: 'declareAttackers' })
      const cast = castFromHand(game, 'Grizzly Bears', 'bears')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].energyCounters).toBe(1)
      game.drain()
      expect(game.find('bears')).toBeDefined()
    })
    it('not for mana value 4 or more, and not without energy', () => {
      const game = b24Table(cards)
      game.put(1, 'Primal Prayers', 'prayers')
      game.seats[0].energyCounters = 1
      expect(castFromHand(game, 'Serra Angel', 'angel').ok).toBe(false)
      game.seats[0].energyCounters = 0
      expect(castFromHand(game, 'Grizzly Bears', 'bears').ok).toBe(false)
    })
  })
})

describe("b24x-amped-raptor", () => {
  // B24X: Amped Raptor.
  const NAMES = ['Amped Raptor', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = (names: string[]) => {
    const game = b24Table(cards)
    game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
    return game
  }

  describe('B24X Amped Raptor', () => {
    it('cast from your hand: {E}{E}, exile until a nonland card, cast it by paying {E} equal to its mana value', () => {
      const game = table(['Hill Giant', 'Grizzly Bears', 'Island'])
      expect(game.cast('Amped Raptor').ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards').sort()).toEqual(['lib-1', 'lib-2'])
      expect(game.seats[0].energyCounters).toBe(2)
      game.castOffer('lib-1')
      expect(game.seats[0].energyCounters).toBe(0)
      game.drain()
      expect(game.find('lib-1')).toBeDefined()
      expect(game.view(game.find('Amped Raptor-spell')).keywords).toContain('First strike')
    })
    it('without enough energy it can\'t be cast that way; put onto the battlefield without a cast, only the energy', () => {
      const game = table(['Grizzly Bears', 'Hill Giant'])
      expect(game.cast('Amped Raptor').ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(['lib-1'])
      const choice = game.state.pendingKeywordChoice
      expect(choice?.decision?.type).toBe('castOffer')
      const giant = game.seats[0].exileCards.find((card: any) => card.id === 'lib-1')
      expect((castSpell(game.seats, game.state, 1, 'lib-1', getCardSpellDefinition(giant), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any).ok).toBe(false)
      game.castOffer(null)
      const other = table(['Grizzly Bears'])
      other.enter('Amped Raptor', 'raptor')
      other.drain()
      expect(other.seats[0].energyCounters).toBe(2)
      expect(other.zone(1, 'exileCards')).toEqual([])
    })
  })
})

describe("b24y-vault-21", () => {
  // B24Y: Vault 21: House Gambit.
  const NAMES = ['Vault 21: House Gambit', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Serra Angel', 'Island', 'Elvish Mystic']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = b24Table(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }

  describe('B24Y Vault 21: House Gambit', () => {
    it('I and II: discard a card, then draw; III: a Treasure for each revealed card sharing a mana value with another', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.run('Vault 21: House Gambit', {}, {}, ['giant'])
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      expect(game.zone(1, 'handCards')).toEqual(['lib-1-7'])
      game.step('draw'); game.drain(['lib-1-7'])
      expect(game.zone(1, 'graveyardCards')).toContain('lib-1-7')
      // Bears (2), Elvish Mystic (1), Lightning Bolt (1), Serra Angel (5), Hill Giant (4) revealed: the two 1s make two Treasures.
      for (const [name, id] of [['Grizzly Bears', 'b'], ['Elvish Mystic', 'e'], ['Lightning Bolt', 'l'], ['Serra Angel', 's'], ['Hill Giant', 'h']]) game.put(1, name, `hand-${id}`, 'handCards')
      game.step('draw'); game.drain([['hand-b', 'hand-e', 'hand-l', 'hand-s', 'hand-h']])
      expect(game.tokens(1, 'Treasure').length).toBe(2)
    })
    it('III with three cards of one mana value makes three; revealing none makes none', () => {
      const game = table()
      game.run('Vault 21: House Gambit', {}, {}, [])
      game.step('draw'); game.drain()
      for (const id of ['x', 'y', 'z']) game.put(1, 'Grizzly Bears', `hand-${id}`, 'handCards')
      game.step('draw'); game.drain([['hand-x', 'hand-y', 'hand-z']])
      expect(game.tokens(1, 'Treasure').length).toBe(3)
    })
  })
})

describe("b24z-conspiracy-unraveler", () => {
  // B24Z: Conspiracy Unraveler.
  const NAMES = ['Conspiracy Unraveler', 'Serra Angel', 'Hill Giant', 'Grizzly Bears', 'Island', 'Surveillance Monitor']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const setup = () => {
    const game = b24Table(cards)
    game.put(1, 'Conspiracy Unraveler', 'unraveler')
    for (const [name, id] of [['Serra Angel', 'gy-a'], ['Serra Angel', 'gy-b'], ['Hill Giant', 'gy-c']]) game.put(1, name, id, 'graveyardCards')
    game.put(1, 'Serra Angel', 'angel', 'handCards')
    game.seats[0].manaCounters = { ...none }
    return game
  }
  const cast = (game: any, choices: any) => {
    const card = game.seats[0].handCards.find((entry: any) => entry.id === 'angel')
    return castSpell(game.seats, game.state, 1, 'angel', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, choices) as any
  }

  describe('B24Z Conspiracy Unraveler', () => {
    it('a spell is cast by collecting evidence 10 rather than paying its mana cost', () => {
      const game = setup()
      game.put(1, 'Surveillance Monitor', 'monitor')
      const result = cast(game, { costs: { payments: [{ cardIds: ['gy-a', 'gy-b'] }] } })
      expect(result.ok, result.error).toBe(true)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['gy-a', 'gy-b'])
      game.drain()
      expect(game.find('angel')).toBeDefined()
      // Collecting evidence this way is "whenever you collect evidence".
      expect(game.tokens(1, 'Thopter').length).toBe(1)
    })
    it('evidence under 10 is refused; declining it, the mana cost is paid', () => {
      const game = setup()
      expect(cast(game, { costs: { payments: [{ cardIds: ['gy-a', 'gy-c'] }] } }).ok).toBe(false)
      expect(cast(game, { useFreeCastStatic: false }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, white: 2, colorless: 3 }
      expect(cast(game, { useFreeCastStatic: false }).ok).toBe(true)
    })
  })
})

describe("b25a-lace", () => {
  // B25A: the -lace cards, one spell-or-permanent target (engine/b25-targeting-modal.mjs).
  const LACES: [string, string[]][] = [['Purelace', ['W']], ['Moonlace', []], ['Thoughtlace', ['U']], ['Chaoslace', ['R']], ['Deathlace', ['B']], ['Lifelace', ['G']]]
  const NAMES = [...LACES.map(([name]) => name), 'Grizzly Bears', 'Island', 'Divination', 'Unsummon', 'Counterspell']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const spellOf = (game: any, name: string) => game.state.stack.find((item: any) => item.kind === 'spell' && item.cardSnapshot?.name === name)

  describe('B25A spell-or-permanent: the -lace cards', () => {
    for (const [name, colors] of LACES) {
      it(`${name} makes target permanent ${colors.join('') || 'colorless'} for good`, () => {
        const game = familyTable(cards) as any
        const bears = game.put(2, 'Grizzly Bears', 'bears')
        game.run(name, { targetCardId: 'bears' })
        expect(game.view(bears).colors).toEqual(colors)
        game.endTurn()
        expect(game.view(bears).colors).toEqual(colors)
        expect(game.zone(1, 'graveyardCards')).toContain(`${name}-spell`)
      })
      it(`${name} makes target spell ${colors.join('') || 'colorless'}; a permanent spell keeps the color as it enters (400.7a)`, () => {
        const game = familyTable(cards) as any
        game.state.activeSeatId = 2
        expect(game.cast('Grizzly Bears', {}, {}, 2).ok).toBe(true)
        const bearsSpell = spellOf(game, 'Grizzly Bears')
        const lace = game.cast(name, { stackObjectId: bearsSpell.id })
        expect(lace.ok, lace.error).toBe(true)
        game.resolve()
        expect(spellOf(game, 'Grizzly Bears').cardSnapshot.colors).toEqual(colors)
        game.resolve()
        expect(game.view(game.find('Grizzly Bears-spell')).colors).toEqual(colors)
      })
    }
    it('takes one object only, never a player or a card in a graveyard', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'dead', 'graveyardCards')
      game.state.activeSeatId = 2
      game.cast('Divination', {}, {}, 2)
      const divination = spellOf(game, 'Divination')
      expect(game.cast('Purelace', { targetCardId: 'bears', stackObjectId: divination.id }).ok).toBe(false)
      expect(game.cast('Purelace', { targetSeatId: 2 }).ok).toBe(false)
      expect(game.cast('Purelace', { targetCardId: 'dead' }).ok).toBe(false)
      expect(game.cast('Purelace', {}).ok).toBe(false)
    })
    it('a targeted spell countered before the lace resolves is an illegal target: the lace does nothing (608.2b)', () => {
      const game = familyTable(cards) as any
      game.state.activeSeatId = 2
      game.cast('Divination', {}, {}, 2)
      const divination = spellOf(game, 'Divination')
      expect(game.cast('Deathlace', { stackObjectId: divination.id }).ok).toBe(true)
      expect(game.cast('Counterspell', { stackObjectId: divination.id }).ok).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('Divination-spell')
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['Deathlace-spell', 'Counterspell-spell']))
      expect(game.seats[1].handCards).toEqual([])
    })
    it('a permanent that left and came back is a new object (400.7): the lace does nothing', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Chaoslace', { targetCardId: 'bears' }).ok).toBe(true)
      game.run('Unsummon', { targetCardId: 'bears' })
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.state.stack).toEqual([])
      expect(game.view(bears).colors).toEqual(['G'])
    })
    it('the table server forwards the spell target and the permanent target (client-cast)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 2
      game.cast('Divination', {}, {}, 2)
      const divination = spellOf(game, 'Divination')
      for (const [id, payload] of [['p1', { stackObjectId: divination.id }], ['p2', { targetCardId: 'bears' }]] as const) {
        game.put(1, 'Purelace', id, 'handCards'); game.state.prioritySeatId = 1
        const request = { cardId: id, ...payload }
        const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', id)
        const cast: any = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), clientCastTargets(request), getBattlefieldTriggeredAbilities,
          { ...clientCastOptions(request), sourceZone: 'hand' } as any)
        expect(cast.ok, cast.error).toBe(true)
      }
      game.drain()
      expect(game.view(game.find('bears')).colors).toEqual(['W'])
      expect(game.zone(2, 'graveyardCards')).toContain('Divination-spell')
    })
  })
})

describe("b25b-spell-or-permanent", () => {
  // B25B: spell-or-permanent targets on spells, modes, a trigger and an activated ability.
  const NAMES = ['Unsubstantiate', 'Venser, Shaper Savant', 'Blind Seer', 'Fatehold Charm', 'Brutal Expulsion', 'Press the Enemy',
    'Grizzly Bears', 'Island', 'Divination', 'Hill Giant', 'Sol Ring', 'Lightning Bolt', 'Counterspell', 'Shock', 'Opt', 'Serra Angel', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => b24Table(cards) as any
  const spellOf = (game: any, name: string) => game.state.stack.find((item: any) => item.kind === 'spell' && item.cardSnapshot?.name === name)
  // Seat 2 casts a spell; seat 1 then has priority.
  const theirSpell = (game: any, name: string, targets: any = {}) => {
    game.state.activeSeatId = 2
    const cast = game.cast(name, targets, {}, 2)
    expect(cast.ok, cast.error).toBe(true)
    game.state.prioritySeatId = 1
    return spellOf(game, name)
  }

  describe('B25B Unsubstantiate', () => {
    it('returns target spell to its owner\'s hand (not countered)', () => {
      const game = table()
      const spell = theirSpell(game, 'Divination')
      expect(game.cast('Unsubstantiate', { stackObjectId: spell.id }).ok).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('Divination-spell')
      expect(game.state.stack).toEqual([])
    })
    it('returns target creature to its owner\'s hand; a noncreature permanent is not a legal target', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Sol Ring', 'ring')
      expect(game.cast('Unsubstantiate', { targetCardId: 'ring' }).ok).toBe(false)
      game.run('Unsubstantiate', { targetCardId: 'bears' })
      expect(game.zone(2, 'handCards')).toContain('bears')
      expect(game.zone(2, 'battlefieldCards')).toEqual(['ring'])
    })
  })

  describe('B25B Venser, Shaper Savant', () => {
    it('as it enters, returns target spell to its owner\'s hand (the target is chosen as the trigger goes on the stack)', () => {
      const game = table()
      const spell = theirSpell(game, 'Divination')
      expect(game.cast('Venser, Shaper Savant').ok).toBe(true)
      game.resolve()
      expect(game.offered()).toEqual(expect.arrayContaining([spell.id, 'Venser, Shaper Savant-spell']))
      game.drain([spell.id])
      expect(game.zone(2, 'handCards')).toContain('Divination-spell')
    })
    it('or target permanent, entered without being cast too', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring')
      game.enter('Venser, Shaper Savant', 'venser')
      game.drain(['ring'])
      expect(game.zone(2, 'handCards')).toEqual(['ring'])
    })
    it('a target spell that has left the stack is illegal: the trigger does nothing (608.2b)', () => {
      const game = table()
      const spell = theirSpell(game, 'Divination')
      expect(game.cast('Venser, Shaper Savant').ok).toBe(true)
      game.resolve()
      game.drain([spell.id]) // resolves the trigger at once; then flicker case below
      const game2 = table()
      const bolt = theirSpell(game2, 'Shock', { targetSeatId: 1 })
      game2.enter('Venser, Shaper Savant', 'venser')
      expect(game2.offered()).toContain(bolt.id)
      game2.answer(1, { value: bolt.id })
      // Seat 1 counters Shock in response; the trigger finds no spell.
      expect(game2.cast('Counterspell', { stackObjectId: bolt.id }).ok).toBe(true)
      game2.drain()
      expect(game2.zone(2, 'graveyardCards')).toContain('Shock-spell')
      expect(game2.zone(2, 'handCards')).toEqual([])
    })
  })

  describe('B25B Blind Seer', () => {
    it('{1}{U}: target spell becomes the chosen color until end of turn; a permanent spell keeps it as it enters, until end of turn (400.7a)', () => {
      const game = table()
      game.put(1, 'Blind Seer', 'seer')
      const spell = theirSpell(game, 'Grizzly Bears')
      const before = game.seats[0].manaCounters.blue
      game.act('seer', { targetStackObjectId: spell.id }, ['red'])
      expect(game.view(game.find('Grizzly Bears-spell')).colors).toEqual(['R'])
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.view(game.find('Grizzly Bears-spell')).colors).toEqual(['G'])
      expect(before).toBe(20)
    })
    it('target permanent becomes the chosen color until end of turn', () => {
      const game = table()
      game.put(1, 'Blind Seer', 'seer'); const bears = game.put(2, 'Grizzly Bears', 'bears')
      game.act('seer', { targetCardId: 'bears' }, ['black'])
      expect(game.view(bears).colors).toEqual(['B'])
      expireEndOfTurnEffects(game.state, game.seats)
      expect(game.view(bears).colors).toEqual(['G'])
    })
    it('the activation costs {1}{U}', () => {
      const game = table()
      game.put(1, 'Blind Seer', 'seer'); game.put(2, 'Grizzly Bears', 'bears')
      const pay = (counters: any) => {
        game.seats[0].manaCounters = counters
        return activateLandAbility(game.seats, game.state, 1, 'seer', 0, 'bears') as any
      }
      expect(pay({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }).ok).toBe(false)
      expect(pay({ white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 }).ok).toBe(true)
      expect(game.seats[0].manaCounters).toEqual({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 })
    })
  })

  describe('B25B Fatehold Charm', () => {
    it('mode 2 returns target spell or creature to its owner\'s hand', () => {
      const game = table()
      const spell = theirSpell(game, 'Divination')
      expect(game.cast('Fatehold Charm', { stackObjectId: spell.id }, { modeIndexes: [1] }).ok).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('Divination-spell')
      const other = table(); other.put(2, 'Grizzly Bears', 'bears')
      other.run('Fatehold Charm', { targetCardId: 'bears' }, { modeIndexes: [1] })
      expect(other.zone(2, 'handCards')).toEqual(['bears'])
    })
    it('mode 1 draws a card and empowers Jace 2; mode 3 gives creatures you control +1/+2', () => {
      const game = table()
      const hand = game.seats[0].handCards.length
      game.run('Fatehold Charm', {}, { modeIndexes: [0] })
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      const jace = game.tokens(1, 'Jace')[0]
      expect(getCounterAmount(jace, 'loyalty')).toBe(2)
      const other = table(); const bears = other.put(1, 'Grizzly Bears', 'bears'); const theirs = other.put(2, 'Hill Giant', 'giant')
      other.run('Fatehold Charm', {}, { modeIndexes: [2] })
      expect([other.view(bears).power, other.view(bears).toughness, other.view(theirs).toughness]).toEqual([3, 4, 3])
    })
  })

  describe('B25B Brutal Expulsion', () => {
    it('both modes: returns target spell, and deals 2 damage to target creature, exiling it if it would die this turn', () => {
      const game = table()
      game.put(2, 'Llanowar Elves', 'elves')
      const spell = theirSpell(game, 'Divination')
      expect(game.cast('Brutal Expulsion', {}, { modeIndexes: [0, 1], modeTargets: [{ stackObjectId: spell.id }, { targetCardId: 'elves' }] }).ok).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('Divination-spell')
      expect(game.zone(2, 'exileCards')).toEqual(['elves'])
      expect(game.view({ ...cards.get('Brutal Expulsion'), id: 'x' }).colors).toEqual([])
    })
    it('one mode: returns target creature; a land is not a legal target', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Island', 'island')
      expect(game.cast('Brutal Expulsion', {}, { modeIndexes: [0], modeTargets: [{ targetCardId: 'island' }] }).ok).toBe(false)
      game.run('Brutal Expulsion', {}, { modeIndexes: [0], modeTargets: [{ targetCardId: 'bears' }] })
      expect(game.zone(2, 'handCards')).toEqual(['bears'])
    })
  })

  describe('B25B Press the Enemy', () => {
    it('returns an opponent\'s spell; may cast an instant or sorcery of equal or lesser mana value free', () => {
      const game = table()
      game.put(1, 'Shock', 'shock', 'handCards'); game.put(1, 'Serra Angel', 'angel', 'handCards')
      const spell = theirSpell(game, 'Divination')
      expect(game.cast('Press the Enemy', { stackObjectId: spell.id }).ok).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('Divination-spell')
      const offer = game.state.pendingKeywordChoice?.decision
      expect(offer.type).toBe('castOffer')
      expect(offer.options.map((option: any) => option.id)).toEqual(['shock'])
      game.castOffer('shock', { targetSeatId: 2 })
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('returns an opponent\'s nonland permanent (its mana value is read before it leaves); not your own or a land', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Island', 'land')
      game.put(1, 'Divination', 'div', 'handCards')
      expect(game.cast('Press the Enemy', { targetCardId: 'mine' }).ok).toBe(false)
      expect(game.cast('Press the Enemy', { targetCardId: 'land' }).ok).toBe(false)
      game.seats[0].handCards = game.seats[0].handCards.filter((card: any) => card.id === 'div')
      expect(game.cast('Press the Enemy', { targetCardId: 'giant' }).ok).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('giant')
      expect(game.state.pendingKeywordChoice?.decision?.options.map((option: any) => option.id)).toEqual(['div'])
      game.castOffer(null)
      game.drain()
    })
    it('your own spell is not a legal target', () => {
      const game = table()
      game.cast('Divination')
      expect(game.cast('Press the Enemy', { stackObjectId: spellOf(game, 'Divination').id }).ok).toBe(false)
    })
  })
})

describe("b25e-second-targets", () => {
  // B25E: second target groups and conditional mode counts.
  const NAMES = ['Prophetic Titan', 'Pulsemage Advocate', 'Whirlwind Technique', 'Éomer, King of Rohan', 'Stunning Shot', 'Splinter & Leo, Father & Son', 'Blue Dragon',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring', 'Opt', 'Forest', 'Pacifism', 'Serra Angel', 'Elite Vanguard', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const toChoice = (game: any) => { for (let guard = 0; guard < 20 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve() }
  const answer = (game: any, ...answers: any[]) => {
    for (const next of answers) {
      toChoice(game)
      const choice = game.state.pendingKeywordChoice
      expect(choice, `no choice for ${JSON.stringify(next)}`).toBeTruthy()
      if (Array.isArray(next) || choice.decision?.type === 'chooseObjects') game.answer(choice.chooserSeatId, { values: [next].flat(), cardIds: [next].flat() })
      else game.answer(choice.chooserSeatId, { value: next })
    }
  }
  const options = (game: any) => { toChoice(game); return (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.name ?? option.label) }

  describe('B25E Prophetic Titan', () => {
    it('without delirium: choose one (4 damage to any target)', () => {
      const game = table()
      game.enter('Prophetic Titan', 'titan')
      expect(options(game)).toEqual(['This creature deals 4 damage to any target.',
        'Look at the top four cards of your library. Put one of them into your hand and the rest on the bottom of your library in a random order.'])
      answer(game, '0', '2')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
    })
    it('with delirium: both', () => {
      const game = table()
      for (const [name, id] of [['Grizzly Bears', 'c'], ['Forest', 'l'], ['Opt', 'i'], ['Sol Ring', 'a']]) game.put(1, name, `gy-${id}`, 'graveyardCards')
      const hand = game.seats[0].handCards.length
      game.enter('Prophetic Titan', 'titan')
      // Both modes are the only choice: the target of the first is asked at once.
      expect(options(game)).toEqual(['Player 1', 'Player 2', 'Prophetic Titan (Player 1)'])
      answer(game, '2')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })

  describe('B25E Pulsemage Advocate', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Pulsemage Advocate', 'pulse').enteredTurnNumber = 0
      for (const id of ['o1', 'o2', 'o3']) game.put(2, 'Opt', id, 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      return game
    }
    const withGroups = (game: any, targetGroups: any[]) => activateLandAbility(game.seats, game.state, 1, 'pulse', 0, ...Array.from({ length: 25 }, () => undefined), targetGroups) as any
    it('{T}: three target cards from an opponent\'s graveyard return to their hand; target creature card of yours returns to the battlefield', () => {
      const game = setup()
      const done = withGroups(game, [{ cardIds: ['o1', 'o2', 'o3'] }, { cardId: 'giant' }])
      expect(done.ok, done.error).toBe(true)
      expect(game.find('pulse').rotation).toBe(90)
      game.drain()
      expect(game.zone(2, 'handCards').sort()).toEqual(['o1', 'o2', 'o3'])
      expect(game.seatOf('giant')).toBe(1)
    })
    it('exactly three cards from one opponent; a noncreature card of yours is refused; one target gone, the rest still happen (608.2b)', () => {
      const game = setup()
      game.put(1, 'Opt', 'mine', 'graveyardCards')
      expect(withGroups(game, [{ cardIds: ['o1', 'o2'] }, { cardId: 'giant' }]).ok).toBe(false)
      expect(withGroups(game, [{ cardIds: ['o1', 'o2', 'o3'] }, { cardId: 'mine' }]).ok).toBe(false)
      expect(withGroups(game, [{ cardIds: ['o1', 'o2', 'o3'] }, { cardId: 'giant' }]).ok).toBe(true)
      game.seats[0].graveyardCards = game.seats[0].graveyardCards.filter((card: any) => card.id !== 'giant')
      game.drain()
      expect(game.zone(2, 'handCards').sort()).toEqual(['o1', 'o2', 'o3'])
    })
  })

  describe('B25E Whirlwind Technique', () => {
    it('target player draws two then discards one; up to two target creatures are airbent', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      const hand = game.seats[0].handCards.length
      game.run('Whirlwind Technique', { targetGroups: [{ seatId: 1 }, { cardIds: ['a', 'b'] }] })
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.zone(2, 'exileCards').sort()).toEqual(['a', 'b'])
    })
  })

  describe('B25E Éomer, King of Rohan', () => {
    it('enters with a counter for each other Human you control; target player becomes the monarch; damage equal to its power to any target', () => {
      const game = table()
      game.put(1, 'Elite Vanguard', 'h1'); game.put(1, 'Elite Vanguard', 'h2'); game.put(2, 'Elite Vanguard', 'theirs')
      game.put(2, 'Serra Angel', 'angel')
      expect(game.cast('Éomer, King of Rohan').ok).toBe(true)
      game.resolve()
      expect(getCounterAmount(game.find('Éomer, King of Rohan-spell'), '+1/+1')).toBe(2)
      game.drain(['seat:1', 'seat:2'])
      expect(game.state.monarchSeatId).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(16)
    })
  })

  describe('B25E Stunning Shot', () => {
    it('two +1/+1 counters on up to one creature you control; tap and stun up to one an opponent controls', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Stunning Shot', { targetCardId: 'giant', secondTargetCardId: 'mine' }).ok).toBe(false)
      game.run('Stunning Shot', { targetCardId: 'mine', secondTargetCardId: 'giant' })
      expect(getCounterAmount(game.find('mine'), '+1/+1')).toBe(2)
      expect(game.find('giant').rotation).toBe(90)
      expect(getCounterAmount(game.find('giant'), 'stun')).toBe(1)
    })
    it('either target may be left out', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Stunning Shot', { secondTargetCardId: 'giant' })
      expect(getCounterAmount(game.find('giant'), 'stun')).toBe(1)
    })
  })

  describe('B25E Splinter & Leo, Father & Son', () => {
    it('both modes, each for a different player', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'giant')
      game.enter('Splinter & Leo, Father & Son', 'splinter')
      toChoice(game)
      answer(game, '2', 'seat:2', 'seat:1')
      game.drain()
      expect(game.tokens(2, 'Mutant').length).toBe(1)
      expect(getCounterAmount(game.find('mine'), '+1/+1')).toBe(1)
      expect(getCounterAmount(game.find('splinter'), '+1/+1')).toBe(0)
      expect(getCounterAmount(game.find('giant'), '+1/+1')).toBe(0)
    })
  })

  describe('B25E Blue Dragon', () => {
    it('until your next turn: -3/-0, -2/-0 and -1/-0 on three different creatures', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'a'); game.put(2, 'Hill Giant', 'b'); game.put(1, 'Grizzly Bears', 'c')
      game.enter('Blue Dragon', 'dragon')
      game.drain(['a', 'b', 'c'])
      expect([game.view(game.find('a')).power, game.view(game.find('b')).power, game.view(game.find('c')).power]).toEqual([1, 1, 1])
      game.endTurn()
      expect(game.view(game.find('a')).power).toBe(1)
    })
    it('the first target is an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'c')
      game.enter('Blue Dragon', 'dragon')
      expect(game.state.stack.length + (game.state.pendingKeywordChoice ? 1 : 0)).toBe(0)
    })
  })
})

describe("b25f-counted-targets", () => {
  // B25F: counted and paired targets.
  const NAMES = ['Trial of Agony', 'Doppelgang', 'Command the Dreadhorde', 'Ayula, Queen Among Bears', 'Terastodon', 'Grizzly Bears', 'Hill Giant', 'Island',
    'Sol Ring', 'Pacifism', 'Serra Angel', 'Liliana of the Veil', 'Mind Stone', 'Runeclaw Bear']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const spent = (game: any) => 120 - Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B25F Trial of Agony', () => {
    it('the opponent chooses one of two targets: 5 damage to it; the other can\'t block this turn', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Trial of Agony', { targetGroups: [{ cardId: 'angel' }, { cardId: 'bears' }] }, {}, [['angel']])
      expect(game.zone(2, 'graveyardCards')).toEqual(['angel'])
      expect(game.view(game.find('bears')).keywords).toContain("Can't block")
    })
    it('the two creatures must have the same controller, an opponent', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'mine')
      expect(game.cast('Trial of Agony', { targetGroups: [{ cardId: 'angel' }, { cardId: 'mine' }] }).ok).toBe(false)
      expect(game.cast('Trial of Agony', { targetGroups: [{ cardId: 'mine' }, { cardId: 'angel' }] }).ok).toBe(false)
    })
  })

  describe('B25F Doppelgang', () => {
    it('X = 2: two target permanents, two token copies of each; {X}{X}{X}{G}{U} costs 8', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Sol Ring', 'ring')
      const before = 120
      game.mana()
      const result = game.castRaw(1, 'Doppelgang', 'dop', { targetCardIds: ['bears', 'ring'] }, { xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      expect(before - Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0)).toBe(8)
      game.drain()
      expect(game.tokens(1, 'Grizzly Bears').length).toBe(2)
      expect(game.tokens(1, 'Sol Ring').length).toBe(2)
    })
    it('exactly X targets', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Sol Ring', 'ring')
      expect(game.castRaw(1, 'Doppelgang', 'dop', { targetCardIds: ['bears'] }, { xValue: 2 }).ok).toBe(false)
    })
  })

  describe('B25F Command the Dreadhorde', () => {
    it('any number of creature or planeswalker cards in graveyards: damage to you equal to their total mana value, then onto the battlefield under your control', () => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(2, 'Sol Ring', 'ring', 'graveyardCards')
      expect(game.cast('Command the Dreadhorde', { targetGroups: [{ cardIds: ['ring'] }] }).ok).toBe(false)
      game.run('Command the Dreadhorde', { targetGroups: [{ cardIds: ['angel', 'bears'] }] })
      expect(game.seats[0].lifeTotal).toBe(20 - 7)
      expect(game.seatOf('angel')).toBe(1)
      expect(game.seatOf('bears')).toBe(1)
    })
    it('no targets: nothing happens', () => {
      const game = table()
      game.run('Command the Dreadhorde', { targetGroups: [{ cardIds: [] }] })
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('B25F Ayula, Queen Among Bears', () => {
    it('another Bear you control enters: two +1/+1 counters on target Bear', () => {
      const game = table()
      game.put(1, 'Ayula, Queen Among Bears', 'ayula')
      game.enter('Grizzly Bears', 'bears')
      game.drain(['bears'])
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(2)
    })
    it('or target Bear you control fights target creature you don\'t control', () => {
      const game = table()
      game.put(1, 'Ayula, Queen Among Bears', 'ayula'); game.put(2, 'Grizzly Bears', 'theirs')
      game.enter('Runeclaw Bear', 'rune')
      game.drain(['1', 'rune', 'theirs'])
      expect(game.zone(2, 'graveyardCards')).toEqual(['theirs'])
      expect(game.zone(1, 'graveyardCards')).toEqual(['rune'])
    })
    it('a non-Bear or Ayula itself entering does not trigger', () => {
      const game = table()
      game.put(1, 'Ayula, Queen Among Bears', 'ayula')
      game.enter('Hill Giant', 'giant')
      expect(game.state.stack.length + (game.choice() ? 1 : 0)).toBe(0)
    })
  })

  describe('B25F Terastodon', () => {
    it('may destroy up to three noncreature permanents; each one\'s controller gets a 3/3 Elephant', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Mind Stone', 'stone'); game.put(1, 'Island', 'island')
      game.enter('Terastodon', 'tera')
      game.drain([['ring', 'stone', 'island'], 'yes'])
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['ring', 'stone'])
      expect(game.tokens(2, 'Elephant').length).toBe(2)
      expect(game.tokens(1, 'Elephant').length).toBe(1)
    })
    it('declined: nothing is destroyed; a creature is not a legal target', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Grizzly Bears', 'bears')
      game.enter('Terastodon', 'tera')
      expect(game.offered()).not.toContain('bears')
      game.drain([['ring'], 'no'])
      expect(game.find('ring')).toBeDefined()
      expect(game.tokens(2, 'Elephant').length).toBe(0)
    })
  })
})

describe("b25g-modal-activated", () => {
  // B25G: modal activated abilities, one activated ability per mode.
  const NAMES = ['Disciple of the Ring', 'Kargan Intimidator', 'Opt', 'Grizzly Bears', 'Hill Giant', 'Island', 'Divination', 'Sol Ring', 'Raging Goblin']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('B25G Disciple of the Ring', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Disciple of the Ring', 'disciple'); game.put(1, 'Opt', 'opt', 'graveyardCards'); game.put(1, 'Opt', 'opt2', 'graveyardCards')
      return game
    }
    it('{1}, exile an instant or sorcery card: counter target noncreature spell unless its controller pays {2}', () => {
      const game = setup()
      game.state.activeSeatId = 2
      game.cast('Divination', {}, {}, 2)
      const spell = game.state.stack[0]
      game.state.prioritySeatId = 1
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const before = game.seats[0].graveyardCards.length
      const result = game.activate('disciple', { index: 0, targetStackObjectId: spell.id, costPayments: [{ cardIds: ['opt'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].graveyardCards.length).toBe(before - 1)
      expect(game.zone(1, 'exileCards').length).toBe(1)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.resolve()
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('Divination-spell')
    })
    it('the spell\'s controller pays {2}: not countered', () => {
      const game = setup()
      game.state.activeSeatId = 2
      game.cast('Divination', {}, {}, 2)
      const spell = game.state.stack[0]
      game.state.prioritySeatId = 1
      expect(game.activate('disciple', { index: 0, targetStackObjectId: spell.id, costPayments: [{ cardIds: ['opt'] }] }).ok).toBe(true)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      game.resolve()
      game.answer(2, { value: 'pay' })
      expect(game.seats[1].manaCounters.colorless).toBe(0)
      expect(game.state.stack.map((item: any) => item.id)).toContain(spell.id)
    })
    it('+1/+1 until end of turn; tap target creature; untap target creature', () => {
      const game = setup()
      game.put(1, 'Opt', 'opt3', 'graveyardCards')
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.act('disciple', { index: 1, costPayments: [{ cardIds: ['opt'] }] })
      expect(game.view(game.find('disciple')).power).toBe(4)
      game.act('disciple', { index: 2, targetCardId: 'giant', costPayments: [{ cardIds: ['opt2'] }] })
      expect(giant.rotation).toBe(90)
      game.act('disciple', { index: 3, targetCardId: 'giant', costPayments: [{ cardIds: ['opt3'] }] })
      expect(giant.rotation).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toEqual([])
    })
    it('without an instant or sorcery card in your graveyard it can\'t be activated', () => {
      const game = table()
      game.put(1, 'Disciple of the Ring', 'disciple'); game.put(1, 'Grizzly Bears', 'gy', 'graveyardCards')
      expect(game.activate('disciple', { index: 1, costPayments: [{ cardIds: ['gy'] }] }).ok).toBe(false)
    })
  })

  describe('B25G Kargan Intimidator', () => {
    it('{1}: each mode once each turn: +1/+1, a Coward, a Warrior gains trample', () => {
      const game = table()
      const kargan = game.put(1, 'Kargan Intimidator', 'kargan'); game.put(2, 'Hill Giant', 'giant')
      game.act('kargan', { index: 0 })
      expect(game.view(kargan).power).toBe(4)
      expect(game.activate('kargan', { index: 0 }).ok).toBe(false)
      game.act('kargan', { index: 1, targetCardId: 'giant' })
      expect(String(game.view(game.find('giant')).typeLine)).toContain('Coward')
      expect(String(game.view(game.find('giant')).typeLine)).not.toContain('Giant')
      expect(game.activate('kargan', { index: 2, targetCardId: 'giant' }).ok).toBe(false)
      game.act('kargan', { index: 2, targetCardId: 'kargan' })
      expect(game.view(kargan).keywords).toContain('Trample')
    })
    it('the modes can be chosen again next turn (a step change does not reset them)', () => {
      const game = table()
      game.put(1, 'Kargan Intimidator', 'kargan')
      game.act('kargan', { index: 0 })
      game.step('precombatMain')
      expect(game.activate('kargan', { index: 0 }).ok).toBe(false)
      game.endTurn()
      Object.assign(game.state, { turnNumber: game.state.turnNumber + 1, activeSeatId: 1, step: 'precombatMain', prioritySeatId: 1 })
      expect(game.activate('kargan', { index: 0 }).ok).toBe(true)
    })
    it('Cowards can\'t block Warriors', () => {
      const game = table()
      game.put(1, 'Kargan Intimidator', 'kargan').enteredTurnNumber = 0; game.put(2, 'Grizzly Bears', 'bears')
      game.act('kargan', { index: 1, targetCardId: 'bears' })
      game.attack('kargan')
      Object.assign(game.state, { step: 'declareBlockers', prioritySeatId: 2, passedPrioritySeatIds: [], blockersFinalized: false, blockers: [] })
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'kargan') as any).ok).toBe(false)
    })
  })
})

describe("b25h-x-targets", () => {
  // B25H: X target ... on activated abilities.
  const NAMES = ['Orcish Settlers', 'Waxmane Baku', 'Island', 'Forest', 'Mountain', 'Grizzly Bears', 'Hill Giant', 'Kami of Ancient Law']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pool = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  describe('B25H Orcish Settlers', () => {
    it('{X}{X}{R}, {T}, sacrifice: destroy X target lands (X = 2 costs {4}{R})', () => {
      const game = table()
      game.put(1, 'Orcish Settlers', 'orcs').enteredTurnNumber = 0
      game.put(2, 'Island', 'a'); game.put(2, 'Forest', 'b'); game.put(2, 'Mountain', 'c')
      game.mana()
      const before = pool(game)
      const result = game.activate('orcs', { xValue: 2, targetCardIds: ['a', 'b'] })
      expect(result.ok, result.error).toBe(true)
      expect(before - pool(game)).toBe(5)
      expect(game.zone(1, 'graveyardCards')).toEqual(['orcs'])
      game.drain()
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['a', 'b'])
      expect(game.find('c')).toBeDefined()
    })
    it('exactly X targets; a creature is not a land', () => {
      const game = table()
      game.put(1, 'Orcish Settlers', 'orcs').enteredTurnNumber = 0
      game.put(2, 'Island', 'a'); game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('orcs', { xValue: 2, targetCardIds: ['a'] }).ok).toBe(false)
      expect(game.activate('orcs', { xValue: 1, targetCardIds: ['bears'] }).ok).toBe(false)
      game.mana()
      const before = pool(game)
      const result = game.activate('orcs', { xValue: 1, targetCardIds: ['a'] })
      expect(result.ok, result.error).toBe(true)
      expect(before - pool(game)).toBe(3)
    })
  })

  describe('B25H Waxmane Baku', () => {
    it('casting a Spirit spell: may put a ki counter; {1}, remove X ki counters: tap X target creatures', () => {
      const game = table()
      const baku = game.put(1, 'Waxmane Baku', 'baku')
      game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b')
      game.run('Kami of Ancient Law', {}, {}, ['yes'])
      expect(getCounterAmount(baku, 'ki')).toBe(1)
      const second = game.castRaw(1, 'Kami of Ancient Law', 'kami-2')
      expect(second.ok, second.error).toBe(true)
      game.trigger(second.events ?? [])
      game.drain(['yes'])
      expect(getCounterAmount(baku, 'ki')).toBe(2)
      game.act('baku', { xValue: 2, targetCardIds: ['a', 'b'] })
      expect(getCounterAmount(baku, 'ki')).toBe(0)
      expect([game.find('a').rotation, game.find('b').rotation]).toEqual([90, 90])
    })
    it('declining the ki counter; X can\'t exceed the ki counters', () => {
      const game = table()
      const baku = game.put(1, 'Waxmane Baku', 'baku'); game.put(2, 'Grizzly Bears', 'a')
      game.run('Kami of Ancient Law', {}, {}, ['no'])
      expect(getCounterAmount(baku, 'ki')).toBe(0)
      expect(game.activate('baku', { xValue: 1, targetCardIds: ['a'] }).ok).toBe(false)
    })
  })
})

describe("b25i-targets-and-modes", () => {
  // B25I: Relic Bind, Repulsive Mutation.
  const NAMES = ['Relic Bind', 'Repulsive Mutation', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Island', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  // Seat 2 taps its Sol Ring for mana.
  const tapRing = (game: any, id = 'ring') => {
    game.state.prioritySeatId = 2
    const result: any = activateLandAbility(game.seats, game.state, 2, id, 0)
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
  }

  describe('B25I Relic Bind', () => {
    it('enchants an artifact an opponent controls; when it becomes tapped: 1 damage to target player, or target player gains 1 life', () => {
      const game = table()
      game.put(2, 'Sol Ring', 'ring'); game.put(1, 'Sol Ring', 'mine')
      expect(game.cast('Relic Bind', { targetCardId: 'mine' }).ok).toBe(false)
      const cast = game.cast('Relic Bind', { targetCardId: 'ring' }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('Relic Bind-spell').attachedToCardId).toBe('ring')
      tapRing(game)
      game.drain(['0', '2'])
      expect(game.seats[1].lifeTotal).toBe(19)
      game.find('ring').rotation = 0
      tapRing(game)
      game.drain(['1', '1'])
      expect(game.seats[0].lifeTotal).toBe(21)
    })
  })

  describe('B25I Repulsive Mutation', () => {
    it('X +1/+1 counters on your creature; then counters up to one target spell unless its controller pays the greatest power among your creatures', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 2
      game.cast('Divination', {}, {}, 2)
      const spell = game.state.stack[0]
      game.state.prioritySeatId = 1
      const result = game.cast('Repulsive Mutation', { targetGroups: [{ cardId: 'bears' }, { stackObjectId: spell.id }] }, { xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      game.resolve()
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(2)
      // Greatest power is now 4: seat 2 has only 3 mana, so it can't pay.
      expect(game.choice().chooserSeatId).toBe(2)
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('Divination-spell')
      expect(game.seats[1].handCards.length).toBe(0)
    })
    it('the spell\'s controller pays 4 (the greatest power after the counters): not countered', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 2
      game.cast('Divination', {}, {}, 2)
      const spell = game.state.stack[0]
      game.state.prioritySeatId = 1
      expect(game.cast('Repulsive Mutation', { targetGroups: [{ cardId: 'bears' }, { stackObjectId: spell.id }] }, { xValue: 2 }).ok).toBe(true)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      game.resolve()
      game.answer(2, { value: 'pay' })
      expect(game.seats[1].manaCounters.colorless).toBe(0)
      expect(game.state.stack.map((item: any) => item.id)).toContain(spell.id)
    })
    it('no spell target: only the counters; a creature you don\'t control is refused', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Repulsive Mutation', { targetGroups: [{ cardId: 'giant' }, null] }, { xValue: 1 }).ok).toBe(false)
      game.run('Repulsive Mutation', { targetGroups: [{ cardId: 'bears' }, null] }, { xValue: 3 })
      expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(3)
    })
  })
})
