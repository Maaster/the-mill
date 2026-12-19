// Consolidated test suite (18 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { table as makeTable } from './support/c3-table'
import { attack, block, drain as __imp_drain_1, runTo, settleBlocks, settleToEndOfCombat, advance, dealCombatDamage, offered as __imp_offered_2 } from './support/combat-table'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolveLandcycling, resolveInspection } from '../server/table/library-actions.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { ready } from './support/combat-table'

describe("o19m-one-missing-line", () => {
  // O19M: Heretic's Punishment.
  const NAMES = ['Reckless Blaze', 'Unleash the Inferno', 'Pacifism', 'Recall', "Heretic's Punishment", 'Burning-Eye Zubera', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Craw Wurm', 'Solemn Simulacrum', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("O19M Heretic's Punishment", () => {
    it('mills three cards and deals damage equal to the greatest mana value among them to the target', () => {
      const game = familyTable(cards) as any
      game.put(1, "Heretic's Punishment", 'punish')
      game.put(1, 'Island', 'l1', 'mainDeck'); game.put(1, 'Grizzly Bears', 'l2', 'mainDeck'); game.put(1, 'Hill Giant', 'l3', 'mainDeck'); game.put(1, 'Sol Ring', 'l4', 'mainDeck')
      const life = game.seats[1].lifeTotal
      const library = game.seats[0].mainDeck.length
      game.act('punish', { targetSeatId: 2 })
      expect(game.seats[0].mainDeck.length).toBe(library - 3)
      // The last three cards put into the library are on top: Sol Ring (1), Hill Giant (4), Grizzly Bears (2).
      expect(game.seats[1].lifeTotal).toBe(life - 4)
    })
    it('counts only the milled cards and deals 0 when they are lands', () => {
      const game = familyTable(cards) as any
      game.put(1, "Heretic's Punishment", 'punish')
      game.put(1, 'Hill Giant', 'deep', 'mainDeck')
      game.put(1, 'Island', 'a', 'mainDeck'); game.put(1, 'Island', 'b', 'mainDeck'); game.put(1, 'Island', 'c', 'mainDeck')
      const life = game.seats[1].lifeTotal
      game.act('punish', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(life)
    })
  })

  describe('O19M Burning-Eye Zubera', () => {
    it('deals 3 damage to any target when it dies with 4 or more damage dealt to it this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Burning-Eye Zubera', 'zubera')
      game.find('zubera').damageMarked = 4
      const life = game.seats[1].lifeTotal
      game.kill('zubera')
      game.drain([['2']].flat() as any)
      expect(game.zone(1, 'graveyardCards')).toContain('zubera')
      expect(game.seats[1].lifeTotal).toBe(life - 3)
    })
    it('does nothing when it dies with less than 4 damage on it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Burning-Eye Zubera', 'zubera')
      game.find('zubera').damageMarked = 3
      const life = game.seats[1].lifeTotal
      game.kill('zubera')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('zubera')
      expect(game.seats[1].lifeTotal).toBe(life)
    })
  })

  describe('O19M Recall', () => {
    it('discards X cards, returns that many from the graveyard, and exiles itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      game.put(1, 'Sol Ring', 'g1', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'g2', 'graveyardCards')
      game.seats[0].handCards = game.seats[0].handCards.filter((card: any) => ['h1', 'h2'].includes(card.id))
      const cast = game.cast('Recall', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([['g1', 'g2']])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.zone(1, 'exileCards')).toContain('Recall-spell')
      expect(game.zone(1, 'graveyardCards')).not.toContain('Recall-spell')
    })
    it('lets you choose which X cards to discard, and a card for each', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards'); game.put(1, 'Island', 'h3', 'handCards')
      game.put(1, 'Sol Ring', 'g1', 'graveyardCards')
      game.seats[0].handCards = game.seats[0].handCards.filter((card: any) => ['h1', 'h2', 'h3'].includes(card.id))
      const cast = game.cast('Recall', {}, { xValue: 1 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain([['h2'], ['g1']])
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['h1', 'h3', 'g1']))
      expect(game.zone(1, 'graveyardCards')).toContain('h2')
      expect(game.zone(1, 'handCards')).not.toContain('h2')
    })
    it('with X = 0 discards nothing, returns nothing and still exiles itself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'g1', 'graveyardCards')
      const cast = game.cast('Recall', {}, { xValue: 0 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('g1')
      expect(game.zone(1, 'exileCards')).toContain('Recall-spell')
    })
  })

  describe('O19M Unleash the Inferno', () => {
    it('deals 7 damage and destroys an artifact or enchantment an opponent controls with mana value up to the excess', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Pacifism', 'pacifism')
      const cast = game.cast('Unleash the Inferno', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain(['ring'])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['bears', 'ring']))
      expect(game.zone(2, 'battlefieldCards')).toContain('pacifism')
    })
    it('offers only artifacts and enchantments with mana value up to the excess damage', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Craw Wurm', 'wurm'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Solemn Simulacrum', 'solemn'); game.put(1, 'Sol Ring', 'mine')
      const cast = game.cast('Unleash the Inferno', { targetCardId: 'wurm' })
      game.trigger(cast.events ?? [])
      game.resolve()
      // Craw Wurm is 6/4: 3 excess, so Solemn Simulacrum (mana value 4) and your own artifact are not offered.
      expect(game.offered().sort()).toEqual(['ring'])
      game.drain(['ring'])
      expect(game.zone(2, 'battlefieldCards')).toContain('solemn')
    })
    it('has no excess damage on a creature that needs all seven: nothing is destroyed', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Craw Wurm', 'wurm'); game.put(2, 'Sol Ring', 'ring')
      game.find('wurm').toughness = '7'
      const cast = game.cast('Unleash the Inferno', { targetCardId: 'wurm' })
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('wurm')
      expect(game.zone(2, 'battlefieldCards')).toContain('ring')
    })
  })

  describe('O19M Reckless Blaze', () => {
    it('deals 5 damage to each creature and adds {R} for each of your creatures that dies this turn from it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(1, 'Hill Giant', 'mine2'); game.put(2, 'Grizzly Bears', 'theirs')
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      game.seats[0].manaCounters.red = 5; game.seats[0].manaCounters.colorless = 5
      const cast = game.castRaw(1, 'Reckless Blaze', 'blaze')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['mine', 'mine2']))
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      // The spell cost {3}{R}{R}: three red are left, and two of your creatures died, so {R}{R} were added.
      expect(game.seats[0].manaCounters.red).toBe(5)
    })
    it('adds no mana for an opponent\'s creature dying, and one for each creature of yours that dies', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'theirs')
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      game.seats[0].manaCounters.red = 5; game.seats[0].manaCounters.colorless = 5
      const cast = game.castRaw(1, 'Reckless Blaze', 'blaze')
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
      expect(game.seats[0].manaCounters.red).toBe(3)
      const other = familyTable(cards) as any
      other.put(1, 'Craw Wurm', 'wurm')
      for (const color of Object.keys(other.seats[0].manaCounters)) other.seats[0].manaCounters[color] = 0
      other.seats[0].manaCounters.red = 5; other.seats[0].manaCounters.colorless = 5
      const second = other.castRaw(1, 'Reckless Blaze', 'blaze')
      other.trigger(second.events ?? [])
      other.drain()
      expect(other.zone(1, 'graveyardCards')).toContain('wurm')
      expect(other.seats[0].manaCounters.red).toBe(4)
    })
  })
})

describe("o19n-one-missing-line", () => {
  // O19N: Shagrat, Loot Bearer.
  const NAMES = ['Bronzebeak Foragers', 'Hill Giant', 'Dour Port-Mage', 'Evacuation', 'Warped Devotion', 'Unsummon', 'Quartzwood Crasher', 'Craw Wurm', "Abuelo's Awakening", 'Sol Ring', 'Pacifism', 'Shagrat, Loot Bearer', 'Bonesplitter', 'Lightning Greaves', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19N Shagrat, Loot Bearer', () => {
    it('attaches the target Equipment and amasses Orcs for each Equipment attached to it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shagrat, Loot Bearer', 'shagrat'); game.put(1, 'Bonesplitter', 'bone'); game.put(1, 'Lightning Greaves', 'greaves')
      game.find('greaves').attachedToCardId = 'shagrat'
      game.attack('shagrat')
      game.drain(['bone'])
      expect(game.find('bone').attachedToCardId).toBe('shagrat')
      const army = game.seats[0].battlefieldCards.find((card: any) => /Army/.test(card.type_line ?? ''))
      expect(army).toBeTruthy()
      expect(army.plusOneCounters).toBe(2)
    })
    it('puts no counters on the Army when no Equipment is attached', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Shagrat, Loot Bearer', 'shagrat')
      game.attack('shagrat')
      game.drain()
      const army = game.seats[0].battlefieldCards.find((card: any) => /Army/.test(card.type_line ?? ''))
      expect(army?.plusOneCounters ?? 0).toBe(0)
    })
  })

  describe("O19N Abuelo's Awakening", () => {
    it('returns an artifact with X +1/+1 counters as a flying Spirit creature with base 1/1', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      const cast = game.cast("Abuelo's Awakening", { targetCardId: 'ring' }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      const ring = game.find('ring')
      expect(ring).toBeTruthy()
      const view: any = deriveCardCharacteristics(ring, game.state.continuousEffects, game.seats, game.state)
      expect(view.typeLine).toMatch(/Artifact Creature — .*Spirit|Creature/)
      expect(view.power).toBe(3)
      expect(view.toughness).toBe(3)
      expect(view.keywords).toContain('Flying')
    })
    it('cannot target an Aura card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pacifism', 'aura', 'graveyardCards')
      expect(game.cast("Abuelo's Awakening", { targetCardId: 'aura' }, { xValue: 0 }).ok).toBe(false)
    })
  })

  describe('O19N Quartzwood Crasher', () => {
    it('makes a token with X as the combat damage the trampling creatures dealt to the player, once for the batch', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Quartzwood Crasher', 'crasher'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('crasher', 'bears')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      const tokens = game.tokens(1, 'Dinosaur Beast')
      expect(tokens).toHaveLength(1)
      expect(tokens[0].power).toBe(6)
      expect(tokens[0].toughness).toBe(6)
    })
    it('adds up the damage of several creatures with trample', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Quartzwood Crasher', 'crasher'); game.put(1, 'Quartzwood Crasher', 'crasher2')
      game.attack('crasher', 'crasher2')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      const tokens = game.tokens(1, 'Dinosaur Beast')
      expect(tokens).toHaveLength(2)
      expect(tokens.map((token: any) => token.power)).toEqual([12, 12])
    })
    it('makes no token when only creatures without trample deal damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Quartzwood Crasher', 'crasher'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      game.dealCombatDamage()
      game.drain()
      expect(game.tokens(1, 'Dinosaur Beast')).toHaveLength(0)
    })
  })

  describe('O19N Warped Devotion', () => {
    it('makes the owner of a bounced permanent discard a card, whoever controls Warped Devotion', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Warped Devotion', 'devotion'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'inhand', 'handCards')
      const cast = game.cast('Unsummon', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      // Bears went to the hand of seat 2, who then discards one of their two cards.
      expect(game.seats[1].handCards.length).toBe(1)
      expect(game.zone(2, 'graveyardCards').length).toBe(1)
    })
    it('does nothing when a creature dies instead of being returned', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Warped Devotion', 'devotion'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'inhand', 'handCards')
      game.kill('bears')
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('inhand')
    })
  })

  describe('O19N Dour Port-Mage', () => {
    it('draws a card when its own ability returns another creature you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dour Port-Mage', 'mage'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'top', 'mainDeck')
      const hand = game.seats[0].handCards.length
      game.act('mage', { targetCardId: 'bears' })
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.seats[0].handCards.length).toBe(hand + 2)
    })
    it('draws only one card when several creatures return at once', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dour Port-Mage', 'mage'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Island', 'top', 'mainDeck'); game.put(1, 'Island', 'top2', 'mainDeck')
      const hand = game.seats[0].handCards.length
      const cast = game.cast('Evacuation')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      // Evacuation returns all three creatures at once (the Port-Mage too, which still sees the others leave): one card for the batch.
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['bears', 'giant', 'mage']))
      expect(game.zone(1, 'handCards')).toContain('top2')
      expect(game.zone(1, 'handCards')).not.toContain('top')
    })
    it('does not draw when another creature dies', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Dour Port-Mage', 'mage'); game.put(1, 'Grizzly Bears', 'bears')
      const hand = game.seats[0].handCards.length
      game.kill('bears')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
    })
  })

  describe('O19N Bronzebeak Foragers', () => {
    it('exiles a nonland permanent until it leaves, and {X}{W} puts the exiled card with mana value X into its owner\'s graveyard for X life', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'island')
      game.run('Bronzebeak Foragers', {}, {}, [['giant']])
      expect(game.zone(2, 'exileCards')).toContain('giant')
      const life = game.seats[0].lifeTotal
      game.act('Bronzebeak Foragers-spell', { targetCardId: 'giant', xValue: 4 })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.seats[0].lifeTotal).toBe(life + 4)
    })
    it('returns the exiled permanent when it leaves the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.run('Bronzebeak Foragers', {}, {}, [['giant']])
      game.kill('Bronzebeak Foragers-spell')
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
    })
    it('cannot target an exiled card whose mana value is not X', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.run('Bronzebeak Foragers', {}, {}, [['giant']])
      const result = game.activate('Bronzebeak Foragers-spell', { targetCardId: 'giant', xValue: 3 })
      expect(result.ok).toBe(false)
    })
  })
})

describe("o19p-one-missing-line", () => {
  // O19P: Carrion Rats; Carrion Wurm.
  const NAMES = ['Goblin Psychopath', 'Carrion Rats', 'Carrion Wurm', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O19P Carrion Rats', () => {
    it('assigns no combat damage this turn when any player exiles a card from their graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Carrion Rats', 'rats'); game.put(1, 'Island', 'g1', 'graveyardCards'); game.put(2, 'Island', 'g2', 'graveyardCards')
      const life = game.seats[1].lifeTotal
      game.attack('rats')
      game.drain([[], ['g2']])
      expect(game.zone(2, 'exileCards')).toContain('g2')
      expect(game.zone(1, 'graveyardCards')).toContain('g1')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life)
    })
    it('deals its damage when nobody exiles a card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Carrion Rats', 'rats'); game.put(1, 'Island', 'g1', 'graveyardCards'); game.put(2, 'Island', 'g2', 'graveyardCards')
      const life = game.seats[1].lifeTotal
      game.attack('rats')
      game.drain([[], []])
      expect(game.zone(1, 'graveyardCards')).toContain('g1')
      expect(game.zone(2, 'graveyardCards')).toContain('g2')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
  })

  describe('O19P Carrion Wurm', () => {
    it('asks only players with three cards, exiles exactly three and assigns no combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Carrion Wurm', 'wurm'); game.put(1, 'Island', 'g1', 'graveyardCards')
      for (const id of ['a', 'b', 'c', 'd']) game.put(2, 'Island', id, 'graveyardCards')
      const life = game.seats[1].lifeTotal
      game.attack('wurm')
      game.drain(['yes', ['a', 'b', 'c']])
      expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['a', 'b', 'c']))
      expect(game.zone(2, 'graveyardCards')).toEqual(['d'])
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life)
    })
    it('deals its damage when the player declines', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Carrion Wurm', 'wurm')
      for (const id of ['a', 'b', 'c']) game.put(2, 'Island', id, 'graveyardCards')
      const life = game.seats[1].lifeTotal
      game.attack('wurm')
      game.drain(['no'])
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(life - 6)
    })
  })

  describe('O19P Goblin Psychopath', () => {
    it('deals its combat damage to you when you lose the flip and to the defender when you win (the flip is random: run until both are seen)', () => {
      const seen = new Set<string>()
      for (let attempt = 0; attempt < 60 && seen.size < 2; attempt += 1) {
        const game = familyTable(cards) as any
        game.put(1, 'Goblin Psychopath', 'psycho')
        const mine = game.seats[0].lifeTotal; const theirs = game.seats[1].lifeTotal
        game.attack('psycho')
        game.drain()
        game.dealCombatDamage()
        game.drain()
        if (game.seats[0].lifeTotal === mine - 5) {
          seen.add('lost')
          expect(game.seats[1].lifeTotal).toBe(theirs)
        } else {
          seen.add('won')
          expect(game.seats[0].lifeTotal).toBe(mine)
          expect(game.seats[1].lifeTotal).toBe(theirs - 5)
        }
      }
      expect([...seen].sort()).toEqual(['lost', 'won'])
    })
  })
})

describe("o1a-one-missing-line", () => {
  const drain = __imp_drain_1
  // O1A: names with one missing line (round 30, O1).
  const NAMES = ['Flamebraider', 'Imperious Mindbreaker', 'Hanweir, the Writhing Township', 'Laccolith Rig', 'Venom', 'Misstep', 'Sleep-Cursed Faerie',
    'Echo Mage', 'Grizzly Bears', 'Hill Giant', 'Savannah Lions', 'Craw Wurm', 'Fortified Rampart', 'Flamekin Harbinger', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const blockedBy = (game: any, attackers: string[], blockers: [string, string][]) => {
    attack(game, ...attackers)
    runTo(game, 'declareBlockers')
    for (const [blocker, attacker] of blockers) block(game, blocker, attacker)
  }

  describe('O1A Flamebraider', () => {
    it('adds two mana of any colors that only Elemental spells can spend', () => {
      const game = table()
      game.put(1, 'Flamebraider', 'braider')
      game.seats[0].manaCounters = { ...none }
      const result = game.activate('braider', { colors: ['red', 'green'] })
      expect(result.ok, result.error).toBe(true)
      if (game.state.stack.length) game.resolve()
      const pool = game.seats[0].restrictedManaCounters['chosen-type:elemental']
      expect(pool.red).toBe(1)
      expect(pool.green).toBe(1)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      const harbinger = game.cast(1, 'Flamekin Harbinger', 'harbinger')
      expect(harbinger.ok, harbinger.error).toBe(true)
    })
  })

  describe('O1A Imperious Mindbreaker', () => {
    it('gives its pair "each opponent mills cards equal to its toughness" when it attacks', () => {
      const game = table()
      const mind = game.put(1, 'Imperious Mindbreaker', 'mind')
      const wurm = game.put(1, 'Craw Wurm', 'wurm')
      mind.pairedCardId = 'wurm'
      wurm.pairedCardId = 'mind'
      attack(game, 'wurm')
      drain(game)
      expect(game.seats[1].graveyardCards).toHaveLength(4)
    })
    it('gives nothing while unpaired', () => {
      const game = table()
      game.put(1, 'Imperious Mindbreaker', 'mind')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'bears')
      drain(game)
      expect(game.seats[1].graveyardCards).toHaveLength(0)
    })
    it('mills by the toughness of the creature that attacks (the Mindbreaker itself: 4)', () => {
      const game = table()
      const mind = game.put(1, 'Imperious Mindbreaker', 'mind')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      mind.pairedCardId = 'bears'
      bears.pairedCardId = 'mind'
      attack(game, 'bears')
      drain(game)
      expect(game.seats[1].graveyardCards).toHaveLength(2)
    })
  })

  describe('O1A Hanweir, the Writhing Township', () => {
    it('creates two 3/2 colorless Eldrazi Horrors tapped and attacking', () => {
      const game = table()
      game.put(1, 'Hanweir, the Writhing Township', 'hanweir')
      attack(game, 'hanweir')
      drain(game)
      const tokens = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
      expect(tokens).toHaveLength(2)
      for (const token of tokens) {
        const view = game.view(token)
        expect([view.power, view.toughness]).toEqual([3, 2])
        expect(view.typeLine).toContain('Eldrazi Horror')
        expect(view.colors).toEqual([])
        expect(token.rotation).toBe(90)
        expect(game.state.attackers.map((attacker: any) => attacker.cardId)).toContain(token.id)
      }
    })
  })

  describe('O1A Laccolith Rig', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Laccolith Rig', 'rig').attachedToCardId = 'bears'
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Savannah Lions', 'lions')
      blockedBy(game, ['bears'], [['giant', 'bears']])
      return game
    }
    it('has the blocked creature deal damage equal to its power to target creature; then it assigns no combat damage', () => {
      const game = setup()
      settleBlocks(game, ['lions', 'yes'])
      expect(game.ids(game.seats[1].graveyardCards)).toContain('lions')
      settleToEndOfCombat(game)
      expect(game.onBattlefield(2, 'giant').damageMarked ?? 0).toBe(0)
    })
    it('does nothing when declined; the creature deals its combat damage', () => {
      const game = setup()
      settleBlocks(game, ['lions', 'no'])
      expect(game.onBattlefield(2, 'lions')).toBeTruthy()
      settleToEndOfCombat(game)
      expect(game.onBattlefield(2, 'giant')?.damageMarked).toBe(2)
    })
  })

  describe('O1A Venom', () => {
    it('destroys a non-Wall creature that blocks the enchanted creature at end of combat', () => {
      const game = table()
      game.put(1, 'Craw Wurm', 'wurm')
      game.put(1, 'Venom', 'venom').attachedToCardId = 'wurm'
      game.put(2, 'Grizzly Bears', 'bears')
      blockedBy(game, ['wurm'], [['bears', 'wurm']])
      settleBlocks(game)
      settleToEndOfCombat(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('bears')
    })
    it('spares a Wall', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Venom', 'venom').attachedToCardId = 'bears'
      game.put(2, 'Fortified Rampart', 'wall')
      blockedBy(game, ['bears'], [['wall', 'bears']])
      settleBlocks(game)
      settleToEndOfCombat(game)
      expect(game.onBattlefield(2, 'wall')).toBeTruthy()
    })
    it('destroys the attacker the enchanted creature blocks', () => {
      const game = table()
      game.put(2, 'Craw Wurm', 'wurm')
      game.put(2, 'Venom', 'venom').attachedToCardId = 'wurm'
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'bears')
      runTo(game, 'declareBlockers')
      block(game, 'wurm', 'bears')
      settleBlocks(game)
      settleToEndOfCombat(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears')
    })
  })

  describe('O1A Misstep', () => {
    it('keeps the target player\'s creatures, not other permanents, from untapping next untap step', () => {
      const game = table()
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      const island = game.put(2, 'Island', 'island')
      const mine = game.put(1, 'Hill Giant', 'giant')
      const cast = game.cast(1, 'Misstep', 'misstep', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(bears.doesNotUntapNextTurn).toBe(true)
      expect(island.doesNotUntapNextTurn).toBeUndefined()
      expect(mine.doesNotUntapNextTurn).toBeUndefined()
    })
  })

  describe('O1A Sleep-Cursed Faerie', () => {
    it('enters tapped with three stun counters; {1}{U} untaps it (a stun counter is removed instead)', () => {
      const game = table()
      const cast = game.cast(1, 'Sleep-Cursed Faerie', 'faerie')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      const faerie = game.onBattlefield(1, 'faerie')
      expect(faerie.rotation).toBe(90)
      expect(faerie.stunCounters).toBe(3)
      const result = game.activate('faerie')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(faerie.stunCounters).toBe(2)
      expect(faerie.rotation).toBe(90)
    })
  })

  describe('O1A Echo Mage', () => {
    const activateOn = (game: any, index: number, stackObjectId: string) => (activateLandAbility as any)(game.seats, game.state, 1, 'mage', index,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, stackObjectId)
    it('is 2/4 at level 2 and copies a spell once; 2/5 at level 4 and copies it twice; nothing below level 2', () => {
      for (const [level, power, toughness, copies] of [[2, 2, 4, 1], [4, 2, 5, 2]]) {
        const game = table()
        const mage = game.put(1, 'Echo Mage', 'mage')
        mage.counters = { level }
        expect([game.view(mage).power, game.view(mage).toughness]).toEqual([power, toughness])
        const bolt = game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
        expect(bolt.ok, bolt.error).toBe(true)
        const boltObject = game.state.stack.at(-1)
        game.state.prioritySeatId = 1
        const results = [0, 1].map((index) => (mage.rotation = 0, activateOn(game, index, boltObject.id)))
        expect(results.filter((result: any) => result.ok)).toHaveLength(1)
        drain(game, ['2', '2'])
        expect(game.seats[1].lifeTotal).toBe(20 - 3 * copies)
        expect(game.seats[0].lifeTotal).toBe(17)
      }
    })
    it('has no copy ability at level 1', () => {
      const game = table()
      const mage = game.put(1, 'Echo Mage', 'mage')
      mage.counters = { level: 1 }
      game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      const boltObject = game.state.stack.at(-1)
      game.state.prioritySeatId = 1
      expect([0, 1].map((index) => activateOn(game, index, boltObject.id).ok)).toEqual([false, false])
    })
  })
})

describe("o1b-one-missing-line", () => {
  // O1B: names with one missing line (round 30, O1).
  const NAMES = ['Somnophore', 'Spectral Steel', 'Brood Birthing', 'Risen Reef', 'Obscura Charm', 'Sheriff of Safe Passage', 'Clawing Torment',
    'Grizzly Bears', 'Hill Giant', 'Savannah Lions', 'Bonesplitter', 'Pacifism', 'Forest', 'Lightning Bolt', 'Island', 'Eldrazi Spawn', 'Fusion Elemental',
    'Boros Guildmage', 'Azorius Signet', 'Sol Ring', 'Ornithopter', 'Shivan Dragon']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES.filter((name) => name !== 'Eldrazi Spawn')) })
  const table = () => makeTable(cards)
  // Answers each pending choice in turn (an object is sent as is; a string as { value }; the first option when the answers run out).
  const drain = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted !== undefined && typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)

  describe('O1B Somnophore', () => {
    it('taps a creature of the damaged player that stays tapped while Somnophore remains', () => {
      const game = table()
      game.put(1, 'Somnophore', 'som')
      game.put(1, 'Hill Giant', 'mine')
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      attack(game, 'som')
      settleToEndOfCombat(game, ['bears'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(bears.rotation).toBe(90)
      expect(bears.doesNotUntapWhileSourceOnBattlefieldCardIds).toEqual(['som'])
      expect(game.onBattlefield(1, 'mine').rotation).toBe(0)
    })
    it('offers only creatures the damaged player controls', () => {
      const game = table()
      game.put(1, 'Somnophore', 'som')
      game.put(1, 'Hill Giant', 'mine')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Savannah Lions', 'lions')
      attack(game, 'som')
      dealCombatDamage(game)
      expect(offered(game).sort()).toEqual(['bears', 'lions'])
    })
  })

  describe('O1B Spectral Steel', () => {
    it('gives +2/+2 and returns another Aura or Equipment card from your graveyard by exiling itself', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Spectral Steel', 'steel').attachedToCardId = 'bears'
      expect([game.view(bears).power, game.view(bears).toughness]).toEqual([4, 4])
      const other = table()
      other.put(1, 'Spectral Steel', 'steel', 'graveyardCards')
      other.put(1, 'Bonesplitter', 'split', 'graveyardCards')
      other.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(other.activate('steel', { targetCardId: 'bears' }).ok).toBe(false)
      const done = other.activate('steel', { targetCardId: 'split' })
      expect(done.ok, done.error).toBe(true)
      drain(other)
      expect(other.ids(other.seats[0].handCards)).toEqual(['split'])
      expect(other.ids(other.seats[0].exileCards)).toContain('steel')
    })
    it('can\'t return itself', () => {
      const game = table()
      game.put(1, 'Spectral Steel', 'steel', 'graveyardCards')
      expect(game.activate('steel', { targetCardId: 'steel' }).ok).toBe(false)
    })
  })

  describe('O1B Brood Birthing', () => {
    const spawns = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && /Spawn/.test(card.type_line ?? card.typeLine ?? card.name))
    it('creates one Spawn without an Eldrazi Spawn, three with one', () => {
      const game = table()
      expect(game.cast(1, 'Brood Birthing', 'brood').ok).toBe(true)
      drain(game)
      expect(spawns(game)).toHaveLength(1)
      expect(game.cast(1, 'Brood Birthing', 'brood-2').ok).toBe(true)
      drain(game)
      expect(spawns(game)).toHaveLength(4)
      const token = spawns(game)[0]
      expect([game.view(token).power, game.view(token).toughness]).toEqual([0, 1])
    })
  })

  describe('O1B Risen Reef', () => {
    it('puts a top land onto the battlefield tapped when you choose to', () => {
      const game = table()
      game.seats[0].mainDeck = [game.put(1, 'Forest', 'top', 'exileCards')]; game.seats[0].exileCards = []
      expect(game.cast(1, 'Risen Reef', 'reef').ok).toBe(true)
      drain(game, [{ cardIds: ['top'] }])
      expect(game.onBattlefield(1, 'top')?.rotation).toBe(90)
    })
    it('puts the land into your hand when you decline, and a nonland card into your hand; another Elemental triggers it', () => {
      const game = table()
      game.put(1, 'Risen Reef', 'reef')
      game.seats[0].mainDeck = [game.put(1, 'Forest', 'top', 'exileCards')]; game.seats[0].exileCards = []
      expect(game.cast(1, 'Fusion Elemental', 'fusion').ok).toBe(true)
      drain(game, [{ cardIds: [] }])
      expect(game.ids(game.seats[0].handCards)).toContain('top')
      game.seats[0].mainDeck = [game.put(1, 'Lightning Bolt', 'bolt', 'exileCards')]; game.seats[0].exileCards = []
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).not.toContain('bolt')
      expect(game.cast(1, 'Risen Reef', 'reef-2').ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('bolt')
    })
  })

  describe('O1B Obscura Charm', () => {
    it('returns a multicolored permanent card with mana value 3 or less tapped, not a monocolored one', () => {
      const game = table()
      game.put(1, 'Boros Guildmage', 'mage', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(game.cast(1, 'Obscura Charm', 'charm', { targetCardId: 'bears' }, { modeIndexes: [0] }).ok).toBe(false)
      const done = game.cast(1, 'Obscura Charm', 'charm-2', { targetCardId: 'mage' }, { modeIndexes: [0] })
      expect(done.ok, done.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'mage')?.rotation).toBe(90)
    })
    it('counters an instant or sorcery spell', () => {
      const game = table()
      const bolt = game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      expect(bolt.ok, bolt.error).toBe(true)
      const boltObject = game.state.stack.at(-1)
      const done = game.cast(1, 'Obscura Charm', 'charm', { stackObjectId: boltObject.id }, { modeIndexes: [1] })
      expect(done.ok, done.error).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('destroys a creature with mana value 3 or less, not a greater one', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Shivan Dragon', 'dragon')
      expect(game.cast(1, 'Obscura Charm', 'charm', { targetCardId: 'dragon' }, { modeIndexes: [2] }).ok).toBe(false)
      expect(game.cast(1, 'Obscura Charm', 'charm-2', { targetCardId: 'bears' }, { modeIndexes: [2] }).ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('bears')
    })
  })

  describe('O1B Sheriff of Safe Passage', () => {
    it('enters with one +1/+1 counter plus one for each other creature you control', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Savannah Lions', 'lions')
      expect(game.cast(1, 'Sheriff of Safe Passage', 'sheriff').ok).toBe(true)
      drain(game)
      const sheriff = game.onBattlefield(1, 'sheriff')
      expect([game.view(sheriff).power, game.view(sheriff).toughness]).toEqual([3, 3])
    })
    it('enters with one counter alone', () => {
      const game = table()
      expect(game.cast(1, 'Sheriff of Safe Passage', 'sheriff').ok).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'sheriff')).power).toBe(1)
    })
  })

  describe('O1B Clawing Torment', () => {
    it('gives a creature -1/-1 and "can\'t block", and its controller loses 1 life at their upkeep', () => {
      const game = table()
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Clawing Torment', 'torment').attachedToCardId = 'giant'
      expect([game.view(giant).power, game.view(giant).toughness]).toEqual([2, 2])
      expect(game.view(giant).keywords).toContain("Can't block")
      advance(game, 'untap', 2)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('on an artifact: no -1/-1, the upkeep loss still happens', () => {
      const game = table()
      const ring = game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Clawing Torment', 'torment').attachedToCardId = 'ring'
      expect(game.view(ring).power ?? null).toBeNull()
      advance(game, 'untap', 1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(19)
    })
    it('no loss at the other player\'s upkeep', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Clawing Torment', 'torment').attachedToCardId = 'giant'
      advance(game, 'untap', 1)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("o1c-one-missing-line", () => {
  // O1C: names with one missing line (round 30, O1).
  const NAMES = ['Rhythmic Water Vortex', 'Tymaret, Chosen from Death', 'Uyo, Silent Prophet', 'Zenith Festival', 'Firefright Mage', 'Mu Yanling',
    'Grizzly Bears', 'Hill Giant', 'Savannah Lions', 'Ornithopter', 'Goblin Piker', 'Forest', 'Island', 'Lightning Bolt', 'Sol Ring', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const drain = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted !== undefined && typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }

  describe('O1C Rhythmic Water Vortex', () => {
    it('returns up to two target creatures and searches once for Mu Yanling (graveyard here)', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Mu Yanling', 'yanling', 'graveyardCards')
      const cast = game.cast(1, 'Rhythmic Water Vortex', 'vortex', { targetCardIds: ['bears', 'giant'] })
      expect(cast.ok, cast.error).toBe(true)
      drain(game, [{ cardIds: ['yanling'] }, 'no'])
      expect(game.ids(game.seats[1].handCards).sort()).toEqual(['bears', 'giant'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['yanling'])
    })
    it('with no target creature, still finds Mu Yanling in the library', () => {
      const game = table()
      game.seats[0].mainDeck.push(game.put(1, 'Mu Yanling', 'yanling', 'exileCards')); game.seats[0].exileCards = []
      const cast = game.cast(1, 'Rhythmic Water Vortex', 'vortex', { targetCardIds: [] })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const bolt = game.put(1, 'Lightning Bolt', 'library-bolt', 'mainDeck')
      expect(resolveLandcycling(game.seats[0], bolt.id, Math.random, false, game.state, game.seats).ok).toBe(false)
      expect(resolveLandcycling(game.seats[0], 'yanling', Math.random, false, game.state, game.seats).ok).toBe(true)
      expect(game.ids(game.seats[0].handCards)).toEqual(['yanling'])
    })
  })

  describe('O1C Tymaret, Chosen from Death', () => {
    it('has toughness equal to your devotion to black', () => {
      const game = table()
      const tymaret = game.put(1, 'Tymaret, Chosen from Death', 'tymaret')
      expect(game.view(tymaret).toughness).toBe(2)
    })
    it('exiles up to two cards from graveyards and gains 1 life for each creature card', () => {
      const game = table()
      game.put(1, 'Tymaret, Chosen from Death', 'tymaret')
      game.put(2, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      const done = game.activate('tymaret', { targetCardIds: ['bears', 'bolt'] })
      expect(done.ok, done.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].exileCards).sort()).toEqual(['bears', 'bolt'])
      expect(game.seats[0].lifeTotal).toBe(21)
    })
  })

  describe('O1C Uyo, Silent Prophet', () => {
    it('returns two lands you control to copy a spell; not with one land', () => {
      const game = table()
      game.put(1, 'Uyo, Silent Prophet', 'uyo')
      game.put(1, 'Island', 'land-1')
      const bolt = game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      expect(bolt.ok, bolt.error).toBe(true)
      const boltObject = game.state.stack.at(-1)
      game.state.prioritySeatId = 1
      const activate = (lands: string[]) => (activateLandAbility as any)(game.seats, game.state, 1, 'uyo', 0, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, boltObject.id, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, [{ cardIds: lands }])
      expect(activate(['land-1']).ok).toBe(false)
      game.put(1, 'Forest', 'land-2')
      const done = activate(['land-1', 'land-2'])
      expect(done.ok, done.error).toBe(true)
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['land-1', 'land-2'])
      drain(game, ['2'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  })

  describe('O1C Zenith Festival', () => {
    it('exiles the top X cards with a play permission until the end of your next turn', () => {
      const game = table()
      const cast = game.cast(1, 'Zenith Festival', 'festival', {}, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[0].exileCards).toHaveLength(3)
      expect(game.seats[0].exileCards.every((card: any) => card.landImpulsePermission?.kind === 'play')).toBe(true)
    })
    it('can be cast from the graveyard for its harmonize cost', () => {
      const game = table()
      const spell = game.put(1, 'Zenith Festival', 'festival', 'graveyardCards')
      const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'harmonize', xValue: 1 }) as any
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('festival')
    })
  })

  describe('O1C Firefright Mage', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Firefright Mage', 'mage')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'card', 'handCards')
      game.put(2, 'Savannah Lions', 'lions')
      game.put(2, 'Ornithopter', 'thopter')
      game.put(2, 'Goblin Piker', 'piker')
      return game
    }
    it('discards a card; the target can then be blocked only by artifact or red creatures this turn', () => {
      const game = setup()
      const done = game.activate('mage', { targetCardId: 'bears', costPayments: [{ cardIds: ['card'] }] })
      expect(done.ok, done.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('card')
      attack(game, 'bears')
      runTo(game, 'declareBlockers')
      expect((declareBlocker as any)(game.seats, game.state, 2, 'lions', 'bears', { probe: true }).ok).toBe(false)
      expect((declareBlocker as any)(game.seats, game.state, 2, 'thopter', 'bears', { probe: true }).ok).toBe(true)
      expect((declareBlocker as any)(game.seats, game.state, 2, 'piker', 'bears', { probe: true }).ok).toBe(true)
    })
    it('can\'t be activated without a card to discard', () => {
      const game = setup()
      game.seats[0].handCards = []
      expect(game.activate('mage', { targetCardId: 'bears', costPayments: [{ cardIds: [] }] }).ok).toBe(false)
    })
  })
})

describe("o1d-one-missing-line", () => {
  // O1D: names with one missing line (round 30, O1).
  const NAMES = ['Exhaustion', "Yawgmoth's Agenda", "Glarb, Calamity's Augur", 'Judge Unworthy', 'Interpret the Signs', "Barrin's Unmaking", 'Sacrifice',
    'Grizzly Bears', 'Hill Giant', 'Savannah Lions', 'Craw Wurm', 'Shivan Dragon', 'Forest', 'Island', 'Mountain', 'Lightning Bolt', 'Shock', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const drain = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted !== undefined && typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  // A scry: keep every card on top in its order, then the program goes on (C27C's helper).
  const finishScry = (game: any) => {
    game.resolve()
    const seat = game.seats.find((candidate: any) => candidate.pendingInspection)
    expect(seat, 'a scry is waiting').toBeDefined()
    const count = seat.pendingInspectionCount ?? 1
    expect(resolveInspection(seat, Array(count).fill('top'), [...Array(count).keys()]).ok).toBe(true)
    delete game.state.pendingInspectionSeatId
    delete game.state.pendingInspectionStackObjectId
    game.resolve()
  }
  // The library's top card is the last one.
  const stackLibrary = (game: any, seat: number, names: [string, string][]) => {
    game.seats[seat - 1].mainDeck = names.map(([name, id]) => game.put(seat, name, id, 'exileCards'))
    game.seats[seat - 1].exileCards = []
  }

  describe('O1D Exhaustion', () => {
    it('keeps the target opponent\'s creatures and lands from untapping next untap step, not other permanents', () => {
      const game = table()
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      const forest = game.put(2, 'Forest', 'forest')
      const mine = game.put(1, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Exhaustion', 'self', { targetSeatId: 1 }).ok).toBe(false)
      const cast = game.cast(1, 'Exhaustion', 'exhaustion', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(bears.doesNotUntapNextTurn).toBe(true)
      expect(forest.doesNotUntapNextTurn).toBe(true)
      expect(mine.doesNotUntapNextTurn).toBeUndefined()
    })
  })

  describe("O1D Yawgmoth's Agenda", () => {
    it('exiles your cards that would go to your graveyard; lets you play a land and cast a spell from it; one spell each turn', () => {
      const game = table()
      game.put(1, "Yawgmoth's Agenda", 'agenda')
      game.put(1, 'Forest', 'gy-forest', 'graveyardCards')
      const shock = game.put(1, 'Shock', 'gy-shock', 'graveyardCards')
      expect(playBasicLand(game.seats, game.state, 1, 'gy-forest', { sourceZone: 'graveyard' }).ok).toBe(true)
      expect(game.onBattlefield(1, 'gy-forest')).toBeTruthy()
      const cast = castSpell(game.seats, game.state, 1, shock.id, getCardSpellDefinition(shock), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities,
        { sourceZone: 'graveyardPermission' } as any) as any
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.ids(game.seats[0].exileCards)).toContain('gy-shock')
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('gy-shock')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(false)
    })
    it('does not exile an opponent\'s cards', () => {
      const game = table()
      game.put(1, "Yawgmoth's Agenda", 'agenda')
      const cast = game.cast(2, 'Shock', 'their-shock', { targetSeatId: 1 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('their-shock')
    })
  })

  describe("O1D Glarb, Calamity's Augur", () => {
    it('casts a spell with mana value 4 or greater from the top of the library, not a cheaper one; surveils 2', () => {
      const game = table()
      game.put(1, "Glarb, Calamity's Augur", 'glarb')
      stackLibrary(game, 1, [['Island', 'lib-1'], ['Grizzly Bears', 'cheap']])
      const top = (id: string) => game.seats[0].mainDeck.find((card: any) => card.id === id)
      expect(castSpell(game.seats, game.state, 1, 'cheap', getCardSpellDefinition(top('cheap')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' } as any).ok).toBe(false)
      stackLibrary(game, 1, [['Island', 'lib-1'], ['Shivan Dragon', 'dragon']])
      const cast = castSpell(game.seats, game.state, 1, 'dragon', getCardSpellDefinition(top('dragon')), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' } as any) as any
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'dragon')).toBeTruthy()
      const surveil = game.activate('glarb')
      expect(surveil.ok, surveil.error).toBe(true)
      expect(game.onBattlefield(1, 'glarb').rotation).toBe(90)
    })
  })

  describe('O1D Judge Unworthy', () => {
    it('deals damage equal to the revealed card\'s mana value to an attacking creature; a creature not in combat is no target', () => {
      const game = table()
      game.put(1, 'Craw Wurm', 'wurm')
      stackLibrary(game, 2, [['Island', 'l1'], ['Shivan Dragon', 'd1'], ['Shivan Dragon', 'd2'], ['Shivan Dragon', 'd3']])
      expect(game.cast(2, 'Judge Unworthy', 'judge', { targetCardId: 'wurm' }).ok).toBe(false)
      game.seats[1].handCards = []
      attack(game, 'wurm')
      game.state.prioritySeatId = 2
      game.seats[1].manaCounters = { ...none, white: 2 }
      const cast = game.cast(2, 'Judge Unworthy', 'judge-2', { targetCardId: 'wurm' })
      expect(cast.ok, cast.error).toBe(true)
      finishScry(game)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('wurm')
    })
  })

  describe('O1D Interpret the Signs', () => {
    it('draws cards equal to the mana value of the revealed top card', () => {
      const game = table()
      stackLibrary(game, 1, [['Island', 'l1'], ['Island', 'l2'], ['Island', 'l3'], ['Divination', 'd1'], ['Divination', 'd2'], ['Divination', 'd3']])
      const cast = game.cast(1, 'Interpret the Signs', 'signs')
      expect(cast.ok, cast.error).toBe(true)
      finishScry(game)
      drain(game)
      expect(game.seats[0].handCards).toHaveLength(3)
    })
  })

  describe("O1D Barrin's Unmaking", () => {
    it('returns a permanent of the most common color; leaves one that is not', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Craw Wurm', 'wurm')
      game.put(1, 'Hill Giant', 'giant')
      const miss = game.cast(1, "Barrin's Unmaking", 'unmaking', { targetCardId: 'giant' })
      expect(miss.ok, miss.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      const hit = game.cast(1, "Barrin's Unmaking", 'unmaking-2', { targetCardId: 'bears' })
      expect(hit.ok, hit.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[1].handCards)).toContain('bears')
    })
  })

  describe('O1D Sacrifice', () => {
    it('adds {B} equal to the sacrificed creature\'s mana value; can\'t be cast without a creature', () => {
      const game = table()
      game.seats[0].manaCounters = { ...none, black: 1 }
      expect(game.cast(1, 'Sacrifice', 'none').ok).toBe(false)
      game.seats[0].handCards = []
      game.put(1, 'Shivan Dragon', 'dragon')
      game.seats[0].manaCounters = { ...none, black: 1 }
      const cast = game.cast(1, 'Sacrifice', 'sac', {}, { costs: { payments: [{ cardIds: ['dragon'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('dragon')
      expect(game.seats[0].manaCounters.black).toBe(6)
    })
  })
})

describe("o1e-one-missing-line", () => {
  const offered = __imp_offered_2
  // O1E: names with one missing line (round 30, O1).
  const NAMES = ['Guildscorn Ward', 'Unquestioned Authority', 'Custodi Soulcaller', 'Guardian Scalelord',
    'Grizzly Bears', 'Hill Giant', 'Savannah Lions', 'Boros Guildmage', 'Craw Wurm', 'Island', 'Ornithopter', 'Lightning Helix', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const drain = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted !== undefined && typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const canBlock = (game: any, blockerId: string, attackerId: string) =>
    (declareBlocker as any)(game.seats, game.state, 2, blockerId, attackerId, { probe: true }).ok === true

  describe('O1E Guildscorn Ward', () => {
    it('gives protection from multicolored: a multicolored creature can\'t block it, a monocolored one can; no multicolored spell targets it', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Guildscorn Ward', 'ward').attachedToCardId = 'giant'
      game.put(2, 'Boros Guildmage', 'guildmage')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.view(game.onBattlefield(1, 'giant')).keywords).toContain('Protection from multicolored')
      expect(game.cast(2, 'Lightning Helix', 'helix', { targetCardId: 'giant' }).ok).toBe(false)
      attack(game, 'giant')
      runTo(game, 'declareBlockers')
      expect(canBlock(game, 'guildmage', 'giant')).toBe(false)
      expect(canBlock(game, 'bears', 'giant')).toBe(true)
    })
  })

  describe('O1E Unquestioned Authority', () => {
    it('draws a card as it enters and gives protection from creatures (no creature can block it)', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      const cast = game.cast(1, 'Unquestioned Authority', 'authority', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'authority')?.attachedToCardId).toBe('giant')
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' }).ok).toBe(true)
      attack(game, 'giant')
      runTo(game, 'declareBlockers')
      expect(canBlock(game, 'bears', 'giant')).toBe(false)
    })
  })

  describe('O1E Custodi Soulcaller', () => {
    it('returns a creature card with mana value up to the number of players attacked (1 here)', () => {
      const game = table()
      game.put(1, 'Custodi Soulcaller', 'custodi')
      game.put(1, 'Savannah Lions', 'lions', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      attack(game, 'custodi')
      const options = offered(game)
      if (options.length) {
        expect(options).toEqual(['lions'])
        drain(game, ['lions'])
      } else drain(game)
      expect(game.onBattlefield(1, 'lions')).toBeTruthy()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('bears')
      expect(game.view(game.onBattlefield(1, 'custodi')).power).toBe(2)
    })
  })

  describe('O1E Guardian Scalelord', () => {
    it('backup 1 on another creature gives it flying and the attack return (X its power) until end of turn', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      game.put(1, 'Savannah Lions', 'gy-lions', 'graveyardCards')
      const cast = game.cast(1, 'Guardian Scalelord', 'scalelord')
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['bears'])
      expect(game.view(bears).power).toBe(3)
      expect(game.view(bears).keywords).toContain('Flying')
      game.onBattlefield(1, 'scalelord').enteredTurnNumber = 0
      attack(game, 'bears')
      const options = offered(game)
      if (options.length) {
        expect(options).toEqual(['gy-lions'])
        drain(game, ['gy-lions'])
      } else drain(game)
      expect(game.onBattlefield(1, 'gy-lions')).toBeTruthy()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('gy-giant')
    })
    it('its own attack returns a nonland permanent card with mana value up to its power, not a land', () => {
      const game = table()
      game.put(1, 'Guardian Scalelord', 'scalelord')
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      game.put(1, 'Island', 'gy-island', 'graveyardCards')
      game.put(1, 'Craw Wurm', 'gy-wurm', 'graveyardCards')
      attack(game, 'scalelord')
      const options = offered(game)
      if (options.length) {
        expect(options).toEqual(['gy-bears'])
        drain(game, ['gy-bears'])
      } else drain(game)
      expect(game.onBattlefield(1, 'gy-bears')).toBeTruthy()
      dealCombatDamage(game)
    })
  })
})

describe("o1f-one-missing-line", () => {
  // O1F: names with one missing line (round 30, O1).
  const NAMES = ['Sand Golem', 'Urza, Lord High Artificer', "Runner's Bane", 'Chameleon, Master of Disguise',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Sol Ring', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const drain = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted !== undefined && typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }

  describe('O1F Sand Golem', () => {
    it('returns from the graveyard with a +1/+1 counter at the next end step after an opponent makes you discard it', () => {
      const game = table()
      game.put(1, 'Sand Golem', 'golem', 'graveyardCards')
      game.trigger([{ type: 'card-discarded', cardId: 'golem', seatId: 1, causedByOpponent: true }])
      drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('golem')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(game)
      const golem = game.onBattlefield(1, 'golem')
      expect(golem).toBeTruthy()
      expect([game.view(golem).power, game.view(golem).toughness]).toEqual([4, 4])
    })
    it('does nothing when you discard it yourself', () => {
      const game = table()
      game.put(1, 'Sand Golem', 'golem', 'graveyardCards')
      game.trigger([{ type: 'card-discarded', cardId: 'golem', seatId: 1, causedByOpponent: false }])
      drain(game)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(game)
      expect(game.onBattlefield(1, 'golem')).toBeUndefined()
    })
  })

  describe('O1F Urza, Lord High Artificer', () => {
    it('creates a Construct that counts artifacts; taps an untapped artifact for {U}; not without one', () => {
      const game = table()
      const cast = game.cast(1, 'Urza, Lord High Artificer', 'urza')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      const construct = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(construct).toBeTruthy()
      expect(game.view(construct).power).toBe(1)
      game.seats[0].manaCounters = { ...none }
      const ring = game.put(1, 'Sol Ring', 'ring')
      expect(game.view(construct).power).toBe(2)
      const mana = game.activate('urza', { index: 0, additional: ['ring'] })
      expect(mana.ok, mana.error).toBe(true)
      if (game.state.stack.length) drain(game)
      expect(game.seats[0].manaCounters.blue).toBe(1)
      expect(ring.rotation).toBe(90)
      expect(game.activate('urza', { index: 0, additional: ['ring'] }).ok).toBe(false)
    })
    it('{5}: exiles the top card after a shuffle, playable for free this turn', () => {
      const game = table()
      game.put(1, 'Urza, Lord High Artificer', 'urza')
      const done = game.activate('urza', { index: 1 })
      expect(done.ok, done.error).toBe(true)
      drain(game)
      expect(game.seats[0].exileCards).toHaveLength(1)
      expect(game.seats[0].exileCards[0].landImpulsePermission?.kind).toBe('play')
    })
  })

  describe("O1F Runner's Bane", () => {
    it('enchants only a creature with power 3 or less, taps it, and it doesn\'t untap', () => {
      const game = table()
      game.put(2, 'Craw Wurm', 'wurm')
      const giant = game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, "Runner's Bane", 'bane-1', { targetCardId: 'wurm' }).ok).toBe(false)
      game.seats[0].handCards = []
      const cast = game.cast(1, "Runner's Bane", 'bane', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'bane')?.attachedToCardId).toBe('giant')
      expect(giant.rotation).toBe(90)
      expect(game.view(giant).doesNotUntap).toBe(true)
    })
  })

  describe('O1F Chameleon, Master of Disguise', () => {
    it('may enter as a copy of a creature you control, named Chameleon, Master of Disguise', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Craw Wurm', 'wurm')
      const cast = game.cast(1, 'Chameleon, Master of Disguise', 'chameleon')
      expect(cast.ok, cast.error).toBe(true)
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      drain(game, [{ cardIds: ['giant'] }])
      if (options.length) expect(options).not.toContain('wurm')
      const chameleon = game.onBattlefield(1, 'chameleon')
      expect(chameleon.name).toBe('Chameleon, Master of Disguise')
      expect([game.view(chameleon).power, game.view(chameleon).toughness]).toEqual([3, 3])
    })
    it('enters as itself when you decline', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Chameleon, Master of Disguise', 'chameleon').ok).toBe(true)
      drain(game, [{ cardIds: [] }])
      expect([game.view(game.onBattlefield(1, 'chameleon')).power]).toEqual([2])
    })
  })
})

describe("o1g-one-missing-line", () => {
  // O1G: names with one missing line (round 30, O1).
  const NAMES = ['Into the Night', 'Divergent Transformations', 'Sandman, Shifting Scoundrel',
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Savannah Lions', 'Forest', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const drain = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted !== undefined && typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }

  describe('O1G Into the Night', () => {
    it('makes it night; discarding two cards draws three', () => {
      const game = table()
      game.put(1, 'Island', 'h1', 'handCards')
      game.put(1, 'Forest', 'h2', 'handCards')
      const cast = game.cast(1, 'Into the Night', 'night')
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['h1', 'h2'])
      expect(game.state.dayNight).toBe('night')
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.seats[0].handCards).toHaveLength(3)
    })
    it('discarding nothing draws one', () => {
      const game = table()
      game.put(1, 'Island', 'h1', 'handCards')
      expect(game.cast(1, 'Into the Night', 'night').ok).toBe(true)
      drain(game, ['decline'])
      expect(game.ids(game.seats[0].handCards)).toContain('h1')
      expect(game.seats[0].handCards).toHaveLength(2)
    })
  })

  describe('O1G Divergent Transformations', () => {
    it('exiles two target creatures; each controller puts the first creature card revealed onto the battlefield', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Savannah Lions', 'lions')
      game.seats[0].mainDeck = [game.put(1, 'Island', 'l1a', 'exileCards'), game.put(1, 'Craw Wurm', 'wurm-1', 'exileCards'), game.put(1, 'Island', 'l1b', 'exileCards')]
      game.seats[1].mainDeck = [game.put(2, 'Hill Giant', 'giant-2', 'exileCards'), game.put(2, 'Island', 'l2a', 'exileCards')]
      game.seats[0].exileCards = []; game.seats[1].exileCards = []
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 5 }
      const cast = game.cast(1, 'Divergent Transformations', 'div', { targetCardIds: ['bears', 'lions'] })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].exileCards)).toContain('bears')
      expect(game.ids(game.seats[1].exileCards)).toContain('lions')
      expect(game.onBattlefield(1, 'wurm-1')).toBeTruthy()
      expect(game.onBattlefield(2, 'giant-2')).toBeTruthy()
      expect(game.seats[0].mainDeck).toHaveLength(2)
    })
    it('needs two target creatures', () => {
      const game = table()
      game.put(2, 'Savannah Lions', 'lions')
      expect(game.cast(1, 'Divergent Transformations', 'div', { targetCardIds: ['lions'] }).ok).toBe(false)
    })
  })

  describe('O1G Sandman, Shifting Scoundrel', () => {
    it('is as big as your land count and returns from the graveyard with a target land card, both tapped', () => {
      const game = table()
      game.put(1, 'Forest', 'f1')
      game.put(1, 'Forest', 'f2')
      const sandman = game.put(1, 'Sandman, Shifting Scoundrel', 'sandman')
      expect([game.view(sandman).power, game.view(sandman).toughness]).toEqual([2, 2])
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'sandman')
      game.seats[0].graveyardCards.push(sandman)
      game.put(1, 'Mountain', 'gy-land', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      expect(game.activate('sandman', { targetCardId: 'gy-bears' }).ok).toBe(false)
      const done = game.activate('sandman', { targetCardId: 'gy-land' })
      expect(done.ok, done.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'sandman')?.rotation).toBe(90)
      expect(game.onBattlefield(1, 'gy-land')?.rotation).toBe(90)
      expect(game.view(game.onBattlefield(1, 'sandman')).power).toBe(3)
    })
  })
})

describe("o20a-artifacts-and-equipment", () => {
  // O20A: Goblin Tinkerer, Vulshok Battlemaster.
  const NAMES = ['Goblin Tinkerer', 'Vulshok Battlemaster', 'Juggernaut', 'Sol Ring', 'Short Sword', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O20A Goblin Tinkerer', () => {
    it('destroys the artifact and takes damage equal to its mana value', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Goblin Tinkerer', 'tinkerer'); ready(game, 'tinkerer'); game.put(2, 'Sol Ring', 'ring')
      game.act('tinkerer', { targetCardId: 'ring' })
      expect(game.zone(2, 'graveyardCards')).toContain('ring')
      expect(game.find('tinkerer').damageMarked ?? 0).toBe(1)
    })
    it('dies to the damage when the artifact has a high mana value', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Goblin Tinkerer', 'tinkerer'); ready(game, 'tinkerer'); game.put(2, 'Juggernaut', 'jug')
      game.act('tinkerer', { targetCardId: 'jug' })
      expect(game.zone(1, 'graveyardCards')).toContain('tinkerer')
    })
    it('cannot target a nonartifact permanent', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Goblin Tinkerer', 'tinkerer'); ready(game, 'tinkerer'); game.put(2, 'Grizzly Bears', 'bears')
      expect(game.activate('tinkerer', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('O20A Vulshok Battlemaster', () => {
    it('attaches every Equipment on the battlefield to it, whoever controls them', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Short Sword', 'mine'); game.put(2, 'Short Sword', 'theirs')
      game.enter('Vulshok Battlemaster', 'master'); game.drain()
      expect(game.find('mine').attachedToCardId).toBe('master')
      expect(game.find('theirs').attachedToCardId).toBe('master')
      expect(game.seatOf('theirs')).toBe(2)
    })
  })
})

describe("o20b-colored-cost-reductions", () => {
  // O20B: Edgewalker, Ragemonger, Morophon, the Boundless: colored-only cost reductions.
  const NAMES = ['Edgewalker', 'Ragemonger', 'Morophon, the Boundless', 'Elvish Healer', 'Grisly Survivor', 'Glint-Horn Buccaneer', 'Sardian Cliffstomper', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pool = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
  const castWith = (game: any, name: string, mana: Record<string, number>) => {
    pool(game, mana)
    return game.castRaw(1, name, `${name}-spell`, {}, {})
  }

  describe('O20B colored-only cost reductions', () => {
    it('Edgewalker: a Cleric spell costs {W}{B} less in colored mana only', () => {
      const game = familyTable(cards) as any
      expect(castWith(game, 'Elvish Healer', { colorless: 2 }).ok).toBe(false)
      game.put(1, 'Edgewalker', 'edge')
      expect(castWith(game, 'Elvish Healer', { colorless: 2 }).ok).toBe(true)
    })
    it('Edgewalker: the generic part is not reduced and a non-Cleric spell is not reduced', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Edgewalker', 'edge')
      expect(castWith(game, 'Elvish Healer', { colorless: 1 }).ok).toBe(false)
      expect(castWith(game, 'Grizzly Bears', { green: 1 }).ok).toBe(false)
    })
    it('Ragemonger: a Minotaur spell costs {B}{R} less in colored mana only', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ragemonger', 'rage')
      expect(castWith(game, 'Sardian Cliffstomper', { colorless: 1 }).ok).toBe(true)
      const third = familyTable(cards) as any
      third.put(1, 'Ragemonger', 'rage')
      expect(castWith(third, 'Glint-Horn Buccaneer', { red: 1, colorless: 1 }).ok).toBe(true)
      const second = familyTable(cards) as any
      second.put(1, 'Ragemonger', 'rage')
      expect(castWith(second, 'Grisly Survivor', { colorless: 1 }).ok).toBe(false)
      expect(castWith(second, 'Grisly Survivor', { colorless: 2 }).ok).toBe(true)
    })
    it('Morophon: spells of the chosen type cost one of each color less; other creatures of the type get +1/+1', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Morophon, the Boundless', 'moro').chosenCreatureType = 'Cleric'
      expect(castWith(game, 'Elvish Healer', { colorless: 2 }).ok).toBe(true)
      expect(castWith(game, 'Glint-Horn Buccaneer', { red: 1 }).ok).toBe(false)
      game.put(1, 'Elvish Healer', 'healer')
      const healer = game.view(game.find('healer'))
      expect([healer.power, healer.toughness]).toEqual([2, 3])
      const moro = game.view(game.find('moro'))
      expect([moro.power, moro.toughness]).toEqual([6, 6])
    })
  })
})

describe("o20b-comet-storm", () => {
  // O20B: Comet Storm.
  const NAMES = ['Comet Storm', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Comet Storm').keywordCosts = { Multikicker: { generic: 1 } }
  })

  const setup = () => {
    const game = familyTable(cards) as any
    game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
    return game
  }

  describe('O20B Comet Storm', () => {
    it('deals X damage to one target when it is not kicked', () => {
      const game = setup()
      game.run('Comet Storm', { targetCardIds: ['giant'] }, { xValue: 3 })
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })
    it('deals X damage to each of the targets: one more for each kick, a player included', () => {
      const game = setup()
      game.run('Comet Storm', { targetCardIds: ['giant', 'bears'], targetSeatIds: [2] }, { xValue: 3, multikickerCount: 2 })
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['giant', 'bears']))
      expect(game.seats[1].lifeTotal).toBe(game.seats[0].lifeTotal - 3)
    })
    it('does not accept more targets than one plus the kicks', () => {
      const game = setup()
      expect(game.cast('Comet Storm', { targetCardIds: ['giant', 'bears'] }, { xValue: 1, multikickerCount: 0 }).ok).toBe(false)
      expect(game.cast('Comet Storm', { targetCardIds: ['giant'] }, { xValue: 1, multikickerCount: 1 }).ok).toBe(false)
      expect(game.cast('Comet Storm', { targetCardIds: ['giant', 'bears'] }, { xValue: 1, multikickerCount: 1 }).ok).toBe(true)
    })
  })
})

describe("o20b-council-guardian", () => {
  // O20B: Council Guardian.
  const NAMES = ['Council Guardian', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const protections = (game: any) => game.view(game.find('guardian')).keywords.filter((keyword: string) => /^Protection from/i.test(keyword)).sort()

  describe('O20B Council Guardian', () => {
    it('gains protection from the color with the most votes only', () => {
      const game = familyTable(cards) as any
      game.enter('Council Guardian', 'guardian'); game.drain(['blue', 'blue'])
      expect(protections(game)).toEqual(['Protection from blue'])
    })
    it('gains protection from each color tied for the most votes, not from the others', () => {
      const game = familyTable(cards) as any
      game.enter('Council Guardian', 'guardian'); game.drain(['red', 'green'])
      expect(protections(game)).toEqual(['Protection from green', 'Protection from red'])
    })
    it('keeps the protection as long as it stays on the battlefield (not only this turn)', () => {
      const game = familyTable(cards) as any
      game.enter('Council Guardian', 'guardian'); game.drain(['black', 'black'])
      game.endTurn()
      expect(protections(game)).toEqual(['Protection from black'])
    })
  })
})

describe("o20b-expropriate", () => {
  // O20B: Expropriate.
  const NAMES = ['Expropriate', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O20B Expropriate', () => {
    it('takes an extra turn for each time vote and nothing for money when both vote time; exiles itself', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Expropriate', {}, {}, ['Time', 'Time'])
      expect((game.state.extraTurnSeatIds ?? []).length).toBe(2)
      expect(game.seatOf('bears')).toBe(2)
      expect(game.zone(1, 'exileCards')).toContain('Expropriate-spell')
    })
    it('gains control of a permanent the voter owns for each money vote, and no extra turn for it', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'mine')
      game.run('Expropriate', {}, {}, ['Time', 'Money'])
      expect((game.state.extraTurnSeatIds ?? []).length).toBe(1)
      expect(game.seatOf('bears')).toBe(1)
      expect(game.seatOf('mine')).toBe(1)
    })
  })
})

describe("o20b-grave-sifter", () => {
  // O20B: Grave Sifter.
  const NAMES = ['Grave Sifter', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Elvish Mystic', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('O20B Grave Sifter', () => {
    it('lets each player return their own cards of the type they chose', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Llanowar Elves', 'myElf', 'graveyardCards'); game.put(1, 'Hill Giant', 'myGiant', 'graveyardCards')
      game.put(2, 'Hill Giant', 'theirGiant', 'graveyardCards'); game.put(2, 'Elvish Mystic', 'theirElf', 'graveyardCards')
      game.enter('Grave Sifter', 'sifter'); game.drain(['Elf', ['myElf'], 'Giant', ['theirGiant']])
      expect(game.zone(1, 'handCards')).toContain('myElf'); expect(game.zone(1, 'graveyardCards')).toContain('myGiant')
      expect(game.zone(2, 'handCards')).toContain('theirGiant'); expect(game.zone(2, 'graveyardCards')).toContain('theirElf')
    })
    it('offers only cards of the chosen type and may return none', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'myGiant', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.enter('Grave Sifter', 'sifter'); game.drain(['Giant', [], 'Bear'])
      expect(game.zone(1, 'handCards')).not.toContain('myGiant'); expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
  })
})

describe("o20b-join-forces", () => {
  // O20B: Minds Aglow, Shared Trauma.
  const NAMES = ['Minds Aglow', 'Shared Trauma', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const filled = () => {
    const game = familyTable(cards) as any
    for (const seat of game.seats) for (let index = 0; index < 20; index += 1) game.put(seat.id, 'Island', `lib${seat.id}-${index}`, 'mainDeck')
    return game
  }

  describe('O20B join forces', () => {
    it('Minds Aglow: every player draws the total mana paid by all players', () => {
      const game = filled()
      const hands = game.seats.map((seat: any) => seat.handCards.length)
      game.run('Minds Aglow', {}, {}, ['2', 'pay', '1', 'pay'])
      expect(game.seats[0].handCards.length).toBe(hands[0] + 3)
      expect(game.seats[1].handCards.length).toBe(hands[1] + 3)
    })
    it('Minds Aglow: nobody paying draws nothing', () => {
      const game = filled()
      const hands = game.seats.map((seat: any) => seat.handCards.length)
      game.run('Minds Aglow', {}, {}, ['0', '0'])
      expect(game.seats[1].handCards.length).toBe(hands[1])
    })
    it('Shared Trauma: every player mills the total mana paid', () => {
      const game = filled()
      game.run('Shared Trauma', {}, {}, ['0', '4', 'pay'])
      expect(game.seats[0].graveyardCards.length).toBe(5)
      expect(game.seats[1].graveyardCards.length).toBe(4)
    })
  })
})

describe("o20c-aura-and-sweep", () => {
  // O20C: Uncontrolled Infestation, Cut the Tethers.
  const NAMES = ['Uncontrolled Infestation', 'Cut the Tethers', 'Steam Vents', 'Mountain', 'Grizzly Bears', 'Spectral Sailor', 'Scorched Rusalka', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  describe('O20C Uncontrolled Infestation', () => {
    it('destroys the enchanted nonbasic land when it becomes tapped', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Steam Vents', 'vents')
      game.run('Uncontrolled Infestation', { targetCardId: 'vents' })
      game.find('vents').rotation = 90
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'vents', seatId: 2 }]); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('vents')
    })
    it('cannot enchant a basic land or a nonland permanent', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Mountain', 'mountain'); game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Uncontrolled Infestation', { targetCardId: 'mountain' }).ok).toBe(false)
      expect(game.cast('Uncontrolled Infestation', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe('O20C Cut the Tethers', () => {
    it('returns each Spirit to its owner\'s hand unless that player pays {3}; other creatures stay', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Spectral Sailor', 'mine'); game.put(2, 'Spectral Sailor', 'paid'); game.put(2, 'Scorched Rusalka', 'unpaid'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Cut the Tethers', {}, {}, ['decline', 'pay', 'decline'])
      expect(game.zone(1, 'handCards')).toContain('mine')
      expect(game.zone(2, 'battlefieldCards')).toContain('paid')
      expect(game.zone(2, 'handCards')).toContain('unpaid')
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })
    it('asks the owner, not the controller, and returns the Spirit to the owner\'s hand', () => {
      const game = familyTable(cards) as any
      const stolen = game.put(1, 'Spectral Sailor', 'stolen'); stolen.ownerSeatId = 2
      game.run('Cut the Tethers', {}, {}, ['decline'])
      expect(game.zone(2, 'handCards')).toContain('stolen')
      expect(game.zone(1, 'handCards')).not.toContain('stolen')
    })
    it('an unspirited board changes nothing', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Cut the Tethers')
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })
  })
})
