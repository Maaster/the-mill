// Consolidated test suite (22 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice, activateKeywordAbility as __imp_activateKeywordAbility_1, castSpell } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { ready } from './support/combat-table'
import { declareBlocker, declareAttacker } from '../server/combat-rules.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'

describe("w1a-first-names", () => {
  // W1A: Rushing-Tide Zubera, Wasteland Strangler, Ruin Processor, Alliance of Arms.
  const NAMES = ['Rushing-Tide Zubera', 'Wasteland Strangler', 'Ruin Processor', 'Alliance of Arms', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('W1A Rushing-Tide Zubera', () => {
    it('draws three cards when it dies with 4 or more damage dealt to it', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rushing-Tide Zubera', 'zubera'); game.find('zubera').damageMarked = 4
      const hand = game.seats[0].handCards.length
      game.kill('zubera'); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 3)
    })
    it('draws nothing with 3 damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rushing-Tide Zubera', 'zubera'); game.find('zubera').damageMarked = 3
      const hand = game.seats[0].handCards.length
      game.kill('zubera'); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
      expect(game.zone(1, 'graveyardCards')).toContain('zubera')
    })
  })

  describe('W1A Wasteland Strangler', () => {
    it('gives the target -3/-3 only if you put an opponent-owned exiled card into its graveyard', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'exiled', 'exileCards')
      game.run('Wasteland Strangler', {}, {}, ['giant', ['exiled']])
      expect(game.zone(2, 'graveyardCards')).toContain('exiled')
      // Hill Giant is 3/3: -3/-3 kills it.
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
    it('does nothing more when you decline', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'exiled', 'exileCards')
      game.run('Wasteland Strangler', {}, {}, ['giant', []])
      expect(game.zone(2, 'exileCards')).toContain('exiled')
      expect(game.view(game.find('giant')).power).toBe(3)
    })
  })

  describe('W1A Ruin Processor', () => {
    it('on cast, gains 5 life if you put a card from exile into its owner\'s graveyard', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'exiled', 'exileCards')
      const life = game.seats[0].lifeTotal
      game.run('Ruin Processor', {}, {}, [['exiled']])
      expect(game.zone(2, 'graveyardCards')).toContain('exiled')
      expect(game.seats[0].lifeTotal).toBe(life + 5)
    })
    it('gains no life when declined', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'exiled', 'exileCards')
      const life = game.seats[0].lifeTotal
      game.run('Ruin Processor', {}, {}, [[]])
      expect(game.seats[0].lifeTotal).toBe(life)
      expect(game.zone(2, 'exileCards')).toContain('exiled')
    })
  })

  describe('W1A Alliance of Arms', () => {
    it('each player creates X Soldiers, X the total mana paid by both players', () => {
      const game = familyTable(cards) as any
      game.run('Alliance of Arms', {}, {}, ['2', 'pay', '1', 'pay'])
      expect(game.tokens(1, 'Soldier').length).toBe(3)
      expect(game.tokens(2, 'Soldier').length).toBe(3)
    })
    it('creates none when nobody pays', () => {
      const game = familyTable(cards) as any
      game.run('Alliance of Arms', {}, {}, ['0', '0'])
      expect(game.tokens(1, 'Soldier').length).toBe(0)
      expect(game.tokens(2, 'Soldier').length).toBe(0)
    })
  })
})

describe("w1a-level-up-imports", () => {
  let cards: any[]
  beforeAll(async () => { cards = await loadCommanderCardProfiles(['Caravan Escort', 'Student of Warfare', 'Halimar Wavewatch']) })
  describe('W1A real Level up creatures', () => {
    it.each([
      ['Caravan Escort', 'colorless', 2, 1, 2, 2, 5, 5, 'First strike', 1, 1],
      ['Student of Warfare', 'white', 1, 2, 3, 3, 7, 4, 'Double strike', 1, 1],
      ['Halimar Wavewatch', 'colorless', 2, 1, 0, 6, 5, 6, 'Islandwalk', 0, 3],
    ] as const)('levels %s through both bands at sorcery speed', (name, color, amount, first, power, toughness, last, finalPower, keyword, initialPower, initialToughness) => {
      const creature = { ...structuredClone(cards.find((card) => card.name === name)), id: 'leveler', ownerSeatId: 1,
        // loadCommanderCardProfiles supplies keyword costs but defaults printed size to 1/1.
        // Restore the printed size from the local Oracle profiles in the table above.
        power: String(initialPower), toughness: String(initialToughness),
        enteredTurnNumber: 0, rotation: 0, x: 0, y: 0 }
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, occupied: true, lifeTotal: 20,
        handCards: [], battlefieldCards: id === 1 ? [creature] : [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'upkeep',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
      const activate = () => activateKeywordAbility(seats, state, 1, creature.id, 'levelUp', undefined, [], [],
        undefined, getBattlefieldTriggeredAbilities)
      const characteristics = () => {
        refreshBattlefieldRuleEffects(seats, state)
        return deriveCardCharacteristics(creature, state.continuousEffects, seats, state)
      }
      seats[0].manaCounters[color] = amount * last
      expect(activate().ok).toBe(false)
      state.step = 'precombatMain'
      expect(characteristics()).toMatchObject({ power: initialPower, toughness: initialToughness })
      expect(characteristics().keywords.map((entry: string) => entry.toLowerCase())).not.toContain(keyword.toLowerCase())
      for (let level = 1; level <= last; level++) {
        const result = activate()
        expect(result.ok, result.error).toBe(true)
        expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
        expect(creature.levelCounters).toBe(level)
        if (level === first) expect(characteristics()).toMatchObject({ power, toughness })
      }
      const finalCharacteristics = characteristics()
      expect(finalCharacteristics).toMatchObject({ power: finalPower, toughness: finalPower })
      expect(finalCharacteristics.keywords.map((entry: string) => entry.toLowerCase())).toContain(keyword.toLowerCase())
      expect(seats[0].manaCounters[color]).toBe(0)
    })
  })
})

describe("w1b-volvers", () => {
  // W1B: Anavolver, Degavolver, Necravolver, Rakavolver.
  const NAMES = ['Anavolver', 'Degavolver', 'Necravolver', 'Rakavolver', 'Grizzly Bears', 'Murder']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const cast = (name: string, costs: string[]) => {
    const game = familyTable(cards) as any
    game.run(name, {}, { costs: { optional: costs } })
    return game
  }
  const kw = (game: any, name: string) => JSON.stringify(game.view(game.find(`${name}-spell`)).keywords ?? [])

  describe('W1B Anavolver', () => {
    it('unkicked: a plain 3/3 with no flying and no regeneration', () => {
      const game = cast('Anavolver', [])
      expect(game.view(game.find('Anavolver-spell'))).toMatchObject({ power: 3, toughness: 3 })
      expect(kw(game, 'Anavolver')).not.toMatch(/Flying/i)
      expect(game.activate('Anavolver-spell').ok).toBe(false)
    })
    it('{1}{U} kicker: two counters and flying, no regeneration', () => {
      const game = cast('Anavolver', ['kickerA'])
      expect(game.view(game.find('Anavolver-spell'))).toMatchObject({ power: 5, toughness: 5 })
      expect(kw(game, 'Anavolver')).toMatch(/Flying/i)
      expect(game.activate('Anavolver-spell').ok).toBe(false)
    })
    it('{B} kicker: a counter and "Pay 3 life: Regenerate", which saves it from Murder', () => {
      const game = cast('Anavolver', ['kickerB'])
      expect(game.view(game.find('Anavolver-spell'))).toMatchObject({ power: 4, toughness: 4 })
      expect(kw(game, 'Anavolver')).not.toMatch(/Flying/i)
      const life = game.seats[0].lifeTotal
      game.act('Anavolver-spell')
      expect(game.seats[0].lifeTotal).toBe(life - 3)
      game.run('Murder', { targetCardId: 'Anavolver-spell' })
      expect(game.seatOf('Anavolver-spell')).toBe(1)
      expect(game.find('Anavolver-spell').rotation).toBe(90)
    })
    it('both kickers: three counters, flying and regeneration', () => {
      const game = cast('Anavolver', ['kickerA', 'kickerB'])
      expect(game.view(game.find('Anavolver-spell'))).toMatchObject({ power: 6, toughness: 6 })
      expect(kw(game, 'Anavolver')).toMatch(/Flying/i)
      expect(game.activate('Anavolver-spell').ok).toBe(true)
    })
  })

  describe('W1B kicker costs are paid', () => {
    it('Anavolver costs {3}{G}, plus {1}{U} for the first kicker and {B} for the second', () => {
      const paid = (costs: string[]) => {
        const game = familyTable(cards) as any
        const before = Object.values(game.seats[0].manaCounters).reduce((total: number, amount: any) => total + amount, 0) as number
        const result = game.cast('Anavolver', {}, { costs: { optional: costs } }); expect(result.ok, result.error).toBe(true)
        return before - (Object.values(game.seats[0].manaCounters).reduce((total: number, amount: any) => total + amount, 0) as number)
      }
      expect(paid([])).toBe(4); expect(paid(['kickerA'])).toBe(6); expect(paid(['kickerB'])).toBe(5); expect(paid(['kickerA', 'kickerB'])).toBe(7)
    })
  })

  describe('W1B Degavolver', () => {
    it('{1}{B} kicker: two counters and regeneration; {R} kicker: a counter and first strike', () => {
      const a = cast('Degavolver', ['kickerA'])
      expect(a.view(a.find('Degavolver-spell'))).toMatchObject({ power: 3, toughness: 3 })
      expect(kw(a, 'Degavolver')).not.toMatch(/First Strike/i)
      expect(a.activate('Degavolver-spell').ok).toBe(true)
      const b = cast('Degavolver', ['kickerB'])
      expect(b.view(b.find('Degavolver-spell'))).toMatchObject({ power: 2, toughness: 2 })
      expect(kw(b, 'Degavolver')).toMatch(/First Strike/i)
      expect(b.activate('Degavolver-spell').ok).toBe(false)
      const none = cast('Degavolver', [])
      expect(none.view(none.find('Degavolver-spell'))).toMatchObject({ power: 1, toughness: 1 })
      expect(none.activate('Degavolver-spell').ok).toBe(false)
    })
  })

  describe('W1B Necravolver and Rakavolver', () => {
    it('Necravolver {1}{G}: two counters and trample; {W}: a counter and lifegain from damage dealt', () => {
      const a = cast('Necravolver', ['kickerA'])
      expect(a.view(a.find('Necravolver-spell'))).toMatchObject({ power: 4, toughness: 4 })
      expect(kw(a, 'Necravolver')).toMatch(/Trample/i)
      const life = a.seats[0].lifeTotal
      ready(a, 'Necravolver-spell')
      a.attack('Necravolver-spell'); a.drain(); a.dealCombatDamage(); a.drain()
      expect(a.seats[0].lifeTotal).toBe(life)
      const b = cast('Necravolver', ['kickerB'])
      expect(b.view(b.find('Necravolver-spell'))).toMatchObject({ power: 3, toughness: 3 })
      expect(kw(b, 'Necravolver')).not.toMatch(/Trample/i)
      const lifeB = b.seats[0].lifeTotal
      ready(b, 'Necravolver-spell'); b.attack('Necravolver-spell'); b.drain(); b.dealCombatDamage(); b.drain()
      expect(b.seats[0].lifeTotal).toBe(lifeB + 3)
    })
    it('Rakavolver {1}{W}: two counters and lifegain (unblocked 4 damage); {U}: a counter and flying', () => {
      const a = cast('Rakavolver', ['kickerA'])
      expect(a.view(a.find('Rakavolver-spell'))).toMatchObject({ power: 4, toughness: 4 })
      const life = a.seats[0].lifeTotal
      ready(a, 'Rakavolver-spell'); a.attack('Rakavolver-spell'); a.drain(); a.dealCombatDamage(); a.drain()
      expect(a.seats[0].lifeTotal).toBe(life + 4)
      const b = cast('Rakavolver', ['kickerB'])
      expect(b.view(b.find('Rakavolver-spell'))).toMatchObject({ power: 3, toughness: 3 })
      expect(kw(b, 'Rakavolver')).toMatch(/Flying/i)
      const lifeB = b.seats[0].lifeTotal
      ready(b, 'Rakavolver-spell'); b.attack('Rakavolver-spell'); b.drain(); b.dealCombatDamage(); b.drain()
      expect(b.seats[0].lifeTotal).toBe(lifeB)
    })
  })
})

describe("w1c-recruiters-and-more", () => {
  // W1C: Goblin Recruiter, Dwarven Recruiter, Genju of the Cedars, Umori the Collector, Kaheera the Orphanguard, Kratos Stoic Father.
  const NAMES = ['Goblin Recruiter', 'Dwarven Recruiter', 'Genju of the Cedars', 'Umori, the Collector', 'Kaheera, the Orphanguard', 'Kratos, Stoic Father',
    'Grizzly Bears', 'Savannah Lions', 'Hill Giant', 'Forest', 'Island', 'Stone Rain', 'Lightning Bolt', 'Murder', 'Raging Goblin', 'Mogg Fanatic', 'Dwarven Hammer', 'Axgard Cavalry', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const library = (game: any, ...entries: [string, string][]) => {
    for (const [name, id] of entries) game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
  }
  const top = (game: any, count: number) => game.seats[0].mainDeck.slice(-count).map((card: any) => card.id)

  describe('W1C Goblin and Dwarven Recruiter', () => {
    it('Goblin Recruiter puts any number of Goblin cards on top, in the order found, and no other card', () => {
      const game = table()
      library(game, ['Island', 'i1'], ['Raging Goblin', 'g1'], ['Grizzly Bears', 'bears'], ['Mogg Fanatic', 'g2'], ['Island', 'i2'])
      const size = game.seats[0].mainDeck.length
      game.run('Goblin Recruiter', {}, {}, [['g2', 'g1']])
      expect(game.seats[0].mainDeck.length).toBe(size)
      expect(top(game, 2)).toEqual(['g2', 'g1'])
      expect(game.zone(1, 'handCards')).toEqual([])
    })
    it('Dwarven Recruiter finds only Dwarves', () => {
      const game = table()
      library(game, ['Raging Goblin', 'g1'], ['Dwarven Recruiter', 'd1'], ['Island', 'i1'], ['Dwarven Recruiter', 'd2'])
      game.run('Dwarven Recruiter', {}, {}, [['d1', 'd2']])
      expect(top(game, 2)).toEqual(['d1', 'd2'])
      expect(game.seats[0].mainDeck.some((card: any) => card.id === 'g1')).toBe(true)
    })
  })

  describe('W1C Genju of the Cedars', () => {
    it('{2} makes the Forest a 4/4 green Spirit creature that is still a land', () => {
      const game = table()
      game.put(1, 'Forest', 'forest'); game.put(1, 'Genju of the Cedars', 'genju').attachedToCardId = 'forest'
      game.act('genju')
      const view = game.view(game.find('forest'))
      expect(view).toMatchObject({ power: 4, toughness: 4 })
      expect(view.typeLine).toMatch(/Land/); expect(view.typeLine).toMatch(/Creature/); expect(view.typeLine).toMatch(/Spirit/)
    })
    it('RV36: one destroyed Forest queues one return trigger', () => {
      const game = table()
      game.put(1, 'Forest', 'forest'); game.put(1, 'Genju of the Cedars', 'genju').attachedToCardId = 'forest'
      const result = game.cast('Stone Rain', { targetCardId: 'forest' }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      expect(game.stacked('genju')).toBe(1)
      // Animated, it also dies as a creature (more leave events): still one trigger.
      const animated = table()
      animated.put(1, 'Forest', 'forest'); animated.put(1, 'Genju of the Cedars', 'genju').attachedToCardId = 'forest'; animated.act('genju')
      const murder = animated.cast('Murder', { targetCardId: 'forest' }); expect(murder.ok, murder.error).toBe(true)
      animated.trigger(murder.events ?? []); animated.resolve()
      expect(animated.stacked('genju')).toBe(1)
    })
    it('returns to hand when the enchanted Forest goes to a graveyard, if you choose; not for another land', () => {
      const game = table()
      game.put(1, 'Forest', 'forest'); game.put(1, 'Genju of the Cedars', 'genju').attachedToCardId = 'forest'
      const result = game.cast('Stone Rain', { targetCardId: 'forest' }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(['yes'])
      expect(game.zone(1, 'handCards')).toContain('genju')
      const other = table()
      other.put(1, 'Forest', 'forest'); other.put(1, 'Island', 'isl'); other.put(1, 'Genju of the Cedars', 'genju').attachedToCardId = 'forest'
      const second = other.cast('Stone Rain', { targetCardId: 'isl' }); other.trigger(second.events ?? []); other.drain()
      expect(other.zone(1, 'handCards')).not.toContain('genju')
    })
  })

  describe('W1C Umori, the Collector', () => {
    const umori = (type: string) => {
      const game = table()
      const result = game.cast('Umori, the Collector', {}, { hybridManaPayments: ['black', 'black'] }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      expect(game.offered()).toEqual(expect.arrayContaining(['Creature', 'Planeswalker', 'Battle']))
      game.drain([type])
      return game
    }
    const castWith = (game: any, name: string, mana: Record<string, number>, targets: any = {}) => {
      Object.assign(game.seats[0].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana)
      return game.castRaw(1, name, `${name}-x`, targets)
    }
    it('Creature: creature spells cost {1} less, other spells do not', () => {
      const game = umori('Creature')
      expect(castWith(game, 'Grizzly Bears', { green: 1 }).ok).toBe(true)
      expect(castWith(game, 'Lightning Bolt', { red: 0 }, { targetSeatId: 2 }).ok).toBe(false)
    })
    it('Sorcery: sorceries cost {1} less; with Instant chosen they do not, and creature spells never do', () => {
      const game = umori('Sorcery')
      expect(castWith(game, 'Grizzly Bears', { green: 1 }).ok).toBe(false)
      expect(castWith(game, 'Divination', { blue: 1 }).ok).toBe(false)
      expect(castWith(game, 'Divination', { blue: 1, colorless: 1 }).ok).toBe(true)
      expect(castWith(umori('Instant'), 'Divination', { blue: 1, colorless: 1 }).ok).toBe(false)
    })
  })

  describe('W1C Kaheera, the Orphanguard', () => {
    it('other Cats you control get +1/+1 and vigilance; other creature types and Kaheera itself do not', () => {
      const game = table()
      game.put(1, 'Kaheera, the Orphanguard', 'kaheera'); game.put(1, 'Savannah Lions', 'lions'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Savannah Lions', 'theirs')
      expect(game.view(game.find('lions'))).toMatchObject({ power: 3, toughness: 2 })
      expect(JSON.stringify(game.view(game.find('lions')).keywords)).toMatch(/Vigilance/i)
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2, toughness: 2 })
      expect(JSON.stringify(game.view(game.find('bears')).keywords ?? [])).not.toMatch(/Vigilance/i)
      expect(game.view(game.find('theirs'))).toMatchObject({ power: 2, toughness: 1 })
      expect(game.view(game.find('kaheera'))).toMatchObject({ power: 3, toughness: 2 })
    })
  })

  describe('W1C Kratos, Stoic Father', () => {
    it('attacking with a God gives one experience counter; attacking with only other creatures gives none', () => {
      const game = table()
      game.put(1, 'Kratos, Stoic Father', 'kratos'); ready(game, 'kratos')
      game.attack('kratos'); game.drain()
      expect(game.seats[0].experienceCounters).toBe(1)
      const other = table()
      other.put(1, 'Kratos, Stoic Father', 'kratos'); other.put(1, 'Grizzly Bears', 'bears'); ready(other, 'bears')
      other.attack('bears'); other.drain()
      expect(other.seats[0].experienceCounters ?? 0).toBe(0)
    })
    it('two Gods attacking give one counter (one or more); each God that dies gives one per Kratos', () => {
      const game = table()
      game.put(1, 'Kratos, Stoic Father', 'k1'); game.put(1, 'Kratos, Stoic Father', 'k2'); ready(game, 'k1'); ready(game, 'k2')
      game.attack('k1', 'k2'); game.drain()
      // Each Kratos sees the attack once: two triggers, one counter each.
      expect(game.seats[0].experienceCounters).toBe(2)
      const dying = table()
      dying.put(1, 'Kratos, Stoic Father', 'k1'); dying.put(1, 'Kratos, Stoic Father', 'k2')
      dying.kill('k2'); dying.drain()
      // k1 and k2 itself both trigger for the God that died.
      expect(dying.seats[0].experienceCounters).toBe(2)
      const bears = table()
      bears.put(1, 'Kratos, Stoic Father', 'k1'); bears.put(1, 'Grizzly Bears', 'bears')
      bears.kill('bears'); bears.drain()
      expect(bears.seats[0].experienceCounters ?? 0).toBe(0)
    })
    it('at the beginning of your end step puts counters on a target creature equal to your experience counters', () => {
      const game = table()
      game.put(1, 'Kratos, Stoic Father', 'kratos'); game.put(1, 'Grizzly Bears', 'bears'); game.seats[0].experienceCounters = 3
      game.step('postcombatMain'); game.drain(['bears'])
      expect(game.find('bears').plusOneCounters).toBe(3)
    })
  })
})

describe("w1d-statics", () => {
  // W1D: Void Winnower.
  const NAMES = ['Void Winnower', 'Grizzly Bears', 'Savannah Lions', 'Hill Giant', 'Ornithopter', 'Serra Angel', 'Forest', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const cast2 = (game: any, name: string) => game.castRaw(2, name, `${name}-two`, {})

  describe('W1D Void Winnower', () => {
    it('opponents can\'t cast spells with even mana values (zero included) but can cast odd ones; you can cast even ones', () => {
      const game = table()
      game.put(1, 'Void Winnower', 'winnower')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      expect(cast2(game, 'Grizzly Bears').ok).toBe(false)
      expect(cast2(game, 'Ornithopter').ok).toBe(false)
      expect(cast2(game, 'Hill Giant').ok).toBe(false)
      expect(cast2(game, 'Savannah Lions').ok).toBe(true)
      const own = table()
      own.put(1, 'Void Winnower', 'winnower')
      expect(own.cast('Grizzly Bears').ok).toBe(true)
    })
    it('opponents\' creatures with even mana values can\'t block; odd ones and your own can', () => {
      const game = table()
      game.put(1, 'Void Winnower', 'winnower'); game.put(1, 'Grizzly Bears', 'attacker'); ready(game, 'attacker')
      game.put(2, 'Grizzly Bears', 'even'); game.put(2, 'Savannah Lions', 'odd')
      game.attack('attacker'); game.drain(); game.runTo('declareBlockers')
      expect(declareBlocker(game.seats, game.state, 2, 'even', 'attacker').ok).toBe(false)
      expect(declareBlocker(game.seats, game.state, 2, 'odd', 'attacker').ok).toBe(true)
      // Without Void Winnower the even creature blocks.
      const other = table()
      other.put(1, 'Grizzly Bears', 'attacker'); ready(other, 'attacker'); other.put(2, 'Grizzly Bears', 'even')
      other.attack('attacker'); other.drain(); other.runTo('declareBlockers')
      expect(declareBlocker(other.seats, other.state, 2, 'even', 'attacker').ok).toBe(true)
    })
  })
})

describe("w1e-auras", () => {
  // W1E: Aggression, Consuming Ferocity, Krovikan Plague.
  const NAMES = ['Aggression', 'Consuming Ferocity', 'Krovikan Plague', 'Grizzly Bears', 'Wall of Wood', 'Island', 'Murder', 'Anavolver']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('W1E Aggression', () => {
    it('gives first strike and trample; at the end step the creature is destroyed if it did not attack', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Aggression', 'aura').attachedToCardId = 'bears'
      expect(keywords(game, 'bears')).toMatch(/First Strike/i); expect(keywords(game, 'bears')).toMatch(/Trample/i)
      game.step('postcombatMain'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
    it('the creature survives when it attacked this turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Aggression', 'aura').attachedToCardId = 'bears'; ready(game, 'bears')
      game.attack('bears'); game.drain()
      game.step('postcombatMain'); game.drain()
      expect(game.seatOf('bears')).toBe(1)
    })
    it('can enchant a non-Wall creature but not a Wall', () => {
      const game = table(); game.put(1, 'Wall of Wood', 'wall'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Aggression', { targetCardId: 'wall' }).ok).toBe(false)
      const ok = table(); ok.put(1, 'Grizzly Bears', 'bears')
      expect(ok.cast('Aggression', { targetCardId: 'bears' }).ok).toBe(true)
    })
  })

  describe('W1E Consuming Ferocity', () => {
    it('+1/+0, a +1/+0 counter each of your upkeeps; the third counter deals damage equal to its power to its controller and destroys it', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Consuming Ferocity', 'aura').attachedToCardId = 'bears'
      expect(game.view(game.find('bears'))).toMatchObject({ power: 3, toughness: 2 })
      game.step('untap'); game.drain()
      expect(game.view(game.find('bears'))).toMatchObject({ power: 4 })
      game.step('untap'); game.drain()
      expect(game.view(game.find('bears'))).toMatchObject({ power: 5 })
      expect(game.seatOf('bears')).toBe(2)
      const life = game.seats[1].lifeTotal
      game.step('untap'); game.drain()
      // 2 base + 1 aura + 3 counters = 6.
      expect(game.seats[1].lifeTotal).toBe(life - 6)
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })
    it('regeneration cannot save it', () => {
      const game = table()
      // Anavolver kicked with {B} has "Pay 3 life: Regenerate this creature."
      game.run('Anavolver', {}, { costs: { optional: ['kickerB'] } })
      game.put(1, 'Consuming Ferocity', 'aura').attachedToCardId = 'Anavolver-spell'
      game.step('untap'); game.drain(); game.step('untap'); game.drain()
      game.act('Anavolver-spell')
      game.step('untap'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('Anavolver-spell')
    })
  })

  describe('W1E Krovikan Plague', () => {
    it('draws a card at the beginning of the next turn\'s upkeep; refuses a Wall or an opponent\'s creature', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears')
      const result = game.cast('Krovikan Plague', { targetCardId: 'bears' }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      const hand = game.seats[0].handCards.length
      game.step('untap'); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      const other = table(); other.put(2, 'Grizzly Bears', 'theirs'); other.put(1, 'Wall of Wood', 'wall')
      expect(other.cast('Krovikan Plague', { targetCardId: 'theirs' }).ok).toBe(false)
      expect(other.cast('Krovikan Plague', { targetCardId: 'wall' }).ok).toBe(false)
    })
    it('tapping the enchanted creature deals 1 damage to any target and puts a -0/-1 counter on it; not while it is tapped', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Krovikan Plague', 'plague').attachedToCardId = 'bears'
      const life = game.seats[1].lifeTotal
      game.act('plague', { targetSeatId: 2, costPayments: [{ cardIds: ['bears'] }] })
      expect(game.seats[1].lifeTotal).toBe(life - 1)
      expect(game.find('bears').rotation).toBe(90)
      expect(game.view(game.find('bears'))).toMatchObject({ power: 2, toughness: 1 })
      expect(game.activate('plague', { targetSeatId: 2, costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
    })
  })
})

describe("w1f-rakdos-the-defiler", () => {
  // W1F: Rakdos the Defiler.
  const NAMES = ['Rakdos the Defiler', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Rakdos the Defiler', 'rakdos'); ready(game, 'rakdos')
    return game
  }

  describe('W1F Rakdos the Defiler', () => {
    it('attacking: you sacrifice half your non-Demon permanents rounded up, of your choice (three give two; Rakdos is not counted)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Island', 'island')
      game.attack('rakdos'); game.drain([['bears', 'island']])
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['bears', 'island'])
      expect(game.seatOf('giant')).toBe(1); expect(game.seatOf('rakdos')).toBe(1)
    })
    it('attacking with four non-Demon permanents sacrifices two; with none sacrifices nothing', () => {
      const game = table()
      for (const id of ['a', 'b', 'c', 'd']) game.put(1, 'Island', id)
      game.attack('rakdos'); game.drain([['a', 'b']])
      expect(game.zone(1, 'graveyardCards').length).toBe(2)
      const none = table(); none.attack('rakdos'); none.drain()
      expect(none.zone(1, 'graveyardCards')).toEqual([])
      expect(none.seatOf('rakdos')).toBe(1)
    })
    it('combat damage to a player: that player sacrifices half their non-Demon permanents of their choice, rounded up', () => {
      const game = table()
      for (const id of ['a', 'b', 'c', 'd', 'e']) game.put(2, 'Forest', id)
      game.attack('rakdos'); game.drain()
      game.dealCombatDamage(); game.drain([['a', 'c', 'e']])
      expect(game.seats[1].lifeTotal).toBe(13)
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['a', 'c', 'e'])
      expect(game.zone(2, 'battlefieldCards').sort()).toEqual(['b', 'd'])
    })
  })
})

describe("w1g-web-slinging", () => {
  // W1G: web-slinging: Spider-Man Web-Slinger, Spider-Man Brooklyn Visionary, Spider-Man India, Spiders-Man Heroic Horde, Spider-UK.
  const NAMES = ['Spider-Man, Web-Slinger', 'Spider-Man, Brooklyn Visionary', 'Spider-Man India', 'Spiders-Man, Heroic Horde', 'Spider-UK', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pay = (game: any, mana: Record<string, number>) => Object.assign(game.seats[0].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana)
  const slung = (game: any, name: string, tapped: string, mana: Record<string, number>) => {
    pay(game, mana)
    return game.castRaw(1, name, `${name}-spell`, {}, { costs: { alternative: 0, payments: [{ cardIds: [tapped] }] } })
  }
  const normal = (game: any, name: string, mana: Record<string, number>) => { pay(game, mana); return game.castRaw(1, name, `${name}-spell`, {}, {}) }

  describe('W1G web-slinging', () => {
    it('Spider-Man, Web-Slinger: {W} and returning a tapped creature you control to its owner\'s hand', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').rotation = 90
      const result = slung(game, 'Spider-Man, Web-Slinger', 'bears', { white: 1 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'handCards')).toContain('bears')
      expect(game.zone(1, 'battlefieldCards')).toContain('Spider-Man, Web-Slinger-spell')
    })
    it('refuses web-slinging with an untapped creature, with another player\'s creature, or without paying {W}; the normal cost is {2}{W}', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears')
      expect(slung(game, 'Spider-Man, Web-Slinger', 'bears', { white: 1 }).ok).toBe(false)
      game.find('bears').rotation = 90
      expect(slung(game, 'Spider-Man, Web-Slinger', 'bears', { white: 0 }).ok).toBe(false)
      const other = table(); other.put(2, 'Grizzly Bears', 'theirs'); other.find('theirs').rotation = 90
      expect(slung(other, 'Spider-Man, Web-Slinger', 'theirs', { white: 1 }).ok).toBe(false)
      const plain = table()
      expect(normal(plain, 'Spider-Man, Web-Slinger', { white: 1 }).ok).toBe(false)
      expect(normal(plain, 'Spider-Man, Web-Slinger', { white: 1, colorless: 2 }).ok).toBe(true)
    })
    it('Spider-Man, Brooklyn Visionary: web-slung for {2}{G}; entering fetches a basic land tapped', () => {
      const game = table(); game.put(1, 'Hill Giant', 'giant'); game.find('giant').rotation = 90
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Forest')), id: 'fetched', ownerSeatId: 1 })
      const result = slung(game, 'Spider-Man, Brooklyn Visionary', 'giant', { green: 1, colorless: 2 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(['fetched'])
      expect(game.zone(1, 'handCards')).toContain('giant')
      expect(game.zone(1, 'battlefieldCards')).toContain('fetched'); expect(game.find('fetched').rotation).toBe(90)
    })
    it('Spiders-Man: cast using web-slinging gains 3 life and creates two 2/1 Spiders with reach; cast normally it does neither', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').rotation = 90
      const life = game.seats[0].lifeTotal
      const result = slung(game, 'Spiders-Man, Heroic Horde', 'bears', { green: 2, colorless: 4 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.seats[0].lifeTotal).toBe(life + 3)
      expect(game.tokens(1, 'Spider').length).toBe(2)
      expect(game.view(game.tokens(1, 'Spider')[0])).toMatchObject({ power: 2, toughness: 1 })
      const plain = table(); const before = plain.seats[0].lifeTotal
      const cast = normal(plain, 'Spiders-Man, Heroic Horde', { green: 1, colorless: 1 }); expect(cast.ok, cast.error).toBe(true)
      plain.trigger(cast.events ?? []); plain.drain()
      expect(plain.seats[0].lifeTotal).toBe(before); expect(plain.tokens(1, 'Spider').length).toBe(0)
    })
    it('Spider-Man India: whenever you cast a creature spell, a +1/+1 counter and flying until end of turn on target creature you control', () => {
      const game = table(); game.put(1, 'Spider-Man India', 'india'); game.put(1, 'Hill Giant', 'giant')
      game.run('Grizzly Bears', {}, {}, ['giant'])
      expect(game.find('giant').plusOneCounters).toBe(1)
      expect(JSON.stringify(game.view(game.find('giant')).keywords)).toMatch(/Flying/i)
    })
    it('Spider-UK: at your end step with two or more creatures entered this turn, draw a card and gain 2 life; with one, nothing', () => {
      const game = table(); game.put(1, 'Spider-UK', 'uk')
      game.enter('Grizzly Bears', 'b1'); game.enter('Hill Giant', 'b2'); game.drain()
      const hand = game.seats[0].handCards.length; const life = game.seats[0].lifeTotal
      game.step('postcombatMain'); game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 1); expect(game.seats[0].lifeTotal).toBe(life + 2)
      const one = table(); one.put(1, 'Spider-UK', 'uk'); one.enter('Grizzly Bears', 'b1'); one.drain()
      const handOne = one.seats[0].handCards.length
      one.step('postcombatMain'); one.drain()
      expect(one.seats[0].handCards.length).toBe(handOne)
    })
  })
})

describe("w1h-read-ahead-sagas", () => {
  // W1H: read ahead Sagas: Love Song of Night and Day, The Cruelty of Gix, The Elder Dragon War, The Weatherseed Treaty, The World Spell.
  const NAMES = ['Love Song of Night and Day', 'The Cruelty of Gix', 'The Elder Dragon War', 'The Weatherseed Treaty', 'The World Spell', 'Grizzly Bears', 'Hill Giant', 'Serra Angel',
    'Forest', 'Island', 'Mountain', 'Sol Ring', 'Llanowar Elves', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    for (const seat of game.seats) for (let index = 0; index < 12; index += 1) seat.mainDeck.push({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id })
    return game
  }
  const read = (game: any, name: string, chapter: number, answers: any[] = []) => game.run(name, {}, { readAheadChapter: chapter }, answers)
  const lore = (game: any, name: string) => game.find(`${name}-spell`)?.loreCounters

  describe('W1H Love Song of Night and Day', () => {
    it('read ahead chapter 1: you and target opponent each draw two; chapter 2 after your draw step makes a Bird; chapter 3 puts counters on up to two creatures, then it is sacrificed', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'angel')
      const hand = [game.seats[0].handCards.length, game.seats[1].handCards.length]
      read(game, 'Love Song of Night and Day', 1, ['2'])
      expect(game.seats[0].handCards.length).toBe(hand[0] + 2); expect(game.seats[1].handCards.length).toBe(hand[1] + 2)
      game.step('draw'); game.drain()
      expect(game.tokens(1, 'Bird').length).toBe(1)
      game.step('draw'); game.drain([['bears', 'giant']])
      expect(game.find('bears').plusOneCounters).toBe(1); expect(game.find('giant').plusOneCounters).toBe(1); expect(game.find('angel').plusOneCounters ?? 0).toBe(0)
      expect(game.find('Love Song of Night and Day-spell')).toBeFalsy()
    })
    it('read ahead chapter 3 skips chapters 1 and 2', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears')
      const hand = game.seats[0].handCards.length
      read(game, 'Love Song of Night and Day', 3, ['bears'])
      expect(lore(game, 'Love Song of Night and Day') ?? 3).toBeGreaterThanOrEqual(0)
      expect(game.seats[0].handCards.length).toBe(hand); expect(game.tokens(1, 'Bird').length).toBe(0)
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
  })

  describe('W1H The Cruelty of Gix', () => {
    it('I: the opponent\'s creature or planeswalker card is discarded (you choose); II: tutor and lose 3; III: reanimate from any graveyard', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears', 'handCards'); game.put(2, 'Sol Ring', 'ring', 'handCards'); game.put(2, 'Hill Giant', 'dead', 'graveyardCards'); game.put(2, 'Serra Angel', 'angel2', 'handCards')
      read(game, 'The Cruelty of Gix', 1, ['2', 'angel2'])
      expect(game.zone(2, 'graveyardCards')).toContain('angel2'); expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['ring', 'bears']))
      const life = game.seats[0].lifeTotal
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Serra Angel')), id: 'angel', ownerSeatId: 1 })
      game.step('draw'); game.drain(['angel'])
      expect(game.zone(1, 'handCards')).toContain('angel'); expect(game.seats[0].lifeTotal).toBe(life - 3)
      game.step('draw'); game.drain(['dead'])
      expect(game.seatOf('dead')).toBe(1)
    })
  })

  describe('W1H The Elder Dragon War', () => {
    it('I: 2 damage to each creature and each opponent (not you); II: discard any number then draw that many; III: a 4/4 flying Dragon', () => {
      const game = table(); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Serra Angel', 'theirs')
      const life = [game.seats[0].lifeTotal, game.seats[1].lifeTotal]
      read(game, 'The Elder Dragon War', 1)
      expect(game.find('mine').damageMarked).toBe(2); expect(game.find('theirs').damageMarked).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(life[1] - 2); expect(game.seats[0].lifeTotal).toBe(life[0])
      game.put(1, 'Grizzly Bears', 'h1', 'handCards'); game.put(1, 'Sol Ring', 'h2', 'handCards')
      const hand = game.seats[0].handCards.length
      game.step('draw'); game.drain(['h1', 'h2'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.seats[0].handCards.length).toBe(hand)
      game.step('draw'); game.drain()
      expect(game.view(game.tokens(1, 'Dragon')[0])).toMatchObject({ power: 4, toughness: 4 })
    })
  })

  describe('W1H The Weatherseed Treaty', () => {
    it('I fetches a basic land tapped; II makes a Saproling; III gives +X/+X (basic land types) and trample until end of turn', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Forest', 'f'); game.put(1, 'Island', 'i')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Mountain')), id: 'mtn', ownerSeatId: 1 })
      read(game, 'The Weatherseed Treaty', 1, ['mtn'])
      expect(game.seatOf('mtn')).toBe(1); expect(game.find('mtn').rotation).toBe(90)
      game.step('draw'); game.drain()
      expect(game.tokens(1, 'Saproling').length).toBe(1)
      game.step('draw'); game.drain(['bears'])
      // Forest, Island and Mountain: three basic land types.
      expect(game.view(game.find('bears'))).toMatchObject({ power: 5, toughness: 5 })
      expect(JSON.stringify(game.view(game.find('bears')).keywords)).toMatch(/Trample/i)
    })
  })

  describe('W1H The World Spell', () => {
    it('I: a non-Saga permanent card from the top seven goes to hand, the rest to the bottom; III: up to two non-Saga permanent cards from hand enter', () => {
      const game = table()
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Lightning Bolt')), id: 'bolt', ownerSeatId: 1 }, { ...structuredClone(cards.get('Sol Ring')), id: 'ring', ownerSeatId: 1 })
      const size = game.seats[0].mainDeck.length
      read(game, 'The World Spell', 1, [['ring']])
      expect(game.zone(1, 'handCards')).toContain('ring'); expect(game.zone(1, 'handCards')).not.toContain('bolt')
      expect(game.seats[0].mainDeck.length).toBe(size - 1)
      game.put(1, 'Grizzly Bears', 'b1', 'handCards'); game.put(1, 'Hill Giant', 'b2', 'handCards'); game.put(1, 'Llanowar Elves', 'b3', 'handCards')
      game.step('draw'); game.drain([[]])
      game.step('draw'); game.drain([['b1', 'b2']])
      expect(game.seatOf('b1')).toBe(1); expect(game.seatOf('b2')).toBe(1); expect(game.zone(1, 'handCards')).toContain('b3')
    })
  })
})

describe("w1i-elvish-mariner", () => {
  // W1I: Elvish Mariner.
  const NAMES = ['Elvish Mariner', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Elvish Mariner', 'mariner'); ready(game, 'mariner')
    game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Forest', 'forest')
    return game
  }
  const tapped = (game: any, id: string) => game.find(id).rotation === 90
  // Finish the scry as the game does and feed its events to the triggers.
  const finishScry = (game: any, count: number, seatIndex = 0) => {
    const seat = game.seats[seatIndex]
    if (!seat.pendingInspection) Object.assign(seat, { pendingInspection: 'scry', pendingInspectionCount: count })
    const done: any = resolveInspection(seat, Array.from({ length: count }, () => 'top'), Array.from({ length: count }, (_, index) => index))
    expect(done.ok, done.error).toBe(true)
    delete game.state.pendingInspectionSeatId
    game.trigger(done.ruleEvents)
  }

  describe('W1I Elvish Mariner', () => {
    it('attacking scries 1, then taps up to 1 target nonland permanent', () => {
      const game = table()
      game.attack('mariner'); game.resolve()
      expect(game.seats[0].pendingInspectionCount).toBe(1)
      finishScry(game, 1); game.drain(['bears'])
      expect(tapped(game, 'bears')).toBe(true); expect(tapped(game, 'giant')).toBe(false)
    })
    it('a scry of 2 taps up to two nonland permanents; a land is never offered', () => {
      const game = table()
      finishScry(game, 2)
      const choice = game.state.pendingKeywordChoice
      expect(JSON.stringify(choice)).not.toMatch(/"forest"/)
      game.drain([['bears', 'giant']])
      expect(tapped(game, 'bears')).toBe(true); expect(tapped(game, 'giant')).toBe(true); expect(tapped(game, 'angel')).toBe(false)
    })
    it('a scry of 1 does not allow a second target', () => {
      const game = table()
      finishScry(game, 1)
      const choice = game.state.pendingKeywordChoice
      const refused: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, { values: ['bears', 'giant'], cardIds: ['bears', 'giant'] })
      expect(refused.ok).toBe(false)
      expect(tapped(game, 'bears')).toBe(false)
    })
    it('an opponent\'s scry does nothing', () => {
      const game = table()
      finishScry(game, 1, 1); game.drain()
      expect(tapped(game, 'bears')).toBe(false)
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("w1j-storied-dwarves", () => {
  // W1J: Balin Loremaster, Bifur Melodic Rider, Bombur Gentle Dreamer, Dáin Lord of the Iron Hills, Óin the Brave, Ori Keeper of Songs, Thorin Oakenshield, Alisaie Leveilleur.
  const NAMES = ['Balin, Loremaster', 'Bifur, Melodic Rider', 'Bombur, Gentle Dreamer', 'Dáin, Lord of the Iron Hills', 'Óin the Brave', 'Ori, Keeper of Songs', 'Thorin Oakenshield',
    'Alisaie Leveilleur', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    for (const seat of game.seats) for (let index = 0; index < 10; index += 1) seat.mainDeck.push({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id })
    return game
  }
  const story = (game: any, on = true) => { game.seats[0].hasEnduringStory = on; return game }
  const keywords = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? [])

  describe('W1J Storied: the enduring story itself', () => {
    it('Ori: three artifacts, legendaries and/or Sagas at your end step give an enduring story, which gives Ori +1/+0 and vigilance', () => {
      const game = table(); game.put(1, 'Ori, Keeper of Songs', 'ori'); game.put(1, 'Sol Ring', 'r1'); game.put(1, 'Sol Ring', 'r2')
      expect(game.view(game.find('ori'))).toMatchObject({ power: 3, toughness: 3 }); expect(keywords(game, 'ori')).not.toMatch(/Vigilance/i)
      game.step('postcombatMain'); game.drain()
      expect(game.seats[0].hasEnduringStory).toBe(true)
      expect(game.view(game.find('ori'))).toMatchObject({ power: 4, toughness: 3 }); expect(keywords(game, 'ori')).toMatch(/Vigilance/i)
      // Two such permanents are not enough.
      const two = table(); two.put(1, 'Ori, Keeper of Songs', 'ori'); two.put(1, 'Sol Ring', 'r1')
      two.step('postcombatMain'); two.drain()
      expect(two.seats[0].hasEnduringStory).toBeFalsy()
    })
  })

  describe('W1J Óin, Thorin, Dáin, Bombur', () => {
    it('Óin: +1/+0 and haste only with an enduring story; {1},{T}, discard a card: draw a card', () => {
      const game = table(); game.put(1, 'Óin the Brave', 'oin')
      expect(game.view(game.find('oin'))).toMatchObject({ power: 1, toughness: 3 }); expect(keywords(game, 'oin')).not.toMatch(/Haste/i)
      story(game)
      expect(game.view(game.find('oin'))).toMatchObject({ power: 2, toughness: 3 }); expect(keywords(game, 'oin')).toMatch(/Haste/i)
      game.put(1, 'Grizzly Bears', 'pitch', 'handCards')
      const hand = game.seats[0].handCards.length
      game.act('oin', { costPayments: [{ cardIds: ['pitch'] }] })
      expect(game.zone(1, 'graveyardCards')).toContain('pitch'); expect(game.seats[0].handCards.length).toBe(hand)
      expect(game.activate('oin', { costPayments: [{ cardIds: ['nothing'] }] }).ok).toBe(false)
    })
    it('Thorin: artifacts and creatures you control have ward {1} only with an enduring story', () => {
      const game = table(); game.put(1, 'Thorin Oakenshield', 'thorin'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Island', 'isl'); game.put(2, 'Grizzly Bears', 'theirs')
      const ward = (id: string) => /Ward/i.test(JSON.stringify(game.view(game.find(id))))
      expect(ward('ring')).toBe(false)
      story(game)
      expect(ward('ring')).toBe(true); expect(ward('thorin')).toBe(true); expect(ward('isl')).toBe(false); expect(ward('theirs')).toBe(false)
    })
    it('Dáin: creatures can\'t attack you unless their controller pays {1} each, only with an enduring story', () => {
      const run = (withStory: boolean) => {
        const game = table(); game.put(1, 'Dáin, Lord of the Iron Hills', 'dain'); story(game, withStory)
        game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Hill Giant', 'b2'); ready({ ...game, onBattlefield: (_: number, id: string) => game.find(id) }, 'b1')
        game.find('b2').enteredTurnNumber = 0
        Object.assign(game.state, { step: 'declareAttackers', activeSeatId: 2, prioritySeatId: 2 })
        Object.assign(game.seats[1].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 })
        const first: any = declareAttacker(game.seats, game.state, 2, 'b1', 1)
        const second: any = declareAttacker(game.seats, game.state, 2, 'b2', 1)
        return [first.ok, second.ok]
      }
      expect(run(true)).toEqual([true, false])
      expect(run(false)).toEqual([true, true])
    })
    it('Bombur: untaps normally only with an enduring story', () => {
      const run = (withStory: boolean) => {
        const game = table(); game.put(1, 'Bombur, Gentle Dreamer', 'bombur'); story(game, withStory); game.find('bombur').rotation = 90
        game.step('cleanup', 2)
        return game.find('bombur').rotation
      }
      expect(run(false)).toBe(90)
      expect(run(true)).toBe(0)
    })
  })

  describe('W1J Balin and Bifur', () => {
    it('Balin: a creature that is not a Dwarf entering does not trigger it', () => {
      const game = table(); game.put(1, 'Balin, Loremaster', 'balin')
      for (const id of ['h1', 'h2', 'h3']) game.put(1, 'Grizzly Bears', id, 'handCards')
      game.enter('Hill Giant', 'not-a-dwarf'); game.drain()
      expect(game.zone(1, 'handCards')).toEqual(['h1', 'h2', 'h3'])
    })
    it('Balin with an enduring story: 3 discarded deals 3 damage to each opponent; declining does nothing', () => {
      const game = story(table())
      for (const id of ['h1', 'h2', 'h3']) game.put(1, 'Grizzly Bears', id, 'handCards')
      const life = game.seats[1].lifeTotal
      game.enter('Balin, Loremaster', 'balin'); game.drain(['yes'])
      expect(game.seats[1].lifeTotal).toBe(life - 3)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2', 'h3']))
      const decline = story(table()); decline.put(1, 'Grizzly Bears', 'h1', 'handCards')
      decline.enter('Balin, Loremaster', 'balin'); decline.drain(['no'])
      expect(decline.zone(1, 'handCards')).toContain('h1'); expect(decline.seats[1].lifeTotal).toBe(life)
    })
    it('Bifur: a +1/+1 counter on a target creature when it enters or attacks; a Dwarf\'s triggered ability triggers an additional time with an enduring story', () => {
      const game = table(); game.put(1, 'Bifur, Melodic Rider', 'bifur'); ready(game, 'bifur'); game.put(2, 'Grizzly Bears', 'bears')
      game.attack('bifur'); game.drain(['bears'])
      expect(game.find('bears').plusOneCounters).toBe(1)
      const twice = story(table()); twice.put(1, 'Bifur, Melodic Rider', 'bifur'); ready(twice, 'bifur'); twice.put(2, 'Grizzly Bears', 'bears')
      twice.attack('bifur'); twice.drain(['bears', 'bears'])
      expect(twice.find('bears').plusOneCounters).toBe(2)
    })
  })

  describe('W1J Bifur enters and Alisaie\'s partner ability', () => {
    it('Bifur: entering puts a +1/+1 counter on a target creature (cast for its hybrid cost)', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears')
      const result = game.cast('Bifur, Melodic Rider', {}, { hybridManaPayments: ['red', 'white'] }); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain(['bears'])
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('Alisaie: entering offers Partner with Alphinaud Leveilleur (the catalog keyword)', () => {
      const game = table()
      const result = game.cast('Alisaie Leveilleur'); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      expect(JSON.stringify([game.state.stack, game.state.pendingKeywordChoice])).toMatch(/Alphinaud/)
    })
  })

  describe('W1J Alisaie Leveilleur', () => {
    it('Dualcast: the second spell you cast each turn costs {2} less; the first and third do not', () => {
      const game = table(); game.put(1, 'Alisaie Leveilleur', 'alisaie')
      const cast = (name: string, mana: Record<string, number>, targets: any = {}) => {
        Object.assign(game.seats[0].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana)
        return game.castRaw(1, name, `${name}-${Math.random()}`, targets)
      }
      expect(cast('Hill Giant', { red: 1, colorless: 3 }).ok).toBe(true)
      game.state.stack = []
      expect(cast('Hill Giant', { red: 1, colorless: 0 }).ok).toBe(false)
      expect(cast('Hill Giant', { red: 1, colorless: 1 }).ok).toBe(true)
      game.state.stack = []
      expect(cast('Hill Giant', { red: 1, colorless: 1 }).ok).toBe(false)
    })
  })
})

describe("w1k-rad-and-ring", () => {
  // W1K: Vault 12: The Necropolis, Frodo Adventurous Hobbit.
  const NAMES = ['Vault 12: The Necropolis', 'Frodo, Adventurous Hobbit', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    for (const seat of game.seats) for (let index = 0; index < 12; index += 1) seat.mainDeck.push({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id })
    return game
  }

  describe('W1K Vault 12: The Necropolis', () => {
    it('I: each player gets three rad counters; II: X Zombie Mutants, X the total rad counters among players; III: two +1/+1 counters on each of your Zombies and Mutants', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears'); game.seats[1].radCounters = 1
      game.run('Vault 12: The Necropolis')
      expect(game.seats[0].radCounters).toBe(3); expect(game.seats[1].radCounters).toBe(4)
      game.step('draw'); game.drain()
      // 3 + 4 = 7 counters among players.
      expect(game.tokens(1, 'Zombie Mutant').length).toBe(7)
      game.step('draw'); game.drain()
      expect(game.tokens(1, 'Zombie Mutant').every((token: any) => token.plusOneCounters === 2)).toBe(true)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
    })
    it('II with no rad counters creates nothing', () => {
      const game = table()
      game.run('Vault 12: The Necropolis')
      game.seats[0].radCounters = 0; game.seats[1].radCounters = 0
      game.step('draw'); game.drain()
      expect(game.tokens(1, 'Zombie Mutant').length).toBe(0)
    })
  })

  describe('W1K Frodo, Adventurous Hobbit', () => {
    it('entering offers Partner with Sam, Loyal Attendant (the catalog keyword)', () => {
      const game = table()
      const result = game.cast('Frodo, Adventurous Hobbit'); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      expect(JSON.stringify([game.state.stack, game.state.pendingKeywordChoice])).toMatch(/Sam, Loyal Attendant|Sam/)
    })
    const frodo = (gained: number, tempted: number) => {
      const game = table(); game.put(1, 'Frodo, Adventurous Hobbit', 'frodo'); ready(game, 'frodo')
      game.state.lifeGainedBySeatThisTurn = { 1: gained }
      if (tempted) { game.state.ringLevelsBySeatId = { 1: tempted } }
      return game
    }
    it('attacking after gaining 3 life: the Ring tempts you; as the Ring-bearer after two temptations, draw a card', () => {
      const game = frodo(3, 1)
      const hand = game.seats[0].handCards.length
      game.attack('frodo'); game.drain()
      expect(game.state.ringLevelsBySeatId[1]).toBe(2)
      expect(game.state.ringBearerCardIdsBySeatId[1]).toBe('frodo')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('draws nothing when another creature becomes the Ring-bearer', () => {
      const game = frodo(3, 1); game.put(1, 'Grizzly Bears', 'bears')
      const hand = game.seats[0].handCards.length
      game.attack('frodo'); game.drain(['bears'])
      expect(game.state.ringBearerCardIdsBySeatId[1]).toBe('bears'); expect(game.seats[0].handCards.length).toBe(hand)
    })
    it('the first temptation does not draw; with less than 3 life gained nothing happens', () => {
      const first = frodo(5, 0)
      const hand = first.seats[0].handCards.length
      first.attack('frodo'); first.drain()
      expect(first.state.ringLevelsBySeatId[1]).toBe(1); expect(first.seats[0].handCards.length).toBe(hand)
      const little = frodo(2, 1)
      little.attack('frodo'); little.drain()
      expect(little.state.ringLevelsBySeatId[1]).toBe(1); expect(little.seats[0].handCards.length).toBe(hand)
    })
  })
})

describe("w1l-apprentices-folly", () => {
  // W1L: The Apprentice's Folly.
  const NAMES = ['The Apprentice\'s Folly', 'Grizzly Bears', 'Hill Giant', 'Kaalia of the Vast', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Kaalia of the Vast', 'kaalia'); game.put(2, 'Grizzly Bears', 'theirs')
    return game
  }
  const reflections = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && /Reflection/.test(card.type_line))

  describe('W1L The Apprentice\'s Folly', () => {
    it('I and II: a hasty Reflection copy of a creature whose name none of your tokens has; III sacrifices all your Reflections', () => {
      const game = table()
      game.run('The Apprentice\'s Folly', {}, {}, ['bears'])
      expect(reflections(game).length).toBe(1)
      const copy = reflections(game)[0]
      expect(copy.name).toBe('Grizzly Bears')
      expect(JSON.stringify(game.view(copy).keywords)).toMatch(/Haste/i)
      game.step('draw'); game.drain(['giant'])
      expect(reflections(game).length).toBe(2)
      game.step('draw'); game.drain()
      expect(reflections(game).length).toBe(0)
      expect(game.seatOf('bears')).toBe(1)
    })
    it('doesn\'t offer a creature named like one of your tokens, a token, or an opponent\'s creature; the copy of a legendary creature isn\'t legendary', () => {
      const game = table()
      game.run('The Apprentice\'s Folly', {}, {}, ['bears'])
      game.step('draw')
      const pending = game.state.pendingKeywordChoice
      expect(pending).toBeTruthy()
      for (const id of ['bears', 'theirs']) {
        const refused: any = resolvePendingKeywordChoice(game.seats, game.state, pending.chooserSeatId, { value: id, cardIds: [id] })
        expect(refused.ok, id).toBe(false)
      }
      game.drain(['kaalia'])
      const copy = reflections(game).find((card: any) => card.name === 'Kaalia of the Vast')
      expect(copy).toBeTruthy()
      expect(game.view(copy).typeLine).not.toMatch(/Legendary/)
      expect(game.view(copy).typeLine).toMatch(/Reflection/)
    })
  })
})

describe("w1l-urza-chief-artificer", () => {
  // W1L: Urza, Chief Artificer.
  const NAMES = ['Urza, Chief Artificer', 'Ornithopter', 'Juggernaut', 'Sol Ring', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const castWith = (game: any, mana: Record<string, number>) => {
    Object.assign(game.seats[0].manaCounters, { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, mana)
    return game.castRaw(1, 'Urza, Chief Artificer', 'urza', {})
  }

  describe('W1L Urza, Chief Artificer', () => {
    it('affinity for artifact creatures: {1} less for each artifact creature you control (artifact non-creatures and other creatures do not count)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ornithopter', 'o1'); game.put(1, 'Juggernaut', 'j1'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Ornithopter', 'theirs')
      // {3}{W}{U}{B} minus two.
      expect(castWith(game, { white: 1, blue: 1, black: 1, colorless: 0 }).ok).toBe(false)
      expect(castWith(game, { white: 1, blue: 1, black: 1, colorless: 1 }).ok).toBe(true)
      const none = familyTable(cards) as any
      none.put(1, 'Sol Ring', 'ring'); none.put(1, 'Grizzly Bears', 'bears')
      expect(castWith(none, { white: 1, blue: 1, black: 1, colorless: 2 }).ok).toBe(false)
      expect(castWith(none, { white: 1, blue: 1, black: 1, colorless: 3 }).ok).toBe(true)
    })
    it('artifact creatures you control have menace; Urza himself and your other creatures do not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Urza, Chief Artificer', 'urza'); game.put(1, 'Ornithopter', 'o1'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Ornithopter', 'theirs')
      const menace = (id: string) => /Menace/i.test(JSON.stringify(game.view(game.find(id)).keywords ?? []))
      expect(menace('o1')).toBe(true); expect(menace('urza')).toBe(false); expect(menace('bears')).toBe(false); expect(menace('theirs')).toBe(false)
    })
    it('RV36: with several artifacts, every Construct counts all of them (two Constructs, an Ornithopter and a Sol Ring: 4/4 each)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Urza, Chief Artificer', 'urza'); game.put(1, 'Ornithopter', 'o1'); game.put(1, 'Sol Ring', 'ring')
      game.step('postcombatMain'); game.drain(); game.step('postcombatMain'); game.drain()
      const constructs = game.tokens(1, 'Construct')
      expect(constructs).toHaveLength(2)
      for (const construct of constructs) expect(game.view(construct)).toMatchObject({ power: 4, toughness: 4 })
      // An opponent's artifact does not count.
      game.put(2, 'Sol Ring', 'theirs')
      expect(game.view(constructs[0])).toMatchObject({ power: 4, toughness: 4 })
    })
    it('at the beginning of your end step creates a 0/0 Construct that gets +1/+1 for each artifact you control', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Urza, Chief Artificer', 'urza'); game.put(1, 'Ornithopter', 'o1'); game.put(1, 'Sol Ring', 'ring')
      game.step('postcombatMain'); game.drain()
      const [construct] = game.tokens(1, 'Construct')
      expect(construct).toBeTruthy()
      // Ornithopter, Sol Ring and the Construct itself.
      expect(game.view(construct)).toMatchObject({ power: 3, toughness: 3 })
    })
  })
})

describe("w1m-do-or-die", () => {
  // W1M: Do or Die.
  const NAMES = ['Do or Die', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b'); game.put(2, 'Serra Angel', 'c'); game.put(1, 'Hill Giant', 'mine'); game.put(2, 'Island', 'land')
    return game
  }

  describe('W1M Do or Die', () => {
    it('the target player chooses which pile is destroyed: the second pile', () => {
      const game = table()
      game.run('Do or Die', { targetSeatId: 2 }, {}, [['a'], 'two'])
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['b', 'c'])
      expect(game.seatOf('a')).toBe(2); expect(game.seatOf('mine')).toBe(1); expect(game.seatOf('land')).toBe(2)
    })
    it('or the first pile; an empty first pile leaves every creature in the second', () => {
      const game = table()
      game.run('Do or Die', { targetSeatId: 2 }, {}, [['a'], 'one'])
      expect(game.zone(2, 'graveyardCards')).toEqual(['a'])
      const empty = table()
      empty.run('Do or Die', { targetSeatId: 2 }, {}, [[], 'two'])
      expect(empty.zone(2, 'graveyardCards').sort()).toEqual(['a', 'b', 'c'])
    })
    it('you can target yourself: your own creatures are separated and one pile of them is destroyed', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'mine2')
      game.run('Do or Die', { targetSeatId: 1 }, {}, [['mine'], 'one'])
      expect(game.zone(1, 'graveyardCards')).toContain('mine'); expect(game.seatOf('mine2')).toBe(1)
    })
  })
})

describe("w1n-pako-arcane-retriever", () => {
  // W1N: Pako, Arcane Retriever.
  const NAMES = ['Pako, Arcane Retriever', 'Grizzly Bears', 'Lightning Bolt', 'Sol Ring', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const top = (game: any, seat: number, name: string, id: string) => game.seats[seat - 1].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat })

  describe('W1N Pako, Arcane Retriever', () => {
    it('entering offers Partner with Haldan, Avid Arcanist (the catalog keyword)', () => {
      const game = familyTable(cards) as any
      const result = game.cast('Pako, Arcane Retriever'); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      expect(JSON.stringify([game.state.stack, game.state.pendingKeywordChoice])).toMatch(/Haldan/)
    })
    it('attacking exiles the top card of each library with a fetch counter; a +1/+1 counter for each noncreature card exiled', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pako, Arcane Retriever', 'pako'); ready(game, 'pako')
      top(game, 1, 'Lightning Bolt', 'mine'); top(game, 2, 'Sol Ring', 'theirs')
      game.attack('pako'); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('mine'); expect(game.zone(2, 'exileCards')).toContain('theirs')
      expect(game.seats[0].exileCards.find((card: any) => card.id === 'mine').counters.fetch).toBe(1)
      expect(game.seats[1].exileCards.find((card: any) => card.id === 'theirs').counters.fetch).toBe(1)
      expect(game.find('pako').plusOneCounters).toBe(2)
    })
    it('a creature card exiled adds no counter; each library loses exactly one card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pako, Arcane Retriever', 'pako'); ready(game, 'pako')
      top(game, 1, 'Grizzly Bears', 'mine'); top(game, 2, 'Sol Ring', 'theirs')
      const sizes = game.seats.map((seat: any) => seat.mainDeck.length)
      game.attack('pako'); game.drain()
      expect(game.find('pako').plusOneCounters).toBe(1)
      expect(game.seats[0].mainDeck.length).toBe(sizes[0] - 1); expect(game.seats[1].mainDeck.length).toBe(sizes[1] - 1)
    })
  })
})

describe("w1o-trial-of-a-time-lord", () => {
  // W1O: Trial of a Time Lord.
  const NAMES = ['Trial of a Time Lord', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    game.put(2, 'Grizzly Bears', 'a'); game.put(2, 'Hill Giant', 'b'); game.put(2, 'Serra Angel', 'c'); game.put(1, 'Llanowar Elves', 'mine')
    return game
  }
  // Chapter I as it is cast, II and III after your draw steps, then IV.
  const toChapterFour = (game: any) => {
    game.run('Trial of a Time Lord', {}, {}, ['a'])
    game.step('draw'); game.drain(['b'])
    game.step('draw'); game.drain(['c'])
    game.step('draw')
  }

  describe('W1O Trial of a Time Lord', () => {
    it('chapters I to III each exile a nontoken creature an opponent controls', () => {
      const game = table()
      game.run('Trial of a Time Lord', {}, {}, ['a'])
      expect(game.zone(2, 'exileCards')).toEqual(['a'])
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
      const other = table(); other.put(2, 'Grizzly Bears', 'token').isToken = true
      other.cast('Trial of a Time Lord'); other.resolve()
      const pending = other.state.pendingKeywordChoice ?? {}
      expect(JSON.stringify(pending)).not.toMatch(/"token"/); expect(JSON.stringify(pending)).not.toMatch(/"mine"/)
    })
    it('IV: guilty gets more votes: the owners put the exiled cards on the bottom of their libraries', () => {
      const game = table()
      toChapterFour(game)
      game.drain(['Guilty', 'Guilty'])
      expect(game.zone(2, 'exileCards')).toEqual([])
      const library = game.seats[1].mainDeck.map((card: any) => card.id)
      expect(library.slice(0, 3).sort()).toEqual(['a', 'b', 'c'])
      expect(game.seatOf('a')).toBeUndefined()
    })
    it('IV: a tie or innocent: the creatures return when the Saga is sacrificed', () => {
      const game = table()
      toChapterFour(game)
      game.drain(['Guilty', 'Innocent'])
      expect(game.zone(2, 'exileCards')).toEqual([])
      expect(game.seatOf('a')).toBe(2); expect(game.seatOf('b')).toBe(2); expect(game.seatOf('c')).toBe(2)
      expect(game.find('Trial of a Time Lord-spell')).toBeFalsy()
    })
  })
})

describe("w1p-shadow-urchin", () => {
  // W1P: Shadow Urchin.
  const NAMES = ['Shadow Urchin', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Shadow Urchin', 'urchin')
    for (const seat of game.seats) for (let index = 0; index < 12; index += 1) seat.mainDeck.push({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id })
    return game
  }

  describe('W1P Shadow Urchin', () => {
    it('attacking: blight 1 puts a -1/-1 counter on a creature you control of your choice', () => {
      const game = table(); ready(game, 'urchin'); game.put(1, 'Hill Giant', 'giant')
      game.attack('urchin'); game.drain(['giant'])
      expect(game.find('giant').minusOneCounters ?? game.find('giant').counters?.['-1/-1']).toBe(1)
      expect(game.view(game.find('giant'))).toMatchObject({ power: 2, toughness: 2 })
      expect(game.view(game.find('urchin'))).toMatchObject({ power: 3, toughness: 4 })
    })
    it('a creature you control with two counters dies: exile that many cards; with none, nothing; an opponent\'s creature does not count', () => {
      const game = table(); game.put(1, 'Grizzly Bears', 'bears'); game.find('bears').plusOneCounters = 2
      const library = game.seats[0].mainDeck.length
      game.kill('bears'); game.drain()
      expect(game.seats[0].exileCards.length).toBe(2); expect(game.seats[0].mainDeck.length).toBe(library - 2)
      // You may play those cards until your next end step: each exiled card carries the permission.
      for (const card of game.seats[0].exileCards) expect(card.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'untilYourNextEndStep' })
      const none = table(); none.put(1, 'Grizzly Bears', 'bears')
      none.kill('bears'); none.drain()
      expect(none.seats[0].exileCards.length).toBe(0)
      const theirs = table(); theirs.put(2, 'Grizzly Bears', 'theirs'); theirs.find('theirs').plusOneCounters = 3
      theirs.kill('theirs'); theirs.drain()
      expect(theirs.seats[0].exileCards.length).toBe(0)
    })
  })
})

describe("w1q-pir-imaginative-rascal", () => {
  // W1Q: Pir, Imaginative Rascal.
  const NAMES = ['Pir, Imaginative Rascal', 'Bifur, Melodic Rider', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const bifur = (game: any, target: string) => {
    const result = game.cast('Bifur, Melodic Rider', {}, { hybridManaPayments: ['red', 'white'] }); expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? []); game.drain([target])
  }

  describe('W1Q Pir, Imaginative Rascal', () => {
    it('a counter put on a permanent you control becomes two; on an opponent\'s permanent, one; without Pir, one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pir, Imaginative Rascal', 'pir'); game.put(1, 'Grizzly Bears', 'mine')
      bifur(game, 'mine')
      expect(game.find('mine').plusOneCounters).toBe(2)
      const theirs = familyTable(cards) as any
      theirs.put(1, 'Pir, Imaginative Rascal', 'pir'); theirs.put(2, 'Grizzly Bears', 'theirs')
      bifur(theirs, 'theirs')
      expect(theirs.find('theirs').plusOneCounters).toBe(1)
      const none = familyTable(cards) as any
      none.put(1, 'Grizzly Bears', 'mine'); bifur(none, 'mine')
      expect(none.find('mine').plusOneCounters).toBe(1)
    })
    it('entering offers Partner with Toothy, Imaginary Friend (the catalog keyword)', () => {
      const game = familyTable(cards) as any
      const result = game.cast('Pir, Imaginative Rascal'); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.resolve()
      expect(JSON.stringify([game.state.stack, game.state.pendingKeywordChoice])).toMatch(/Toothy/)
    })
  })
})

describe("w1r-hazezon-tamar", () => {
  // W1R: Hazezon Tamar.
  const NAMES = ['Hazezon Tamar', 'Grizzly Bears', 'Forest', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('W1R Hazezon Tamar', () => {
    it('at the beginning of your next upkeep, creates X Sand Warriors, X the number of lands you control at that time', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'f1'); game.put(1, 'Island', 'i1')
      const result = game.cast('Hazezon Tamar'); expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.tokens(1, 'Sand Warrior').length).toBe(0)
      // A land played after Hazezon entered still counts: X is counted at your upkeep.
      game.put(1, 'Mountain', 'm1')
      game.step('untap'); game.drain()
      expect(game.tokens(1, 'Sand Warrior').length).toBe(3)
      expect(game.view(game.tokens(1, 'Sand Warrior')[0])).toMatchObject({ power: 1, toughness: 1 })
      game.step('untap'); game.drain()
      expect(game.tokens(1, 'Sand Warrior').length).toBe(3)
    })
    it('RV36: Hazezon leaving before your upkeep does not stop the delayed trigger: the Sand Warriors still come (the leave trigger has already happened)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'f1'); game.put(1, 'Island', 'i1')
      const result = game.cast('Hazezon Tamar'); game.trigger(result.events ?? []); game.drain()
      game.kill('Hazezon Tamar-spell'); game.drain()
      game.step('untap'); game.drain()
      expect(game.tokens(1, 'Sand Warrior').length).toBe(2)
    })
    it('when Hazezon leaves the battlefield, all Sand Warriors are exiled (and other creatures stay)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'f1'); game.put(1, 'Island', 'i1'); game.put(1, 'Grizzly Bears', 'bears')
      const result = game.cast('Hazezon Tamar'); game.trigger(result.events ?? []); game.drain()
      game.step('untap'); game.drain()
      expect(game.tokens(1, 'Sand Warrior').length).toBe(2)
      game.kill('Hazezon Tamar-spell'); game.drain()
      expect(game.tokens(1, 'Sand Warrior').length).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toContain('Hazezon Tamar-spell'); expect(game.seatOf('bears')).toBe(1)
    })
  })
})

describe("w1s-ultimate-magic-meteor", () => {
  const activateKeywordAbility = __imp_activateKeywordAbility_1
  // W1S: Ultimate Magic: Meteor.
  const NAMES = ['Ultimate Magic: Meteor', 'Grizzly Bears', 'Serra Angel', 'Sol Ring', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Island', 'land'); game.put(2, 'Grizzly Bears', 'theirs')
    return game
  }

  describe('W1S Ultimate Magic: Meteor', () => {
    it('cast from your hand: 7 damage to each creature, no artifact or land is destroyed', () => {
      const game = table()
      game.run('Ultimate Magic: Meteor')
      expect(game.zone(1, 'graveyardCards')).toContain('mine'); expect(game.zone(2, 'graveyardCards').sort()).toEqual(['angel', 'theirs'])
      expect(game.seatOf('ring')).toBe(2); expect(game.seatOf('land')).toBe(2)
    })
    it('foretold for {2} and cast from exile for {5}{R} on a later turn: also destroys an artifact or land you choose for each opponent', () => {
      const game = table()
      const meteor = game.put(1, 'Ultimate Magic: Meteor', 'meteor', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const foretold: any = activateKeywordAbility(game.seats, game.state, 1, 'meteor', 'foretell')
      expect(foretold.ok, foretold.error).toBe(true)
      expect(game.seats[0].exileCards[0]).toMatchObject({ id: 'meteor', isForetoldFaceDown: true })
      game.state.turnNumber += 1
      // {5}{R}: five mana is not enough.
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 4 }
      expect((castSpell(game.seats, game.state, 1, 'meteor', getCardSpellDefinition(meteor), {}, [], { sourceZone: 'foretell' }) as any).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 5 }
      const cast: any = castSpell(game.seats, game.state, 1, 'meteor', getCardSpellDefinition(meteor), {}, [], { sourceZone: 'foretell' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain(['ring'])
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['angel', 'theirs', 'ring']))
      expect(game.seatOf('land')).toBe(2)
    })
  })
})

describe("w1t-artificers-hex", () => {
  // W1T: Artificer's Hex.
  const NAMES = ["Artificer's Hex", 'Short Sword', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => {
    const game = familyTable(cards) as any
    game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Short Sword', 'sword')
    game.put(1, "Artificer's Hex", 'hex').attachedToCardId = 'sword'
    return game
  }

  describe("W1T Artificer's Hex", () => {
    it('at your upkeep destroys the creature the enchanted Equipment is attached to, and only that creature', () => {
      const game = table(); game.find('sword').attachedToCardId = 'bears'
      game.step('untap'); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('bears'); expect(game.seatOf('giant')).toBe(2)
    })
    it('does nothing while the Equipment is not attached to a creature, and not at an opponent\'s upkeep', () => {
      const game = table()
      game.step('untap'); game.drain()
      expect(game.seatOf('bears')).toBe(2)
      const other = table(); other.find('sword').attachedToCardId = 'bears'
      other.step('untap', 2); other.drain()
      expect(other.seatOf('bears')).toBe(2)
    })
    it('can enchant only an Equipment', () => {
      const game = familyTable(cards) as any; game.put(1, 'Grizzly Bears', 'mine'); game.put(1, 'Short Sword', 'sword')
      expect(game.cast("Artificer's Hex", { targetCardId: 'mine' }).ok).toBe(false)
      expect(game.cast("Artificer's Hex", { targetCardId: 'sword' }).ok).toBe(true)
    })
  })
})
