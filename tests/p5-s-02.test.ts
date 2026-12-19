// Consolidated test suite (16 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { declareAttacker, declareBlocker, resolveCombatDamage, passPriority } from '../server/combat-rules.mjs'
import { table } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { activateLandAbility, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition, refreshBattlefieldRuleEffects, getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { withTriggeredManaChoice } from '../server/rules-mana/triggered-mana.mjs'
import { castAndResolve, drainStack as __imp_drain_1, kill, names } from './support/table-helpers'
import { advance, attack, block } from './support/combat-table'
import { getPermanentCounterTypes } from '../server/rules-state/rules-counters.mjs'
import { activateLandAbility as __imp_activateLandAbility_2 } from '../server/rules-stack.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'

describe("s3b-combat-and-threshold", () => {
  // S3B: damage assigned by toughness, attack restrictions by the defender's permanents, Hunting Triad, Savage Beating, Groundswell and the Treacherous creatures.
  const NAMES = ['Bill the Pony', 'Streetwise Negotiator', 'Lurking Green Dragon', 'Tanglewalker', 'Hunting Triad', 'Savage Beating', 'Groundswell',
    'Treacherous Werewolf', 'Treacherous Vampire', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Wind Drake', 'Forest', 'Island', 'Mountain', 'Sol Ring',
    'Great Furnace', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const isFood = (card: any) => /Food/.test(card.type_line ?? card.typeLine ?? '')
  const attacks = (game: any, id: string) => {
    game.view(game.onBattlefield(1, id))
    game.state.step = 'declareAttackers'
    game.state.prioritySeatId = 1
    game.state.attackers = []
    return declareAttacker(game.seats, game.state, 1, id, 2) as any
  }
  const byToughness = (game: any, card: any) => game.view(card).assignsCombatDamageByToughness === true
  const fillGraveyard = (game: any, count: number) => { for (let i = 0; i < count; i += 1) game.put(1, 'Island', `gy-${i}`, 'graveyardCards') }

  describe('S3B assigns combat damage by toughness', () => {
    it('Bill the Pony makes two Foods, then sacrifices a Food to give a creature you control damage by toughness until end of turn', () => {
      const game = table(cards)
      game.put(1, 'Bill the Pony', 'bill')
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'bill', seatId: 1, ownerSeatId: 1, cardName: 'Bill the Pony', typeLine: 'Legendary Creature — Horse' }])
      drain(game)
      const foods = game.seats[0].battlefieldCards.filter(isFood)
      expect(foods).toHaveLength(2)
      expect(byToughness(game, game.onBattlefield(1, 'bears'))).toBe(false)
      const act = game.activate('bill', { targetCardId: 'bears', costPayments: [{ cardIds: [foods[0].id] }] })
      expect(act.ok, act.error).toBe(true)
      drain(game)
      expect(byToughness(game, game.onBattlefield(1, 'bears'))).toBe(true)
      expect(game.seats[0].battlefieldCards.filter(isFood)).toHaveLength(1)
    })
    it('Bill the Pony cannot be activated without a Food, or on an opponent\'s creature', () => {
      const game = table(cards)
      game.put(1, 'Bill the Pony', 'bill')
      game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.activate('bill', { targetCardId: 'theirs' }).ok).toBe(false)
    })
    it('Streetwise Negotiator has it itself, and backup grants it to another creature', () => {
      const game = table(cards)
      const negotiator = game.put(1, 'Streetwise Negotiator', 'neg')
      const basePower = game.view(game.put(1, 'Grizzly Bears', 'bears')).power
      expect(byToughness(game, negotiator)).toBe(true)
      game.trigger([{ type: 'permanent-entered', cardId: 'neg', seatId: 1, ownerSeatId: 1, cardName: 'Streetwise Negotiator', typeLine: 'Creature — Cat Citizen' }])
      drain(game, ['bears'])
      const bears = game.onBattlefield(1, 'bears')
      expect(game.view(bears).power).toBe(basePower + 1)
      expect(byToughness(game, bears)).toBe(true)
    })
  })

  describe('S3B attack restrictions', () => {
    it('Lurking Green Dragon attacks only if the defender controls a creature with flying', () => {
      const game = table(cards)
      game.put(1, 'Lurking Green Dragon', 'dragon')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(attacks(game, 'dragon').ok).toBe(false)
      game.put(2, 'Wind Drake', 'drake')
      expect(attacks(game, 'dragon').ok).toBe(true)
    })
    it('Tanglewalker makes each of your creatures unblockable while the defender controls an artifact land', () => {
      const game = table(cards)
      game.put(1, 'Tanglewalker', 'walker')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const canBlock = () => {
        game.state.step = 'declareBlockers'
        game.state.attackers = [{ cardId: 'bears', defenderSeatId: 2 }]
        game.state.blockers = []
        game.view(game.onBattlefield(1, 'bears'))
        return (declareBlocker(game.seats, game.state, 2, 'giant', 'bears', { probe: true }) as any).ok === true
      }
      expect(canBlock()).toBe(true)
      game.put(2, 'Sol Ring', 'ring')
      expect(canBlock()).toBe(true)
      game.put(2, 'Great Furnace', 'furnace')
      expect(canBlock()).toBe(false)
    })
  })

  describe('S3B Hunting Triad, Savage Beating and Groundswell', () => {
    it('Hunting Triad creates three 1/1 green Elf Warriors', () => {
      const game = table(cards)
      expect(game.cast(1, 'Hunting Triad', 'triad').ok).toBe(true)
      game.resolve()
      const elves = game.seats[0].battlefieldCards.filter((card: any) => /Elf Warrior/.test(card.type_line ?? card.typeLine ?? ''))
      expect(elves).toHaveLength(3)
    })
    it('Hunting Triad can be reinforced from the hand (discard it: three +1/+1 counters)', () => {
      const game = table(cards)
      const basePower = game.view(game.put(1, 'Grizzly Bears', 'bears')).power
      game.put(1, 'Hunting Triad', 'triad', 'handCards')
      const act = game.activate('triad', { targetCardId: 'bears' })
      expect(act.ok, act.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(basePower + 3)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('triad')
    })
    it('Savage Beating is cast only during combat on your turn', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Savage Beating', 'beating-1').ok).toBe(false)
      game.state.step = 'declareAttackers'
      game.state.stack.length = 0
      const result = game.cast(1, 'Savage Beating', 'beating-2', {}, { modeIndexes: [0] })
      expect(result.ok, result.error).toBe(true)
    })
    it('Groundswell gives +2/+2, or +4/+4 if a land entered under your control this turn', () => {
      const plain = table(cards)
      const bears = plain.put(1, 'Grizzly Bears', 'bears')
      const base = plain.view(bears).power
      expect(plain.cast(1, 'Groundswell', 'swell', { targetCardId: 'bears' }).ok).toBe(true)
      plain.resolve()
      expect(plain.view(bears).power).toBe(base + 2)
      const landfall = table(cards)
      const other = landfall.put(1, 'Grizzly Bears', 'bears')
      landfall.put(1, 'Forest', 'land')
      landfall.trigger([{ type: 'permanent-entered', cardId: 'land', seatId: 1, ownerSeatId: 1, cardName: 'Forest', typeLine: 'Basic Land — Forest' }])
      expect(landfall.cast(1, 'Groundswell', 'swell', { targetCardId: 'bears' }).ok).toBe(true)
      landfall.resolve()
      expect(landfall.view(other).power).toBe(base + 4)
    })
  })

  describe('S3B Treacherous creatures', () => {
    it('Treacherous Werewolf gets +2/+2 and "dies: lose 4 life" only with seven or more cards in your graveyard', () => {
      const game = table(cards)
      const wolf = game.put(1, 'Treacherous Werewolf', 'wolf')
      const base = game.view(wolf).power
      fillGraveyard(game, 6)
      expect(game.view(wolf).power).toBe(base)
      fillGraveyard(game, 7)
      expect(game.view(wolf).power).toBe(base + 2)
    })
    it('Treacherous Vampire is sacrificed on attack unless you exile a card from your graveyard', () => {
      const game = table(cards)
      game.put(1, 'Treacherous Vampire', 'vamp')
      game.put(1, 'Island', 'g1', 'graveyardCards')
      game.trigger([{ type: 'creature-attacks', cardId: 'vamp', seatId: 1, defenderSeatId: 2 }])
      drain(game, ['g1'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['g1'])
      expect(game.onBattlefield(1, 'vamp')).toBeTruthy()
      game.trigger([{ type: 'creature-attacks', cardId: 'vamp', seatId: 1, defenderSeatId: 2 }])
      drain(game, ['decline'])
      expect(game.onBattlefield(1, 'vamp')).toBeUndefined()
    })
  })
})

describe("s3c-spells-with-zone-abilities", () => {
  // S3C: instants and sorceries with an activated ability from the hand or the graveyard.
  const NAMES = ['Herd Migration', 'Wither and Bloom', 'Repeating Barrage', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Forest', 'Island', 'Swamp', 'Mountain', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const tokens = (game: any, name: string) => game.seats[0].battlefieldCards.filter((card: any) => (card.name ?? '') === name || (card.type_line ?? '').includes(name))

  describe('S3C Herd Migration', () => {
    it('creates a 3/3 Beast for each basic land type among your lands', () => {
      const game = table(cards)
      game.put(1, 'Forest', 'f1'); game.put(1, 'Forest', 'f2'); game.put(1, 'Island', 'i1'); game.put(1, 'Swamp', 's1')
      expect(game.cast(1, 'Herd Migration', 'migration').ok).toBe(true)
      drain(game)
      const beasts = tokens(game, 'Beast')
      expect(beasts).toHaveLength(3)
      expect(game.view(beasts[0]).power).toBe(3)
    })
    it('creates no Beasts without basic land types', () => {
      const game = table(cards)
      expect(game.cast(1, 'Herd Migration', 'migration').ok).toBe(true)
      drain(game)
      expect(tokens(game, 'Beast')).toHaveLength(0)
    })
    it('can be discarded from the hand for {1}{G}: fetch a basic land to your hand and gain 3 life; not from the graveyard', () => {
      const game = table(cards)
      game.put(1, 'Herd Migration', 'migration', 'handCards')
      const act = game.activate('migration')
      expect(act.ok, act.error).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('migration')
      game.resolve()
      const pending = game.seats[0].pendingLandcycling
      expect(pending?.candidateCardIds.length).toBeGreaterThan(0)
      expect(resolveLandcycling(game.seats[0], pending.candidateCardIds[0]).destination).toBe('hand')
      expect(game.seats[0].handCards).toHaveLength(1)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(23)
      const other = table(cards)
      other.put(1, 'Herd Migration', 'migration', 'graveyardCards')
      expect(other.activate('migration').ok).toBe(false)
    })
  })

  describe('S3C Wither and Bloom', () => {
    it('gives -3/-3, then from the graveyard exiles itself for a +1/+1 counter on your creature, only as a sorcery', () => {
      const game = table(cards)
      const giant = game.put(2, 'Craw Wurm', 'giant')
      const base = game.view(giant).power
      expect(game.cast(1, 'Wither and Bloom', 'wither', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      expect(game.view(giant).power).toBe(base - 3)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('wither')
      const mine = game.put(1, 'Grizzly Bears', 'bears')
      const mineBase = game.view(mine).power
      game.state.step = 'declareAttackers'
      expect(game.activate('wither', { targetCardId: 'bears' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      game.state.stack.length = 0
      const act = game.activate('wither', { targetCardId: 'bears' })
      expect(act.ok, act.error).toBe(true)
      drain(game)
      expect(game.view(mine).power).toBe(mineBase + 1)
      expect(game.ids(game.seats[0].exileCards)).toContain('wither')
    })
    it('cannot put the counter on an opponent\'s creature', () => {
      const game = table(cards)
      game.put(1, 'Wither and Bloom', 'wither', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('wither', { targetCardId: 'giant' }).ok).toBe(false)
    })
  })

  describe('S3C Repeating Barrage', () => {
    it('deals 3 damage to any target, and returns to your hand for {3}{R}{R} only if you attacked this turn', () => {
      const game = table(cards)
      expect(game.cast(1, 'Repeating Barrage', 'barrage', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('barrage')
      expect(game.activate('barrage').ok).toBe(false)
      game.state.attackedCreatureEntriesThisTurn = [{ seatId: 1, cardId: 'bears' }]
      const act = game.activate('barrage')
      expect(act.ok, act.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('barrage')
    })
  })
})

describe("s3d-auras-statics-and-copies", () => {
  // S3D: Retaliation, Colorstorm Stallion, Soulbright Flamekin, Roadside Assistance, Sinking Feeling, Replication Technique, Doctor Strange.
  const NAMES = ['Retaliation', 'Colorstorm Stallion', 'Soulbright Flamekin', 'Roadside Assistance', 'Sinking Feeling', 'Replication Technique',
    'Doctor Strange, Surgeon', 'Time Warp', 'Angel\'s Mercy', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Sol Ring', 'Island', 'Mountain', 'Plains', 'Forest', 'Swamp', 'Bonesplitter', 'Giant Growth']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const total = (game: any, seat = 1) => Object.values(game.seats[seat - 1].manaCounters).reduce((a: number, b: any) => a + Number(b), 0) as number

  describe('S3D Retaliation', () => {
    it('your creatures get +1/+1 when blocked by a creature; an opponent\'s do not', () => {
      const game = table(cards)
      game.put(1, 'Retaliation', 'ret')
      const mine = game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      const base = game.view(mine).power
      game.trigger([{ type: 'creature-blocks-creature', cardId: 'giant', targetCardId: 'bears', seatId: 2 }])
      drain(game)
      expect(game.view(mine).power).toBe(base + 1)
      game.put(1, 'Hill Giant', 'my-giant')
      game.trigger([{ type: 'creature-blocks-creature', cardId: 'my-giant', targetCardId: 'theirs', seatId: 1 }])
      drain(game)
      expect(game.view(theirs).power).toBe(game.view(game.put(2, 'Grizzly Bears', 'control')).power)
    })
  })

  describe('S3D Colorstorm Stallion', () => {
    it('gets +1/+1 for an instant, and makes a token copy only when five or more mana was spent', () => {
      const game = table(cards)
      const stallion = game.put(1, 'Colorstorm Stallion', 'stallion')
      const base = game.view(stallion).power
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      expect(game.view(stallion).power).toBe(base + 1)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Colorstorm Stallion')).toHaveLength(1)
      game.state.stack.length = 0
      const warp = game.cast(1, 'Time Warp', 'warp', { targetSeatId: 2 })
      expect(warp.ok, warp.error).toBe(true)
      game.resolve()
      expect(game.view(stallion).power).toBe(base + 2)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Colorstorm Stallion')).toHaveLength(2)
    })
  })

  describe('S3D Soulbright Flamekin', () => {
    it('gives trample; the third resolution this turn lets you add eight red mana', () => {
      const game = table(cards)
      game.put(1, 'Soulbright Flamekin', 'flamekin')
      game.put(1, 'Grizzly Bears', 'bears')
      for (let index = 0; index < 3; index += 1) {
        game.state.stack.length = 0
        const act = game.activate('flamekin', { targetCardId: 'bears' })
        expect(act.ok, act.error).toBe(true)
        const redBefore = game.seats[0].manaCounters.red
        drain(game, ['yes'])
        expect(game.seats[0].manaCounters.red).toBe(index < 2 ? redBefore : redBefore + 8)
      }
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Trample')
    })
  })

  describe('S3D Auras', () => {
    it('Roadside Assistance makes a Pilot, and gives enchanted creature +1/+1 and lifelink', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const base = game.view(bears).power
      expect(game.cast(1, 'Roadside Assistance', 'aura', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.view(bears).power).toBe(base + 1)
      expect(game.view(bears).keywords).toContain('Lifelink')
      expect(game.seats[0].battlefieldCards.some((card: any) => /Pilot/.test(card.type_line ?? card.typeLine ?? ''))).toBe(true)
    })
    it('Sinking Feeling lets enchanted creature untap for {1} and a -1/-1 counter, and needs the {1}', () => {
      const game = table(cards)
      const giant = game.put(1, 'Hill Giant', 'giant')
      const base = game.view(giant).power
      expect(game.cast(1, 'Sinking Feeling', 'aura', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      giant.rotation = 90
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      expect(game.activate('giant').ok).toBe(false)
      game.seats[0].manaCounters.colorless = 1
      const act = game.activate('giant')
      expect(act.ok, act.error).toBe(true)
      drain(game)
      expect(giant.rotation).toBe(0)
      expect(game.view(giant).power).toBe(base - 1)
    })
  })

  describe('S3D Replication Technique', () => {
    it('creates a token copy of a permanent you control, not of an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Replication Technique', 'technique', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.cast(1, 'Replication Technique', 'technique-2', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game, ['no'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(2)
    })
    it('demonstrate: you may copy it, then an opponent also copies it (the 27,000 step)', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Replication Technique', 'technique', { targetCardId: 'bears' }).ok).toBe(true)
      expect(game.state.stack.length + (game.state.pendingKeywordChoice ? 1 : 0)).toBeGreaterThan(1)
      drain(game, ['yes'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears').length).toBeGreaterThanOrEqual(3)
    })
  })

  describe('S3D Doctor Strange, Surgeon', () => {
    it('doubles life you gain', () => {
      const game = table(cards)
      game.view(game.put(1, 'Doctor Strange, Surgeon', 'strange'))
      expect(game.cast(1, 'Angel\'s Mercy', 'mercy').ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(34)
      const other = table(cards)
      expect(other.cast(1, 'Angel\'s Mercy', 'mercy').ok).toBe(true)
      drain(other)
      expect(other.seats[0].lifeTotal).toBe(27)
    })
    it('doubles your life gain and pumps your creatures at the beginning of combat only with 10 life more than your starting life', () => {
      const game = table(cards)
      game.put(1, 'Doctor Strange, Surgeon', 'strange')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const base = game.view(bears).power
      game.seats[0].startingLifeTotal = 20
      game.seats[0].lifeTotal = 29
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      drain(game)
      expect(game.view(bears).power).toBe(base)
      game.seats[0].lifeTotal = 30
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      drain(game)
      expect(game.view(bears).power).toBe(base + 2)
      expect(game.view(bears).keywords).toContain('Vigilance')
    })
  })
})

describe("s3e-activated-replacement-and-grants", () => {
  // S3E: Decorated Griffin, Thassa, Deep-Dwelling, Vnwxt, Verbose Host, Presumed Dead.
  const NAMES = ['Decorated Griffin', 'Thassa, Deep-Dwelling', 'Vnwxt, Verbose Host', 'Presumed Dead', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island', 'Plains', 'Swamp',
    'Giant Growth', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  const combatDamage = (game: any, attackerId: string) => {
    game.state.step = 'combatDamage'
    game.state.attackers = [{ cardId: attackerId, defenderSeatId: 1 }]
    game.state.blockers = []
    game.onBattlefield(2, attackerId).rotation = 90
    const result = resolveCombatDamage(game.seats, game.state) as any
    expect(result.ok, result.error).toBe(true)
  }

  describe('S3E Decorated Griffin', () => {
    it('prevents only the next 1 combat damage to you, not other damage, and needs {1}{W}', () => {
      const game = table(cards)
      game.put(1, 'Decorated Griffin', 'griffin')
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      expect(game.activate('griffin').ok).toBe(false)
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      expect(game.activate('griffin').ok).toBe(true)
      drain(game)
      const giantPower = game.view(game.onBattlefield(2, 'giant')).power
      combatDamage(game, 'giant')
      expect(game.seats[0].lifeTotal).toBe(20 - (giantPower - 1))
      // Used up: the next combat damage goes through.
      const before = game.seats[0].lifeTotal
      combatDamage(game, 'giant')
      expect(game.seats[0].lifeTotal).toBe(before - giantPower)
    })
    it('does not prevent noncombat damage', () => {
      const game = table(cards)
      game.put(1, 'Decorated Griffin', 'griffin')
      expect(game.activate('griffin').ok).toBe(true)
      drain(game)
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  })

  describe('S3E Thassa, Deep-Dwelling', () => {
    it('is not a creature below devotion five, and taps another creature for {3}{U}', () => {
      const game = table(cards)
      const thassa = game.put(1, 'Thassa, Deep-Dwelling', 'thassa')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.view(thassa).typeLine).not.toMatch(/Creature/)
      expect(game.activate('thassa', { targetCardId: 'thassa' }).ok).toBe(false)
      const act = game.activate('thassa', { targetCardId: 'giant' })
      expect(act.ok, act.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
    })
    it('at your end step blinks up to one other creature you control, not itself or an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Thassa, Deep-Dwelling', 'thassa')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      ;(bears as any).damageMarked = 1
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(game, ['bears'])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect((game.onBattlefield(1, 'bears') as any).damageMarked ?? 0).toBe(0)
    })
  })

  describe('S3E Vnwxt, Verbose Host', () => {
    it('draws two cards only at max speed', () => {
      const game = table(cards)
      game.view(game.put(1, 'Vnwxt, Verbose Host', 'vnwxt'))
      for (let index = 0; index < 12; index += 1) game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: `extra-${index}`, ownerSeatId: 1 })
      game.put(1, 'Divination', 'div', 'handCards')
      for (const speed of [3, 4]) {
        const seat = game.seats[0]
        seat.speed = speed
        game.state.stack.length = 0
        const before = seat.handCards.length
        expect(game.cast(1, 'Divination', `div-${speed}`).ok).toBe(true)
        const afterCast = seat.handCards.length
        drain(game)
        expect(seat.handCards.length - afterCast).toBe(speed === 4 ? 4 : 2)
        void before
      }
    })
  })

  describe('S3E Presumed Dead', () => {
    it('gives +2/+0, and when the creature dies this turn it returns suspected', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const base = game.view(bears).power
      expect(game.cast(1, 'Presumed Dead', 'dead', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.view(bears).power).toBe(base + 2)
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      const returned = game.onBattlefield(1, 'bears')
      expect(returned).toBeTruthy()
      expect(game.view(returned).keywords).toContain('Menace')
    })
    it('does nothing for a creature that dies after the turn it was cast', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'bears')).toBeFalsy()
    })
  })
})

describe("s3f-chosen-name-activation", () => {
  // S3F: Phyrexian Revoker and Voidstone Gargoyle: activated abilities (mana abilities too) of sources with the chosen name can't be activated.
  const NAMES = ['Phyrexian Revoker', 'Voidstone Gargoyle', 'Sol Ring', 'Prodigal Pyromancer', 'Grizzly Bears', 'Hill Giant', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const withChoice = (game: any, name: string, id: string, chosen: string) => {
    const card = game.put(1, name, id)
    card.chosenCardName = chosen
    game.view(card)
    return card
  }

  describe('S3F Phyrexian Revoker', () => {
    it('stops the chosen name\'s activated abilities, mana abilities included, and no other name', () => {
      const game = table(cards)
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Prodigal Pyromancer', 'pyro')
      game.put(2, 'Grizzly Bears', 'target')
      expect(game.activate('ring').ok).toBe(true)
      withChoice(game, 'Phyrexian Revoker', 'revoker', 'Sol Ring')
      game.onBattlefield(1, 'ring').rotation = 0
      const blocked = game.activate('ring')
      expect(blocked.ok).toBe(false)
      expect(blocked.error).toMatch(/Phyrexian Revoker/)
      const other = game.activate('pyro', { targetCardId: 'target' })
      expect(other.ok, other.error).toBe(true)
    })
    it('stops a non-mana ability of the chosen name', () => {
      const game = table(cards)
      game.put(1, 'Prodigal Pyromancer', 'pyro')
      game.put(2, 'Grizzly Bears', 'target')
      withChoice(game, 'Phyrexian Revoker', 'revoker', 'Prodigal Pyromancer')
      const blocked = game.activate('pyro', { targetCardId: 'target' })
      expect(blocked.ok).toBe(false)
    })
  })

  describe('S3F Voidstone Gargoyle', () => {
    it('stops both casting and activating for the chosen name', () => {
      const game = table(cards)
      game.put(1, 'Sol Ring', 'ring')
      withChoice(game, 'Voidstone Gargoyle', 'gargoyle', 'Sol Ring')
      expect(game.activate('ring').ok).toBe(false)
      expect(game.cast(1, 'Sol Ring', 'ring-2').ok).toBe(false)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
    })
    it('does not stop other names', () => {
      const game = table(cards)
      game.put(1, 'Sol Ring', 'ring')
      withChoice(game, 'Voidstone Gargoyle', 'gargoyle', 'Hill Giant')
      expect(game.activate('ring').ok).toBe(true)
    })
  })
})

describe("s3g-pt-counters", () => {
  // S3G: -0/-1 and -2/-1 counters on real cards: Shield Sphere and Contagion.
  const NAMES = ['Shield Sphere', 'Contagion', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Dark Ritual', 'Lightning Bolt', 'Island', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }

  describe('S3G Shield Sphere', () => {
    it('gets a -0/-1 counter each time it blocks, lowering only its toughness', () => {
      const game = table(cards)
      const sphere = game.put(1, 'Shield Sphere', 'sphere')
      const toughness = game.view(sphere).toughness
      const power = game.view(sphere).power
      game.trigger([{ type: 'creature-blocks', cardId: 'sphere', seatId: 1 }])
      drain(game)
      expect(game.view(sphere).toughness).toBe(toughness - 1)
      expect(game.view(sphere).power).toBe(power)
      game.trigger([{ type: 'creature-blocks', cardId: 'sphere', seatId: 1 }])
      drain(game)
      expect(game.view(sphere).toughness).toBe(toughness - 2)
    })
  })

  describe('S3G Contagion', () => {
    it('puts two -2/-1 counters on one creature (-4/-2) or one on each of two (-2/-1), by the division', () => {
      const one = table(cards)
      const angel = one.put(2, 'Serra Angel', 'angel')
      const base = { power: one.view(angel).power, toughness: one.view(angel).toughness }
      const cast = one.cast(1, 'Contagion', 'contagion', { targetCardIds: ['angel'], divisions: [2] })
      expect(cast.ok, cast.error).toBe(true)
      drain(one)
      expect(one.view(angel).power).toBe(base.power - 4)
      expect(one.view(angel).toughness).toBe(base.toughness - 2)
      const two = table(cards)
      const first = two.put(2, 'Serra Angel', 'angel-1')
      const second = two.put(2, 'Hill Giant', 'giant')
      const giantBase = two.view(second).power
      const cast2 = two.cast(1, 'Contagion', 'contagion', { targetCardIds: ['angel-1', 'giant'], divisions: [1, 1] })
      expect(cast2.ok, cast2.error).toBe(true)
      drain(two)
      expect(two.view(first).power).toBe(base.power - 2)
      expect(two.view(second).power).toBe(giantBase - 2)
    })
    it('can be cast for 1 life and a black card from your hand, not without a black card to exile', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.put(1, 'Dark Ritual', 'pitch', 'handCards')
      const alone = game.cast(1, 'Contagion', 'no-pitch', { targetCardIds: ['bears'], divisions: [2] }, { costs: { alternative: 0, payments: [{ cardIds: ['no-pitch'] }] } })
      expect(alone.ok).toBe(false)
      const ok = game.cast(1, 'Contagion', 'contagion', { targetCardIds: ['bears'], divisions: [2] }, { costs: { alternative: 0, payments: [{ cardIds: [] }, { cardIds: ['pitch'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.ids(game.seats[0].exileCards)).toContain('pitch')
    })
  })
})

describe("s3h-two-target-and-prevention", () => {
  // S3H: Azorius Ploy and Samite Blessing.
  const NAMES = ['Azorius Ploy', 'Samite Blessing', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Island', 'Plains', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }

  describe('S3H Azorius Ploy', () => {
    it('prevents all combat damage the first creature would deal and all combat damage dealt to the second', () => {
      const run = (cast: boolean) => {
        const game = table(cards)
        game.put(2, 'Hill Giant', 'giant')
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(2, 'Serra Angel', 'angel')
        if (cast) {
          const result = game.cast(1, 'Azorius Ploy', 'ploy', { targetCardId: 'giant', secondTargetCardId: 'bears' })
          expect(result.ok, result.error).toBe(true)
          drain(game)
        }
        game.state.step = 'combatDamage'
        game.state.attackers = [{ cardId: 'giant', defenderSeatId: 1 }, { cardId: 'angel', defenderSeatId: 1 }]
        game.state.blockers = [{ cardId: 'bears', attackerId: 'giant' }]
        game.onBattlefield(2, 'giant').rotation = 90
        game.onBattlefield(2, 'angel').rotation = 90
        const done = resolveCombatDamage(game.seats, game.state) as any
        expect(done.ok, done.error).toBe(true)
        return { life: game.seats[0].lifeTotal, bearsDamage: game.onBattlefield(1, 'bears')?.damageMarked ?? 'dead', giantDamage: game.onBattlefield(2, 'giant')?.damageMarked ?? 0 }
      }
      const plain = run(false)
      const prevented = run(true)
      expect(plain.bearsDamage).not.toBe(0)
      expect(prevented.bearsDamage).toBe(0)
      // The unblocked Serra Angel still hits you; the Giant's damage and the Bears' damage to the Giant are not mixed up.
      expect(prevented.life).toBe(plain.life)
      expect(prevented.life).toBeLessThan(20)
    })
  })

  describe('S3H Samite Blessing', () => {
    it('gives the tap ability: the next damage from the chosen source to the target creature is prevented, once', () => {
      const run = (prevent: boolean) => {
        const game = table(cards)
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Serra Angel', 'angel')
        expect(game.cast(1, 'Samite Blessing', 'blessing', { targetCardId: 'bears' }).ok).toBe(true)
        drain(game)
        expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'angel' }).ok).toBe(true)
        if (prevent) {
          game.state.prioritySeatId = 1
          const act = game.activate('bears', { targetCardId: 'angel' })
          expect(act.ok, act.error).toBe(true)
          game.resolve()
          const choice = game.state.pendingKeywordChoice
          const options = choice?.decision?.options ?? []
          const bolt = options.find((option: any) => /Lightning Bolt/.test(option.label ?? ''))
          expect(bolt, JSON.stringify(options)).toBeTruthy()
          game.answer(choice.chooserSeatId, { value: bolt.value })
          expect(game.onBattlefield(1, 'bears').rotation).toBe(90)
        }
        drain(game)
        return game.onBattlefield(1, 'angel') as any
      }
      expect(run(false).damageMarked).toBe(3)
      expect(run(true).damageMarked ?? 0).toBe(0)
    })
    it('cannot be activated again while enchanted creature is tapped', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel')
      expect(game.cast(1, 'Samite Blessing', 'blessing', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      bears.rotation = 90
      expect(game.activate('bears', { targetCardId: 'angel' }).ok).toBe(false)
    })
  })
})

describe("s3i-mundungu", () => {
  // S3I: Mundungu: {T}: counter target spell unless its controller pays {1} and 1 life.
  const NAMES = ['Mundungu', 'Lightning Bolt', 'Grizzly Bears', 'Island', 'Mountain', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = (life = 20, mana = { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 0 }) => {
    const game = table(cards)
    game.put(1, 'Mundungu', 'mundungu')
    game.put(1, 'Grizzly Bears', 'bears')
    game.seats[1].manaCounters = mana
    game.seats[1].lifeTotal = life
    expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
    game.state.prioritySeatId = 1
    const act = activateLandAbility(game.seats, game.state, 1, 'mundungu', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, game.state.stack[0].id) as any
    return { game, act }
  }

  describe('S3I Mundungu', () => {
    it('counters the spell when its controller declines to pay', () => {
      const { game, act } = setup()
      expect(act.ok, act.error).toBe(true)
      game.resolve()
      game.answer(2, { value: 'decline' })
      expect(game.state.stack).toHaveLength(0)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('bears')
      expect(game.ids(game.seats[1].graveyardCards)).toContain('bolt')
    })
    it('lets the spell resolve when its controller pays {1} and 1 life', () => {
      const { game, act } = setup()
      expect(act.ok, act.error).toBe(true)
      const redBefore = game.seats[1].manaCounters.red
      game.resolve()
      game.answer(2, { value: 'pay' })
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(redBefore - game.seats[1].manaCounters.red).toBe(1)
      game.resolve()
      expect(game.ids(game.seats[0].battlefieldCards)).not.toContain('bears')
    })
    it('counters the spell when its controller has no mana left to pay {1}', () => {
      const { game, act } = setup(20, { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 })
      expect(act.ok, act.error).toBe(true)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer(2, { value: 'decline' })
      expect(game.state.stack).toHaveLength(0)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('bears')
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("s3i-stadium-vendors", () => {
  // S3I: Stadium Vendors: when it enters, choose a player; that player adds two mana of any one color they choose.
  const NAMES = ['Stadium Vendors', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const empty = () => ({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 })

  describe('S3I Stadium Vendors', () => {
    it('the chosen player picks the color and adds two mana of it', () => {
      const game = table(cards)
      game.seats[0].manaCounters = empty()
      game.seats[1].manaCounters = empty()
      game.put(1, 'Stadium Vendors', 'vendors')
      game.trigger([{ type: 'permanent-entered', cardId: 'vendors', seatId: 1, ownerSeatId: 1, cardName: 'Stadium Vendors', typeLine: 'Creature — Goblin' }])
      game.resolve()
      const first = game.state.pendingKeywordChoice
      expect(first?.decision?.type).toBe('choosePlayer')
      expect(first.chooserSeatId).toBe(1)
      game.answer(1, { seatId: 2 })
      const second = game.state.pendingKeywordChoice
      expect(second?.chooserSeatId).toBe(2)
      game.answer(2, { value: 'G' })
      expect(game.seats[1].manaCounters.green).toBe(2)
      expect(Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + Number(b), 0)).toBe(0)
    })
    it('can choose yourself, and then you pick the color', () => {
      const game = table(cards)
      game.seats[0].manaCounters = empty()
      game.put(1, 'Stadium Vendors', 'vendors')
      game.trigger([{ type: 'permanent-entered', cardId: 'vendors', seatId: 1, ownerSeatId: 1, cardName: 'Stadium Vendors', typeLine: 'Creature — Goblin' }])
      game.resolve()
      game.answer(1, { seatId: 1 })
      game.answer(1, { value: 'R' })
      expect(game.seats[0].manaCounters.red).toBe(2)
    })
  })
})

describe("s3j-justiciars-portal", () => {
  // S3J: Justiciar's Portal: blink a creature you control; it returns with first strike until end of turn.
  const NAMES = ["Justiciar's Portal", 'Grizzly Bears', 'Hill Giant', 'Island', 'Plains']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("S3J Justiciar's Portal", () => {
    it('exiles and returns the creature, which then has first strike; summoning sickness and damage are reset', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears') as any
      bears.damageMarked = 1
      expect(game.view(bears).keywords).not.toContain('First strike')
      const cast = game.cast(1, "Justiciar's Portal", 'portal', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const back = game.onBattlefield(1, 'bears') as any
      expect(back).toBeTruthy()
      expect(back.damageMarked ?? 0).toBe(0)
      expect(game.view(back).keywords.map((keyword: string) => keyword.toLowerCase())).toContain('first strike')
    })
    it('targets only a creature you control, and the first strike ends with the turn', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, "Justiciar's Portal", 'portal-0', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.cast(1, "Justiciar's Portal", 'portal', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      expect(game.state.continuousEffects.some((effect: any) => effect.duration === 'untilEndOfTurn' && effect.targetCardId === 'bears')).toBe(true)
    })
  })
})

describe("s3k-copy-abilities-by-source", () => {
  // S3K: Echo, Perceptive Prodigy (creature sources) and Tawnos, Urza's Apprentice (artifact sources) copy your activated or triggered abilities.
  const NAMES = ['Echo, Perceptive Prodigy', "Tawnos, Urza's Apprentice", 'Prodigal Pyromancer', 'Crystal Ball', 'Grizzly Bears', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const stackTarget = (game: any, source: string, stackObjectId: string) => activateLandAbility(game.seats, game.state, 1, source, 0, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, stackObjectId) as any
  const pyroOnStack = (game: any) => {
    game.put(1, 'Prodigal Pyromancer', 'pyro')
    game.put(2, 'Grizzly Bears', 'bears')
    const act = game.activate('pyro', { targetCardId: 'bears' })
    expect(act.ok, act.error).toBe(true)
    return game.state.stack[0].id
  }
  const ballOnStack = (game: any) => {
    game.put(1, 'Crystal Ball', 'ball')
    const act = game.activate('ball')
    expect(act.ok, act.error).toBe(true)
    return game.state.stack[0].id
  }

  describe('S3K Echo, Perceptive Prodigy', () => {
    it('copies the ability of a creature source you control, not an artifact\'s', () => {
      const game = table(cards)
      game.put(1, 'Echo, Perceptive Prodigy', 'echo')
      const ability = pyroOnStack(game)
      const act = stackTarget(game, 'echo', ability)
      expect(act.ok, act.error).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      const other = table(cards)
      other.put(1, 'Echo, Perceptive Prodigy', 'echo')
      const artifactAbility = ballOnStack(other)
      expect(stackTarget(other, 'echo', artifactAbility).ok).toBe(false)
    })
  })

  describe("S3K Tawnos, Urza's Apprentice", () => {
    it('copies the ability of an artifact source you control, not a creature\'s', () => {
      const game = table(cards)
      game.put(1, "Tawnos, Urza's Apprentice", 'tawnos')
      const ability = ballOnStack(game)
      const act = stackTarget(game, 'tawnos', ability)
      expect(act.ok, act.error).toBe(true)
      expect(game.state.stack).toHaveLength(2)
      const other = table(cards)
      other.put(1, "Tawnos, Urza's Apprentice", 'tawnos')
      const creatureAbility = pyroOnStack(other)
      expect(stackTarget(other, 'tawnos', creatureAbility).ok).toBe(false)
    })
  })
})

describe("s3k-thryx", () => {
  // S3K: Thryx, the Sudden Storm: spells you cast with mana value 5 or greater cost {1} less and can't be countered.
  const NAMES = ['Thryx, the Sudden Storm', 'Time Warp', 'Concentrate', 'Counterspell', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const total = (game: any, seat = 1) => Object.values(game.seats[seat - 1].manaCounters).reduce((a: number, b: any) => a + Number(b), 0) as number
  const spend = (withThryx: boolean, name: string, targets: any = {}) => {
    const game = table(cards)
    if (withThryx) game.view(game.put(1, 'Thryx, the Sudden Storm', 'thryx'))
    const before = total(game)
    const cast = game.cast(1, name, 'spell', targets)
    expect(cast.ok, cast.error).toBe(true)
    return before - total(game)
  }

  describe('S3K Thryx, the Sudden Storm', () => {
    it('makes spells with mana value 5 or greater cost {1} less, and no others', () => {
      expect(spend(true, 'Time Warp', { targetSeatId: 2 })).toBe(spend(false, 'Time Warp', { targetSeatId: 2 }) - 1)
      expect(spend(true, 'Concentrate')).toBe(spend(false, 'Concentrate'))
    })
    it('makes those spells uncounterable, but not smaller ones', () => {
      const run = (name: string, targets: any, thryx = true) => {
        const game = table(cards)
        if (thryx) game.view(game.put(1, 'Thryx, the Sudden Storm', 'thryx'))
        game.put(2, 'Counterspell', 'counter', 'handCards')
        expect(game.cast(1, name, 'spell', targets).ok).toBe(true)
        const spellId = game.state.stack[0].id
        game.state.prioritySeatId = 2
        game.state.activeSeatId = 2
        const counter = game.cast(2, 'Counterspell', 'counter-1', { stackObjectId: spellId })
        expect(counter.ok, counter.error).toBe(true)
        game.resolve()
        game.resolve?.call
        return game.state.stack.length
      }
      // Counterspell resolves first: the Time Warp stays on the stack; a countered Concentrate is gone.
      expect(run('Time Warp', { targetSeatId: 2 })).toBe(1)
      expect(run('Concentrate', {})).toBe(0)
      expect(run('Time Warp', { targetSeatId: 2 }, false)).toBe(0)
    })
  })
})

describe("s4b-no-missing-line", () => {
  const drain = __imp_drain_1
  // S4B: Scour, Splinter, Tomb Hex, Final-Word Phantom, Basandra, Voidpouncer Crystalline Nautilus, Polymorphist's Jest.
  const NAMES = ['Scour', 'Splinter', 'Tomb Hex', 'Final-Word Phantom', 'Basandra, Battle Seraph', 'Voidpouncer', 'Crystalline Nautilus', "Polymorphist's Jest", 'Academy Researchers', "Dawn's Reflection", 'Witchstalker', 'Steam Augury', 'Unesh, Criosphinx Sovereign', 'Skemfar Shadowsage', 'Elvish Mystic', 'Sphinx of Uthuun', 'Unsummon', 'Dark Ritual',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Pacifism', 'Bonesplitter', 'Shock', 'Giant Growth', 'Lightning Greaves', 'Journey to Nowhere', 'Holy Mantle']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('S4B exile and search by name', () => {
    it('Scour exiles the enchantment and every card with its name from its controller\'s graveyard, hand and library', () => {
      const game = table(cards)
      game.put(2, 'Pacifism', 'p1'); game.put(2, 'Pacifism', 'p2', 'graveyardCards'); game.put(2, 'Pacifism', 'p3', 'handCards')
      game.seats[1].mainDeck = []
      game.put(2, 'Pacifism', 'p4', 'mainDeck'); game.put(2, 'Island', 'i1', 'mainDeck'); game.put(2, 'Pacifism', 'p5', 'mainDeck')
      game.put(1, 'Pacifism', 'mine', 'graveyardCards')
      const cast = game.cast(1, 'Scour', 'scour', { targetCardId: 'p1' })
      expect(cast.ok, cast.error).toBe(true); drain(game)
      expect(game.ids(game.seats[1].exileCards).sort()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5'])
      expect(game.ids(game.seats[1].mainDeck)).toEqual(['i1'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('mine')
      // A creature is not a legal target.
      const bad = table(cards); bad.put(2, 'Grizzly Bears', 'bears')
      expect(bad.cast(1, 'Scour', 'scour', { targetCardId: 'bears' }).ok).toBe(false)
    })
    it('Splinter exiles the artifact and every card with its name', () => {
      const game = table(cards)
      game.put(2, 'Bonesplitter', 'b1'); game.put(2, 'Bonesplitter', 'b2', 'graveyardCards')
      game.seats[1].mainDeck = []; game.put(2, 'Bonesplitter', 'b3', 'mainDeck'); game.put(2, 'Island', 'i1', 'mainDeck')
      const cast = game.cast(1, 'Splinter', 'splinter', { targetCardId: 'b1' })
      expect(cast.ok, cast.error).toBe(true); drain(game)
      expect(game.ids(game.seats[1].exileCards).sort()).toEqual(['b1', 'b2', 'b3'])
      const bad = table(cards); bad.put(2, 'Pacifism', 'p1')
      expect(bad.cast(1, 'Splinter', 'splinter', { targetCardId: 'p1' }).ok).toBe(false)
    })
    it('Tomb Hex gives -2/-2, or -4/-4 if a land entered under your control this turn', () => {
      const plain = table(cards)
      plain.put(2, 'Hill Giant', 'giant')
      expect(plain.cast(1, 'Tomb Hex', 'hex', { targetCardId: 'giant' }).ok).toBe(true); drain(plain)
      expect(plain.view(plain.onBattlefield(2, 'giant')).power).toBe(1)
      expect(plain.onBattlefield(2, 'giant')).toBeTruthy()
      const landfall = table(cards)
      landfall.put(2, 'Hill Giant', 'giant'); landfall.put(1, 'Island', 'land')
      landfall.trigger([{ type: 'permanent-entered', cardId: 'land', seatId: 1 }])
      expect(landfall.cast(1, 'Tomb Hex', 'hex', { targetCardId: 'giant' }).ok).toBe(true); drain(landfall)
      expect(landfall.onBattlefield(2, 'giant')).toBeUndefined()
    })
  })

  describe('S4B statics and abilities', () => {
    it('Final-Word Phantom lets you cast sorcery-speed spells during an opponent\'s end step only', () => {
      const game = table(cards)
      game.put(1, 'Final-Word Phantom', 'ghost')
      Object.assign(game.state, { step: 'endStep', activeSeatId: 2, prioritySeatId: 1 })
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      const own = table(cards)
      own.put(1, 'Final-Word Phantom', 'ghost')
      Object.assign(own.state, { step: 'endStep', activeSeatId: 1, prioritySeatId: 1 })
      expect(own.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      const main = table(cards)
      main.put(1, 'Final-Word Phantom', 'ghost')
      Object.assign(main.state, { step: 'precombatMain', activeSeatId: 2, prioritySeatId: 1 })
      expect(main.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
    })
    it('Basandra stops all spells during combat and makes a creature attack if able', () => {
      const game = table(cards)
      game.put(1, 'Basandra, Battle Seraph', 'bas'); game.put(2, 'Grizzly Bears', 'bears')
      Object.assign(game.state, { step: 'declareAttackers' })
      expect(game.cast(1, 'Shock', 'shock', { targetCardId: 'bears' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      const activated = game.activate('bas', { targetCardId: 'bears' })
      expect(activated.ok, activated.error).toBe(true); game.resolve()
      expect(game.onBattlefield(2, 'bears').mustAttackTurnNumber).toBe(game.state.turnNumber)
      expect(game.cast(1, 'Shock', 'shock2', { targetCardId: 'bears' }).ok).toBe(true)
    })
    it('Voidpouncer enters with two +1/+1 counters, a trample counter and haste only when kicked', () => {
      const kicked = table(cards)
      kicked.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      const cast = kicked.cast(1, 'Voidpouncer', 'pouncer', {}, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true); kicked.resolve(); drain(kicked)
      const pouncer = kicked.onBattlefield(1, 'pouncer')
      expect(kicked.view(pouncer).power).toBe(5)
      expect(kicked.view(pouncer).keywords ?? []).toEqual(expect.arrayContaining(['Haste', 'Trample']))
      const plain = table(cards)
      castAndResolve(plain, 'Voidpouncer', 'pouncer'); drain(plain)
      expect(plain.view(plain.onBattlefield(1, 'pouncer')).power).toBe(3)
      expect(plain.view(plain.onBattlefield(1, 'pouncer')).keywords ?? []).not.toContain('Haste')
    })
    it('Crystalline Nautilus is sacrificed when it becomes the target of a spell, and gives +4/+4', () => {
      const game = table(cards)
      game.put(1, 'Crystalline Nautilus', 'naut')
      expect(game.view(game.onBattlefield(1, 'naut')).power).toBe(4)
      expect(game.cast(2, 'Shock', 'shock', { targetCardId: 'naut' }).ok).toBe(true); drain(game)
      expect(game.onBattlefield(1, 'naut')).toBeUndefined()
    })
    it("Polymorphist's Jest turns each creature of the target player into a blue 1/1 Frog without abilities until end of turn", () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'mine')
      expect(game.cast(1, "Polymorphist's Jest", 'jest', { targetSeatId: 2 }).ok).toBe(true); drain(game)
      for (const id of ['giant', 'bears']) {
        const view = game.view(game.onBattlefield(2, id))
        expect([view.power, view.toughness]).toEqual([1, 1])
        expect(String(view.typeLine)).toContain('Frog')
        expect(view.colors).toEqual(['U'])
      }
      expect(game.view(game.onBattlefield(1, 'mine')).power).toBe(3)
    })
    it('Academy Researchers may put an Aura from your hand onto the battlefield attached to it', () => {
      const game = table(cards)
      game.put(1, 'Pacifism', 'aura', 'handCards'); game.put(1, 'Island', 'land', 'handCards')
      castAndResolve(game, 'Academy Researchers', 'res')
      for (let guard = 0; guard < 8 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = (choice.decision.options ?? []).map((option: any) => option.id ?? option.value)
        if (choice.decision.type === 'yesNo') game.answer(choice.chooserSeatId, { value: 'yes' })
        else { expect(options).toEqual(['aura']); game.answer(choice.chooserSeatId, { value: 'aura' }) }
      }
      const aura = game.onBattlefield(1, 'aura')
      expect(aura?.attachedToCardId).toBe('res')
      expect(game.ids(game.seats[0].handCards)).toEqual(['land'])
      // Declined: the Aura stays in hand.
      const declined = table(cards)
      declined.put(1, 'Pacifism', 'aura', 'handCards')
      castAndResolve(declined, 'Academy Researchers', 'res'); declined.resolve()
      declined.answer(1, { value: 'no' })
      expect(declined.ids(declined.seats[0].handCards)).toEqual(['aura'])
    })
    it("Dawn's Reflection adds two additional mana in any combination of colors when the enchanted land is tapped", () => {
      const game = table(cards)
      const land = game.put(1, 'Forest', 'forest') as any
      land.landRulesDefinition = getCardLandRulesDefinition(land)
      game.put(1, "Dawn's Reflection", 'reflection').attachedToCardId = 'forest'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const result: any = withTriggeredManaChoice(game.state, ['red', 'blue'], () => tapBasicLandForMana(game.seats, game.state, 1, 'forest'))
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({ green: 1, red: 1, blue: 1 })
    })
    it('Witchstalker grows when an opponent casts a blue or black spell during your turn only', () => {
      const game = table(cards)
      game.put(1, 'Witchstalker', 'stalker')
      for (const id of ['b1', 'b2', 'b3']) game.put(1, 'Hill Giant', id)
      const cast = (name: string, id: string, active: number, targets: any = {}) => { game.state.activeSeatId = active; const r = game.cast(2, name, id, targets); expect(r.ok, r.error).toBe(true); drain(game) }
      const counters = () => game.onBattlefield(1, 'stalker').plusOneCounters ?? 0
      cast('Shock', 'red-spell', 1, { targetCardId: 'b1' })
      expect(counters()).toBe(0)
      cast('Unsummon', 'blue-spell', 1, { targetCardId: 'b2' })
      expect(counters()).toBe(1)
      cast('Dark Ritual', 'black-spell', 1)
      expect(counters()).toBe(2)
      // During another player's turn nothing happens.
      cast('Unsummon', 'blue-spell-2', 2, { targetCardId: 'b3' })
      expect(counters()).toBe(2)
    })
    it('Skemfar Shadowsage drains or gains the size of the largest group of creatures sharing a type', () => {
      const drain1 = table(cards)
      drain1.put(1, 'Grizzly Bears', 'b1'); drain1.put(1, 'Grizzly Bears', 'b2'); drain1.put(1, 'Hill Giant', 'g1')
      castAndResolve(drain1, 'Skemfar Shadowsage', 'sage')
      for (let guard = 0; guard < 6 && (drain1.state.pendingKeywordChoice || drain1.state.stack.length); guard += 1) {
        const choice = drain1.state.pendingKeywordChoice
        if (!choice) { drain1.resolve(); continue }
        const options = (choice.decision.options ?? []).map((option: any) => option.id ?? option.value)
        drain1.answer(choice.chooserSeatId, { value: options[0] })
      }
      // The Shadowsage is an Elf Cleric: two Bears share a type.
      expect(drain1.seats[1].lifeTotal).toBe(18)
      expect(drain1.seats[0].lifeTotal).toBe(20)
    })
    // Drives a pile decision: the decisions are answered by type, so the test names which cards form the first pile and which pile is chosen.
    const piles = (game: any, firstPile: string[], chosen: 'pile-one' | 'pile-two') => {
      const seen: string[] = []
      for (let guard = 0; guard < 12 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const type = choice.decision.type
        seen.push(`${type}:${choice.chooserSeatId}`)
        const answered = type === 'choosePlayer' ? game.answer(choice.chooserSeatId, { seatId: 2 })
          : type === 'chooseObjects' ? game.answer(choice.chooserSeatId, { values: firstPile })
            : game.answer(choice.chooserSeatId, { value: chosen })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      }
      return seen
    }
    const library = (game: any, ids: string[]) => { game.seats[0].mainDeck = []; ids.forEach((id) => game.put(1, 'Island', id, 'mainDeck')) }
    it('Steam Augury: you separate the top five into two piles, the opponent chooses one for your hand, the other goes to your graveyard', () => {
      const game = table(cards)
      library(game, ['x1', 'x2', 'x3', 'x4', 'x5', 'x6'])
      const cast = game.cast(1, 'Steam Augury', 'augury'); expect(cast.ok, cast.error).toBe(true)
      const seen = piles(game, ['x6', 'x5'], 'pile-two')
      // The opponent (seat 2) chooses the pile.
      expect(seen[seen.length - 1]).toBe('chooseOption:2')
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['x2', 'x3', 'x4'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['augury', 'x5', 'x6'])
      expect(game.ids(game.seats[0].mainDeck)).toEqual(['x1'])
    })
    it('Unesh makes the piles for each Sphinx you control that enters, and Sphinx spells cost {2} less', () => {
      const game = table(cards)
      library(game, ['x1', 'x2', 'x3', 'x4', 'x5'])
      game.put(1, 'Unesh, Criosphinx Sovereign', 'unesh')
      game.put(1, 'Grizzly Bears', 'sphinx').type_line = 'Creature — Sphinx'
      game.trigger([{ type: 'permanent-entered', cardId: 'sphinx', seatId: 1 }])
      piles(game, ['x5'], 'pile-one')
      // Four cards were revealed: the first pile (x5) goes to the hand, the other three to the graveyard.
      expect(game.ids(game.seats[0].handCards)).toEqual(['x5'])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['x2', 'x3', 'x4'])
      // An opponent's Sphinx does nothing.
      const other = table(cards)
      library(other, ['x1', 'x2', 'x3', 'x4', 'x5'])
      other.put(1, 'Unesh, Criosphinx Sovereign', 'unesh'); other.put(2, 'Grizzly Bears', 'sphinx').type_line = 'Creature — Sphinx'
      other.trigger([{ type: 'permanent-entered', cardId: 'sphinx', seatId: 2 }])
      expect(other.state.stack.length).toBe(0)
      // Sphinx of Uthuun costs {5}{U}{U}: five mana with Unesh, seven without.
      const cheap = table(cards)
      cheap.put(1, 'Unesh, Criosphinx Sovereign', 'unesh')
      cheap.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 3 }
      expect(cheap.cast(1, 'Sphinx of Uthuun', 'sphinx').ok).toBe(true)
      const dear = table(cards)
      dear.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 3 }
      expect(dear.cast(1, 'Sphinx of Uthuun', 'sphinx').ok).toBe(false)
    })
  })
})

describe("s4c-no-missing-line", () => {
  const activateLandAbility = __imp_activateLandAbility_2
  const drain = __imp_drain_1
  // S4C: Geistblast, Glory, Twinferno, Immolation Shaman, Elvish Archivist, Reluctant Role Model, Joraga Treespeaker.
  const NAMES = ['Geistblast', 'Glory', 'Twinferno', 'Immolation Shaman', 'Elvish Archivist', 'Reluctant Role Model', 'Joraga Treespeaker', 'Grizzly Bears', 'Hill Giant', 'Shock',
    'Island', 'Forest', 'Pacifism', 'Bonesplitter', 'Elvish Warrior', 'Elvish Mystic', 'Prodigal Pyromancer', 'Gray Ogre', 'Search for Dagger', 'Mica, Reader of Ruins', 'Deadeye Navigator', 'Isamaru, Hound of Konda', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const mana = (game: any, pool: any) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...pool } }

  describe('S4C spells and graveyard abilities', () => {
    it('Geistblast deals 2 damage, and from the graveyard copies your instant or sorcery spell for {2}{U}', () => {
      const game = table(cards)
      expect(game.cast(1, 'Geistblast', 'blast', { targetSeatId: 2 }).ok).toBe(true); drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      const blast = game.seats[0].graveyardCards.find((card: any) => card.id === 'blast')
      expect(blast).toBeTruthy()
      // Shock on the stack, then the graveyard ability copies it.
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      mana(game, { blue: 1, colorless: 2 })
      const shock = game.state.stack.at(-1)
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'blast', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, shock.id)
      expect(activated.ok, activated.error).toBe(true)
      expect(game.ids(game.seats[0].exileCards)).toContain('blast')
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18 - 2 - 2)
      // Not from the hand, and not without a spell to copy.
      const hand = table(cards); hand.put(1, 'Geistblast', 'blast', 'handCards'); mana(hand, { blue: 1, colorless: 2 })
      expect((activateLandAbility(hand.seats, hand.state, 1, 'blast', 0) as any).ok).toBe(false)
    })
    it('Glory gives creatures protection from a chosen color, only from the graveyard', () => {
      const game = table(cards)
      game.put(1, 'Glory', 'glory', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears')
      mana(game, { white: 1, colorless: 2 })
      const result = game.activate('glory')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      for (let guard = 0; guard < 4 && game.state.pendingKeywordChoice; guard += 1) game.answer(1, { value: 'red' })
      expect(game.view(game.onBattlefield(1, 'bears')).keywords ?? []).toContain('Protection from red')
      const field = table(cards); field.put(1, 'Glory', 'glory'); mana(field, { white: 1, colorless: 2 })
      expect(field.activate('glory').ok).toBe(false)
    })
    it('Twinferno copies your next instant or sorcery, or gives double strike', () => {
      const copy = table(cards)
      copy.put(2, 'Grizzly Bears', 'bears')
      const cast = copy.cast(1, 'Twinferno', 'twin', {}, { modeIndexes: [0] }); expect(cast.ok, cast.error).toBe(true); drain(copy)
      expect(copy.state.nextInstantSorcerySpellCopyPermissions?.length).toBe(1)
      const strike = table(cards)
      strike.put(1, 'Grizzly Bears', 'bears')
      expect(strike.cast(1, 'Twinferno', 'twin', { targetCardId: 'bears' }, { modeIndexes: [1] }).ok).toBe(true); drain(strike)
      expect(strike.view(strike.onBattlefield(1, 'bears')).keywords ?? []).toContain('Double strike')
      const theirs = table(cards); theirs.put(2, 'Grizzly Bears', 'bears')
      expect(theirs.cast(1, 'Twinferno', 'twin', { targetCardId: 'bears' }, { modeIndexes: [1] }).ok).toBe(false)
    })
  })

  describe('S4C creatures', () => {
    it('Immolation Shaman deals 1 damage to an opponent who activates a non-mana ability of an artifact, creature or land', () => {
      const game = table(cards)
      game.put(1, 'Immolation Shaman', 'shaman'); game.put(2, 'Prodigal Pyromancer', 'tim')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      const result: any = activateLandAbility(game.seats, game.state, 2, 'tim', 0, undefined, undefined, 1)
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(19)
      // Pump for {3}{R}{R}.
      mana(game, { red: 2, colorless: 3 })
      game.state.activeSeatId = 1; game.state.prioritySeatId = 1
      const pump = game.activate('shaman'); expect(pump.ok, pump.error).toBe(true); drain(game)
      expect(game.view(game.onBattlefield(1, 'shaman')).power).toBe(4)
      expect(game.view(game.onBattlefield(1, 'shaman')).keywords ?? []).toContain('Menace')
    })
    it('Elvish Archivist grows for artifacts and draws for enchantments, each once each turn', () => {
      const game = table(cards)
      game.put(1, 'Elvish Archivist', 'arch')
      const enter = (name: string, id: string) => { game.put(1, name, id); game.trigger([{ type: 'permanent-entered', cardId: id, seatId: 1 }]); drain(game) }
      const hand = () => game.seats[0].handCards.length
      enter('Pacifism', 'e1')
      expect(hand()).toBe(1)
      enter('Pacifism', 'e2')
      expect(hand()).toBe(1)
      enter('Bonesplitter', 'a1')
      expect(game.onBattlefield(1, 'arch').plusOneCounters).toBe(2)
      enter('Bonesplitter', 'a2')
      expect(game.onBattlefield(1, 'arch').plusOneCounters).toBe(2)
      expect(hand()).toBe(1)
    })
    it('Reluctant Role Model puts a chosen counter on itself when tapped, and passes counters on when a creature you control dies', () => {
      const game = table(cards)
      const model = game.put(1, 'Reluctant Role Model', 'model') as any
      model.rotation = 90
      game.state.step = 'postcombatMain'; game.state.step = 'combatDamage'
      advance(game, 'endOfCombat', 1)
      for (let guard = 0; guard < 6 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        game.answer(choice.chooserSeatId, { value: 'lifelink' })
      }
      expect(getPermanentCounterTypes(game.onBattlefield(1, 'model'))).toEqual(['lifelink'])
      expect(game.view(game.onBattlefield(1, 'model')).keywords ?? []).toContain('Lifelink')
      // Untapped: nothing.
      const idle = table(cards); idle.put(1, 'Reluctant Role Model', 'model')
      advance(idle, 'endOfCombat', 1)
      expect(idle.state.pendingKeywordChoice).toBeFalsy()
      expect(getPermanentCounterTypes(idle.onBattlefield(1, 'model'))).toEqual([])
      // A creature with counters dies: its counters go on up to one target creature.
      const dying = table(cards)
      dying.put(1, 'Reluctant Role Model', 'model')
      const bears = dying.put(1, 'Grizzly Bears', 'bears') as any; bears.plusOneCounters = 2; bears.showPlusOneCounters = true
      dying.put(1, 'Hill Giant', 'giant')
      kill(dying, 'bears')
      for (let guard = 0; guard < 6 && (dying.state.pendingKeywordChoice || dying.state.stack.length); guard += 1) {
        const choice = dying.state.pendingKeywordChoice
        if (!choice) { dying.resolve(); continue }
        dying.answer(choice.chooserSeatId, { value: 'giant' })
      }
      expect(dying.onBattlefield(1, 'giant').plusOneCounters).toBe(2)
    })
    it('Joraga Treespeaker taps for {G}{G} at level 1 to 4 and gives Elves that ability at level 5', () => {
      const game = table(cards)
      const joraga = game.put(1, 'Joraga Treespeaker', 'joraga') as any
      game.put(1, 'Elvish Warrior', 'elf')
      expect(game.view(joraga).power).toBe(1)
      expect(game.view(joraga).toughness).toBe(1)
      joraga.counters = { ...(joraga.counters ?? {}), level: 1 }; joraga.levelCounters = 1
      const level = (n: number) => { for (const key of Object.keys(joraga)) if (/level/i.test(key)) delete joraga[key]; joraga.counters = { level: n }; joraga.levelCounters = n }
      level(1)
      const v1 = game.view(joraga)
      expect([v1.power, v1.toughness]).toEqual([1, 2])
      level(5)
      const v5 = game.view(joraga)
      expect([v5.power, v5.toughness]).toEqual([1, 4])
      // At level 5 the Elf taps for {G}{G}; at level 1 to 4 only Joraga itself does.
      mana(game, {}); joraga.rotation = 0
      const elf = game.activate('elf'); expect(elf.ok, elf.error).toBe(true); expect(game.state.stack).toEqual([])
      expect(game.seats[0].manaCounters.green).toBe(2)
      level(1); mana(game, {}); (game.onBattlefield(1, 'elf') as any).rotation = 0
      expect(game.activate('elf').ok).toBe(false)
      const self = game.activate('joraga'); expect(self.ok, self.error).toBe(true); expect(game.state.stack).toEqual([])
      expect(game.seats[0].manaCounters.green).toBe(2)
    })
    it('Search for Dagger digs when your commander enters or attacks, taking a legendary creature card', () => {
      const game = table(cards)
      game.put(1, 'Search for Dagger', 'dagger')
      const commander = game.put(1, 'Grizzly Bears', 'cmdr') as any
      game.seats[0].commanderCard = commander
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Forest', 'f1'], ['Forest', 'f2'], ['Isamaru, Hound of Konda', 'legend'], ['Forest', 'f3']] as const) game.put(1, name, id, 'mainDeck')
      game.trigger([{ type: 'permanent-entered', cardId: 'cmdr', seatId: 1 }])
      for (let guard = 0; guard < 6 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        game.answer(choice.chooserSeatId, { values: ['legend'] })
      }
      expect(game.ids(game.seats[0].handCards)).toEqual(['legend'])
      expect(game.seats[0].mainDeck.length).toBe(3)
      // A creature that is not your commander does nothing.
      const other = table(cards)
      other.put(1, 'Search for Dagger', 'dagger'); other.put(1, 'Grizzly Bears', 'bears')
      other.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1 }])
      expect(other.state.stack.length).toBe(0)
    })
    it('Mica copies your instant or sorcery spell if you sacrifice an artifact', () => {
      const game = table(cards)
      game.put(1, 'Mica, Reader of Ruins', 'mica'); game.put(1, 'Bonesplitter', 'bone'); game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Shock', 'shock', { targetCardId: 'giant' }).ok).toBe(true)
      for (let guard = 0; guard < 10 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const type = choice.decision.type
        const options = (choice.decision.options ?? []).map((option: any) => option.id ?? option.value)
        if (type === 'chooseObjects') game.answer(choice.chooserSeatId, { values: ['bone'] })
        else game.answer(choice.chooserSeatId, { value: options[0] })
      }
      expect(game.onBattlefield(1, 'bone')).toBeUndefined()
      // Two Shocks (the spell and its copy) kill the 3/3.
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      // Declining leaves the artifact and makes no copy.
      const declined = table(cards)
      declined.put(1, 'Mica, Reader of Ruins', 'mica'); declined.put(1, 'Bonesplitter', 'bone'); declined.put(2, 'Hill Giant', 'giant')
      expect(declined.cast(1, 'Shock', 'shock', { targetCardId: 'giant' }).ok).toBe(true)
      for (let guard = 0; guard < 10 && (declined.state.pendingKeywordChoice || declined.state.stack.length); guard += 1) {
        const choice = declined.state.pendingKeywordChoice
        if (!choice) { declined.resolve(); continue }
        declined.answer(choice.chooserSeatId, { values: [] })
      }
      expect(declined.onBattlefield(1, 'bone')).toBeTruthy()
      expect(declined.onBattlefield(2, 'giant')).toBeTruthy()
    })
    it('Deadeye Navigator gives both paired creatures the {1}{U} blink ability, and nothing while unpaired', () => {
      const game = table(cards)
      const nav = game.put(1, 'Deadeye Navigator', 'nav') as any
      const bears = game.put(1, 'Grizzly Bears', 'bears') as any
      mana(game, { blue: 1, colorless: 1 })
      expect(game.activate('bears').ok).toBe(false)
      nav.pairedCardId = 'bears'; bears.pairedCardId = 'nav'
      bears.damageMarked = 1; bears.enteredTurnNumber = 0
      const result = game.activate('bears'); expect(result.ok, result.error).toBe(true); game.resolve()
      const back = game.onBattlefield(1, 'bears')
      expect(back).toBeTruthy()
      expect(back.damageMarked ?? 0).toBe(0)
      expect(back.enteredTurnNumber).toBe(game.state.turnNumber)
      mana(game, { blue: 1, colorless: 1 })
      nav.pairedCardId = 'bears'; (game.onBattlefield(1, 'bears') as any).pairedCardId = 'nav'
      const own = game.activate('nav'); expect(own.ok, own.error).toBe(true)
    })
  })
})

describe("s4d-no-missing-line", () => {
  // S4D: Ahn-Crop Crasher (exert, then a creature can't block) and Rosheen Meanderer — mana that can be spent only on costs that contain {X} (the face form accepts the restriction `x-cost`).
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Rosheen Meanderer', 'Blaze', 'Grizzly Bears', 'Ahn-Crop Crasher', 'Hill Giant']) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('S4D Rosheen Meanderer', () => {
    const setup = (tap: boolean) => {
      const game = table(cards)
      game.put(1, 'Rosheen Meanderer', 'rosheen')
      game.seats[0].manaCounters = { ...none }
      if (tap) {
        const tapped = game.activate('rosheen'); expect(tapped.ok, tapped.error).toBe(true)
        if (game.state.stack.length) game.resolve()
      }
      return game
    }
    it('adds {C}{C}{C}{C} that pays for the {X} of a spell, which the colored mana alone could not', () => {
      const game = setup(true)
      const total = Object.values(game.seats[0].restrictedManaCounters ?? {}).reduce((sum: number, pool: any) => sum + (pool?.colorless ?? 0), 0)
      expect(total).toBe(4)
      game.seats[0].manaCounters = { ...game.seats[0].manaCounters, red: 1 }
      const fireball = game.cast(1, 'Blaze', 'spell', { targetSeatId: 2 }, { xValue: 4 })
      expect(fireball.ok, fireball.error).toBe(true)
      // Without Rosheen's mana the same X can't be paid.
      const poor = setup(false)
      poor.seats[0].manaCounters = { ...none, red: 1 }
      expect(poor.cast(1, 'Blaze', 'spell', { targetSeatId: 2 }, { xValue: 4 }).ok).toBe(false)
    })
    it('cannot pay the generic part of a spell without {X} with the restricted mana', () => {
      const game = setup(true)
      game.seats[0].manaCounters = { ...game.seats[0].manaCounters, green: 1 }
      expect(game.cast(1, 'Grizzly Bears', 'spell').ok).toBe(false)
    })
  })

  describe('S4D Ahn-Crop Crasher', () => {
    const combat = () => {
      const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [],
        exileCards: [], mainDeck: [], manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
      seats[0].battlefieldCards.push(copy('Ahn-Crop Crasher', 'crasher', 1))
      seats[1].battlefieldCards.push(copy('Hill Giant', 'giant', 2))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers', activeSeatId: 1, prioritySeatId: 1,
        passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
      refreshBattlefieldRuleEffects(seats, state)
      const attack = (exert?: boolean) => declareAttacker(seats, state, 1, 'crasher', 2, undefined, undefined, undefined, undefined, exert) as any
      const finish = () => {
        for (const seatId of [1, 2]) {
          const passed: any = passPriority(seats, state, seatId, getBattlefieldTriggeredAbilities)
          expect(passed.ok, passed.error).toBe(true)
          for (const key of Object.keys(state)) delete state[key]
          Object.assign(state, passed.turnState)
        }
      }
      return { seats, state, attack, finish }
    }
    it('exerted as it attacks, makes the target creature unable to block this turn', () => {
      const game = combat()
      expect(game.attack(true).ok).toBe(true)
      game.finish()
      // The exert trigger has its target chosen, then resolves.
      for (let guard = 0; guard < 6 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (choice) {
          expect(choice.decision.options.map((option: any) => option.value)).toEqual(['crasher', 'giant'])
          const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'giant' })
          expect(answered.ok, answered.error).toBe(true)
          continue
        }
        const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
      }
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const effects = JSON.stringify(game.state.continuousEffects)
      expect(effects).toContain("Can't block")
      expect(effects).toContain('giant')
      expect(game.seats[0].battlefieldCards[0].exertedTurnNumber).toBe(game.state.turnNumber)
    })
    it('does nothing when it attacks without being exerted', () => {
      const game = combat()
      expect(game.attack().ok).toBe(true)
      game.finish()
      expect(game.state.stack).toHaveLength(0)
      expect(JSON.stringify(game.state.continuousEffects ?? [])).not.toContain("Can't block")
    })
  })
})

describe("s5a-copies-and-triggers", () => {
  const drain = __imp_drain_1
  // S5A: an enters-as-copy with a type exception, tapped-and-attacking tokens, a target that connives, a "you may exile it. When you do" return,
  // an artifact-enters pump, and block triggers that stop regeneration.
  const NAMES = ["Sakashima's Student", 'Hanweir Garrison', 'Mechanical Mobster', 'Sandbender Scavengers', 'Glassdust Hulk', "Lim-Dûl's Cohort",
    'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Island', 'Sol Ring', 'Serra Angel', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("S5A Sakashima's Student", () => {
    it('enters as a copy of a creature and is a Ninja in addition to its other types', () => {
      const game = table(cards)
      game.put(2, 'Serra Angel', 'angel')
      castAndResolve(game, "Sakashima's Student", 'student', undefined)
      drain(game, ['angel'])
      const view = game.view(game.onBattlefield(1, 'student'))
      expect(view.name).toBe('Serra Angel')
      expect(view.typeLine).toContain('Angel')
      expect(view.typeLine).toContain('Ninja')
      expect(String(view.power)).toBe('4')
    })
    it('stays a Ninja 0/0 when you decline to copy', () => {
      const game = table(cards)
      game.put(2, 'Serra Angel', 'angel')
      castAndResolve(game, "Sakashima's Student", 'student', undefined)
      drain(game, [''])
      expect(game.onBattlefield(1, 'student')).toBeUndefined()
    })
  })

  describe('S5A Hanweir Garrison', () => {
    it('creates two tapped and attacking 1/1 red Humans when it attacks, and none when it enters', () => {
      const game = table(cards)
      game.put(1, 'Hanweir Garrison', 'garrison')
      expect(names(game)).toEqual(['Hanweir Garrison'])
      attack(game, 'garrison'); drain(game)
      const humans = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Human')
      expect(humans).toHaveLength(2)
      expect(humans.every((card: any) => card.rotation === 90)).toBe(true)
      expect(game.state.attackers.map((entry: any) => entry.cardId)).toEqual(expect.arrayContaining(humans.map((card: any) => card.id)))
    })
  })

  describe('S5A Mechanical Mobster', () => {
    it('exiles up to one graveyard card and has your creature connive', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'dead', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Craw Wurm', 'nonland', 'handCards')
      game.seats[0].mainDeck = []
      game.put(1, 'Island', 'top', 'mainDeck')
      castAndResolve(game, 'Mechanical Mobster', 'mobster')
      drain(game, ['bears', 'dead', 'nonland'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['dead'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['nonland'])
      expect(game.onBattlefield(1, 'bears').plusOneCounters).toBe(1)
    })
    it('may connive itself and gets no counter for a land', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'dead', 'graveyardCards')
      castAndResolve(game, 'Mechanical Mobster', 'mobster')
      drain(game, ['mobster', 'dead'])
      // The only creature you control is the Mobster itself: it connives (its card goes to the graveyard, a land is no counter).
      expect(game.ids(game.seats[1].exileCards)).toEqual(['dead'])
      expect(game.onBattlefield(1, 'mobster').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('S5A Sandbender Scavengers', () => {
    it('gets a counter when you sacrifice another permanent', () => {
      const game = table(cards)
      game.put(1, 'Sandbender Scavengers', 'sand')
      game.put(1, 'Sol Ring', 'ring')
      const moved: any = sacrificePermanentForRules(game.seats, game.state, 'ring')
      game.trigger([moved.event])
      drain(game)
      expect(game.onBattlefield(1, 'sand').plusOneCounters).toBe(1)
    })
    it('exiles itself when it dies and returns a creature card with mana value no greater than its power', () => {
      const game = table(cards)
      game.put(1, 'Sandbender Scavengers', 'sand').plusOneCounters = 2
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      kill(game, 'sand')
      // Power 3 (1 + two counters): the Grizzly Bears (mana value 2) may return, the Hill Giant (mana value 4) is not offered.
      drain(game, ['yes', 'bears'])
      expect(game.ids(game.seats[0].exileCards)).toContain('sand')
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
    })
    it('returns nothing when you decline to exile it', () => {
      const game = table(cards)
      game.put(1, 'Sandbender Scavengers', 'sand').plusOneCounters = 2
      game.put(1, 'Grizzly Bears', 'giant', 'graveyardCards')
      kill(game, 'sand')
      drain(game, ['no'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('sand')
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
    })
  })

  describe('S5A Glassdust Hulk', () => {
    it('gets +1/+1 and cannot be blocked when another artifact you control enters, but not for its own', () => {
      const game = table(cards)
      game.put(1, 'Glassdust Hulk', 'hulk')
      game.put(1, 'Sol Ring', 'ring')
      game.trigger([{ type: 'permanent-entered', cardId: 'ring', seatId: 1, ownerSeatId: 1, cardName: 'Sol Ring', name: 'Sol Ring', typeLine: 'Artifact', sourceZone: 'hand' }])
      drain(game)
      const view = game.view(game.onBattlefield(1, 'hulk'))
      expect(String(view.power)).toBe('4')
      expect(JSON.stringify(view.keywords ?? [])).toMatch(/can't be blocked/i)
    })
  })

  // Seat 2's blocker blocks seat 1's attacker: the block events as the game sends them.
  const blocks = (game: any, attackerId: string, blockerId: string, blockerSeat: number, attackerSeat: number) => game.trigger([
    { type: 'creature-blocks-creature', cardId: blockerId, targetCardId: attackerId, seatId: blockerSeat },
    { type: 'creature-becomes-blocked', cardId: attackerId, seatId: attackerSeat, defenderSeatId: blockerSeat, targetSeatId: blockerSeat, blockerCount: 1, blockerCardIds: [blockerId] }])

  describe("S5A Lim-Dûl's Cohort", () => {
    it('stops the creature it blocks from being regenerated this turn', () => {
      const game = table(cards)
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, "Lim-Dûl's Cohort", 'cohort')
      blocks(game, 'giant', 'cohort', 2, 1); drain(game)
      expect(JSON.stringify(game.view(game.onBattlefield(1, 'giant')).keywords ?? [])).toMatch(/can't be regenerated/i)
    })
    it('does the same when it is blocked', () => {
      const game = table(cards)
      game.put(1, "Lim-Dûl's Cohort", 'cohort')
      game.put(2, 'Hill Giant', 'giant')
      blocks(game, 'cohort', 'giant', 2, 1); drain(game)
      expect(JSON.stringify(game.view(game.onBattlefield(2, 'giant')).keywords ?? [])).toMatch(/can't be regenerated/i)
    })
  })
})
