// Consolidated test suite (10 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { deriveCardCharacteristics, findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { declareAttacker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { restoreControlLinkedPermanents } from '../server/rules-state.mjs'
import { activateLandAbility, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { table as makeTable } from './support/c3-table'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { destroyCreatureForRules, destroyForRules } from '../server/rules-state/rules-destruction.mjs'

describe("c38c-authored-spells-charms-digs-and-searches", () => {
  // C38C: authored instants and sorceries (spellAbility): library digs, threshold and delirium searches, Charms, a tapped-attacker destroy and mana-spent conditions.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Orzhov Charm', 'Storm the Festival', 'Far Wanderings', 'Traverse the Ulvenwald', 'Rally the Monastery', 'Yuna\'s Decision', 'Broken Visage',
      'Ashling\'s Command', 'See the Unwritten', 'Let the Galaxy Burn', 'River\'s Grasp', 'Dark Ritual', 'Llanowar Elves', 'Fire Elemental', 'Plains', 'Serra Angel',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Lightning Bolt'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const derived = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const stats = (game: any, id: string) => [derived(game, id).power, derived(game, id).toughness]
  const library = (names: string[]) => (copy: any, seats: any[]) => { seats[0].mainDeck = names.map((name, index) => copy(name, `lib-${index}`, 1)).reverse() }
  const libraryIds = (game: any) => game.seats[0].mainDeck.map((card: any) => card.id).reverse()
  const tokens = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const manaLeft = (game: any) => Object.values(game.seats[0].manaCounters).reduce((total: number, value: any) => total + value, 0) as number
  const graveyardOf = (types: string[]) => (copy: any, seats: any[]) => {
    seats[0].graveyardCards.push(...types.map((name, index) => copy(name, `gy-${index}`, 1)))
  }

  describe('C38C authored spells', () => {
    it('Orzhov Charm bounces a creature with your Auras, destroys and costs life equal to toughness, or returns a cheap creature card', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].battlefieldCards.push(copy('Pacifism', 'aura-mine', 1, { attachedToCardId: 'bears-1' }))
        seats[1].battlefieldCards.push(copy('Pacifism', 'aura-theirs', 2, { attachedToCardId: 'bears-1' }))
        seats[0].battlefieldCards.push(copy('Pacifism', 'aura-elsewhere', 1, { attachedToCardId: 'giant-2' }))
        seats[0].graveyardCards.push(copy('Llanowar Elves', 'gy-elves', 1), copy('Hill Giant', 'gy-giant', 1))
      }
      const bounce = table(setup)
      expect(bounce.cast('Orzhov Charm', { targetCardId: 'bears-2' }, { modeIndexes: [0] }).ok).toBe(false)
      expect(bounce.cast('Orzhov Charm', { targetCardId: 'bears-1' }, { modeIndexes: [0] }).ok).toBe(true)
      bounce.resolve()
      expect(bounce.ids(1, 'handCards')).toEqual(expect.arrayContaining(['bears-1', 'aura-mine']))
      expect(bounce.ids(1, 'handCards')).not.toContain('aura-theirs')
      expect(bounce.ids(1, 'handCards')).not.toContain('aura-elsewhere')
      expect(bounce.ids(1)).toContain('aura-elsewhere')
      const destroy = table(setup)
      expect(destroy.cast('Orzhov Charm', { targetCardId: 'giant-2' }, { modeIndexes: [1] }).ok).toBe(true)
      destroy.resolve()
      expect(destroy.ids(2)).not.toContain('giant-2')
      expect(destroy.seats[0].lifeTotal).toBe(17)
      const back = table(setup)
      expect(back.cast('Orzhov Charm', { targetCardId: 'gy-giant' }, { modeIndexes: [2] }).ok).toBe(false)
      expect(back.cast('Orzhov Charm', { targetCardId: 'gy-elves' }, { modeIndexes: [2] }).ok).toBe(true)
      back.resolve()
      expect(back.ids(1)).toContain('gy-elves')
    })

    it('Storm the Festival puts up to two permanent cards with mana value 5 or less onto the battlefield', () => {
      const game = table(library(['Serra Angel', 'Forest', 'Hill Giant', 'Island', 'Sol Ring', 'Swamp']))
      expect(game.cast('Storm the Festival').ok).toBe(true)
      game.resolve(['lib-1,lib-2'])
      expect(game.ids(1)).toEqual(expect.arrayContaining(['lib-1', 'lib-2']))
      expect(libraryIds(game).sort()).toEqual(['lib-0', 'lib-3', 'lib-4', 'lib-5'])
    })

    it('Far Wanderings finds one basic land, or up to three with threshold, tapped', () => {
      const few = table(library(['Forest', 'Island', 'Swamp', 'Plains']))
      expect(few.cast('Far Wanderings').ok).toBe(true)
      few.resolve(['lib-1'])
      expect(few.ids(1)).toContain('lib-1')
      expect(permanent(few, 'lib-1').rotation).toBe(90)
      expect(libraryIds(few)).toHaveLength(3)
      const threshold = table((copy, seats) => {
        library(['Forest', 'Island', 'Swamp', 'Plains'])(copy, seats)
        for (let index = 0; index < 6; index += 1) seats[0].graveyardCards.push(copy('Island', `extra-${index}`, 1))
      })
      expect(threshold.cast('Far Wanderings').ok).toBe(true)
      threshold.resolve(['lib-0', 'lib-2', 'lib-3'])
      expect(threshold.ids(1)).toEqual(expect.arrayContaining(['lib-0', 'lib-2', 'lib-3']))
      expect(libraryIds(threshold)).toEqual(['lib-1'])
    })

    it('Traverse the Ulvenwald fetches a basic land, or a creature or land card with delirium', () => {
      const plain = table(library(['Grizzly Bears', 'Forest', 'Island']))
      expect(plain.cast('Traverse the Ulvenwald').ok).toBe(true)
      plain.resolve(['lib-1'])
      expect(plain.ids(1, 'handCards')).toContain('lib-1')
      const delirium = table((copy, seats) => {
        library(['Grizzly Bears', 'Forest', 'Island'])(copy, seats)
        seats[0].graveyardCards.push(copy('Dark Ritual', 'gy-ritual', 1), copy('Pacifism', 'gy-pacifism', 1), copy('Sol Ring', 'gy-ring', 1))
      })
      expect(delirium.cast('Traverse the Ulvenwald').ok).toBe(true)
      delirium.resolve(['lib-0'])
      expect(delirium.ids(1, 'handCards')).toContain('lib-0')
      const almost = table((copy, seats) => {
        library(['Grizzly Bears', 'Forest', 'Island'])(copy, seats)
        seats[0].graveyardCards.push(copy('Dark Ritual', 'gy-ritual', 1), copy('Sol Ring', 'gy-ring', 1))
      })
      expect(almost.cast('Traverse the Ulvenwald').ok).toBe(true)
      almost.resolve(['lib-1'])
      expect(almost.ids(1, 'handCards')).toContain('lib-1')
      expect(almost.ids(1, 'handCards')).not.toContain('lib-0')
    })

    it('Rally the Monastery costs {2} less after another spell and has three modes', () => {
      const full = table()
      const start = manaLeft(full)
      expect(full.cast('Rally the Monastery', {}, { modeIndexes: [0] }).ok).toBe(true)
      expect(start - manaLeft(full)).toBe(4)
      full.resolve()
      const monks = tokens(full, 1, 'Monk')
      expect(monks).toHaveLength(2)
      expect(derived(full, monks[0].id).keywords).toContain('Prowess')
      const discounted = table()
      expect(discounted.cast('Lightning Bolt', { targetSeatId: 2 }).ok).toBe(true)
      const before = manaLeft(discounted)
      const rally = discounted.cast('Rally the Monastery', { targetCardIds: ['bears-1', 'giant-1'] }, { modeIndexes: [1] })
      expect(rally.ok, rally.error).toBe(true)
      expect(before - manaLeft(discounted)).toBe(2)
      discounted.resolve()
      expect(stats(discounted, 'bears-1')).toEqual([4, 4])
      expect(stats(discounted, 'giant-1')).toEqual([5, 5])
      const destroy = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)) })
      expect(destroy.cast('Rally the Monastery', { targetCardId: 'giant-2' }, { modeIndexes: [2] }).ok).toBe(false)
      expect(destroy.cast('Rally the Monastery', { targetCardId: 'angel-2' }, { modeIndexes: [2] }).ok).toBe(true)
      destroy.resolve()
      expect(destroy.ids(2)).not.toContain('angel-2')
    })

    it('Yuna\'s Decision sacrifices to draw and put cards from hand, or returns permanent cards', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].handCards.push(copy('Hill Giant', 'h-giant', 1), copy('Forest', 'h-forest', 1), copy('Dark Ritual', 'h-ritual', 1))
        seats[0].graveyardCards.push(copy('Sol Ring', 'gy-ring', 1), copy('Dark Ritual', 'gy-ritual', 1))
      }
      const game = table(setup)
      expect(game.cast('Yuna\'s Decision', {}, { modeIndexes: [0] }).ok).toBe(true)
      game.resolve(['bears-1', 'h-giant', 'h-forest'])
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(1)).toEqual(expect.arrayContaining(['h-giant', 'h-forest']))
      expect(game.ids(1, 'handCards')).toContain('deck-1-3')
      expect(game.ids(1, 'handCards')).toContain('h-ritual')
      const back = table(setup)
      expect(back.cast('Yuna\'s Decision', { targetCardIds: ['gy-ritual'] }, { modeIndexes: [1] }).ok).toBe(false)
      expect(back.cast('Yuna\'s Decision', { targetCardIds: ['gy-ring'] }, { modeIndexes: [1] }).ok).toBe(true)
      back.resolve()
      expect(back.ids(1, 'handCards')).toContain('gy-ring')
    })

    it('Broken Visage destroys a nonartifact attacker and makes a Spirit with its power and toughness', () => {
      const setup = (copy: any, seats: any[]) => { seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)) }
      const game = table(setup)
      game.state.attackers = [{ cardId: 'giant-2' }, { cardId: 'angel-2' }]
      expect(game.cast('Broken Visage', { targetCardId: 'bears-2' }).ok).toBe(false)
      expect(game.cast('Broken Visage', { targetCardId: 'angel-2' }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('angel-2')
      const spirit = tokens(game, 1, 'Spirit')
      expect(spirit).toHaveLength(1)
      expect(stats(game, spirit[0].id)).toEqual([4, 4])
      expect(derived(game, spirit[0].id).colors).toEqual(['B'])
    })

    it('Ashling\'s Command copies an Elemental, draws, deals 2 damage to a player\'s creatures and makes two Treasures', () => {
      const setup = (copy: any, seats: any[]) => { seats[0].battlefieldCards.push(copy('Fire Elemental', 'fire-1', 1)) }
      const game = table(setup)
      expect(game.cast('Ashling\'s Command', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'bears-1' }, 1: { targetSeatId: 1 } } }).ok).toBe(false)
      expect(game.cast('Ashling\'s Command', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'fire-1' }, 1: { targetSeatId: 1 } } }).ok).toBe(true)
      game.resolve()
      expect(tokens(game, 1, 'Fire Elemental')).toHaveLength(2)
      expect(game.ids(1, 'handCards')).toEqual(expect.arrayContaining(['deck-1-2', 'deck-1-3']))
      const burn = table()
      expect(burn.cast('Ashling\'s Command', {}, { modeIndexes: [2, 3], modeTargets: { 2: { targetSeatId: 2 }, 3: { targetSeatId: 1 } } }).ok).toBe(true)
      burn.resolve()
      expect(permanent(burn, 'giant-2').damageMarked).toBe(2)
      expect(burn.ids(2)).not.toContain('bears-2')
      expect(permanent(burn, 'giant-1').damageMarked).toBe(0)
      expect(tokens(burn, 1, 'Treasure')).toHaveLength(2)
    })

    it('See the Unwritten puts one creature card (two with ferocious) onto the battlefield and the rest into the graveyard', () => {
      const names = ['Forest', 'Grizzly Bears', 'Hill Giant', 'Island', 'Llanowar Elves', 'Swamp', 'Plains', 'Sol Ring', 'Pacifism']
      const plain = table(library(names))
      plain.seats[0].battlefieldCards = plain.seats[0].battlefieldCards.filter((card: any) => card.id !== 'giant-1')
      expect(plain.cast('See the Unwritten').ok).toBe(true)
      plain.resolve(['lib-2'])
      expect(plain.ids(1)).toContain('lib-2')
      expect(plain.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['lib-0', 'lib-1', 'lib-3', 'lib-4', 'lib-5', 'lib-6', 'lib-7']))
      expect(libraryIds(plain)).toEqual(['lib-8'])
      const ferocious = table(library(names))
      ferocious.seats[0].battlefieldCards.find((card: any) => card.id === 'giant-1').power = '4'
      expect(ferocious.cast('See the Unwritten').ok).toBe(true)
      ferocious.resolve(['lib-1,lib-4'])
      expect(ferocious.ids(1)).toEqual(expect.arrayContaining(['lib-1', 'lib-4']))
    })

    it('Let the Galaxy Burn deals X plus 2 damage to each creature that did not enter this turn', () => {
      const game = table((copy, seats) => { seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2, { enteredTurnNumber: 2 })) })
      expect(game.cast('Let the Galaxy Burn', {}, { xValue: 0 }).ok).toBe(true)
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      expect(permanent(game, 'giant-1').damageMarked).toBe(2)
      expect(permanent(game, 'giant-2').damageMarked).toBe(2)
      expect(permanent(game, 'angel-2').damageMarked).toBe(0)
    })

    it('River\'s Grasp bounces a creature when {U} is spent and has a nonland card discarded when {B} is spent', () => {
      const hands = (copy: any, seats: any[]) => seats[1].handCards.push(copy('Forest', 'h-forest', 2), copy('Dark Ritual', 'h-ritual', 2))
      const blue = table(hands)
      blue.seats[0].manaCounters = { white: 0, blue: 4, black: 0, red: 0, green: 0, colorless: 0 }
      const grasp = blue.cast('River\'s Grasp', { targetSeatId: 2, secondTargetCardId: 'giant-2' }, { hybridManaPayments: ['blue'] })
      expect(grasp.ok, grasp.error).toBe(true)
      blue.resolve()
      expect(blue.ids(2, 'handCards')).toEqual(expect.arrayContaining(['giant-2', 'h-forest', 'h-ritual']))
      const black = table(hands)
      black.seats[0].manaCounters = { white: 0, blue: 0, black: 4, red: 0, green: 0, colorless: 0 }
      expect(black.cast('River\'s Grasp', { targetSeatId: 2, secondTargetCardId: 'giant-2' }, { hybridManaPayments: ['black'] }).ok).toBe(true)
      black.resolve(['h-ritual'])
      expect(black.ids(2)).toContain('giant-2')
      expect(black.ids(2, 'graveyardCards')).toContain('h-ritual')
      expect(black.ids(2, 'handCards')).toEqual(['h-forest'])
      const both = table(hands)
      both.seats[0].manaCounters = { white: 0, blue: 2, black: 2, red: 0, green: 0, colorless: 0 }
      expect(both.cast('River\'s Grasp', { targetSeatId: 2, secondTargetCardId: 'giant-2' }, { hybridManaPayments: ['blue'] }).ok).toBe(true)
      both.resolve(['h-ritual'])
      expect(both.ids(2)).not.toContain('giant-2')
      expect(both.ids(2, 'graveyardCards')).toContain('h-ritual')
    })
  })
})

describe("c38d-authored-spells-reflexive-and-graveyard-triggers", () => {
  // C38D: authored instants and sorceries: a graveyard trigger on an opponent's discard, a mass destroy with a return, a reflexive trigger.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Mangara\'s Blessing', 'Necromantic Selection', 'Lithobraking', 'Throes of Chaos', 'Mind Rot', 'Dark Ritual', 'Serra Angel',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const derived = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const tokens = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C38D authored spells', () => {
    it('Mangara\'s Blessing gains 5 life and, when an opponent makes you discard it, gains 2 and returns at the next end step', () => {
      const plain = table()
      expect(plain.cast('Mangara\'s Blessing').ok).toBe(true)
      plain.resolve()
      expect(plain.seats[0].lifeTotal).toBe(25)
      // The discard event carries `causedByOpponent` (engine/ops/cards.mjs); the card is in the graveyard when it fires.
      const fire = (game: any, event: Record<string, unknown>) => {
        const queued = queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
        game.resolve()
        return queued
      }
      const mine = table((copy, seats) => { seats[0].graveyardCards.push(copy('Mangara\'s Blessing', 'blessing-g', 1)) })
      expect(fire(mine, { type: 'card-discarded', cardId: 'blessing-g', seatId: 1, causedByOpponent: false })).toBe(0)
      expect(mine.seats[0].lifeTotal).toBe(20)
      const game = table((copy, seats) => { seats[0].graveyardCards.push(copy('Mangara\'s Blessing', 'blessing-g', 1)) })
      expect(fire(game, { type: 'card-discarded', cardId: 'blessing-g', seatId: 1, causedByOpponent: true })).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.ids(1, 'graveyardCards')).toContain('blessing-g')
      fire(game, { type: 'turn-end-step-begins', seatId: 1 })
      expect(game.ids(1, 'handCards')).toContain('blessing-g')
      expect(game.ids(1, 'graveyardCards')).not.toContain('blessing-g')
    })

    it('Necromantic Selection destroys all creatures, returns one under your control as a black Zombie and exiles itself', () => {
      const setup = (copy: any, seats: any[]) => { seats[1].battlefieldCards.push(copy('Serra Angel', 'angel-2', 2)) }
      const game = table(setup)
      expect(game.cast('Necromantic Selection').ok).toBe(true)
      game.resolve(['angel-2'])
      expect(game.ids(1)).toContain('angel-2')
      expect(game.ids(2)).not.toContain('angel-2')
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(derived(game, 'angel-2').typeLine).toMatch(/Zombie/)
      expect(derived(game, 'angel-2').colors).toEqual(expect.arrayContaining(['B', 'W']))
      expect(game.ids(1, 'exileCards')).toContain('Necromantic Selection-card')
      expect(game.ids(1, 'graveyardCards')).not.toContain('Necromantic Selection-card')
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['bears-1', 'giant-1']))
    })

    it('Lithobraking makes a Lander and, if you sacrifice an artifact, deals 2 damage to each creature', () => {
      const decline = table()
      expect(decline.cast('Lithobraking').ok).toBe(true)
      decline.resolve([])
      expect(tokens(decline, 1, 'Lander')).toHaveLength(1)
      expect(derived(decline, tokens(decline, 1, 'Lander')[0].id).typeLine).toMatch(/Artifact/)
      const game = table()
      expect(game.cast('Lithobraking').ok).toBe(true)
      game.resolve(['ring-1'])
      expect(game.ids(1)).not.toContain('ring-1')
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(permanent(game, 'giant-1').damageMarked).toBe(2)
      expect(permanent(game, 'giant-2').damageMarked).toBe(2)
    })

    it('Throes of Chaos has cascade and retrace and no effect of its own', () => {
      const game = table()
      const throes = game.copy('Throes of Chaos', 'throes', 1)
      expect(getCardSpellSummary(throes, game.seats)).toMatchObject({ retrace: true })
      game.seats[0].handCards.push(throes)
      const cast = castSpell(game.seats, game.state, 1, 'throes', getCardSpellDefinition(throes), {}, getBattlefieldTriggeredAbilities, {}) as any
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.ids(1)).toEqual(expect.arrayContaining(['bears-1', 'giant-1']))
      // Retrace: from the graveyard by discarding a land card, and only with one.
      const back = table((copy, seats) => { seats[0].graveyardCards.push(copy('Throes of Chaos', 'throes-g', 1)); seats[0].handCards.push(copy('Forest', 'land-h', 1), copy('Grizzly Bears', 'bears-h', 1)) })
      const card = back.seats[0].graveyardCards.find((entry: any) => entry.id === 'throes-g')
      const options = (discardCardId?: string) => ({ sourceZone: 'retrace', ...(discardCardId ? { discardCardId } : {}) })
      expect(castSpell(back.seats, back.state, 1, 'throes-g', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, options('bears-h')).ok).toBe(false)
      expect(castSpell(back.seats, back.state, 1, 'throes-g', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, options()).ok).toBe(false)
      const retraced = castSpell(back.seats, back.state, 1, 'throes-g', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, options('land-h')) as any
      expect(retraced.ok, retraced.error).toBe(true)
      expect(back.ids(1, 'graveyardCards')).toContain('land-h')
    })
  })
})

describe("c38e-authored-spells-conditional-modes", () => {
  // C38E: authored instants and sorceries: conditional and repeatable mode counts (descended, kicker, "choose three"), an opponent's choice and chosen creature cards.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Molten Collapse', 'Rootcast Apprenticeship', 'Misfortune', 'Rejoin the Fight', 'Dark Ritual', 'Serra Angel',
      'Llanowar Elves', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const derived = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const stats = (game: any, id: string) => [derived(game, id).power, derived(game, id).toughness]
  const tokens = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C38E authored spells', () => {
    it('Molten Collapse chooses one mode, or both after you descended this turn', () => {
      const modes = { modeTargets: { 0: { targetCardId: 'giant-2' }, 1: { targetCardId: 'splitter-2' } } }
      const plain = table()
      expect(plain.cast('Molten Collapse', {}, { modeIndexes: [0, 1], ...modes }).ok).toBe(false)
      const jace = plain.cast('Molten Collapse', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'jace-2' } } })
      expect(jace.ok, jace.error).toBe(true)
      plain.resolve()
      expect(plain.ids(2)).not.toContain('jace-2')
      const second = table()
      expect(second.cast('Molten Collapse', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'giant-2' } } }).ok).toBe(false)
      expect(second.cast('Molten Collapse', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'splitter-2' } } }).ok).toBe(true)
      second.resolve()
      expect(second.ids(2)).not.toContain('splitter-2')
      const descended = table()
      descended.state.descendedTurnBySeatId = { 1: descended.state.turnNumber }
      expect(descended.cast('Molten Collapse', {}, { modeIndexes: [0, 1], ...modes }).ok).toBe(true)
      descended.resolve()
      expect(descended.ids(2)).not.toContain('giant-2')
      expect(descended.ids(2)).not.toContain('splitter-2')
    })

    it('Rootcast Apprenticeship chooses three modes, the same one more than once', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].battlefieldCards.push(copy('Llanowar Elves', 'token-1', 1, { isToken: true }))
        seats[1].battlefieldCards.push(copy('Sol Ring', 'ring-2b', 2), copy('Sol Ring', 'ring-token', 2, { isToken: true }))
      }
      const game = table(setup)
      expect(game.cast('Rootcast Apprenticeship', {}, { modeIndexes: [0, 0] }).ok).toBe(false)
      const cast = game.cast('Rootcast Apprenticeship', {}, { modeIndexes: [0, 0, 2],
        modeTargets: { 0: [{ targetCardId: 'bears-1' }, { targetCardId: 'bears-1' }], 2: { targetSeatId: 2 } } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(stats(game, 'bears-1')).toEqual([6, 6])
      expect(tokens(game, 2, 'Squirrel')).toHaveLength(1)
      const sacrifice = table(setup)
      expect(sacrifice.cast('Rootcast Apprenticeship', {}, { modeIndexes: [3, 1, 1],
        modeTargets: { 3: { targetSeatId: 2 }, 1: [{ targetCardId: 'bears-1' }, { targetCardId: 'token-1' }] } }).ok).toBe(false)
      const ok = table(setup)
      const second = ok.cast('Rootcast Apprenticeship', {}, { modeIndexes: [3, 1, 1],
        modeTargets: { 3: { targetSeatId: 2 }, 1: [{ targetCardId: 'token-1' }, { targetCardId: 'token-1' }] } })
      expect(second.ok, second.error).toBe(true)
      ok.resolve(['ring-2b'])
      expect(ok.ids(2)).not.toContain('ring-2b')
      expect(ok.ids(2)).toContain('ring-token')
      expect(tokens(ok, 1, 'Llanowar Elves')).toHaveLength(3)
    })

    it('Misfortune has an opponent choose between your counters and life and their counters and damage', () => {
      const blessing = table()
      expect(blessing.cast('Misfortune').ok).toBe(true)
      blessing.resolve(['blessing'])
      expect(stats(blessing, 'bears-1')).toEqual([3, 3])
      expect(stats(blessing, 'bears-2')).toEqual([2, 2])
      expect(blessing.seats[0].lifeTotal).toBe(24)
      const curse = table()
      expect(curse.cast('Misfortune').ok).toBe(true)
      curse.resolve(['curse'])
      expect(stats(curse, 'bears-2')).toEqual([1, 1])
      expect(stats(curse, 'giant-2')).toEqual([2, 2])
      expect(stats(curse, 'bears-1')).toEqual([2, 2])
      expect(curse.seats[1].lifeTotal).toBe(16)
    })

    it('Rejoin the Fight mills three and returns the creature card each opponent chooses, none twice', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].mainDeck = [copy('Hill Giant', 'm3', 1), copy('Island', 'm2', 1), copy('Grizzly Bears', 'm1', 1)]
        seats[0].graveyardCards.push(copy('Llanowar Elves', 'gy-elves', 1))
      }
      const game = table(setup)
      expect(game.cast('Rejoin the Fight').ok).toBe(true)
      game.resolve(['m1'])
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['m2', 'm3', 'gy-elves']))
      expect(game.ids(1)).toContain('m1')
      expect(game.ids(1)).not.toContain('gy-elves')
    })
  })
})

describe("c38f-authored-spells-searches-and-opponent-picks", () => {
  // C38F: authored instants and sorceries: a searched land that becomes a creature, an opponent's picks from a library and divided damage with a mana-spent rider.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Memories Returning', 'Rite of Ruin', 'Guided Passage', 'Mythos of Vadrok', 'Serra Angel',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const derived = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const stats = (game: any, id: string) => [derived(game, id).power, derived(game, id).toughness]
  const library = (names: string[]) => (copy: any, seats: any[]) => { seats[0].mainDeck = names.map((name, index) => copy(name, `lib-${index}`, 1)).reverse() }
  const libraryIds = (game: any) => game.seats[0].mainDeck.map((card: any) => card.id).reverse()

  describe('C38F authored spells', () => {
    it('Guided Passage has an opponent choose a creature, a land and a noncreature nonland card for your hand', () => {
      const names = ['Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Bonesplitter', 'Sol Ring', 'Serra Angel']
      const game = table(library(names))
      expect(game.cast('Guided Passage').ok).toBe(true)
      game.resolve(['lib-1', 'lib-3', 'lib-5'])
      expect(game.ids(1, 'handCards')).toEqual(expect.arrayContaining(['lib-1', 'lib-3', 'lib-5']))
      expect(libraryIds(game)).toHaveLength(4)
      expect(game.ids(1, 'handCards')).not.toContain('lib-0')
      const sparse = table(library(['Grizzly Bears', 'Hill Giant']))
      expect(sparse.cast('Guided Passage').ok).toBe(true)
      sparse.resolve(['lib-0'])
      expect(sparse.ids(1, 'handCards')).toContain('lib-0')
      expect(libraryIds(sparse)).toEqual(['lib-1'])
    })

    it('Mythos of Vadrok divides 5 damage and detains the targets only when {W}{U} was spent', () => {
      const plain = table((_copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'jace-2').numberCounter = 4 })
      plain.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 4, green: 0, colorless: 0 }
      expect(plain.cast('Mythos of Vadrok', { targetCardId: 'forest-2' }).ok).toBe(false)
      const cast = plain.cast('Mythos of Vadrok', { targetCardIds: ['giant-2', 'jace-2'], divisions: [3, 2] })
      expect(cast.ok, cast.error).toBe(true)
      plain.resolve()
      expect(plain.ids(2)).not.toContain('giant-2')
      expect(permanent(plain, 'jace-2').numberCounter).toBe(2)
      expect(permanent(plain, 'giant-2')?.cantAttackBlockUntilNextTurn).toBeUndefined()
      const detained = table()
      detained.seats[0].manaCounters = { white: 1, blue: 1, black: 0, red: 2, green: 0, colorless: 0 }
      const second = detained.cast('Mythos of Vadrok', { targetCardIds: ['giant-2', 'bears-2'], divisions: [2, 3] })
      expect(second.ok, second.error).toBe(true)
      detained.resolve()
      expect(permanent(detained, 'giant-2').damageMarked).toBe(2)
      expect(permanent(detained, 'giant-2').cantAttackBlockUntilNextTurn).toBeTruthy()
      expect(permanent(detained, 'giant-2').activatedAbilitiesDisabledUntilNextTurn).toBeTruthy()
      expect(detained.ids(2)).not.toContain('bears-2')
    })

    it('Memories Returning has you and an opponent take turns choosing from the top five', () => {
      const names = ['Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Sol Ring', 'Swamp', 'Bonesplitter']
      const game = table(library(names))
      expect(game.cast('Memories Returning').ok).toBe(true)
      game.resolve(['lib-0', 'lib-1', 'lib-2', 'lib-3'])
      expect(game.ids(1, 'handCards')).toEqual(expect.arrayContaining(['lib-0', 'lib-2', 'lib-4']))
      expect(game.ids(1, 'handCards')).not.toContain('lib-1')
      expect(libraryIds(game).slice(0, 2)).toEqual(['lib-5', 'lib-6'])
      expect(libraryIds(game).slice(2).sort()).toEqual(['lib-1', 'lib-3'])
    })

    it('Rite of Ruin has each player sacrifice one, two and three permanents of the types in the order you choose', () => {
      const game = table((copy, seats) => { seats[0].battlefieldCards.push(copy('Serra Angel', 'angel-1', 1), copy('Island', 'island-1', 1), copy('Island', 'island-1b', 1), copy('Island', 'island-1c', 1)) })
      expect(game.cast('Rite of Ruin').ok).toBe(true)
      // Order: creatures, lands, artifacts (one creature, two lands, three artifacts).
      game.resolve(['120', 'angel-1', 'bears-2', 'island-1,island-1b', 'forest-2', 'ring-1', 'ring-2,splitter-2'])
      expect(game.ids(1)).not.toContain('angel-1')
      expect(game.ids(1)).toEqual(expect.arrayContaining(['bears-1', 'giant-1', 'island-1c']))
      expect(game.ids(1)).not.toContain('island-1')
      expect(game.ids(1)).not.toContain('island-1b')
      expect(game.ids(1)).not.toContain('ring-1')
      expect(game.ids(2)).not.toContain('ring-2')
      expect(game.ids(2)).not.toContain('splitter-2')
      expect(game.ids(2)).not.toContain('forest-2')
      expect(game.ids(2)).toContain('giant-2')
      expect(game.ids(2)).not.toContain('bears-2')
    })
  })
})

describe("c39c-authored-creature-abilities", () => {
  // C39C: authored creatures with cost changes, graveyard and hand abilities, control, and sacrifice costs.
  let cards: Map<string, any>
  const NAMES = ['Technodrome', 'Witherbloom, the Balancer', 'Fleshless Gladiator', 'Hollow One', 'Sagu Pummeler', "Wren's Run Hydra",
    'Ivory Guardians', 'Grizzled Wolverine', 'Willow Satyr', 'Hivis of the Scale', 'Grizzly Bears', 'Hill Giant', 'Sol Ring',
    'Bonesplitter', 'Shu Cavalry', 'Shivan Dragon', 'Kaseto, Orochi Archmage', 'Divination', 'Forest', 'Island', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  type Options = { index?: number, target?: string, x?: number, costPayments?: any[] }
  const activate = (game: any, id: string, o: Options = {}) => {
    const args: any[] = new Array(30).fill(undefined)
    Object.assign(args, { 5: o.target, 6: o.x, 28: o.costPayments })
    return (activateLandAbility as any)(game.seats, game.state, 1, id, o.index ?? 0, ...args.slice(5, 30)) as any
  }
  const run = (game: any, id: string, o: Options = {}) => {
    const activated = activate(game, id, o)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }
  const stats = (game: any, seat: number, id: string) => { const view = game.view(game.onBattlefield(seat, id)); return [view.power, view.toughness]}
  const keywords = (game: any, seat: number, id: string) => game.view(game.onBattlefield(seat, id)).keywords
  const poison = (game: any, amount: number) => { game.seats[1].poisonCounters = amount }
  const discarded = (game: any, count: number) => {
    game.state.turnHistory = { turnNumber: game.state.turnNumber,
      entries: Array.from({ length: count }, (_, index) => ({ event: 'discarded', seatId: 1, cardId: `c${index}` })) }
  }

  describe('Hollow One', () => {
    it('costs {2} less for each card you cycled or discarded this turn', () => {
      const game = table()
      dry(game, { colorless: 1 })
      expect(game.cast(1, 'Hollow One', 'one').ok).toBe(false)
      const cheap = table()
      discarded(cheap, 2)
      dry(cheap, { colorless: 1 })
      const cast = cheap.cast(1, 'Hollow One', 'one')
      expect(cast.ok, cast.error).toBe(true)
      const opponent = table()
      opponent.state.turnHistory = { turnNumber: opponent.state.turnNumber, entries: [{ event: 'discarded', seatId: 2, cardId: 'x' }, { event: 'discarded', seatId: 2, cardId: 'y' }] }
      dry(opponent, { colorless: 1 })
      expect(opponent.cast(1, 'Hollow One', 'one').ok).toBe(false)
    })
  })

  describe('Technodrome', () => {
    const attack = (game: any, id: string) => {
      game.state.step = 'declareAttackers'
      game.onBattlefield(1, id).enteredTurnNumber = 0
      game.view(game.onBattlefield(1, id))
      return (declareAttacker(game.seats, game.state, 1, id, 2) as any).ok
    }
    it("can't attack or block unless its power is 6 or greater", () => {
      const game = table()
      game.put(1, 'Technodrome', 'src')
      expect(attack(game, 'src')).toBe(false)
      expect(keywords(game, 1, 'src')).toContain("Can't block")
      game.onBattlefield(1, 'src').plusOneCounters = 6
      expect(attack(game, 'src')).toBe(true)
      expect(keywords(game, 1, 'src')).not.toContain("Can't block")
    })
    it('taps and sacrifices another artifact to draw a card and grow', () => {
      const game = table()
      game.put(1, 'Technodrome', 'src')
      game.put(1, 'Sol Ring', 'ring')
      expect(run(game, 'src', { costPayments: [{ cardIds: ['src'] }] }).ok).toBe(false)
      const before = game.seats[0].handCards.length
      const done = run(game, 'src', { costPayments: [{ cardIds: ['ring'] }] })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(before + 1)
      expect(game.onBattlefield(1, 'src').plusOneCounters).toBe(1)
    })
  })

  describe('Witherbloom, the Balancer', () => {
    it('has affinity for creatures, and gives instants and sorceries affinity for creatures', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'a')
      game.put(1, 'Grizzly Bears', 'b')
      game.put(1, 'Grizzly Bears', 'c')
      dry(game, { black: 1, green: 1, colorless: 3 })
      const cast = game.cast(1, 'Witherbloom, the Balancer', 'src')
      expect(cast.ok, cast.error).toBe(true)
      const spells = table()
      spells.put(1, 'Witherbloom, the Balancer', 'src')
      spells.put(1, 'Grizzly Bears', 'a')
      spells.put(1, 'Grizzly Bears', 'b')
      dry(spells, { blue: 1 })
      expect(spells.cast(1, 'Divination', 'draw').ok).toBe(true)
      const plain = table()
      plain.put(1, 'Grizzly Bears', 'a')
      plain.put(1, 'Grizzly Bears', 'b')
      dry(plain, { blue: 1 })
      expect(plain.cast(1, 'Divination', 'draw').ok).toBe(false)
    })
  })

  describe('Fleshless Gladiator', () => {
    it('returns tapped from the graveyard for {2}{B} and 1 life, only while corrupted', () => {
      const game = table()
      game.put(1, 'Fleshless Gladiator', 'src', 'graveyardCards')
      dry(game, { black: 1, colorless: 2 })
      expect(run(game, 'src').ok).toBe(false)
      poison(game, 3)
      dry(game, { black: 1, colorless: 1 })
      expect(run(game, 'src').ok).toBe(false)
      dry(game, { black: 1, colorless: 2 })
      const done = run(game, 'src')
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'src').rotation).toBe(90)
      expect(game.seats[0].lifeTotal).toBe(19)
    })
  })

  describe('Sagu Pummeler', () => {
    it('exiles itself from the graveyard to put two +1/+1 counters and a reach counter on a creature', () => {
      const game = table()
      game.put(1, 'Sagu Pummeler', 'src', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      dry(game, { green: 1, colorless: 3 })
      expect(run(game, 'src', { target: 'bears' }).ok).toBe(false)
      dry(game, { green: 1, colorless: 4 })
      const done = run(game, 'src', { target: 'bears' })
      expect(done.ok, done.error).toBe(true)
      expect(game.ids(game.seats[0].exileCards)).toContain('src')
      expect(stats(game, 1, 'bears')).toEqual([4, 4])
      expect(keywords(game, 1, 'bears')).toContain('Reach')
    })
  })

  describe("Wren's Run Hydra", () => {
    it('enters with X +1/+1 counters', () => {
      const game = table()
      dry(game, { green: 1, colorless: 3 })
      const cast = game.cast(1, "Wren's Run Hydra", 'src', {}, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(stats(game, 1, 'src')).toEqual([3, 3])
    })
    it('reinforces from hand: discards itself to put X +1/+1 counters on a creature', () => {
      const game = table()
      game.put(1, "Wren's Run Hydra", 'src', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears')
      dry(game, { green: 2, colorless: 2 })
      const done = run(game, 'src', { target: 'bears', x: 2 })
      expect(done.ok, done.error).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('src')
      expect(stats(game, 1, 'bears')).toEqual([4, 4])
    })
  })

  describe('Ivory Guardians', () => {
    it('gets +1/+1 while an opponent controls a nontoken red permanent', () => {
      const game = table()
      game.put(1, 'Ivory Guardians', 'src')
      const base = stats(game, 1, 'src')
      expect(keywords(game, 1, 'src')).toContain('Protection from red')
      game.put(1, 'Hill Giant', 'mine')
      expect(stats(game, 1, 'src')).toEqual(base)
      const token = game.put(2, 'Hill Giant', 'token')
      token.isToken = true
      expect(stats(game, 1, 'src')).toEqual(base)
      game.put(2, 'Hill Giant', 'giant')
      expect(stats(game, 1, 'src')).toEqual([base[0] + 1, base[1] + 1])
      expect(stats(game, 1, 'mine')).toEqual([3, 3])
    })
    it("gives every creature named Ivory Guardians +1/+1 from each copy's own condition", () => {
      const game = table()
      game.put(1, 'Ivory Guardians', 'src')
      game.put(2, 'Ivory Guardians', 'theirs')
      const base = stats(game, 1, 'src')
      game.put(1, 'Hill Giant', 'mine')
      expect(stats(game, 2, 'theirs')).toEqual([base[0] + 1, base[1] + 1])
      expect(stats(game, 1, 'src')).toEqual([base[0] + 1, base[1] + 1])
    })
  })

  describe('Grizzled Wolverine', () => {
    it('gets +2/+0 for {R} once each turn, after blockers, while a creature blocks it', () => {
      const game = table()
      game.put(1, 'Grizzled Wolverine', 'src')
      game.put(2, 'Hill Giant', 'giant')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'src', seatId: 1, defenderSeatId: 2 }]
      dry(game, { red: 2 })
      expect(run(game, 'src').ok).toBe(false)
      game.state.blockers = [{ cardId: 'giant', attackerId: 'src' }]
      const base = stats(game, 1, 'src')
      expect(run(game, 'src').ok).toBe(true)
      expect(stats(game, 1, 'src')).toEqual([base[0] + 2, base[1]])
      expect(run(game, 'src').ok).toBe(false)
      const other = table()
      other.put(1, 'Grizzled Wolverine', 'src')
      other.put(2, 'Hill Giant', 'giant')
      other.state.step = 'declareAttackers'
      other.state.attackers = [{ cardId: 'src', seatId: 1, defenderSeatId: 2 }]
      other.state.blockers = [{ cardId: 'giant', attackerId: 'src' }]
      dry(other, { red: 1 })
      expect(run(other, 'src').ok).toBe(false)
    })
  })

  describe('Willow Satyr and Hivis of the Scale', () => {
    it('Willow Satyr takes a legendary creature while it stays tapped, and returns it when it untaps', () => {
      const game = table()
      game.put(1, 'Willow Satyr', 'src')
      game.put(2, 'Kaseto, Orochi Archmage', 'legend')
      game.put(2, 'Hill Giant', 'giant')
      expect(run(game, 'src', { target: 'giant' }).ok).toBe(false)
      const done = run(game, 'src', { target: 'legend' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'legend')).toBeDefined()
      expect(game.onBattlefield(2, 'legend')).toBeUndefined()
      game.onBattlefield(1, 'src').rotation = 0
      restoreControlLinkedPermanents(game.seats, 'src')
      expect(game.onBattlefield(2, 'legend')).toBeDefined()
      expect(game.onBattlefield(1, 'legend')).toBeUndefined()
    })
    it('Hivis of the Scale takes a Dragon, and nothing else', () => {
      const game = table()
      game.put(1, 'Hivis of the Scale', 'src')
      game.put(2, 'Shivan Dragon', 'dragon')
      game.put(2, 'Hill Giant', 'giant')
      expect(run(game, 'src', { target: 'giant' }).ok).toBe(false)
      const done = run(game, 'src', { target: 'dragon' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'dragon')).toBeDefined()
    })
  })
})

describe("c39d-authored-creature-abilities", () => {
  // C39D: authored creatures with granted outlast, kicker, alternative cost, exert, exile-count and token-copy abilities.
  let cards: Map<string, any>
  const NAMES = ['Enduring Sliver', 'Pouncing Kavu', 'Hand of Emrakul', 'Proud Wildbonder', "Oketra's Avenger",
    'Argent Sphinx', 'Keen-Eyed Curator', 'Ghired, Mirror of the Wilds', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Lightning Bolt', 'Forest', 'Island',
    'Muscle Sliver', 'Mountain', 'Plains']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  type Options = { index?: number, target?: string, costPayments?: any[] }
  const activate = (game: any, id: string, o: Options = {}) => {
    const args: any[] = new Array(30).fill(undefined)
    Object.assign(args, { 5: o.target, 28: o.costPayments })
    return (activateLandAbility as any)(game.seats, game.state, 1, id, o.index ?? 0, ...args.slice(5, 30)) as any
  }
  const run = (game: any, id: string, o: Options = {}) => {
    const activated = activate(game, id, o)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }
  const stats = (game: any, seat: number, id: string) => { const view = game.view(game.onBattlefield(seat, id)); return [view.power, view.toughness] }
  const keywords = (game: any, seat: number, id: string) => game.view(game.onBattlefield(seat, id)).keywords

  describe('Enduring Sliver', () => {
    it('has outlast {2}, and gives it to your other Slivers only', () => {
      const game = table()
      game.put(1, 'Enduring Sliver', 'src')
      game.put(1, 'Muscle Sliver', 'other')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Muscle Sliver', 'theirs')
      dry(game, { colorless: 6 })
      expect(run(game, 'src').ok).toBe(true)
      expect(game.onBattlefield(1, 'src').plusOneCounters).toBe(1)
      expect(game.onBattlefield(1, 'src').rotation).toBe(90)
      const granted = run(game, 'other')
      expect(granted.ok, granted.error).toBe(true)
      expect(game.onBattlefield(1, 'other').plusOneCounters).toBe(1)
      expect(run(game, 'bears').ok).toBe(false)
      game.state.step = 'combat'
      expect(run(game, 'src').ok).toBe(false)
    })
  })

  describe('Pouncing Kavu', () => {
    it('enters with two +1/+1 counters and haste only if kicked', () => {
      const plain = table()
      dry(plain, { red: 1, colorless: 1 })
      expect(plain.cast(1, 'Pouncing Kavu', 'kavu').ok).toBe(true)
      plain.resolve()
      expect(keywords(plain, 1, 'kavu')).not.toContain('Haste')
      const base = stats(plain, 1, 'kavu')
      const kicked = table()
      dry(kicked, { red: 2, colorless: 3 })
      expect(kicked.cast(1, 'Pouncing Kavu', 'kavu', {}, { costs: { optional: ['kicker'] } }).ok).toBe(true)
      kicked.resolve()
      expect(stats(kicked, 1, 'kavu')).toEqual([base[0] + 2, base[1] + 2])
      expect(keywords(kicked, 1, 'kavu')).toContain('Haste')
    })
  })

  describe('Hand of Emrakul', () => {
    const spawn = (game: any, id: string) => {
      const token = game.put(1, 'Grizzly Bears', id)
      token.isToken = true
      token.name = 'Eldrazi Spawn'
      token.type_line = 'Token Creature — Eldrazi Spawn'
      return token
    }
    it('can be cast by sacrificing four Eldrazi Spawn instead of paying its mana cost', () => {
      const game = table()
      for (const id of ['s1', 's2', 's3', 's4']) spawn(game, id)
      dry(game)
      expect(game.cast(1, 'Hand of Emrakul', 'hand').ok).toBe(false)
      const cast = game.cast(1, 'Hand of Emrakul', 'hand2', {}, { costs: { alternative: 0, payments: [{ cardIds: ['s1', 's2', 's3', 's4'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      for (const id of ['s1', 's2', 's3', 's4']) expect(game.onBattlefield(1, id)).toBeUndefined()
    })
    it("can't be cast that way with a Grizzly Bears that is not an Eldrazi Spawn", () => {
      const game = table()
      for (const id of ['s1', 's2', 's3']) spawn(game, id)
      game.put(1, 'Grizzly Bears', 'plain')
      dry(game)
      const cast = game.cast(1, 'Hand of Emrakul', 'hand', {}, { costs: { alternative: 0, payments: [{ cardIds: ['s1', 's2', 's3', 'plain'] }] } })
      expect(cast.ok).toBe(false)
    })
  })

  describe('Proud Wildbonder', () => {
    function combat(names: string[]) {
      const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
        rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'combatDamage',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
      names.forEach((name, index) => {
        seats[0].battlefieldCards.push(copy(name, `attacker-${index}`, 1))
        seats[1].battlefieldCards.push(copy('Grizzly Bears', `blocker-${index}`, 2))
        state.attackers.push({ cardId: `attacker-${index}`, defenderSeatId: 2 })
        state.blockers.push({ cardId: `blocker-${index}`, attackerId: `attacker-${index}` })
      })
      refreshBattlefieldRuleEffects(seats, state)
      return { seats, state }
    }
    it('lets your blocked creatures with trample assign their damage as though they were not blocked', () => {
      const game = combat(['Proud Wildbonder'])
      expect((resolveCombatDamage(game.seats, game.state) as any).ok).toBe(true)
      expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' })
      expect(answered.ok, answered.error).toBe(true)
      expect(game.seats[1].lifeTotal).toBeLessThan(40)
    })
    it('asks nothing for a blocked creature without trample', () => {
      const game = combat(['Hill Giant'])
      expect((resolveCombatDamage(game.seats, game.state) as any).ok).toBe(true)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.seats[1].lifeTotal).toBe(40)
    })
  })

  describe("Oketra's Avenger", () => {
    it('prevents all combat damage to it when exerted as it attacks', () => {
      const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
      seats[0].battlefieldCards.push(copy("Oketra's Avenger", 'av'))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
      refreshBattlefieldRuleEffects(seats, state)
      const exerted: any = declareAttacker(seats, state, 1, 'av', 2, undefined, undefined, undefined, undefined, true)
      expect(exerted.ok, exerted.error).toBe(true)
      for (const seatId of [1, 2]) {
        const passed: any = passPriority(seats, state, seatId, getBattlefieldTriggeredAbilities)
        expect(passed.ok, passed.error).toBe(true)
        for (const key of Object.keys(state)) delete state[key]
        Object.assign(state, passed.turnState)
      }
      for (let guard = 0; state.stack.length > 0 && guard < 5; guard += 1) {
        const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
      }
      expect((state.replacementEffects ?? []).some((effect: any) => effect.targetCardId === 'av' && effect.operation?.type === 'prevent')).toBe(true)
      expect(seats[0].battlefieldCards[0].doesNotUntapNextTurn).toBe(true)
    })
    it('gets no prevention when it attacks without exerting', () => {
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
      seats[0].battlefieldCards.push({ ...structuredClone(cards.get("Oketra's Avenger")), id: 'av', ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
      refreshBattlefieldRuleEffects(seats, state)
      expect((declareAttacker(seats, state, 1, 'av', 2) as any).ok).toBe(true)
      expect(state.stack).toHaveLength(0)
      expect(state.replacementEffects ?? []).toHaveLength(0)
    })
  })

  describe('Argent Sphinx', () => {
    it('exiles itself for {U} and returns at the next end step, only with three artifacts', () => {
      const game = table()
      game.put(1, 'Argent Sphinx', 'src')
      game.put(1, 'Sol Ring', 'a')
      game.put(1, 'Sol Ring', 'b')
      dry(game, { blue: 1 })
      expect(run(game, 'src').ok).toBe(false)
      game.put(1, 'Sol Ring', 'c')
      const done = run(game, 'src')
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'src')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toContain('src')
      const exiled = game.seats[0].exileCards.find((card: any) => card.id === 'src')
      expect(exiled.returnFromExileAtNextEndStep).toBe(true)
      expect(exiled.returnFromExileControllerSeatId).toBe(1)
    })
  })

  describe('Keen-Eyed Curator', () => {
    it('exiles cards from graveyards, and gets +4/+4 and trample with four card types among them', () => {
      const game = table()
      game.put(1, 'Keen-Eyed Curator', 'src')
      game.put(1, 'Grizzly Bears', 'creature', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'instant', 'graveyardCards')
      game.put(1, 'Forest', 'land', 'graveyardCards')
      game.put(2, 'Sol Ring', 'artifact', 'graveyardCards')
      const base = stats(game, 1, 'src')
      dry(game, { colorless: 4 })
      for (const id of ['creature', 'instant', 'land']) expect(run(game, 'src', { target: id }).ok).toBe(true)
      expect(stats(game, 1, 'src')).toEqual(base)
      expect(keywords(game, 1, 'src')).not.toContain('Trample')
      expect(run(game, 'src', { target: 'artifact' }).ok).toBe(true)
      expect(stats(game, 1, 'src')).toEqual([base[0] + 4, base[1] + 4])
      expect(keywords(game, 1, 'src')).toContain('Trample')
    })
  })

  describe('Ghired, Mirror of the Wilds', () => {
    it('lets nontoken creatures tap to copy a token that entered this turn', () => {
      const game = table()
      game.put(1, 'Ghired, Mirror of the Wilds', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      const token = game.put(1, 'Hill Giant', 'token')
      token.isToken = true
      token.enteredTurnNumber = game.state.turnNumber
      game.put(1, 'Hill Giant', 'old').isToken = true
      game.view(game.onBattlefield(1, 'bears'))
      expect(run(game, 'bears', { target: 'old' }).ok).toBe(false)
      expect(run(game, 'bears', { target: 'src' }).ok).toBe(false)
      const done = run(game, 'bears', { target: 'token' })
      expect(done.ok, done.error).toBe(true)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Hill Giant')).toHaveLength(3)
      expect(game.onBattlefield(1, 'bears').rotation).toBe(90)
    })
  })
})

describe("c39e-authored-creature-abilities", () => {
  // C39E: authored creatures that read the most common color among all permanents, and a cost reduction on your own turn.
  let cards: Map<string, any>
  const NAMES = ['Ruham Djinn', 'Goham Djinn', 'Temur Battlecrier', "Tsabo's Assassin", 'Grizzly Bears', 'Hill Giant', 'Shivan Dragon', 'Serra Angel',
    'Impulse', 'Forest', 'Island', 'Mountain', 'Plains', 'Swamp', 'Sol Ring']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const activate = (game: any, id: string, o: { index?: number, target?: string } = {}) =>
    (activateLandAbility as any)(game.seats, game.state, 1, id, o.index ?? 0, o.target) as any
  const run = (game: any, id: string, o: { index?: number, target?: string } = {}) => {
    const activated = activate(game, id, o)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }
  const stats = (game: any, seat: number, id: string) => { const view = game.view(game.onBattlefield(seat, id)); return [view.power, view.toughness] }

  describe('Ruham Djinn', () => {
    it('gets -2/-2 while white is the most common color among all permanents or tied for it', () => {
      const game = table()
      game.put(1, 'Ruham Djinn', 'src')
      const base = Number(cards.get('Ruham Djinn').power)
      expect(stats(game, 1, 'src')[0]).toBe(base - 2)
      game.put(2, 'Grizzly Bears', 'green')
      expect(stats(game, 1, 'src')[0]).toBe(base - 2)
      game.put(2, 'Grizzly Bears', 'green2')
      expect(stats(game, 1, 'src')[0]).toBe(base)
      game.put(1, 'Serra Angel', 'angel')
      expect(stats(game, 1, 'src')[0]).toBe(base - 2)
      game.put(2, 'Island', 'colorless-land')
      expect(stats(game, 1, 'src')[0]).toBe(base - 2)
    })
  })

  describe('Goham Djinn', () => {
    it('gets -2/-2 while black is the most common color, and regenerates for {1}{B}', () => {
      const game = table()
      game.put(1, 'Goham Djinn', 'src')
      const base = Number(cards.get('Goham Djinn').power)
      expect(stats(game, 1, 'src')[0]).toBe(base - 2)
      game.put(2, 'Hill Giant', 'red')
      game.put(2, 'Hill Giant', 'red2')
      expect(stats(game, 1, 'src')[0]).toBe(base)
      dry(game, { black: 1 })
      expect(run(game, 'src').ok).toBe(false)
      dry(game, { black: 1, colorless: 1 })
      expect(run(game, 'src').ok).toBe(true)
      expect(game.onBattlefield(1, 'src').regenerationShields).toBe(1)
    })
  })

  describe('Temur Battlecrier', () => {
    const cost = (extra: any, setup: (game: any) => void = () => {}) => {
      const game = table()
      game.put(1, 'Temur Battlecrier', 'src')
      setup(game)
      dry(game, extra)
      return game.cast(1, 'Hill Giant', 'giant')
    }
    it('makes spells cost {1} less for each creature you control with power 4 or greater (itself included)', () => {
      expect(Number(cards.get('Shivan Dragon').power)).toBeGreaterThanOrEqual(4)
      expect(cost({ red: 1, colorless: 1 }).ok).toBe(false)
      expect(cost({ red: 1, colorless: 2 }).ok).toBe(true)
      expect(cost({ red: 1, colorless: 1 }, (game) => game.put(1, 'Shivan Dragon', 'dragon')).ok).toBe(true)
      expect(cost({ red: 1, colorless: 0 }, (game) => game.put(1, 'Shivan Dragon', 'dragon')).ok).toBe(false)
      expect(cost({ red: 1, colorless: 1 }, (game) => game.put(2, 'Shivan Dragon', 'dragon')).ok).toBe(false)
    })
    it('does nothing outside your turn', () => {
      const theirTurn = table()
      theirTurn.put(1, 'Temur Battlecrier', 'src')
      theirTurn.state.activeSeatId = 2
      dry(theirTurn, { blue: 1 })
      expect(theirTurn.cast(1, 'Impulse', 'impulse').ok).toBe(false)
      const myTurn = table()
      myTurn.put(1, 'Temur Battlecrier', 'src')
      dry(myTurn, { blue: 1 })
      expect(myTurn.cast(1, 'Impulse', 'impulse').ok).toBe(true)
    })
  })

  describe("Tsabo's Assassin", () => {
    it('destroys a creature only if it shares a color with the most common color among all permanents', () => {
      const game = table()
      game.put(1, "Tsabo's Assassin", 'src')
      game.put(2, 'Hill Giant', 'red1')
      game.put(2, 'Hill Giant', 'red2')
      game.put(2, 'Grizzly Bears', 'green')
      expect(run(game, 'src', { target: 'green' }).ok).toBe(true)
      expect(game.onBattlefield(2, 'green')).toBeDefined()
      const second = table()
      second.put(1, "Tsabo's Assassin", 'src')
      second.put(2, 'Hill Giant', 'red1')
      second.put(2, 'Hill Giant', 'red2')
      second.put(2, 'Grizzly Bears', 'green')
      expect(run(second, 'src', { target: 'red1' }).ok).toBe(true)
      expect(second.onBattlefield(2, 'red1')).toBeUndefined()
      expect(second.onBattlefield(2, 'red2')).toBeDefined()
    })
    it('destroys a creature of any color that is tied for most common', () => {
      const game = table()
      game.put(1, "Tsabo's Assassin", 'src')
      game.put(2, 'Hill Giant', 'red')
      game.put(2, 'Grizzly Bears', 'green')
      expect(run(game, 'src', { target: 'green' }).ok).toBe(true)
      expect(game.onBattlefield(2, 'green')).toBeUndefined()
    })
    it("can't be activated while tapped", () => {
      const game = table()
      game.put(1, "Tsabo's Assassin", 'src').rotation = 90
      game.put(2, 'Hill Giant', 'red')
      expect(run(game, 'src', { target: 'red' }).ok).toBe(false)
    })
  })
})

describe("c3c-authored-permanents", () => {
  // C3C: authored definitions for permanents (round 16, pool C3).
  let cards: Map<string, any>
  const NAMES = ['Repeat Offender', 'Pili-Pala', 'Grinning Ignus', 'Lavinia, Foil to Conspiracy', 'Urborg Syphon-Mage',
    'Samite Censer-Bearer', 'Kitsune Palliator', 'Grizzly Bears', 'Hill Giant', 'Shock', 'Island', 'Lightning Bolt', 'Giant Growth']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const mana = (game: any, id: string, options: any = {}) => {
    const activated = game.activate(id, options)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }

  describe('C3C permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Repeat Offender', { black: 8 }], ['Pili-Pala', { colorless: 7 }],
        ['Grinning Ignus', { red: 8 }], ['Lavinia, Foil to Conspiracy', { white: 7 }],
        ['Urborg Syphon-Mage', { black: 8 }], ['Samite Censer-Bearer', { white: 8 }], ['Kitsune Palliator', { white: 8 }]] as const) {
        const game = table()
        const choices = name.startsWith('Lavinia') ? { hybridManaPayments: ['white', 'white'] } : {}
        expect(game.cast(1, name, 'card', {}, choices)?.ok, name).toBe(true)
        expect(game.seats[0].manaCounters, name).toMatchObject(cost)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Repeat Offender', () => {
    it('suspects itself, then puts a +1/+1 counter on itself each time while suspected', () => {
      const game = table()
      game.put(1, 'Repeat Offender', 'offender')
      const view = () => game.view(game.onBattlefield(1, 'offender'))
      expect(view().keywords).not.toContain('Menace')
      expect(game.activate('offender').ok).toBe(true)
      game.resolve()
      expect(view().keywords).toContain('Menace')
      expect([view().power, view().toughness]).toEqual([2, 1])
      expect(game.activate('offender').ok).toBe(true)
      game.resolve()
      expect([view().power, view().toughness]).toEqual([3, 2])
    })

    it("can't be activated without {2}{B}", () => {
      const game = table()
      game.put(1, 'Repeat Offender', 'offender')
      game.seats[0].manaCounters = { ...none, black: 0, colorless: 2 }
      expect(game.activate('offender').ok).toBe(false)
    })
  })

  describe('Pili-Pala', () => {
    it('adds one mana of any color for {2} and untapping it, only while it is tapped', () => {
      const game = table()
      const pala = game.put(1, 'Pili-Pala', 'pala')
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      // {Q} needs a tapped creature.
      expect(game.activate('pala', { color: 'green' }).ok).toBe(false)
      pala.rotation = 90
      const activated = mana(game, 'pala', { color: 'green' })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1, colorless: 0 })
      expect(game.onBattlefield(1, 'pala').rotation).toBe(0)
    })
  })

  describe('Grinning Ignus', () => {
    it('returns to hand for {R} and adds {C}{C}{R}, at sorcery speed', () => {
      const game = table()
      game.put(1, 'Grinning Ignus', 'ignus')
      game.seats[0].manaCounters = { ...none, red: 1 }
      const activated = mana(game, 'ignus')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'ignus')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toContain('ignus')
      expect(game.seats[0].manaCounters).toMatchObject({ colorless: 2, red: 1 })
    })

    it("can't be activated outside your main phase", () => {
      const game = table()
      game.put(1, 'Grinning Ignus', 'ignus')
      game.seats[0].manaCounters = { ...none, red: 1 }
      game.state.step = 'combat'
      expect(game.activate('ignus').ok).toBe(false)
    })
  })

  describe('Lavinia, Foil to Conspiracy', () => {
    it('investigates when you cast your second spell each turn', () => {
      const game = table()
      game.put(1, 'Lavinia, Foil to Conspiracy', 'lavinia')
      const cast = (number: number) => [{ type: 'spell-cast', cardId: `spell-${number}`, seatId: 1, spellNumberThisTurn: number,
        eventSpellNumberThisTurn: number }]
      game.trigger(cast(1))
      expect(game.state.stack).toHaveLength(0)
      game.trigger(cast(2))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Clue')).toBe(true)
    })

    it('taps for {C}{C} only during an opponent\'s turn', () => {
      const game = table()
      game.put(1, 'Lavinia, Foil to Conspiracy', 'lavinia')
      game.seats[0].manaCounters = { ...none }
      expect(game.activate('lavinia').ok).toBe(false)
      game.state.activeSeatId = 2
      const activated = mana(game, 'lavinia')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ colorless: 2 })
    })
  })

  describe('Urborg Syphon-Mage', () => {
    it('discards a card: each other player loses 2 life and you gain that much', () => {
      const game = table()
      game.put(1, 'Urborg Syphon-Mage', 'mage')
      game.put(1, 'Shock', 'discarded', 'handCards')
      const activated = game.activate('mage', { discardCard: 'discarded' })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('discarded')
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(22)
    })

    it("can't be activated without a card to discard", () => {
      const game = table()
      game.put(1, 'Urborg Syphon-Mage', 'mage')
      expect(game.activate('mage').ok).toBe(false)
    })
  })

  describe('Samite Censer-Bearer', () => {
    it('sacrifices itself to prevent the next 1 damage to each creature you control', () => {
      const game = table()
      game.put(1, 'Samite Censer-Bearer', 'bearer')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      const activated = game.activate('bearer')
      expect(activated.ok, activated.error).toBe(true)
      expect(game.onBattlefield(1, 'bearer')).toBeUndefined()
      game.resolve()
      const shields = (game.state.replacementEffects ?? []).map((effect: any) => effect.targetCardId)
      expect(shields).toContain('mine')
      expect(shields).not.toContain('theirs')
      expect(shields).not.toContain('bearer')
    })
  })

  describe('Kitsune Palliator', () => {
    it('taps to prevent the next 1 damage to each creature and each player', () => {
      const game = table()
      game.put(1, 'Kitsune Palliator', 'palliator')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      expect(game.activate('palliator').ok).toBe(true)
      game.resolve()
      const effects = game.state.replacementEffects ?? []
      expect(effects.map((effect: any) => effect.targetCardId).filter(Boolean).sort()).toEqual(['mine', 'palliator', 'theirs'])
      expect(effects.map((effect: any) => effect.targetSeatId).filter(Boolean).sort()).toEqual([1, 2])
      expect(game.activate('palliator').ok).toBe(false)
    })
  })
})

describe("c3d-authored-permanents", () => {
  // C3D: authored definitions for permanents with custom event player, object or choice filters.
  let cards: Map<string, any>
  const NAMES = ['Tribute to the World Tree', 'Lightmine Field', 'Elder Land Wurm', 'Ageless Sentinels', 'Indentured Djinn',
    'Eager Construct', 'Myr Custodian', 'Emberwilde Captain', 'Grizzly Bears', 'Hill Giant', 'Meglonoth', 'Island']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const entered = (cardId: string, seatId: number) => [{ type: 'permanent-entered', cardId, seatId }]

  describe('C3D permanent spells', () => {
    it('casts each card for its mana cost', () => {
      for (const [name, cost] of [['Tribute to the World Tree', { green: 6 }], ['Lightmine Field', { colorless: 7, white: 7 }],
        ['Elder Land Wurm', { white: 6 }], ['Ageless Sentinels', { white: 7 }], ['Indentured Djinn', { blue: 7 }],
        ['Eager Construct', { colorless: 7 }], ['Myr Custodian', { colorless: 6 }], ['Emberwilde Captain', { red: 8 }]] as const) {
        const game = table()
        expect(game.cast(1, name, 'card')?.ok, name).toBe(true)
        game.resolve()
        expect(game.ids(game.seats[0].battlefieldCards), name).toContain('card')
      }
    })
  })

  describe('Tribute to the World Tree', () => {
    it('draws a card for a creature with power 3 or greater and puts two +1/+1 counters on a smaller one', () => {
      const game = table()
      game.put(1, 'Tribute to the World Tree', 'tribute')
      game.put(1, 'Meglonoth', 'big')
      game.trigger(entered('big', 1))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.onBattlefield(1, 'big').counters?.['+1/+1'] ?? 0).toBe(0)
      game.put(1, 'Grizzly Bears', 'small')
      game.trigger(entered('small', 1))
      game.resolve()
      expect(game.seats[0].handCards).toHaveLength(1)
      const small = game.view(game.onBattlefield(1, 'small'))
      expect([small.power, small.toughness]).toEqual([4, 4])
    })

    it("ignores a creature an opponent controls", () => {
      const game = table()
      game.put(1, 'Tribute to the World Tree', 'tribute')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.trigger(entered('theirs', 2))
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Lightmine Field', () => {
    it('deals damage to each attacking creature equal to the number of attacking creatures', () => {
      const game = table()
      game.put(2, 'Lightmine Field', 'field')
      game.put(1, 'Hill Giant', 'a')
      game.put(1, 'Hill Giant', 'b')
      game.put(1, 'Grizzly Bears', 'idle')
      game.state.attackers = [{ cardId: 'a', seatId: 1, defenderSeatId: 2 }, { cardId: 'b', seatId: 1, defenderSeatId: 2 }]
      game.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['a', 'b'], defenderSeatId: 2 }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.onBattlefield(1, 'a').damageMarked).toBe(2)
      expect(game.onBattlefield(1, 'b').damageMarked).toBe(2)
      expect(game.onBattlefield(1, 'idle').damageMarked).toBe(0)
    })

    it('does nothing when no creature attacks', () => {
      const game = table()
      game.put(2, 'Lightmine Field', 'field')
      game.trigger([{ type: 'creature-blocks', cardId: 'x', seatId: 1 }])
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Elder Land Wurm', () => {
    it('loses defender for good when it blocks', () => {
      const game = table()
      game.put(1, 'Elder Land Wurm', 'wurm')
      expect(game.view(game.onBattlefield(1, 'wurm')).keywords).toContain('Defender')
      game.trigger([{ type: 'creature-blocks', cardId: 'other', seatId: 1, combatCreatureCardIds: [] }])
      expect(game.state.stack).toHaveLength(0)
      game.trigger([{ type: 'creature-blocks', cardId: 'wurm', seatId: 1, combatCreatureCardIds: ['attacker'] }])
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      const wurm = game.view(game.onBattlefield(1, 'wurm'))
      expect(wurm.keywords).not.toContain('Defender')
      expect(wurm.keywords).toContain('Trample')
      // "Permanent": the effect doesn't wear off at end of turn.
      expect(game.state.continuousEffects.some((effect: any) => effect.duration === 'permanent')).toBe(true)
    })
  })

  describe('Ageless Sentinels', () => {
    it('becomes a Bird Giant (no longer a Wall) and loses defender when it blocks', () => {
      const game = table()
      game.put(1, 'Ageless Sentinels', 'sentinels')
      const view = () => game.view(game.onBattlefield(1, 'sentinels'))
      expect(view().typeLine).toContain('Wall')
      game.trigger([{ type: 'creature-blocks', cardId: 'sentinels', seatId: 1, combatCreatureCardIds: ['attacker'] }])
      game.resolve()
      expect(view().typeLine).toContain('Bird Giant')
      expect(view().typeLine).not.toContain('Wall')
      expect(view().keywords).not.toContain('Defender')
      expect(view().keywords).toContain('Flying')
    })
  })

  describe('Indentured Djinn', () => {
    it('lets each other player draw up to three cards, and not its controller', () => {
      const game = table()
      expect(game.cast(1, 'Indentured Djinn', 'djinn')?.ok).toBe(true)
      game.resolve()
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseNumber')
      expect(game.state.pendingKeywordChoice?.decision?.chooserSeatId).toBe(2)
      game.answer(2, { value: 2 })
      expect(game.seats[1].handCards).toHaveLength(2)
      expect(game.seats[0].handCards).toHaveLength(0)
    })

    it('draws nothing when the opponent chooses zero', () => {
      const game = table()
      game.put(1, 'Indentured Djinn', 'djinn')
      game.trigger(entered('djinn', 1))
      game.resolve()
      game.answer(2, { value: 0 })
      expect(game.seats[1].handCards).toHaveLength(0)
    })
  })

  describe('Eager Construct and Myr Custodian', () => {
    const answerScry = (game: any, seatId: number) => {
      const decision = game.state.pendingKeywordChoice?.decision
      expect(decision, `seat ${seatId}`).toBeDefined()
      return decision
    }

    it('asks each player whether to scry 1 when Eager Construct enters', () => {
      const game = table()
      game.put(1, 'Eager Construct', 'construct')
      game.trigger(entered('construct', 1))
      game.resolve()
      expect(answerScry(game, 1).chooserSeatId).toBe(1)
      game.answer(1, { value: 'no' })
      expect(answerScry(game, 2).chooserSeatId).toBe(2)
    })

    it('has its controller scry 2 and then asks each opponent whether to scry 1 (Myr Custodian)', () => {
      const game = table()
      game.put(1, 'Myr Custodian', 'custodian')
      game.trigger(entered('custodian', 1))
      game.resolve()
      // The controller scries 2 first.
      expect(game.seats[0].pendingInspection).toBe('scry')
      expect(game.seats[0].pendingInspectionCount).toBe(2)
      expect(resolveInspection(game.seats[0], ['top', 'bottom'], [0, 1]).ok).toBe(true)
      delete game.state.pendingInspectionSeatId
      delete game.state.pendingInspectionStackObjectId
      game.resolve()
      // Then the opponent is asked whether to scry 1.
      expect(answerScry(game, 2).chooserSeatId).toBe(2)
      game.answer(2, { value: 'yes' })
      expect(game.seats[1].pendingInspection).toBe('scry')
      expect(game.seats[1].pendingInspectionCount).toBe(1)
    })
  })

  describe('Emberwilde Captain', () => {
    const attack = (seatId: number, defenderSeatId: number) => [{ type: 'attackers-declared-one-target', seatId, attackerCardIds: ['x'],
      defenderSeatId, targetSeatId: defenderSeatId }]

    it('makes you the monarch when it enters', () => {
      const game = table()
      game.put(1, 'Emberwilde Captain', 'captain')
      game.trigger(entered('captain', 1))
      game.resolve()
      expect(game.state.monarchSeatId).toBe(1)
    })

    it('deals damage equal to the cards in the attacking player\'s hand when they attack you while you are the monarch', () => {
      const game = table()
      game.put(1, 'Emberwilde Captain', 'captain')
      game.state.monarchSeatId = 1
      game.put(2, 'Island', 'h1', 'handCards')
      game.put(2, 'Island', 'h2', 'handCards')
      game.put(2, 'Island', 'h3', 'handCards')
      game.trigger(attack(2, 1))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(17)
    })

    it("doesn't trigger when you aren't the monarch, when the attack is against someone else, or for your own attack", () => {
      const game = table()
      game.put(1, 'Emberwilde Captain', 'captain')
      game.put(2, 'Island', 'h1', 'handCards')
      game.trigger(attack(2, 1))
      expect(game.state.stack).toHaveLength(0)
      game.state.monarchSeatId = 1
      game.trigger(attack(1, 2))
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("c40a-authored-creatures-enter-die", () => {
  const table = makeTable
  // C40A: authored creatures that trigger when they enter or die, played through the rules engine.
  const NAMES = ['Dragon Egg', 'Malboro', 'Irreverent Gremlin', 'Yathan Roadwatcher', 'Righteous Valkyrie', 'Ich-Tekik, Salvage Splicer',
    'Stoic Farmer', 'Avatar of Growth', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Island', 'Plains', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice in order; a library search takes the first candidate unless `picks` names one
  // (`''` declines).
  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const pick = searches.shift() ?? searching.pendingLandcycling.candidateCardIds[0]
        const found = resolveLandcycling(searching, pick === '' ? null : pick, undefined, pick === '', game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = choice.decision?.type === 'chooseObjects'
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const card = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

  describe('C40A enter and die triggers', () => {
    it('Dragon Egg makes a Dragon token with a firebreathing ability when it dies', () => {
      const game = table(cards)
      game.put(1, 'Dragon Egg', 'egg')
      kill(game, 'egg'); drain(game)
      const dragon = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Dragon')
      expect(dragon).toBeTruthy()
      expect(game.view(dragon)).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(dragon).keywords ?? []).toContain('Flying')
      const pump = game.activate(dragon.id)
      expect(pump.ok, pump.error).toBe(true)
      game.resolve()
      expect(game.view(dragon).power).toBe(3)
      expect(game.seats[0].graveyardCards.map((c: any) => c.id)).toEqual(['egg'])
    })

    it('Malboro makes each opponent discard a card, lose 2 life and exile three cards from their library', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'held', 'handCards'); game.put(2, 'Grizzly Bears', 'extra', 'handCards')
      game.seats[1].mainDeck = [1, 2, 3, 4, 5].map((n) => card('Island', `lib-${n}`)).map((c) => ({ ...c, ownerSeatId: 2 }))
      castAndResolve(game, 'Malboro', 'malboro'); drain(game, ['held'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[1].handCards.length).toBe(1)
      expect(game.seats[1].graveyardCards.length).toBe(1)
      expect(game.seats[1].exileCards.length).toBe(3)
      expect(game.seats[1].mainDeck.length).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[0].exileCards.length).toBe(0)
    })

    it('Irreverent Gremlin loots once each turn for another creature with power 2 or less', () => {
      const game = table(cards)
      game.put(1, 'Irreverent Gremlin', 'gremlin')
      game.put(1, 'Hill Giant', 'discard-me', 'handCards')
      const before = game.seats[0].handCards.length
      castAndResolve(game, 'Grizzly Bears', 'bears'); drain(game, ['yes'])
      // The cast Bears left the hand; the loot discarded one card and drew one.
      expect(game.seats[0].graveyardCards.length).toBe(1)
      expect(game.seats[0].handCards.length).toBe(before)
      // A second creature the same turn doesn't trigger it again.
      game.put(1, 'Grizzly Bears', 'bears-2')
      game.trigger([{ type: 'permanent-entered', cardId: 'bears-2', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
    })

    it('Irreverent Gremlin ignores a creature with power 3 or more, itself and an opponent\'s creature', () => {
      const game = table(cards)
      game.put(1, 'Irreverent Gremlin', 'gremlin')
      game.put(1, 'Serra Angel', 'angel'); game.trigger([{ type: 'permanent-entered', cardId: 'angel', seatId: 1 }])
      game.put(2, 'Grizzly Bears', 'theirs'); game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      game.trigger([{ type: 'permanent-entered', cardId: 'gremlin', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
    })

    it('Yathan Roadwatcher mills four and returns a creature card with mana value 3 or less, only when it was cast', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards'); game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'their-bears', 'graveyardCards')
      castAndResolve(game, 'Yathan Roadwatcher', 'road')
      game.resolve()
      // Only your own creature card with mana value 3 or less is offered.
      expect((game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.value ?? option.id)).toEqual(['gy-bears'])
      drain(game, ['gy-bears'])
      expect(game.seats[0].mainDeck.length).toBe(0)
      expect(game.onBattlefield(1, 'gy-bears')).toBeTruthy()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('gy-angel')
      expect(game.ids(game.seats[0].graveyardCards).length).toBe(5)
      // Put onto the battlefield without being cast: no trigger.
      const other = table(cards)
      other.put(1, 'Yathan Roadwatcher', 'road'); other.trigger([{ type: 'permanent-entered', cardId: 'road', seatId: 1 }])
      expect(other.state.stack.length).toBe(0)
      expect(other.seats[0].mainDeck.length).toBe(4)
    })

    it('Righteous Valkyrie gains life equal to the toughness of another Angel or Cleric and pumps at 27 life', () => {
      const game = table(cards)
      game.seats.forEach((seat: any) => { seat.startingLifeTotal = 20 })
      game.put(1, 'Righteous Valkyrie', 'valk')
      castAndResolve(game, 'Serra Angel', 'angel'); drain(game)
      expect(game.seats[0].lifeTotal).toBe(20 + 4)
      // A non-Angel, non-Cleric creature gains no life.
      castAndResolve(game, 'Grizzly Bears', 'bears'); drain(game)
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
      game.seats[0].lifeTotal = 26
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
      game.seats[0].lifeTotal = 27
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(4)
      // Another opponent's Angel doesn't gain life.
      game.seats[0].lifeTotal = 20
      game.put(2, 'Serra Angel', 'theirs'); game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })

    it('Ich-Tekik makes a Golem and grows with its Golems when an artifact goes to a graveyard', () => {
      const game = table(cards)
      castAndResolve(game, 'Ich-Tekik, Salvage Splicer', 'ich'); drain(game)
      const golem = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Phyrexian Golem')
      expect(golem).toBeTruthy()
      expect(game.view(golem)).toMatchObject({ power: 3, toughness: 3 })
      game.put(2, 'Sol Ring', 'ring')
      const events: any[] = []
      // Destroy an artifact (an opponent's Sol Ring): Ich-Tekik and the Golem each get a counter.
      destroyForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'ring'), {}, events)
      game.trigger(events); drain(game)
      expect(game.view(game.onBattlefield(1, 'ich')).power).toBe(Number(cards.get('Ich-Tekik, Salvage Splicer').power) + 1)
      expect(game.view(golem).power).toBe(4)
      // A creature that isn't an artifact adds nothing.
      game.put(2, 'Grizzly Bears', 'plain')
      kill(game, 'plain'); drain(game)
      expect(game.view(golem).power).toBe(4)
    })

    it('Stoic Farmer fetches a Plains to hand, or onto the battlefield tapped when an opponent controls more lands', () => {
      const game = table(cards)
      game.put(1, 'Plains', 'plains-a', 'mainDeck'); game.put(1, 'Island', 'other', 'mainDeck')
      castAndResolve(game, 'Stoic Farmer', 'farmer'); drain(game, [], ['plains-a'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['plains-a'])
      expect(game.onBattlefield(1, 'plains-a')).toBeUndefined()
      const behind = table(cards)
      behind.put(1, 'Plains', 'plains-a', 'mainDeck'); behind.put(2, 'Forest', 'their-forest')
      castAndResolve(behind, 'Stoic Farmer', 'farmer'); drain(behind, [], ['plains-a'])
      expect(behind.onBattlefield(1, 'plains-a')?.rotation).toBe(90)
      expect(behind.seats[0].handCards.length).toBe(0)
      // Equal land counts are not "more".
      const equal = table(cards)
      equal.put(1, 'Plains', 'plains-a', 'mainDeck'); equal.put(1, 'Forest', 'mine'); equal.put(2, 'Forest', 'theirs')
      castAndResolve(equal, 'Stoic Farmer', 'farmer'); drain(equal, [], ['plains-a'])
      expect(equal.ids(equal.seats[0].handCards)).toEqual(['plains-a'])
    })

    it('Avatar of Growth costs one less per opponent and lets each player fetch up to two basic lands onto the battlefield', () => {
      const tight = table(cards)
      tight.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 2 }
      expect(tight.cast(1, 'Avatar of Growth', 'avatar').ok).toBe(false)
      const game = table(cards)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 3 }
      expect(game.cast(1, 'Avatar of Growth', 'avatar').ok).toBe(true)
      game.resolve()
      game.put(1, 'Forest', 'f1', 'mainDeck'); game.put(1, 'Forest', 'f2', 'mainDeck')
      game.put(2, 'Plains', 'p1', 'mainDeck'); game.put(2, 'Plains', 'p2', 'mainDeck')
      drain(game, [], ['f1', 'f2', 'p1', ''])
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Forest').length).toBe(2)
      expect(game.seats[1].battlefieldCards.filter((c: any) => c.name === 'Plains').length).toBe(1)
    })
  })
})
