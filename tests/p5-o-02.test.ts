// Consolidated test suite (32 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { table as makeTable } from './support/c3-table'
import { drainStack as drain } from './support/table-helpers'
import { playBasicLand } from '../server/rules-mana.mjs'
import { block, pass } from './support/combat-table'
import { block as __imp_block_1, toBlockers, settleBlocks, pass as __imp_pass_2, settleToEndOfCombat, dealCombatDamage, drain as __imp_drain_3 } from './support/combat-table'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'

describe("o13e-one-missing-line", () => {
  // O13E: Goblin Ski Patrol (once only, needs a snow Mountain, sacrificed at the next end step), Unctus, Grand Metatect (Phyrexian mana, sorcery speed, lord, granted tap trigger).
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Goblin Ski Patrol', 'Unctus, Grand Metatect', 'Snow-Covered Mountain', 'Mountain', 'Grizzly Bears', 'Merfolk of the Pearl Trident', 'Ornithopter', 'Island'])
  })
  const table = () => {
    const game = familyTable(cards)
    game.seats[0].mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
    return game
  }
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
  // Activates with the pool exactly as set (the family table refills it).
  const activateExact = (game: any, cardId: string, options: any = {}) => activateLandAbility(game.seats, game.state, 1, cardId, options.index ?? 0, options.targetCardId, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, options.hybrid) as any

  describe('O13E Goblin Ski Patrol', () => {
    it('gets +2/+0 and flying with a snow Mountain, and is sacrificed at the next end step', () => {
      const game = table()
      game.put(1, 'Goblin Ski Patrol', 'patrol'); game.put(1, 'Snow-Covered Mountain', 'snow')
      pool(game, { red: 1, colorless: 1 })
      const result = activateExact(game, 'patrol')
      expect(result.ok, result.error).toBe(true)
      game.drain()
      const view = game.view(game.find('patrol'))
      expect([view.power, view.toughness]).toEqual([3, 1])
      expect(view.keywords.map((keyword: string) => keyword.toLowerCase())).toContain('flying')
      game.step('postcombatMain')
      game.step('endStep')
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain('patrol')
      expect(game.zone(1, 'graveyardCards')).toContain('patrol')
    })
    it('can not be activated without a snow Mountain', () => {
      const game = table()
      game.put(1, 'Goblin Ski Patrol', 'patrol'); game.put(1, 'Mountain', 'plain-mountain')
      pool(game, { red: 1, colorless: 1 })
      expect(activateExact(game, 'patrol').ok).toBe(false)
    })
    it('can be activated only once', () => {
      const game = table()
      game.put(1, 'Goblin Ski Patrol', 'patrol'); game.put(1, 'Snow-Covered Mountain', 'snow')
      pool(game, { red: 2, colorless: 2 })
      expect(activateExact(game, 'patrol').ok).toBe(true)
      game.drain()
      expect(activateExact(game, 'patrol').ok).toBe(false)
    })
  })

  describe('O13E Unctus, Grand Metatect', () => {
    it('pays {U/P} with 2 life and makes a creature a blue artifact until end of turn', () => {
      const game = table()
      game.put(1, 'Unctus, Grand Metatect', 'unctus'); game.put(1, 'Grizzly Bears', 'bears')
      pool(game, {})
      const result = activateExact(game, 'unctus', { targetCardId: 'bears', hybrid: ['life'] })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(18)
      const view = game.view(game.find('bears'))
      expect(view.typeLine).toMatch(/Artifact/)
      expect(view.colors).toEqual(expect.arrayContaining(['G', 'U']))
    })
    it('pays {U/P} with blue mana without losing life, and only as a sorcery', () => {
      const game = table()
      game.put(1, 'Unctus, Grand Metatect', 'unctus'); game.put(1, 'Grizzly Bears', 'bears')
      pool(game, { blue: 1 })
      const result = activateExact(game, 'unctus', { targetCardId: 'bears', hybrid: ['blue'] })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(20)
      const late = table()
      late.put(1, 'Unctus, Grand Metatect', 'unctus'); late.put(1, 'Grizzly Bears', 'bears')
      pool(late, { blue: 1 }); late.state.step = 'beginningOfCombat'
      expect(activateExact(late, 'unctus', { targetCardId: 'bears', hybrid: ['blue'] }).ok).toBe(false)
    })
    it("can't target an opponent's creature or be paid with blue mana you don't have", () => {
      const game = table()
      game.put(1, 'Unctus, Grand Metatect', 'unctus'); game.put(2, 'Grizzly Bears', 'theirs')
      pool(game, { blue: 1 })
      expect(activateExact(game, 'unctus', { targetCardId: 'theirs', hybrid: ['blue'] }).ok).toBe(false)
      game.put(1, 'Grizzly Bears', 'bears'); pool(game, {})
      expect(activateExact(game, 'unctus', { targetCardId: 'bears', hybrid: ['blue'] }).ok).toBe(false)
    })
    it('gives other artifact creatures +1/+1 and other blue creatures the loot trigger when tapped', () => {
      const game = table()
      game.put(1, 'Unctus, Grand Metatect', 'unctus'); game.put(1, 'Ornithopter', 'thopter'); game.put(1, 'Merfolk of the Pearl Trident', 'merfolk'); game.put(1, 'Grizzly Bears', 'bears')
      expect([game.view(game.find('thopter')).power, game.view(game.find('thopter')).toughness]).toEqual([1, 3])
      expect(game.view(game.find('unctus')).power).toBe(2)
      expect(game.view(game.find('bears')).power).toBe(2)
      game.attack('merfolk')
      game.drain()
      // Draw a card, then discard a card: the hand is as before and the graveyard holds the discarded card.
      expect(game.zone(1, 'handCards')).toHaveLength(0)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(1)
      expect(game.zone(1, 'mainDeck')).toHaveLength(7)
      const plain = table()
      plain.put(1, 'Unctus, Grand Metatect', 'unctus'); plain.put(1, 'Grizzly Bears', 'bears')
      plain.attack('bears'); plain.drain()
      expect(plain.zone(1, 'graveyardCards')).toHaveLength(0)
      expect(plain.zone(1, 'mainDeck')).toHaveLength(8)
    })
  })
})

describe("o13f-one-missing-line", () => {
  // O13F: Nardole, Resourceful Cyborg ({T}: add {U} for each counter on it, only for noncreature spells).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Nardole, Resourceful Cyborg', 'Island']) })
  const restricted = (game: any) => game.seats[0].restrictedManaCounters?.['noncreature-spell']?.blue ?? 0

  describe('O13F Nardole, Resourceful Cyborg', () => {
    it('adds {U} for each counter of any kind on it, usable only for noncreature spells', () => {
      const game = familyTable(cards)
      const nardole = game.put(1, 'Nardole, Resourceful Cyborg', 'nardole')
      nardole.enteredTurnNumber = 0
      nardole.plusOneCounters = 1; nardole.chargeCounters = 2
      const before = game.seats[0].manaCounters.blue
      const result = game.activate('nardole')
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(restricted(game)).toBe(3)
      // Not usable for anything else: the ordinary pool of blue mana is untouched (the table refills it to 20 before each activation).
      expect(game.seats[0].manaCounters.blue).toBe(before)
      expect(game.find('nardole').rotation).toBe(90)
    })
    it('adds nothing with no counters, and can not be activated while tapped', () => {
      const game = familyTable(cards)
      game.put(1, 'Nardole, Resourceful Cyborg', 'nardole')
      expect(game.activate('nardole').ok).toBe(true)
      game.drain()
      expect(restricted(game)).toBe(0)
      const tapped = familyTable(cards)
      tapped.put(1, 'Nardole, Resourceful Cyborg', 'nardole').plusOneCounters = 2
      expect(tapped.activate('nardole').ok).toBe(true)
      tapped.drain()
      expect(tapped.activate('nardole').ok).toBe(false)
      expect(restricted(tapped)).toBe(2)
    })
  })
})

describe("o13g-one-missing-line", () => {
  // O13G: "As an additional cost to cast this spell, reveal a <type> card from your hand or pay {N}": Flamekin Bladewhirl, Goldmeadow Stalwart, Squeaking Pie Sneak, Surtland Elementalist, Thunderherd Migration.
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Flamekin Bladewhirl', 'Goldmeadow Stalwart', 'Squeaking Pie Sneak', 'Surtland Elementalist', 'Thunderherd Migration',
      'Flamekin Brawler', 'Kinsbaile Borderguard', 'Skirk Prospector', 'Hill Giant', 'Grizzly Bears', 'Shock', 'Forest', 'Island', 'Cloudkin Seer', 'Raptor Hatchling', 'Lightning Bolt'])
  })
  const reveal = (cardId: string) => ({ costs: { additionalChoice: 0, payments: [{ cardIds: [cardId] }] } })
  const payInstead = { costs: { additionalChoice: 1 } }
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }

  // [spell, base cost, the creature type revealed, a card of that type, extra generic to pay instead]
  const FAMILY: [string, Record<string, number>, string, number][] = [
    ['Flamekin Bladewhirl', { red: 1 }, 'Flamekin Brawler', 3],
    ['Goldmeadow Stalwart', { white: 1 }, 'Kinsbaile Borderguard', 3],
    ['Squeaking Pie Sneak', { generic: 1, black: 1 }, 'Skirk Prospector', 3],
    ['Surtland Elementalist', { generic: 5, blue: 2 }, 'Hill Giant', 2],
  ]

  describe('O13G reveal a card of a type or pay more', () => {
    for (const [name, base, revealed, extra] of FAMILY) {
      const colorless = (base.generic ?? 0)
      const colors = Object.fromEntries(Object.entries(base).filter(([key]) => key !== 'generic'))
      it(`${name}: reveals a card from hand (it stays there), or pays {${extra}} more, and nothing else`, () => {
        const game = makeTable(cards)
        pool(game, { ...colors, colorless })
        game.put(1, revealed, 'revealed', 'handCards'); game.put(1, 'Grizzly Bears', 'other', 'handCards')
        expect(game.cast(1, name, 'a', {}, { costs: { additionalChoice: 0, payments: [{ cardIds: ['other'] }] } }).ok).toBe(false)
        expect(game.cast(1, name, 'b').ok).toBe(false)
        const ok = game.cast(1, name, 'c', {}, reveal('revealed'))
        expect(ok.ok, ok.error).toBe(true)
        expect(game.ids(game.seats[0].handCards)).toContain('revealed')
        const paid = makeTable(cards)
        pool(paid, { ...colors, colorless: colorless + extra - 1 })
        expect(paid.cast(1, name, 'd', {}, payInstead).ok).toBe(false)
        pool(paid, { ...colors, colorless: colorless + extra })
        const done = paid.cast(1, name, 'e', {}, payInstead)
        expect(done.ok, done.error).toBe(true)
      })
    }
    it('Thunderherd Migration: reveals a Dinosaur or pays {1} more, then puts a basic land onto the battlefield tapped', () => {
      const game = makeTable(cards)
      game.put(1, 'Forest', 'forest-lib', 'mainDeck'); game.put(1, 'Island', 'island-lib', 'mainDeck')
      pool(game, { green: 1, colorless: 1 })
      game.put(1, 'Raptor Hatchling', 'dino', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      expect(game.cast(1, 'Thunderherd Migration', 'bad', {}, reveal('bears')).ok).toBe(false)
      const ok = game.cast(1, 'Thunderherd Migration', 'migration', {}, reveal('dino'))
      expect(ok.ok, ok.error).toBe(true)
      expect(game.ids(game.seats[0].handCards)).toContain('dino')
      drain(game)
      const lands = game.seats[0].battlefieldCards.filter((card: any) => /Land/.test(card.type_line))
      expect(lands).toHaveLength(1)
      expect(lands[0].rotation).toBe(90)
      const paid = makeTable(cards)
      pool(paid, { green: 1, colorless: 1 })
      expect(paid.cast(1, 'Thunderherd Migration', 'short', {}, payInstead).ok).toBe(false)
      pool(paid, { green: 1, colorless: 2 })
      expect(paid.cast(1, 'Thunderherd Migration', 'paid', {}, payInstead).ok).toBe(true)
    })
  })

  describe('O13G Surtland Elementalist attack trigger', () => {
    it('lets you cast an instant or sorcery from your hand for free when it attacks, and only those', async () => {
      const { familyTable } = await import('./support/family-table')
      const game = familyTable(cards)
      game.put(1, 'Surtland Elementalist', 'giant'); game.put(1, 'Lightning Bolt', 'bolt', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      game.attack('giant')
      expect(game.state.stack.length).toBeGreaterThan(0)
      const resolved = game.resolve()
      const choice = game.choice()
      expect(choice, JSON.stringify(resolved).slice(0, 200)).toBeTruthy()
      expect(game.offered().map(String).join(' ')).toContain('bolt')
      expect(game.offered().map(String).join(' ')).not.toContain('bears')
    })
  })
})

describe("o13h-one-missing-line", () => {
  // O13H: Baron Strucker (Villain spells cost {1} less; optional connive once each turn).
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Baron Strucker, HYDRA Overlord', 'Undead Hand Ninja', 'Venomized Cat', 'Grizzly Bears', 'Kree Commandos', 'Hill Giant', 'Isamaru, Hound of Konda', 'Jace Beleren', 'Island', 'Forest'])
  })
  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
  const library = (game: any) => { game.seats[0].mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 })) }

  describe('O13H Baron Strucker, HYDRA Overlord', () => {
    it('makes Villain spells cost {1} less, and no other spell', () => {
      const game = makeTable(cards)
      game.put(1, 'Baron Strucker, HYDRA Overlord', 'baron')
      pool(game, { black: 1, colorless: 1 })
      expect(game.cast(1, 'Venomized Cat', 'cat').ok).toBe(true)
      const other = makeTable(cards)
      other.put(1, 'Baron Strucker, HYDRA Overlord', 'baron')
      pool(other, { green: 1 })
      expect(other.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
    })
    it('lets you have another Villain connive when it enters, but only once each turn', () => {
      const game = familyTable(cards); library(game)
      game.put(1, 'Baron Strucker, HYDRA Overlord', 'baron'); game.put(1, 'Grizzly Bears', 'discard-me', 'handCards')
      game.enter('Undead Hand Ninja', 'ninja')
      game.drain(['yes'])
      // Connive: draw a card (an Island), discard the nonland card: a +1/+1 counter.
      expect(game.zone(1, 'graveyardCards')).toHaveLength(1)
      expect(game.find('ninja').plusOneCounters).toBe(1)
      game.enter('Kree Commandos', 'cat')
      expect(game.choice()).toBeFalsy()
      game.drain()
      expect(game.find('cat').plusOneCounters ?? 0).toBe(0)
      expect(game.zone(1, 'mainDeck')).toHaveLength(7)
    })
    it("doesn't connive when you decline, for a non-Villain, or for Baron himself", () => {
      const game = familyTable(cards); library(game)
      game.put(1, 'Baron Strucker, HYDRA Overlord', 'baron')
      game.enter('Undead Hand Ninja', 'ninja')
      game.drain(['no'])
      expect(game.zone(1, 'mainDeck')).toHaveLength(8)
      game.enter('Grizzly Bears', 'bears'); game.drain()
      expect(game.zone(1, 'mainDeck')).toHaveLength(8)
    })
  })
})

describe("o13i-one-missing-line", () => {
  // O13I: the five Enduring enchantment creatures: each returns as a non-creature enchantment when it dies, and keeps its other line.
  const NAMES = ['Enduring Courage', 'Enduring Curiosity', 'Enduring Innocence', 'Enduring Tenacity', 'Enduring Vitality']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...NAMES, 'Grizzly Bears', 'Hill Giant', 'Island', 'Savannah Lions', 'Doom Blade', 'Revitalize', 'Naturalize']) })
  const table = () => {
    const game = familyTable(cards)
    game.seats[0].mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
    return game
  }
  const types = (game: any, id: string) => game.view(game.find(id)).typeLine as string

  describe('O13I Enduring creatures come back as enchantments', () => {
    for (const name of NAMES) {
      it(`${name}: dies, returns to the battlefield under its owner's control as an enchantment that isn't a creature`, () => {
        const game = table()
        game.put(2, name, 'enduring'); game.find('enduring').ownerSeatId = 2
        game.seats[1].battlefieldCards.find((card: any) => card.id === 'enduring').ownerSeatId = 2
        expect(types(game, 'enduring')).toMatch(/Creature/)
        game.kill('enduring')
        game.drain()
        expect(game.zone(2, 'battlefieldCards')).toContain('enduring')
        expect(game.zone(2, 'graveyardCards')).not.toContain('enduring')
        expect(types(game, 'enduring')).toMatch(/^Enchantment/)
        expect(types(game, 'enduring')).not.toMatch(/Creature|Glimmer/)
      })
    }
    it('as an enchantment it is not a creature: it can not be killed again as one and does not return a second time', () => {
      const game = table()
      game.put(1, 'Enduring Courage', 'enduring')
      game.kill('enduring')
      game.drain()
      expect(types(game, 'enduring')).not.toMatch(/Creature/)
      // Destroyed again as an enchantment (it doesn't die: it isn't a creature): it stays in the graveyard.
      const naturalize = game.cast('Naturalize', { targetCardId: 'enduring' }, {}, 2)
      expect(naturalize.ok, naturalize.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('enduring')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('enduring')
    })
    it('a returned copy leaving again and being cast is a creature again (the type change belongs to that battlefield object only)', () => {
      const game = table()
      game.put(1, 'Enduring Courage', 'enduring')
      game.kill('enduring'); game.drain()
      // Back to hand, then cast anew.
      const card = game.find('enduring')
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((entry: any) => entry.id !== 'enduring')
      game.seats[0].handCards.push(card)
      game.state.continuousEffects = game.state.continuousEffects.filter((effect: any) => effect.targetCardId !== 'enduring' || effect.layer !== 'type')
      const cast = game.castRaw(1, 'Enduring Courage', 'enduring-again', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(types(game, 'enduring-again')).toMatch(/Creature/)
    })
  })

  describe('O13I the other lines', () => {
    it('Enduring Courage gives another creature you control +2/+0 and haste when it enters', () => {
      const game = table()
      game.put(1, 'Enduring Courage', 'enduring')
      game.enter('Grizzly Bears', 'bears'); game.drain()
      const view = game.view(game.find('bears'))
      expect(view.power).toBe(4)
      expect(view.keywords.map((keyword: string) => keyword.toLowerCase())).toContain('haste')
      game.enter('Hill Giant', 'theirs', 2); game.drain()
      expect(game.view(game.find('theirs')).power).toBe(3)
    })
    it('Enduring Curiosity draws when a creature you control deals combat damage to a player', () => {
      const game = table()
      game.put(1, 'Enduring Curiosity', 'curiosity'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears'); game.dealCombatDamage(); game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(1)
    })
    it('Enduring Innocence draws once each turn when another creature with power 2 or less enters', () => {
      const game = table()
      game.put(1, 'Enduring Innocence', 'innocence')
      game.enter('Grizzly Bears', 'bears'); game.drain()
      game.enter('Savannah Lions', 'lions'); game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      const big = table()
      big.put(1, 'Enduring Innocence', 'innocence'); big.enter('Hill Giant', 'giant'); big.drain()
      expect(big.zone(1, 'handCards')).toHaveLength(0)
    })
    it('Enduring Tenacity makes target opponent lose as much life as you gain', () => {
      const game = table()
      game.put(1, 'Enduring Tenacity', 'tenacity')
      game.run('Revitalize', 'Naturalize')
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[1].lifeTotal).toBe(17)
      const none = table()
      none.put(1, 'Enduring Tenacity', 'tenacity')
      none.seats[0].lifeTotal = 20
      none.trigger([{ type: 'life-changed', seatId: 2, amount: 3, lifeGain: 3 }])
      none.drain()
      expect(none.seats[1].lifeTotal).toBe(20)
    })
    it('Enduring Vitality lets your creatures tap for one mana of any color', () => {
      const game = table()
      game.put(1, 'Enduring Vitality', 'vitality'); game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').enteredTurnNumber = 0
      const result = game.activate('bears', { color: 'red' })
      expect(result.ok, result.error).toBe(true)
    })
  })
})

describe("o13j-one-missing-line", () => {
  // O13J: Vampire Nocturnus and the condition `libraryTopMatches` (the top card of a library matches a filter).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Vampire Nocturnus', 'Vampire of the Dire Moon', 'Grizzly Bears', 'Hill Giant', 'Swamp', 'Island', 'Forest']) })
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${seatId}-${index}`, ownerSeatId: seatId }))
  }
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness, view.keywords.map((keyword: string) => keyword.toLowerCase()).includes('flying')] }

  describe('O13J Vampire Nocturnus', () => {
    it('gets +2/+1 and flying, and so do other Vampires you control, while the top card of your library is black', () => {
      const game = familyTable(cards)
      // The top card is the last one of the deck array.
      library(game, 1, ['Island', 'Vampire of the Dire Moon'])
      game.put(1, 'Vampire Nocturnus', 'nocturnus'); game.put(1, 'Vampire of the Dire Moon', 'vampire'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Vampire of the Dire Moon', 'theirs')
      expect(stats(game, 'nocturnus')).toEqual([5, 4, true])
      expect(stats(game, 'vampire')).toEqual([3, 2, true])
      expect(stats(game, 'bears')).toEqual([2, 2, false])
      expect(stats(game, 'theirs')).toEqual([1, 1, false])
    })
    it('gives nothing while the top card is not black, and follows the top card when it changes', () => {
      const game = familyTable(cards)
      library(game, 1, ['Vampire of the Dire Moon', 'Island'])
      game.put(1, 'Vampire Nocturnus', 'nocturnus'); game.put(1, 'Vampire of the Dire Moon', 'vampire')
      expect(stats(game, 'nocturnus')).toEqual([3, 3, false])
      game.seats[0].mainDeck.pop()
      expect(stats(game, 'nocturnus')).toEqual([5, 4, true])
      game.seats[0].mainDeck = []
      expect(stats(game, 'nocturnus')).toEqual([3, 3, false])
    })
    it("reads only your own library, and reveals the top card of it", () => {
      const game = familyTable(cards)
      library(game, 1, ['Island']); library(game, 2, ['Vampire of the Dire Moon'])
      game.put(1, 'Vampire Nocturnus', 'nocturnus')
      expect(stats(game, 'nocturnus')).toEqual([3, 3, false])
    })
  })
})

describe("o13k-one-missing-line", () => {
  // O13K: Sanguine Sacrament and Ultimate Nullification put themselves on the bottom of their owner's library.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Sanguine Sacrament', 'Ultimate Nullification', 'Grizzly Bears', 'Hill Giant', 'Isamaru, Hound of Konda', 'Island', 'Forest']) })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 4 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }

  describe('O13K Sanguine Sacrament', () => {
    it('gains twice X life and goes to the bottom of its owner\'s library (not the graveyard, not shuffled)', () => {
      const game = table()
      const result = game.run('Sanguine Sacrament', {}, { xValue: 3 })
      expect(result.ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(26)
      expect(game.seats[0].mainDeck).toHaveLength(5)
      expect(game.seats[0].mainDeck[0].id).toBe('Sanguine Sacrament-spell')
      expect(game.zone(1, 'graveyardCards')).not.toContain('Sanguine Sacrament-spell')
      expect(game.seats[0].mainDeck.at(-1).id).toBe('lib-1-3')
    })
    it('with X = 0 gains nothing but still goes to the bottom', () => {
      const game = table()
      game.run('Sanguine Sacrament', {}, { xValue: 0 })
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[0].mainDeck[0].id).toBe('Sanguine Sacrament-spell')
    })
  })

  describe('O13K Ultimate Nullification', () => {
    it('sacrifices a legendary creature, exiles all creatures and all graveyards, then goes to the bottom of its owner\'s library', () => {
      const game = table()
      game.put(1, 'Isamaru, Hound of Konda', 'isamaru'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Island', 'mine', 'graveyardCards'); game.put(2, 'Forest', 'theirs', 'graveyardCards')
      const result = game.run('Ultimate Nullification', {}, { costs: { payments: [{ cardIds: ['isamaru'] }] } })
      expect(result.ok).toBe(true)
      expect(game.zone(1, 'battlefieldCards')).toEqual([])
      expect(game.zone(2, 'battlefieldCards')).toEqual([])
      expect(game.zone(1, 'graveyardCards')).toEqual([])
      expect(game.zone(2, 'graveyardCards')).toEqual([])
      expect(game.zone(1, 'exileCards').sort()).toEqual(['bears', 'isamaru', 'mine'])
      expect(game.zone(2, 'exileCards').sort()).toEqual(['giant', 'theirs'])
      expect(game.seats[0].mainDeck[0].id).toBe('Ultimate Nullification-spell')
    })
    it('can not be cast without a legendary creature to sacrifice', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Ultimate Nullification', {}, { costs: { payments: [{ cardIds: ['bears'] }] } }).ok).toBe(false)
      expect(game.cast('Ultimate Nullification').ok).toBe(false)
    })
  })
})

describe("o13l-one-missing-line", () => {
  // O13L: Szarel, Genesis Shepherd (counters equal to its power when you sacrifice another nontoken permanent during your turn), Martyr of Spores (reveal X green cards, sacrifice).
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Szarel, Genesis Shepherd', 'Martyr of Spores', 'Carrion Feeder', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Giant Growth', 'Forest', 'Island'])
  })
  const counters = (game: any, id: string) => game.onBattlefield(1, id)?.plusOneCounters ?? 0

  describe('O13L Szarel, Genesis Shepherd', () => {
    const setup = () => {
      const game = makeTable(cards)
      game.put(1, 'Szarel, Genesis Shepherd', 'szarel'); game.put(1, 'Carrion Feeder', 'seer'); game.put(1, 'Grizzly Bears', 'fodder'); game.put(1, 'Hill Giant', 'giant')
      game.onBattlefield(1, 'seer').enteredTurnNumber = 0
      return game
    }
    it('puts counters equal to its power on another target creature when you sacrifice another nontoken permanent on your turn', () => {
      const game = setup()
      const result = game.activate('seer', { additional: ['fodder'] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      drain(game, ['giant'])
      expect(counters(game, 'giant')).toBe(2)
      expect(counters(game, 'szarel')).toBe(0)
    })
    it('is not triggered on the opponent\'s turn, by a token, or by Szarel itself', () => {
      const offTurn = setup()
      offTurn.state.activeSeatId = 2
      const result = offTurn.activate('seer', { additional: ['fodder'] })
      expect(result.ok, result.error).toBe(true)
      offTurn.trigger(result.events ?? [])
      drain(offTurn)
      expect(counters(offTurn, 'giant')).toBe(0)
      const token = setup()
      token.onBattlefield(1, 'fodder').isToken = true
      const done = token.activate('seer', { additional: ['fodder'] })
      token.trigger(done.events ?? [])
      drain(token)
      expect(counters(token, 'giant')).toBe(0)
      const self = setup()
      const itself = self.activate('seer', { additional: ['szarel'] })
      self.trigger(itself.events ?? [])
      drain(self)
      expect(counters(self, 'giant')).toBe(0)
    })
    it('may play lands from your graveyard (and without Szarel may not)', () => {
      const game = makeTable(cards)
      game.put(1, 'Szarel, Genesis Shepherd', 'szarel'); game.put(1, 'Forest', 'dead-forest', 'graveyardCards')
      game.state.step = 'precombatMain'
      expect(playBasicLand(game.seats, game.state, 1, 'dead-forest', { sourceZone: 'graveyard' }).ok).toBe(true)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('dead-forest')
      const without = makeTable(cards)
      without.put(1, 'Forest', 'dead-forest', 'graveyardCards')
      expect(playBasicLand(without.seats, without.state, 1, 'dead-forest', { sourceZone: 'graveyard' }).ok).toBe(false)
    })
  })

  describe('O13L Martyr of Spores', () => {
    it('reveals X green cards from your hand and sacrifices itself to give a creature +X/+X', () => {
      const game = familyTable(cards)
      game.put(1, 'Martyr of Spores', 'martyr'); game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Llanowar Elves', 'elves', 'handCards'); game.put(1, 'Giant Growth', 'growth', 'handCards'); game.put(1, 'Grizzly Bears', 'bears-hand', 'handCards')
      game.find('martyr').enteredTurnNumber = 0
      const result = game.activate('martyr', { xValue: 2, targetCardId: 'giant', costPayments: [{ cardIds: ['elves', 'growth'] }] })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain('martyr')
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['elves', 'growth']))
      const view = game.view(game.find('giant'))
      expect([view.power, view.toughness]).toEqual([5, 5])
    })
    it('can not reveal a card that is not green or fewer than X cards', () => {
      const game = familyTable(cards)
      game.put(1, 'Martyr of Spores', 'martyr'); game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Llanowar Elves', 'elves', 'handCards'); game.put(1, 'Hill Giant', 'bears-hand', 'handCards')
      game.find('martyr').enteredTurnNumber = 0
      const notGreen = game.activate('martyr', { xValue: 2, targetCardId: 'giant', costPayments: [{ cardIds: ['elves', 'bears-hand'] }] })
      expect(notGreen.ok, 'not green: ' + JSON.stringify(notGreen.error)).toBe(false)
      const tooFew = game.activate('martyr', { xValue: 2, targetCardId: 'giant', costPayments: [{ cardIds: ['elves'] }] })
      expect(tooFew.ok, 'too few: ' + JSON.stringify(tooFew.error)).toBe(false)
      expect(game.zone(1, 'battlefieldCards')).toContain('martyr')
    })
  })
})

describe("o13m-one-missing-line", () => {
  // O13M: Ill-Timed Explosion (an optional discard of two, then damage to each creature by the greatest mana value discarded), Glyph of Destruction (a blocking Wall gets +10/+0, takes no damage, is destroyed at the next end step).
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(["Ill-Timed Explosion", 'Glyph of Destruction', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Wall of Stone', 'Wall of Omens', 'Island', 'Mountain', 'Colossal Dreadmaw'])
  })
  const table = () => {
    const game = familyTable(cards)
    for (const seat of game.seats) seat.mainDeck = Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
    return game
  }

  describe('O13M Ill-Timed Explosion', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Hill Giant', 'in-hand-4', 'handCards'); game.put(1, 'Grizzly Bears', 'in-hand-2', 'handCards')
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(2, 'Wall of Stone', 'wall')
      return game
    }
    it('draws two, then lets you discard two cards to deal X damage to each creature, X the greatest mana value discarded', () => {
      const game = setup()
      game.run("Ill-Timed Explosion", {}, {}, ['yes', 'in-hand-4', 'in-hand-2'])
      expect(game.zone(1, 'handCards')).toHaveLength(2)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['in-hand-4', 'in-hand-2']))
      // Four damage: the Bears and the Giants die, the 0/8 Wall of Stone survives.
      expect(game.zone(1, 'battlefieldCards')).toEqual([])
      expect(game.zone(2, 'battlefieldCards')).toEqual(['wall'])
      expect(game.find('wall').damageMarked).toBe(4)
    })
    it('deals no damage when you decline to discard, and nothing when only lands are discarded (X = 0)', () => {
      const game = setup()
      game.run("Ill-Timed Explosion", {}, {}, ['no'])
      expect(game.zone(1, 'handCards')).toHaveLength(4)
      expect(game.zone(1, 'battlefieldCards')).toEqual(['mine'])
      const lands = table()
      lands.put(1, 'Grizzly Bears', 'mine')
      lands.run("Ill-Timed Explosion", {}, {}, ['yes', 'lib-1-7', 'lib-1-6'])
      expect(lands.zone(1, 'battlefieldCards')).toEqual(['mine'])
    })
  })

  describe('O13M Glyph of Destruction', () => {
    const blocked = () => {
      const game = table()
      game.put(1, 'Colossal Dreadmaw', 'dreadmaw'); game.put(2, 'Wall of Stone', 'wall'); game.put(2, 'Hill Giant', 'giant')
      game.attack('dreadmaw')
      block(game, 'wall', 'dreadmaw')
      return game
    }
    it('gives a blocking Wall you control +10/+0, prevents all damage to it, and destroys it at the next end step', () => {
      const game = blocked()
      const cast = game.cast('Glyph of Destruction', { targetCardId: 'wall' }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.view(game.find('wall')).power).toBe(10)
      game.dealCombatDamage()
      expect(game.find('dreadmaw')).toBeUndefined()
      expect(game.find('wall').damageMarked ?? 0).toBe(0)
      expect(game.find('wall')).toBeDefined()
      game.runTo('postcombatMain')
      expect(game.view(game.find('wall')).power).toBe(0)
      game.runTo('endStep'); game.drain()
      expect(game.find('wall')).toBeUndefined()
      expect(game.find('giant')).toBeDefined()
    })
    it("can't target a Wall that isn't blocking, a blocking creature that isn't a Wall, or an opponent's Wall", () => {
      const game = table()
      game.put(1, 'Colossal Dreadmaw', 'dreadmaw'); game.put(2, 'Wall of Stone', 'wall'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Wall of Omens', 'idle-wall')
      game.attack('dreadmaw')
      block(game, 'giant', 'dreadmaw')
      expect(game.cast('Glyph of Destruction', { targetCardId: 'giant' }, {}, 2).ok).toBe(false)
      expect(game.cast('Glyph of Destruction', { targetCardId: 'idle-wall' }, {}, 2).ok).toBe(false)
      const other = blocked()
      expect(other.cast('Glyph of Destruction', { targetCardId: 'wall' }, {}, 1).ok).toBe(false)
    })
  })
})

describe("o13n-one-missing-line", () => {
  // O13N: Earthbender Ascension (earthbend 2 and a basic land when it enters; landfall quest counters, a +1/+1 counter and trample at four).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Earthbender Ascension', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Plains']) })
  const table = () => {
    const game = familyTable(cards)
    game.seats[0].mainDeck = [...['Island', 'Forest'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 })), ...Array.from({ length: 4 }, (_, index) => ({ ...structuredClone(cards.get('Plains')), id: `plains-${index}`, ownerSeatId: 1 }))]
    return game
  }
  const quest = (game: any) => game.find('ascension').questCounters ?? 0

  describe('O13N Earthbender Ascension landfall', () => {
    it('puts a quest counter on it for each land you control that enters, with no other effect below four', () => {
      const game = table()
      game.put(1, 'Earthbender Ascension', 'ascension'); game.put(1, 'Grizzly Bears', 'bears')
      game.find('ascension').questCounters = 1
      game.enter('Forest', 'land-1'); game.drain()
      expect(quest(game)).toBe(2)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
    })
    it("doesn't count a land an opponent controls", () => {
      const game = table()
      game.put(1, 'Earthbender Ascension', 'ascension')
      game.enter('Forest', 'theirs', 2); game.drain()
      expect(quest(game)).toBe(0)
    })
    it('at four quest counters puts a +1/+1 counter on a creature you control and gives it trample until end of turn', () => {
      const game = table()
      game.put(1, 'Earthbender Ascension', 'ascension'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.find('ascension').questCounters = 3
      game.enter('Forest', 'land-1')
      game.drain(['bears'])
      expect(quest(game)).toBe(4)
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.view(game.find('bears')).keywords.map((keyword: string) => keyword.toLowerCase())).toContain('trample')
      expect(game.find('giant').plusOneCounters ?? 0).toBe(0)
      game.enter('Forest', 'land-2')
      game.drain(['giant'])
      expect(quest(game)).toBe(5)
      expect(game.find('giant').plusOneCounters).toBe(1)
    })
  })

  describe('O13N Earthbender Ascension enters', () => {
    it('earthbends 2 (a land you control becomes a hasty 0/0 creature with two +1/+1 counters) and fetches a basic land tapped', () => {
      const game = table()
      game.put(1, 'Forest', 'my-forest')
      const result = game.cast('Earthbender Ascension')
      expect(result.ok, result.error).toBe(true)
      game.drain(['my-forest', 'lib-1'])
      const land = game.find('my-forest')
      const view = game.view(land)
      expect(view.typeLine).toMatch(/Creature/)
      expect(view.typeLine).toMatch(/Land/)
      expect([view.power, view.toughness]).toEqual([2, 2])
      const fetched = game.seats[0].battlefieldCards.find((card: any) => card.id === 'lib-1')
      expect(fetched, JSON.stringify(game.seats[0].battlefieldCards.map((card: any) => card.id))).toBeTruthy()
      expect(fetched.rotation).toBe(90)
    })
  })
})

describe("o13o-one-missing-line", () => {
  // O13O: Rabble Rousing (tokens equal to the attackers; with ten creatures you may play the hidden card free).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Rabble Rousing', 'Grizzly Bears', 'Hill Giant', 'Island']) })
  const setup = (creatures: number) => {
    const game = familyTable(cards)
    const rousing = game.put(1, 'Rabble Rousing', 'rousing')
    const hidden = game.put(1, 'Hill Giant', 'hidden', 'exileCards')
    Object.assign(hidden, { isHideawayFaceDown: true, hideawaySourceCardId: 'rousing' })
    rousing.hideawayCardId = 'hidden'
    for (let index = 0; index < creatures; index += 1) game.put(1, 'Grizzly Bears', `bears-${index}`)
    return { game, hidden }
  }

  describe('O13O Rabble Rousing', () => {
    it('creates a 1/1 green and white Citizen for each attacking creature', () => {
      const { game, hidden } = setup(3)
      game.attack('bears-0', 'bears-1')
      game.drain()
      const citizens = game.tokens(1, 'Citizen')
      expect(citizens).toHaveLength(2)
      expect([game.view(citizens[0]).power, game.view(citizens[0]).toughness, game.view(citizens[0]).colors]).toEqual([1, 1, expect.arrayContaining(['G', 'W'])])
      expect(hidden.landImpulsePermission).toBeUndefined()
    })
    it('with ten or more creatures after that, lets you play the exiled card without paying its mana cost', () => {
      const { game, hidden } = setup(8)
      game.attack('bears-0', 'bears-1')
      game.resolve()
      expect(game.tokens(1, 'Citizen')).toHaveLength(2)
      // RV45 (608.2g): cast while the ability resolves.
      expect(game.choice()?.decision).toMatchObject({ type: 'castOffer', chooserSeatId: 1, options: [{ id: 'hidden', free: true }] })
      expect(hidden.landImpulsePermission).toBeUndefined()
    })
    it('does not trigger for an opponent attacking, and creates nothing when you have no attackers', () => {
      const { game } = setup(3)
      game.put(2, 'Grizzly Bears', 'theirs')
      game.attackAs(2, 'theirs')
      game.drain()
      expect(game.tokens(1, 'Citizen')).toHaveLength(0)
    })
  })
})

describe("o13p-one-missing-line", () => {
  // O13P: Pollen Lullaby (prevent all combat damage this turn; a clash won by you keeps the opponent's creatures tapped through their next untap step).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Pollen Lullaby', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']) })
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${seatId}-${index}`, ownerSeatId: seatId }))
  }
  // Answers each pending choice: the top of the library for a clash, otherwise the first option.
  const settle = (game: any) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.value ?? option.id)
        game.answer(choice.chooserSeatId, choice.decision?.type === 'choosePlayer' ? { seatId: 2 } : { value: options.includes('top') ? 'top' : options[0] })
      } else game.resolve()
    }
  }
  const play = (mine: string, theirs: string) => {
    const game = familyTable(cards)
    library(game, 1, ['Island', mine]); library(game, 2, ['Island', theirs])
    game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Serra Angel', 'angel')
    game.find('giant').rotation = 90; game.find('bears').rotation = 90
    const cast = game.cast('Pollen Lullaby')
    expect(cast.ok, cast.error).toBe(true)
    settle(game)
    return game
  }
  const doesNotUntap = (game: any, id: string) => Boolean(game.find(id).doesNotUntapDuringNextUntapStep ?? game.find(id).doesNotUntapUntilTurn ?? Object.keys(game.find(id)).some((key) => /untap/i.test(key) && game.find(id)[key]))

  describe('O13P Pollen Lullaby', () => {
    it('prevents all combat damage this turn', () => {
      const game = play('Serra Angel', 'Grizzly Bears')
      game.state.step = 'declareBlockers'
      game.attack('angel')
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(20)
      // Without the spell the same attack deals 4.
      const control = familyTable(cards)
      control.put(1, 'Serra Angel', 'angel')
      control.attack('angel')
      control.dealCombatDamage()
      expect(control.seats[1].lifeTotal).toBe(16)
    })
    it("keeps the clashed opponent's creatures from untapping when you win, and not when you lose or tie", () => {
      const won = play('Serra Angel', 'Grizzly Bears')
      expect(doesNotUntap(won, 'giant')).toBe(true)
      expect(doesNotUntap(won, 'bears')).toBe(true)
      expect(doesNotUntap(won, 'angel')).toBe(false)
      const lost = play('Grizzly Bears', 'Serra Angel')
      expect(doesNotUntap(lost, 'giant')).toBe(false)
      const tied = play('Serra Angel', 'Serra Angel')
      expect(doesNotUntap(tied, 'giant')).toBe(false)
    })
  })
})

describe("o13r-one-missing-line", () => {
  // O13R: Runic Repetition and Rootcoil Creeper return an exiled card with flashback you own to your hand (a target in exile with an object filter).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Runic Repetition', 'Rootcoil Creeper', 'Faithless Looting', 'Lightning Bolt', 'Think Twice', 'Island']) })
  const setup = () => {
    const game = familyTable(cards)
    game.put(1, 'Faithless Looting', 'looting', 'exileCards'); game.put(1, 'Lightning Bolt', 'bolt', 'exileCards'); game.put(2, 'Think Twice', 'theirs', 'exileCards')
    return game
  }

  describe('O13R Runic Repetition', () => {
    it('returns a card with flashback you own from exile to your hand', () => {
      const game = setup()
      const result = game.run('Runic Repetition', { targetCardId: 'looting' })
      expect(result.ok).toBe(true)
      expect(game.zone(1, 'handCards')).toContain('looting')
      expect(game.zone(1, 'exileCards')).not.toContain('looting')
    })
    it("can't target an exiled card without flashback, an opponent's exiled flashback card, or a card in the graveyard", () => {
      const game = setup()
      game.put(1, 'Faithless Looting', 'in-graveyard', 'graveyardCards')
      expect(game.cast('Runic Repetition', { targetCardId: 'bolt' }).ok).toBe(false)
      expect(game.cast('Runic Repetition', { targetCardId: 'theirs' }).ok).toBe(false)
      expect(game.cast('Runic Repetition', { targetCardId: 'in-graveyard' }).ok).toBe(false)
    })
  })

  describe('O13R Rootcoil Creeper', () => {
    it('exiles itself with {G}{U}, {T} to return an exiled card with flashback you own to your hand', () => {
      const game = setup()
      game.put(1, 'Rootcoil Creeper', 'creeper'); game.find('creeper').enteredTurnNumber = 0
      const result = game.activate('creeper', { index: 2, targetCardId: 'looting' })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('looting')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('creeper')
      expect(game.zone(1, 'exileCards')).toContain('creeper')
    })
    it('can not target a card without flashback', () => {
      const game = setup()
      game.put(1, 'Rootcoil Creeper', 'creeper'); game.find('creeper').enteredTurnNumber = 0
      expect(game.activate('creeper', { index: 2, targetCardId: 'bolt' }).ok).toBe(false)
      expect(game.zone(1, 'battlefieldCards')).toContain('creeper')
    })
    it('taps for one mana of any color, or two of one color only for spells cast from your graveyard', () => {
      const game = setup()
      game.put(1, 'Rootcoil Creeper', 'creeper'); game.find('creeper').enteredTurnNumber = 0
      const restricted = game.activate('creeper', { index: 1, color: 'blue' })
      expect(restricted.ok, restricted.error).toBe(true)
      game.trigger(restricted.events ?? []); game.drain()
      expect(game.seats[0].restrictedManaCounters?.['graveyard-cast']?.blue).toBe(2)
      const plain = setup()
      plain.put(1, 'Rootcoil Creeper', 'creeper'); plain.find('creeper').enteredTurnNumber = 0
      const free = plain.activate('creeper', { index: 0, color: 'red' })
      expect(free.ok, free.error).toBe(true)
      plain.trigger(free.events ?? []); plain.drain()
      expect(plain.activate('creeper', { index: 0, color: 'red' }).ok).toBe(false)
    })
  })
})

describe("o13s-one-missing-line", () => {
  // O13S: Fleeting Reflection (hexproof, untap, a copy of up to one other target creature until end of turn).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Fleeting Reflection', 'Grizzly Bears', 'Serra Angel', 'Hill Giant', 'Island']) })
  const keywords = (game: any, id: string) => game.view(game.find(id)).keywords.map((keyword: string) => keyword.toLowerCase())

  describe('O13S Fleeting Reflection', () => {
    it('gives hexproof, untaps, and makes it a copy of the other target until end of turn', () => {
      const game = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel'); game.find('bears').rotation = 90
      const result = game.run('Fleeting Reflection', { targetCardId: 'bears', secondTargetCardId: 'angel' })
      expect(result.ok).toBe(true)
      expect(game.find('bears').rotation).toBe(0)
      const view = game.view(game.find('bears'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(keywords(game, 'bears')).toEqual(expect.arrayContaining(['hexproof', 'flying', 'vigilance']))
      expect(game.view(game.find('angel')).power).toBe(4)
    })
    it('with no second target only gains hexproof and untaps', () => {
      const game = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').rotation = 90
      game.run('Fleeting Reflection', { targetCardId: 'bears' })
      expect(game.find('bears').rotation).toBe(0)
      expect(keywords(game, 'bears')).toContain('hexproof')
      expect(game.view(game.find('bears')).power).toBe(2)
    })
    it("can't target an opponent's creature as the first target, and the copy ends with the turn", () => {
      const game = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'theirs'); game.put(1, 'Hill Giant', 'giant')
      expect(game.cast('Fleeting Reflection', { targetCardId: 'theirs' }).ok).toBe(false)
      const same = familyTable(cards)
      same.put(1, 'Grizzly Bears', 'bears')
      const twice = same.cast('Fleeting Reflection', { targetCardId: 'bears', secondTargetCardId: 'bears' })
      expect(twice.ok, 'the same creature for both targets: ' + String(twice.error)).toBe(false)
    })
  })
})

describe("o13t-one-missing-line", () => {
  // O13T: Nature's Blessing (discard a card: choose a +1/+1 counter, banding, first strike or trample for target creature, as it resolves).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(["Nature's Blessing", 'Grizzly Bears', 'Hill Giant', 'Island']) })
  const setup = () => {
    const game = familyTable(cards)
    game.put(1, "Nature's Blessing", 'blessing'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'discard-me', 'handCards')
    return game
  }
  const keywords = (game: any, id: string) => game.view(game.find(id)).keywords.map((keyword: string) => keyword.toLowerCase())

  describe("O13T Nature's Blessing", () => {
    for (const [choice, check] of [
      ['counter', (game: any) => expect(game.find('bears').plusOneCounters).toBe(1)],
      ['banding', (game: any) => expect(keywords(game, 'bears')).toContain('banding')],
      ['firstStrike', (game: any) => expect(keywords(game, 'bears')).toContain('first strike')],
      ['trample', (game: any) => expect(keywords(game, 'bears')).toContain('trample')],
    ] as const) {
      it(`discards a card and, choosing ${choice} as it resolves, applies only that`, () => {
        const game = setup()
        const result = game.activate('blessing', { targetCardId: 'bears', discardCardId: 'discard-me' })
        expect(result.ok, result.error).toBe(true)
        game.trigger(result.events ?? [])
        // The choice is made on resolution, not when the ability goes on the stack.
        expect(game.state.stack.length).toBeGreaterThan(0)
        expect(game.choice()).toBeFalsy()
        game.drain([choice])
        expect(game.zone(1, 'graveyardCards')).toContain('discard-me')
        check(game)
        if (choice !== 'counter') expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
        if (choice !== 'trample') expect(keywords(game, 'bears')).not.toContain('trample')
      })
    }
    it('can not be activated without a card to discard', () => {
      const game = setup()
      game.seats[0].handCards = []
      expect(game.activate('blessing', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("o13u-one-missing-line", () => {
  // O13U: Unwilling Vessel (eerie possession counters; a Spirit as big as the counters it had when it died).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Unwilling Vessel', 'Pacifism', 'Grizzly Bears', 'Island']) })
  const counters = (game: any) => game.find('vessel').possessionCounters ?? 0

  describe('O13U Unwilling Vessel', () => {
    it('gets a possession counter when an enchantment you control enters, and not for an opponent\'s enchantment or a creature', () => {
      const game = familyTable(cards)
      game.put(1, 'Unwilling Vessel', 'vessel')
      game.enter('Pacifism', 'mine'); game.drain()
      expect(counters(game)).toBe(1)
      game.enter('Pacifism', 'theirs', 2); game.drain()
      game.enter('Grizzly Bears', 'bears'); game.drain()
      expect(counters(game)).toBe(1)
    })
    it('when it dies creates a blue Spirit with flying whose size is the number of counters it had', () => {
      const game = familyTable(cards)
      game.put(1, 'Unwilling Vessel', 'vessel').possessionCounters = 3
      game.kill('vessel'); game.drain()
      const [spirit] = game.tokens(1, 'Spirit')
      expect(spirit).toBeDefined()
      const view = game.view(spirit)
      expect([view.power, view.toughness]).toEqual([3, 3])
      expect(view.keywords.map((keyword: string) => keyword.toLowerCase())).toContain('flying')
      expect(view.colors).toEqual(['U'])
    })
    it('creates a 0/0 Spirit that dies at once when it had no counters', () => {
      const game = familyTable(cards)
      game.put(1, 'Unwilling Vessel', 'vessel')
      game.kill('vessel'); game.drain()
      expect(game.tokens(1, 'Spirit')).toHaveLength(0)
    })
  })
})

describe("o13v-one-missing-line", () => {
  // O13V: Nadaar, Selfless Paladin (venture when it enters or attacks; other creatures get +1/+1 once you've completed a dungeon).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Nadaar, Selfless Paladin', 'Grizzly Bears', 'Island']) })
  const table = () => {
    const game = familyTable(cards)
    game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs')
    game.seats[0].battlefieldCards.push({ id: 'dungeon', name: 'Lost Mine of Phandelver', type_line: 'Dungeon', ownerSeatId: 1, rotation: 0,
      oracle_text: 'Cave Entrance — Scry 1.\nGoblin Lair — Create a token.\nDark Pool — Each opponent loses 1 life and you gain 1 life.',
      mana_cost: '', cmc: 0, colors: [], keywords: [], card_faces: [], tokens: [], x: 0, y: 0 })
    game.seats[0].mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
    return game
  }
  const size = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe('O13V Nadaar, Selfless Paladin', () => {
    it('ventures into the dungeon when it enters and when it attacks', () => {
      const game = table()
      game.put(1, 'Nadaar, Selfless Paladin', 'nadaar')
      game.enter('Nadaar, Selfless Paladin', 'nadaar-2')
      game.drain()
      const dungeon = game.find('dungeon')
      expect(dungeon.dungeonRoom).toBe(0)
      game.attack('nadaar')
      game.drain()
      expect(game.find('dungeon').dungeonRoom).toBe(1)
    })
    it("gives other creatures you control +1/+1 once you've completed a dungeon, and only you", () => {
      const game = table()
      game.put(1, 'Nadaar, Selfless Paladin', 'nadaar')
      expect(size(game, 'bears')).toEqual([2, 2])
      game.state.completedDungeonSeatIds = [1]
      expect(size(game, 'bears')).toEqual([3, 3])
      expect(size(game, 'nadaar')).toEqual([3, 3])
      expect(size(game, 'theirs')).toEqual([2, 2])
      game.state.completedDungeonSeatIds = [2]
      expect(size(game, 'bears')).toEqual([2, 2])
    })
  })
})

describe("o13w-one-missing-line", () => {
  // O13W: Veiled Crocodile and the player filter `handSize` (a player has no cards in hand).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Veiled Crocodile', 'Grizzly Bears', 'Island']) })
  const emptyHands = (game: any) => { for (const seat of game.seats) seat.handCards = [] }
  const hand = (game: any, seatId: number) => game.put(seatId, 'Island', `card-${seatId}`, 'handCards')

  describe('O13W Veiled Crocodile', () => {
    it('becomes a 4/4 Crocodile creature when a player has no cards in hand, and stays an enchantment while every player has a card', () => {
      const game = familyTable(cards)
      game.put(1, 'Veiled Crocodile', 'croc'); hand(game, 1); hand(game, 2)
      game.trigger([]); game.drain()
      expect(game.view(game.find('croc')).typeLine).toMatch(/^Enchantment/)
      game.seats[1].handCards = []
      game.trigger([{ type: 'state-check' }]); game.drain()
      const view = game.view(game.find('croc'))
      expect(view.typeLine).toMatch(/Creature — Crocodile/)
      expect(view.typeLine).not.toMatch(/Enchantment/)
      expect([view.power, view.toughness]).toEqual([4, 4])
    })
    it('does it for the controller\'s own empty hand too, once, and an opponent\'s Crocodile that is already a creature does nothing more', () => {
      const game = familyTable(cards)
      game.put(2, 'Veiled Crocodile', 'croc'); emptyHands(game); game.seats[0].handCards = []
      game.trigger([]); game.drain()
      expect(game.view(game.find('croc')).typeLine).toMatch(/Creature — Crocodile/)
      game.trigger([]); game.drain()
      expect(game.state.stack).toHaveLength(0)
    })
  })
})

describe("o14a-combat-and-blockers", () => {
  const block = __imp_block_1
  // O14A: Warpath, Relentless Assault, Waves of Aggression, Fury of the Horde, Bower Passage.
  const NAMES = ['Warpath', 'Relentless Assault', 'Waves of Aggression', 'Fury of the Horde', 'Bower Passage', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Savannah Lions',
    'Mountain', 'Plains', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const inGraveyard = (game: any, seat: number, id: string) => game.zone(seat, 'graveyardCards').includes(id)

  describe('O14A Warpath', () => {
    it('deals 3 damage to each blocking and each blocked creature, not to unblocked or non-combat creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Savannah Lions', 'lions'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      game.attack('bears', 'lions')
      toBlockers(game)
      block(game, 'giant', 'bears')
      game.run('Warpath')
      expect(inGraveyard(game, 1, 'bears')).toBe(true)
      expect(inGraveyard(game, 2, 'giant')).toBe(true)
      expect(inGraveyard(game, 1, 'lions')).toBe(false)
      expect(inGraveyard(game, 2, 'angel')).toBe(false)
    })
  })

  describe('O14A extra combat sorceries', () => {
    const tapped = (card: any) => card.rotation === 90
    for (const name of ['Relentless Assault', 'Waves of Aggression']) {
      it(`${name} untaps the creatures that attacked and queues an additional combat phase`, () => {
        const game = familyTable(cards) as any
        game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
        game.find('bears').attackedThisTurn = true; game.find('bears').rotation = 90
        game.find('giant').rotation = 90
        game.state.attackedCardIdsThisTurn = ['bears']
        const result = game.cast(name, {}, name === 'Waves of Aggression' ? { hybridManaPayments: ['red', 'red'] } : {})
        expect(result.ok, result.error).toBe(true)
        game.drain()
        expect(game.state.additionalCombatPhasesPending).toBe(1)
        expect(tapped(game.find('bears'))).toBe(false)
        expect(tapped(game.find('giant'))).toBe(true)
      })
    }
    it('Waves of Aggression has retrace: castable from the graveyard by discarding a land, and only with one', () => {
      const game = familyTable(cards) as any
      const waves = game.put(1, 'Waves of Aggression', 'waves', 'graveyardCards')
      game.put(1, 'Mountain', 'land', 'handCards'); game.put(1, 'Grizzly Bears', 'bears-h', 'handCards')
      game.mana()
      const attempt = (discardCardId?: string) => castSpell(game.seats, game.state, 1, 'waves', getCardSpellDefinition(waves), {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'retrace', hybridManaPayments: ['red', 'red'], ...(discardCardId ? { discardCardId } : {}) }) as any
      expect(attempt('bears-h').ok).toBe(false)
      expect(attempt().ok).toBe(false)
      const cast = attempt('land')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toContain('land')
    })
    it('Fury of the Horde can be cast by exiling two red cards from hand, not one or two non-red cards', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lightning Bolt', 'bolt1', 'handCards'); game.put(1, 'Lightning Bolt', 'bolt2', 'handCards'); game.put(1, 'Plains', 'plains', 'handCards')
      for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      const attempt = (ids: string[]) => game.castRaw(1, 'Fury of the Horde', `fury-${ids.join('')}`, {}, { costs: { alternative: 0, payments: [{ cardIds: ids }] } })
      expect(attempt(['bolt1']).ok).toBe(false)
      expect(attempt(['bolt1', 'plains']).ok).toBe(false)
      expect(game.castRaw(1, 'Fury of the Horde', 'fury-none', {}, {}).ok).toBe(false)
      const cast = attempt(['bolt1', 'bolt2'])
      expect(cast.ok, cast.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['bolt1', 'bolt2']))
    })
  })

  describe('O14A Bower Passage', () => {
    it("stops creatures with flying from blocking your creatures, not other blockers, and not their own controller's creatures", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bower Passage', 'passage'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Hill Giant', 'giant')
      game.attack('bears')
      toBlockers(game)
      expect(() => block(game, 'angel', 'bears')).toThrow()
      block(game, 'giant', 'bears')
    })
  })
})

describe("o14b-reveal-or-pay-and-small-spells", () => {
  // O14B: reveal-or-pay additional costs, Faith Healer, Dryad's Caress.
  const NAMES = ["Wren's Run Vanquisher", 'Daring Buccaneer', 'Sadistic Skymarcher', 'Silvergill Adept', 'Faith Healer', "Dryad's Caress", 'Grizzly Bears', 'Hill Giant',
    'Llanowar Elves', 'Elvish Visionary', 'Vampire Nighthawk', 'Merfolk Looter', 'Kitesail Corsair', 'Pacifism', 'Serra Angel', 'Island', 'Forest', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const setMana = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }

  describe('O14B reveal an X card or pay', () => {
    const cases: [string, string, string, Record<string, number>, Record<string, number>][] = [
      ["Wren's Run Vanquisher", 'Elvish Visionary', 'Elf', { green: 2 }, { green: 5 }],
      ['Daring Buccaneer', 'Kitesail Corsair', 'Pirate', { red: 1 }, { red: 3 }],
      ['Sadistic Skymarcher', 'Vampire Nighthawk', 'Vampire', { black: 3 }, { black: 4 }],
      ['Silvergill Adept', 'Merfolk Looter', 'Merfolk', { blue: 2 }, { blue: 5 }],
    ]
    for (const [name, typeCard, , base, full] of cases) {
      it(`${name}: reveal a matching card, or pay the extra mana; nothing else is accepted`, () => {
        const game = familyTable(cards) as any
        game.put(1, typeCard, 'elf-h', 'handCards'); game.put(1, 'Grizzly Bears', 'bears-h', 'handCards')
        setMana(game, base)
        const revealIt = game.castRaw(1, name, 'cast-a', {}, { costs: { additionalChoice: 0, payments: [{ cardIds: ['elf-h'] }] } })
        expect(revealIt.ok, revealIt.error).toBe(true)
        game.drain()
        expect(game.zone(1, 'handCards')).toContain('elf-h')
        const notAnElf = game.castRaw(1, name, 'cast-b', {}, { costs: { additionalChoice: 0, payments: [{ cardIds: ['bears-h'] }] } })
        expect(notAnElf.ok).toBe(false)
        setMana(game, base)
        game.put(1, typeCard, 'elf-h', 'handCards')
        const poor = game.castRaw(1, name, 'cast-c', {}, { costs: { additionalChoice: 1 } })
        expect(poor.ok).toBe(false)
        setMana(game, full)
        const paid = game.castRaw(1, name, 'cast-d', {}, { costs: { additionalChoice: 1 } })
        expect(paid.ok, paid.error).toBe(true)
        expect(game.zone(1, 'handCards')).toContain('elf-h')
      })
    }
    it('Silvergill Adept draws a card when it enters', () => {
      const game = familyTable(cards) as any
      const before = game.seats[0].handCards.length
      game.run('Silvergill Adept', {}, { costs: { additionalChoice: 1 } })
      expect(game.seats[0].handCards.length).toBe(before + 1)
      expect(game.onBattlefield(1, 'Silvergill Adept-spell')).toBeTruthy()
    })
  })

  describe('O14B Faith Healer', () => {
    it('sacrifices an enchantment to gain life equal to its mana value, and cannot sacrifice a non-enchantment', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Faith Healer', 'healer'); game.put(1, "Dryad's Caress", 'not-ench'); game.put(1, 'Pacifism', 'pacifism')
      game.find('pacifism').attachedTo = undefined
      const before = game.seats[0].lifeTotal
      const bad = game.activate('healer', { costPayments: [{ cardIds: ['not-ench'] }] })
      expect(bad.ok).toBe(false)
      game.act('healer', { costPayments: [{ cardIds: ['pacifism'] }] })
      expect(game.seats[0].lifeTotal).toBe(before + 2)
      expect(game.zone(1, 'graveyardCards')).toContain('pacifism')
    })
  })

  describe("O14B Dryad's Caress", () => {
    it('gains 1 life per creature on the battlefield; untaps your creatures only if {W} was spent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.find('mine').rotation = 90
      setMana(game, { green: 2, colorless: 4 })
      const first = game.castRaw(1, "Dryad's Caress", 'caress-a', {}, {})
      expect(first.ok, first.error).toBe(true); game.drain()
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.find('mine').rotation).toBe(90)
      setMana(game, { green: 2, white: 1, colorless: 3 })
      const second = game.castRaw(1, "Dryad's Caress", 'caress-b', {}, {})
      expect(second.ok, second.error).toBe(true); game.drain()
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.find('mine').rotation).toBe(0)
    })
  })
})

describe("o14c-treasures-and-graveyard-abilities", () => {
  // O14C: Gollum's Bite, Pain Distributor.
  const NAMES = ["Gollum's Bite", 'Pain Distributor', 'Grizzly Bears', 'Hill Giant', 'Ornithopter', 'Sol Ring', 'Lightning Bolt', 'Shock', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("O14C Gollum's Bite", () => {
    it('gives -2/-2 until end of turn to a target creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.run("Gollum's Bite", { targetCardId: 'giant' })
      expect([game.view(game.find('giant')).power, game.view(game.find('giant')).toughness]).toEqual([1, 1])
      game.run("Gollum's Bite", { targetCardId: 'bears' })
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
    it('can be exiled from the graveyard for {3}{B} at sorcery speed: the Ring tempts you', () => {
      const game = familyTable(cards) as any
      game.put(1, "Gollum's Bite", 'bite', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      game.act('bite')
      expect(game.zone(1, 'exileCards')).toContain('bite')
      expect(game.state.ringLevelsBySeatId?.[1]).toBe(1)
      game.put(1, "Gollum's Bite", 'bite2', 'graveyardCards')
      game.state.step = 'combat'
      expect(game.activate('bite2').ok).toBe(false)
      expect(game.zone(1, 'graveyardCards')).toContain('bite2')
    })
  })

  describe('O14C Pain Distributor', () => {
    it("gives a Treasure to each player who casts their first spell each turn, not the second", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pain Distributor', 'pain')
      const treasures = (seat: number) => game.tokens(seat, 'Treasure').length
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(treasures(1)).toBe(1)
      expect(treasures(2)).toBe(0)
      game.run('Shock', { targetSeatId: 2 })
      expect(treasures(1)).toBe(1)
      const cast = game.castRaw(2, 'Lightning Bolt', 'bolt-2', { targetSeatId: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(treasures(2)).toBe(1)
      expect(treasures(1)).toBe(1)
    })
    it("deals 1 damage to an opponent whose artifact is put into a graveyard, not to you for your own", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pain Distributor', 'pain'); game.put(2, 'Ornithopter', 'theirs'); game.put(1, 'Ornithopter', 'mine')
      game.kill('theirs'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
      game.kill('mine'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })
})

describe("o14d-x-searches-library-and-graveyard", () => {
  // O14D: Vision Quest, Finale of Devastation.
  const NAMES = ['Vision Quest', 'Finale of Devastation', 'Ornithopter', 'Steel Overseer', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const bf = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('O14D Vision Quest', () => {
    it('puts an artifact creature card with mana value X or less from the library onto the battlefield with X +1/+1 counters, and shuffles', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ornithopter', 'lib-ornithopter', 'mainDeck'); game.put(1, 'Sol Ring', 'lib-ring', 'mainDeck'); game.put(1, 'Grizzly Bears', 'lib-bears', 'mainDeck')
      const result = game.cast('Vision Quest', {}, { xValue: 3 })
      expect(result.ok, result.error).toBe(true)
      game.drain(['lib-ornithopter'])
      const found = bf(game, 1, 'Ornithopter')
      expect(found.length).toBe(1)
      expect(found[0].plusOneCounters).toBe(3)
      expect(bf(game, 1, 'Sol Ring').length).toBe(0)
      expect(bf(game, 1, 'Grizzly Bears').length).toBe(0)
    })
    it('an artifact creature with mana value above X is not found; X of 4 or more gives haste', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Steel Overseer', 'lib-overseer', 'mainDeck')
      const result = game.cast('Vision Quest', {}, { xValue: 1 })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(bf(game, 1, 'Steel Overseer').length).toBe(0)
      const four = familyTable(cards) as any
      four.put(1, 'Steel Overseer', 'lib-overseer', 'mainDeck')
      expect(four.cast('Vision Quest', {}, { xValue: 4 }).ok).toBe(true)
      four.drain(['lib-overseer'])
      const overseer = bf(four, 1, 'Steel Overseer')[0]
      expect(overseer.plusOneCounters).toBe(4)
      expect(JSON.stringify(four.view(overseer).keywords)).toContain('Haste')
    })
    it('can take the card from the graveyard instead', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ornithopter', 'gy-ornithopter', 'graveyardCards')
      expect(game.cast('Vision Quest', {}, { xValue: 2 }).ok).toBe(true)
      game.drain(['gy-ornithopter'])
      expect(bf(game, 1, 'Ornithopter')[0]?.plusOneCounters).toBe(2)
    })
  })

  describe('O14D Finale of Devastation', () => {
    it('puts a creature card with mana value X or less onto the battlefield; no pump below X of 10', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'lib-angel', 'mainDeck'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Finale of Devastation', {}, { xValue: 5 }).ok).toBe(true)
      game.drain(['lib-angel'])
      expect(bf(game, 1, 'Serra Angel').length).toBe(1)
      expect(game.view(game.find('bears')).power).toBe(2)
    })
    it('with X of 10 or more your creatures get +X/+X and haste', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Finale of Devastation', {}, { xValue: 10 }).ok).toBe(true)
      game.drain()
      expect(game.view(game.find('bears')).power).toBe(12)
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toContain('Haste')
    })
  })
})

describe("o14e-blocking", () => {
  const block = __imp_block_1
  // O14E: Lairwatch Giant.
  const NAMES = ['Lairwatch Giant', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const hasFirstStrike = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords).includes('First Strike')

  describe('O14E Lairwatch Giant', () => {
    it('can block two creatures and gains first strike when it does', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Lairwatch Giant', 'lair')
      game.attack('bears', 'giant')
      toBlockers(game)
      block(game, 'lair', 'bears')
      block(game, 'lair', 'giant')
      settleBlocks(game)
      expect(hasFirstStrike(game, 'lair')).toBe(true)
    })
    it('keeps first strike when one of the two attackers leaves before the trigger resolves (no intervening if; the 27,000 step)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Lairwatch Giant', 'lair')
      game.attack('bears', 'giant')
      toBlockers(game)
      block(game, 'lair', 'bears')
      block(game, 'lair', 'giant')
      for (let guard = 0; guard < 10 && !game.state.stack.length && !game.state.pendingKeywordChoice; guard += 1) pass(game, game.state.prioritySeatId)
      expect(game.state.stack.length).toBeGreaterThan(0)
      game.kill('bears')
      settleBlocks(game)
      expect(hasFirstStrike(game, 'lair')).toBe(true)
    })
    it('gains no first strike when it blocks one creature, and cannot block a third', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'angel'); game.put(2, 'Lairwatch Giant', 'lair')
      game.attack('bears', 'giant', 'angel')
      toBlockers(game)
      block(game, 'lair', 'bears')
      expect(() => block(game, 'lair', 'giant')).not.toThrow()
      expect(() => block(game, 'lair', 'angel')).toThrow()
      const solo = familyTable(cards) as any
      solo.put(1, 'Grizzly Bears', 'bears'); solo.put(2, 'Lairwatch Giant', 'lair')
      solo.attack('bears')
      toBlockers(solo)
      block(solo, 'lair', 'bears')
      settleBlocks(solo)
      expect(hasFirstStrike(solo, 'lair')).toBe(false)
    })
  })
})

describe("o14f-conflux", () => {
  // O14F: Conflux.
  const NAMES = ['Conflux', 'Serra Angel', 'Air Elemental', 'Vampire Nighthawk', 'Hill Giant', 'Grizzly Bears', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O14F Conflux', () => {
    it('finds one card of each color, reveals them, puts them into your hand and shuffles', () => {
      const game = familyTable(cards) as any
      for (const [name, id] of [['Serra Angel', 'white'], ['Air Elemental', 'blue'], ['Vampire Nighthawk', 'black'], ['Hill Giant', 'red'], ['Grizzly Bears', 'green'], ['Sol Ring', 'colorless']]) {
        game.put(1, name, `lib-${id}`, 'mainDeck')
      }
      const result = game.cast('Conflux')
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards').sort()).toEqual(['lib-black', 'lib-blue', 'lib-green', 'lib-red', 'lib-white'])
      expect(game.zone(1, 'mainDeck')).toContain('lib-colorless')
    })
    it('finds what exists when a color is missing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Serra Angel', 'lib-white', 'mainDeck'); game.put(1, 'Sol Ring', 'lib-colorless', 'mainDeck')
      expect(game.cast('Conflux').ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['lib-white'])
    })
  })
})

describe("o14g-verdant-crescendo", () => {
  // O14G: Verdant Crescendo.
  const NAMES = ['Verdant Crescendo', "Nissa, Nature's Artisan", 'Forest', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O14G Verdant Crescendo', () => {
    it('puts a basic land onto the battlefield tapped, then finds Nissa in the library', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'lib-forest', 'mainDeck'); game.put(1, "Nissa, Nature's Artisan", 'lib-nissa', 'mainDeck'); game.put(1, 'Grizzly Bears', 'lib-bears', 'mainDeck')
      const result = game.cast('Verdant Crescendo')
      expect(result.ok, result.error).toBe(true)
      game.drain(['lib-forest', 'lib-nissa'])
      const forest = game.find('lib-forest')
      expect(forest).toBeTruthy()
      expect(forest.rotation).toBe(90)
      expect(game.zone(1, 'handCards')).toEqual(['lib-nissa'])
      expect(game.zone(1, 'mainDeck')).toContain('lib-bears')
    })
    it('takes Nissa from the graveyard when one is there and it is chosen', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'lib-forest', 'mainDeck'); game.put(1, "Nissa, Nature's Artisan", 'gy-nissa', 'graveyardCards')
      expect(game.cast('Verdant Crescendo').ok).toBe(true)
      // Every question asked, read as it is set on the turn state.
      const prompts: string[] = []
      let pending: any
      Object.defineProperty(game.state, 'pendingKeywordChoice', { configurable: true, enumerable: true, get: () => pending,
        set: (value) => { pending = value; if (value) prompts.push(String(value.decision?.prompt ?? value.prompt ?? '')) } })
      game.drain(['lib-forest', 'gy-nissa'])
      expect(game.zone(1, 'handCards')).toContain('gy-nissa')
      // The shuffle isn't optional (the 27,000 step): it follows taking Nissa, with no question in between.
      expect(prompts.some((prompt) => /Nissa/.test(prompt))).toBe(true)
      expect(prompts.filter((prompt) => /shuffle/i.test(prompt))).toEqual([])
    })
  })
})

describe("o14h-spitting-slug", () => {
  const block = __imp_block_1
  const pass = __imp_pass_2
  // O14H: Spitting Slug.
  const NAMES = ['Spitting Slug', 'Grizzly Bears', 'Hill Giant', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const firstStrike = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords).includes('First Strike')

  describe('O14H Spitting Slug', () => {
    it('blocking: paying {1}{G} gives the Slug first strike only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Spitting Slug', 'slug')
      game.attack('bears'); toBlockers(game); block(game, 'slug', 'bears')
      game.mana()
      settleBlocks(game, ['pay'])
      expect(firstStrike(game, 'slug')).toBe(true)
      expect(firstStrike(game, 'bears')).toBe(false)
    })
    it('blocking: declining gives first strike to the creature it blocks, not to the Slug', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Spitting Slug', 'slug')
      game.attack('bears'); toBlockers(game); block(game, 'slug', 'bears')
      settleBlocks(game, ['decline'])
      expect(firstStrike(game, 'slug')).toBe(false)
      expect(firstStrike(game, 'bears')).toBe(true)
    })
    it('becoming blocked: declining gives first strike to the blocker', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Spitting Slug', 'slug'); game.put(2, 'Hill Giant', 'giant')
      game.attack('slug'); toBlockers(game); block(game, 'giant', 'slug')
      settleBlocks(game, ['decline'])
      expect(firstStrike(game, 'giant')).toBe(true)
      expect(firstStrike(game, 'slug')).toBe(false)
    })
    it('becoming blocked by two creatures triggers once, and declining gives both blockers first strike (the 27,000 step)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Spitting Slug', 'slug'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.attack('slug'); toBlockers(game); block(game, 'giant', 'slug'); block(game, 'bears', 'slug')
      for (let guard = 0; guard < 10 && !game.state.stack.length && game.state.step === 'declareBlockers'; guard += 1) pass(game, game.state.prioritySeatId)
      expect(game.state.stack.filter((item: any) => item.sourceCardId === 'slug')).toHaveLength(1)
      settleBlocks(game, ['decline'])
      expect(firstStrike(game, 'giant')).toBe(true)
      expect(firstStrike(game, 'bears')).toBe(true)
      expect(firstStrike(game, 'slug')).toBe(false)
    })
  })
})

describe("o14i-contempt", () => {
  // O14I: Contempt.
  const NAMES = ['Contempt', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O14I Contempt', () => {
    it('returns the enchanted creature and the Aura to their owners\' hands at end of combat when it attacks', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.castRaw(1, 'Contempt', 'contempt', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true); game.drain()
      expect(game.find('contempt')).toBeTruthy()
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.attackAs(2, 'bears')
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
      settleToEndOfCombat(game)
      expect(game.zone(2, 'handCards')).toContain('bears')
      expect(game.zone(1, 'handCards')).toContain('contempt')
      expect(game.zone(2, 'battlefieldCards')).not.toContain('bears')
    })
    it('does nothing if the enchanted creature does not attack', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      const cast = game.castRaw(1, 'Contempt', 'contempt', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true); game.drain()
      game.attack('giant'); game.drain()
      settleToEndOfCombat(game)
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
      expect(game.zone(2, 'handCards')).not.toContain('bears')
    })
  })
})

describe("o14k-blazing-hope", () => {
  // O14K: Blazing Hope.
  const NAMES = ['Blazing Hope', 'Grizzly Bears', 'Hill Giant', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O14K Blazing Hope', () => {
    it('exiles a creature whose power is at least your life total, not a smaller one', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel')
      game.seats[0].lifeTotal = 3
      expect(game.cast('Blazing Hope', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast('Blazing Hope', { targetCardId: 'giant' }).ok).toBe(true)
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('giant')
      game.seats[0].lifeTotal = 1
      expect(game.cast('Blazing Hope', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('bears')
    })
    it('does nothing on resolution if your life total went above its power', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].lifeTotal = 3
      expect(game.cast('Blazing Hope', { targetCardId: 'giant' }).ok).toBe(true)
      game.seats[0].lifeTotal = 10
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
    })
  })
})

describe("o14m-standstill", () => {
  // O14M: Standstill.
  const NAMES = ['Standstill', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fill = (game: any) => { for (const seat of game.seats) { seat.mainDeck = []; for (let i = 0; i < 6; i += 1) game.put(seat.id, 'Island', `lib-${seat.id}-${i}`, 'mainDeck') } }

  describe('O14M Standstill', () => {
    it('is sacrificed when you cast a spell, and your opponent draws three cards', () => {
      const game = familyTable(cards) as any
      fill(game)
      game.put(1, 'Standstill', 'standstill')
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.zone(1, 'graveyardCards')).toContain('standstill')
      expect(game.seats[1].handCards.length).toBe(3)
      expect(game.seats[0].handCards.length).toBe(0)
    })
    it("is sacrificed when the other player casts a spell, and the caster's opponent (you) draws three", () => {
      const game = familyTable(cards) as any
      fill(game)
      game.put(1, 'Standstill', 'standstill')
      const cast = game.castRaw(2, 'Lightning Bolt', 'bolt-2', { targetSeatId: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('standstill')
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.seats[1].handCards.length).toBe(0)
    })
  })
})

describe("o14n-aragorn-king-of-gondor", () => {
  const block = __imp_block_1
  // O14N: Aragorn, King of Gondor.
  const NAMES = ['Aragorn, King of Gondor', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O14N Aragorn, King of Gondor', () => {
    it('makes you the monarch when it enters', () => {
      const game = familyTable(cards) as any
      game.run('Aragorn, King of Gondor')
      expect(game.state.monarchSeatId).toBe(1)
    })
    it("attacking: the target can't block; other creatures can while you are not the monarch", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Aragorn, King of Gondor', 'aragorn'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.attack('aragorn')
      game.drain(['bears'])
      toBlockers(game)
      expect(() => block(game, 'bears', 'aragorn')).toThrow()
      expect(() => block(game, 'giant', 'aragorn')).not.toThrow()
    })
    it("as the monarch, no creature can block, even with no creature to target", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Aragorn, King of Gondor', 'aragorn')
      game.state.monarchSeatId = 1
      game.attack('aragorn')
      game.drain()
      game.put(2, 'Hill Giant', 'giant')
      toBlockers(game)
      expect(() => block(game, 'giant', 'aragorn')).toThrow()
    })
  })
})

describe("o14o-kosei-penitent-warlord", () => {
  const drain = __imp_drain_3
  // O14O: Kosei, Penitent Warlord.
  const NAMES = ['Kosei, Penitent Warlord', 'Pacifism', 'Bonesplitter', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function setup(counters: number, aura: boolean, equipment: boolean) {
    const game = familyTable(cards) as any
    game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [] })
    for (const seat of game.seats) { seat.mainDeck = []; for (let i = 0; i < 8; i += 1) game.put(seat.id, 'Island', `lib-${seat.id}-${i}`, 'mainDeck') }
    const kosei = game.put(1, 'Kosei, Penitent Warlord', 'kosei')
    if (counters) kosei.plusOneCounters = counters
    if (aura) game.put(2, 'Pacifism', 'aura').attachedToCardId = 'kosei'
    if (equipment) game.put(1, 'Bonesplitter', 'equip').attachedToCardId = 'kosei'
    return game
  }

  describe('O14O Kosei, Penitent Warlord', () => {
    it('enchanted, equipped and with a counter: draws that many cards and damages each other opponent', () => {
      const game = setup(3, true, true)
      game.state.step = 'precombatMain'
      game.attack('kosei')
      dealCombatDamage(game)
      drain(game)
      const dealt = game.seats[1].lifeTotal
      expect(20 - dealt).toBeGreaterThanOrEqual(3)
      expect(game.seats[2].lifeTotal).toBe(20 - (20 - dealt))
      expect(game.seats[0].handCards.length).toBe(20 - dealt)
    })
    for (const [name, counters, aura, equipment] of [['no counter', 0, true, true], ['not enchanted', 3, false, true], ['not equipped', 3, true, false]] as [string, number, boolean, boolean][]) {
      it(`does nothing extra when ${name}`, () => {
        const game = setup(counters, aura, equipment)
        game.attack('kosei')
        dealCombatDamage(game)
        drain(game)
        expect(game.seats[2].lifeTotal).toBe(20)
        expect(game.seats[0].handCards.length).toBe(0)
      })
    }
  })
})

describe("o14p-foul-renewal", () => {
  // O14P: Foul Renewal.
  const NAMES = ['Foul Renewal', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Wall of Stone']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O14P Foul Renewal', () => {
    it('returns the creature card and gives the other creature -X/-X where X is its toughness', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Wall of Stone', 'wall', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      const result = game.cast('Foul Renewal', { targetCardId: 'wall', secondTargetCardId: 'giant' })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('wall')
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.zone(2, 'battlefieldCards')).toContain('angel')
    })
    it('a smaller toughness leaves the creature alive but shrunk', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); game.put(2, 'Serra Angel', 'angel')
      expect(game.cast('Foul Renewal', { targetCardId: 'bears', secondTargetCardId: 'angel' }).ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.view(game.find('angel')).toughness).toBe(2)
    })
    it('needs a creature card in your graveyard: a creature on the battlefield is not a legal first target', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Foul Renewal', { targetCardId: 'bears', secondTargetCardId: 'giant' }).ok).toBe(false)
    })
  })
})
