// Consolidated test suite (10 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { cycleCard, activateLandAbility } from '../server/rules-stack.mjs'
import { table as __imp_table_1 } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { advanceCombatStep, declareBlocker } from '../server/combat-rules.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { attack, block, dealCombatDamage, drain as __imp_drain_2, finishBlocks, pass, runTo, attackAs } from './support/combat-table'

describe("c32c-authored-creatures-steps-casts", () => {
  const table = __imp_table_1
  // C32C: authored creatures with cast, cycle, tap, graveyard-count and end-step triggers, played through the rules engine.
  const NAMES = ['Colleen Wing, Street Samurai', 'Rose Noble', 'Howler\'s Heavy', 'Gran-Gran', 'Zar Ojanen, Scion of Efrava',
    'Boneshard Slasher', 'Antler Skulkin', 'Cult Healer', 'Ace, Fearless Rebel', 'Aang\'s Journey', 'Adrestia',
    'Kithkin Spellduster', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Sol Ring', 'Island', 'Forest', 'Plains', 'Mountain', 'Swamp']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || Number.isSafeInteger(game.state.pendingInspectionSeatId)); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else if (Number.isSafeInteger(game.state.pendingInspectionSeatId)) {
        // A scry keeps the card on top (resolveInspection, as the client answers it).
        const seat = game.seats.find((item: any) => item.id === game.state.pendingInspectionSeatId)
        expect(resolveInspection(seat, ['top'], [0]).ok).toBe(true)
        delete game.state.pendingInspectionSeatId
        delete game.state.pendingInspectionStackObjectId
      } else game.resolve()
    }
  }
  const endStep = (game: any, seatId = 1) => game.trigger([{ type: 'turn-end-step-begins', seatId }])
  const counters = (card: any) => card.counters?.['+1/+1'] ?? card.counters?.plusOne ?? 0

  describe('C32C Colleen Wing, Street Samurai', () => {
    it('gets a +1/+1 counter and scries when you cast a spell that targets a creature you control, not another target', () => {
      const game = table(cards)
      const colleen = game.put(1, 'Colleen Wing, Street Samurai', 'colleen')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Lightning Bolt', 'bolt-1', { targetCardId: 'giant' }).ok).toBe(true)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      drain(game)
      expect(game.cast(1, 'Lightning Bolt', 'bolt-2', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.view(colleen).power).toBe(Number(cards.get('Colleen Wing, Street Samurai').power))
      expect(game.cast(1, 'Lightning Bolt', 'bolt-3', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.view(colleen).power).toBe(Number(cards.get('Colleen Wing, Street Samurai').power) + 1)
    })
  })

  describe('C32C Rose Noble', () => {
    it('draws a card when you cast a Doctor spell or a creature spell with doctor\'s companion, not another spell or an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Rose Noble', 'rose')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.cast(1, 'Cult Healer', 'doctor').ok).toBe(true)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Cult Healer', 'theirs').ok).toBe(true)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
    })
  })

  describe('C32C Howler\'s Heavy', () => {
    it('gives target creature or Vehicle an opponent controls -3/-0 when you cycle it, never your own creature', () => {
      const game = table(cards)
      const heavy: any = game.put(1, 'Howler\'s Heavy', 'heavy', 'handCards')
      heavy.keywordCosts = { Cycling: { generic: 1, blue: 1 } }
      game.put(1, 'Grizzly Bears', 'mine')
      const giant = game.put(2, 'Hill Giant', 'giant')
      const result: any = cycleCard(game.seats, game.state, 1, heavy.id, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      expect((game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.value)).toEqual(['giant'])
      drain(game, ['giant'])
      expect(game.view(giant).power).toBe(Number(cards.get('Hill Giant').power) - 3)
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('heavy')
    })
  })

  describe('C32C Gran-Gran', () => {
    it('loots when it becomes tapped, and noncreature spells cost {1} less only with three Lessons in your graveyard', () => {
      const game = table(cards)
      game.put(1, 'Gran-Gran', 'gran')
      game.put(1, 'Island', 'held', 'handCards')
      game.put(1, 'Grizzly Bears', 'other')
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'other', seatId: 1, cause: 'tap' }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'gran', seatId: 1, cause: 'tap' }])
      drain(game, ['held'])
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].graveyardCards.length).toBe(1)
      expect(game.seats[0].mainDeck.length).toBe(3)
      const mana = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      for (const [lessons, castable] of [[0, false], [2, false], [3, true]] as const) {
        const row = table(cards)
        row.put(1, 'Gran-Gran', 'gran')
        for (let index = 0; index < lessons; index += 1) row.put(1, 'Aang\'s Journey', `lesson-${index}`, 'graveyardCards')
        row.seats[0].manaCounters = { ...mana, colorless: 0 }
        const cast = row.cast(1, 'Sol Ring', 'ring')
        expect(cast.ok, `${lessons} Lessons`).toBe(castable)
      }
      const creature = table(cards)
      creature.put(1, 'Gran-Gran', 'gran')
      for (let index = 0; index < 3; index += 1) creature.put(1, 'Aang\'s Journey', `lesson-${index}`, 'graveyardCards')
      creature.seats[0].manaCounters = { ...mana, colorless: 0 }
      expect(creature.cast(1, 'Hill Giant', 'giant').ok).toBe(false)
    })
  })

  describe('C32C Zar Ojanen, Scion of Efrava', () => {
    it('puts a +1/+1 counter on each creature you control with toughness less than your basic land types when it becomes tapped', () => {
      const game = table(cards)
      game.put(1, 'Zar Ojanen, Scion of Efrava', 'zar')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const giant = game.put(1, 'Hill Giant', 'giant')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      for (const [name, id] of [['Island', 'i'], ['Forest', 'f'], ['Plains', 'p']]) game.put(1, name, id)
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'zar', seatId: 1, cause: 'tap' }])
      drain(game)
      expect(game.view(bears).power).toBe(Number(cards.get('Grizzly Bears').power) + 1)
      expect(game.view(giant).power).toBe(Number(cards.get('Hill Giant').power))
      expect(game.view(theirs).power).toBe(Number(cards.get('Grizzly Bears').power))
      game.put(1, 'Mountain', 'm')
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'zar', seatId: 1, cause: 'tap' }])
      drain(game)
      expect(game.view(giant).power).toBe(Number(cards.get('Hill Giant').power) + 1)
    })
  })

  describe('C32C Boneshard Slasher', () => {
    it('gets +2/+2 with seven cards in your graveyard and then is sacrificed when it becomes the target of a spell or ability', () => {
      const game = table(cards)
      const slasher = game.put(1, 'Boneshard Slasher', 'slasher')
      for (let index = 0; index < 6; index += 1) game.put(1, 'Island', `dead-${index}`, 'graveyardCards')
      expect(game.view(slasher).power).toBe(Number(cards.get('Boneshard Slasher').power))
      game.trigger([{ type: 'spell-targeted', cardId: 'x', targetCardId: 'slasher', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      game.put(1, 'Island', 'dead-6', 'graveyardCards')
      expect(game.view(slasher).power).toBe(Number(cards.get('Boneshard Slasher').power) + 2)
      expect(game.view(slasher).toughness).toBe(Number(cards.get('Boneshard Slasher').toughness) + 2)
      game.trigger([{ type: 'ability-targeted', cardId: 'x', targetCardId: 'slasher', seatId: 2 }])
      drain(game)
      expect(game.onBattlefield(1, 'slasher')).toBeUndefined()
    })
  })

  describe('C32C Antler Skulkin', () => {
    it('gives target white creature persist until end of turn, not a creature of another color', () => {
      const game = table(cards)
      game.put(1, 'Antler Skulkin', 'skulkin')
      const spellduster = game.put(1, 'Kithkin Spellduster', 'white')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('skulkin', { targetCardId: 'bears' }).ok).toBe(false)
      const result = game.activate('skulkin', { targetCardId: 'white' })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.view(spellduster).keywords).toContain('Persist')
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).not.toContain('Persist')
    })
  })
})

describe("c32d-authored-creatures-steps-casts", () => {
  const table = __imp_table_1
  // C32D: authored creatures with granted triggers, discards and activated abilities, played through the rules engine.
  const NAMES = ['Vizkopa Guildmage', 'Pitchstone Wall', 'Prismari Pianist', 'Kels, Fight Fixer', 'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const mill = (game: any, seatId: number) => activateLandAbility(game.seats, game.state, 1, 'guildmage', 1, undefined, undefined, seatId) as any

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

  describe('C32D Vizkopa Guildmage', () => {
    it('gives a creature lifelink until end of turn', () => {
      const game = table(cards)
      game.put(1, 'Vizkopa Guildmage', 'guildmage')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const result = game.activate('guildmage', { index: 0, targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.view(bears).keywords).toContain('Lifelink')
    })

    it('makes each opponent lose life equal to the life you gain, only after the second ability this turn and only for your life gain', () => {
      const game = table(cards)
      game.put(1, 'Vizkopa Guildmage', 'guildmage')
      game.trigger([{ type: 'life-changed', seatId: 1, delta: 3 }])
      expect(game.state.stack.length).toBe(0)
      const result = game.activate('guildmage', { index: 1 })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      game.trigger([{ type: 'life-changed', seatId: 2, delta: 4 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'life-changed', seatId: 1, delta: 3 }])
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('C32D Pitchstone Wall', () => {
    it('may sacrifice itself when you discard a card to return that card to your hand, not for an opponent\'s discard', () => {
      const game = table(cards)
      game.put(1, 'Pitchstone Wall', 'wall')
      game.put(1, 'Island', 'discarded', 'graveyardCards')
      game.put(2, 'Island', 'theirs', 'graveyardCards')
      game.trigger([{ type: 'card-discarded', seatId: 2, cardId: 'theirs' }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'discarded' }])
      drain(game, ['no'])
      expect(game.onBattlefield(1, 'wall')).toBeTruthy()
      expect(game.ids(game.seats[0].handCards)).toEqual([])
      game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'discarded' }])
      drain(game, ['yes'])
      expect(game.onBattlefield(1, 'wall')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toEqual(['discarded'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['wall'])
    })
  })

  describe('C32D Prismari Pianist', () => {
    it('creates one Elemental for an instant or sorcery spell with mana value 4 or less, three for 5 or more, none for a creature spell', () => {
      const game = table(cards)
      game.put(1, 'Prismari Pianist', 'pianist')
      const elementals = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Elemental').length
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(elementals()).toBe(0)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(elementals()).toBe(1)
      const spell = cards.get('Divination')
      const printed = spell.cmc
      spell.cmc = 5
      try {
        expect(game.cast(1, 'Divination', 'spell').ok).toBe(true)
      } finally {
        spell.cmc = printed
      }
      drain(game)
      expect(elementals()).toBe(4)
    })
  })

  describe('C32D Kels, Fight Fixer', () => {
    it('may pay {U/B} to draw a card when you sacrifice a creature, and gains indestructible for {1} and a creature sacrifice', () => {
      const game = table(cards)
      const kels = game.put(1, 'Kels, Fight Fixer', 'kels')
      game.put(1, 'Grizzly Bears', 'bears')
      const result = game.activate('kels', { additional: ['bears'] })
      expect(result.ok, result.error).toBe(true)
      drain(game, ['decline'])
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.view(kels).keywords).toContain('Indestructible')
      game.put(1, 'Hill Giant', 'giant')
      expect(game.activate('kels', { additional: ['giant'] }).ok).toBe(true)
      drain(game, ['pay'])
      expect(game.seats[0].handCards.length).toBe(1)
      game.put(2, 'Hill Giant', 'theirs')
      game.trigger([{ type: 'permanent-sacrificed', cardId: 'theirs', seatId: 2, filterLeftBattlefield: true }])
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("c32e-authored-creatures-steps-casts", () => {
  const table = __imp_table_1
  // C32E: authored creatures whose cast triggers read the spell's mana value, played through the rules engine.
  const NAMES = ['Geometer\'s Arthropod', 'Kynaios and Tiro of Meletis', 'The Notary Hobbits', 'Zaxara, the Exemplary', 'Crystal, Inhuman Princess', 'Blaze', 'Livaan, Cultist of Tiamat', 'Endrek Sahr, Master Breeder', 'Tokka & Rahzar, Terrible Twos', 'Gran-Gran',
    'Aang\'s Journey', 'Sol Ring', 'Divination', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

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
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C32E Livaan, Cultist of Tiamat', () => {
    it('gives target creature +X/+0 when you cast a noncreature spell, X being its mana value, not for a creature spell', () => {
      const game = table(cards)
      game.put(1, 'Livaan, Cultist of Tiamat', 'livaan')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      drain(game)
      expect(game.cast(1, 'Divination', 'divination').ok).toBe(true)
      drain(game, ['bears'])
      expect(game.view(bears).power).toBe(Number(cards.get('Grizzly Bears').power) + 3)
      expect(game.view(bears).toughness).toBe(Number(cards.get('Grizzly Bears').toughness))
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(game.view(bears).power).toBe(Number(cards.get('Grizzly Bears').power) + 3)
    })
  })

  describe('C32E Endrek Sahr, Master Breeder', () => {
    it('creates Thrulls equal to a creature spell\'s mana value and is sacrificed with seven or more Thrulls', () => {
      const game = table(cards)
      game.put(1, 'Endrek Sahr, Master Breeder', 'endrek')
      expect(game.cast(1, 'Divination', 'divination').ok).toBe(true)
      drain(game)
      expect(named(game, 1, 'Thrull').length).toBe(0)
      expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      drain(game)
      expect(named(game, 1, 'Thrull').length).toBe(4)
      expect(game.onBattlefield(1, 'endrek')).toBeTruthy()
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(named(game, 1, 'Thrull').length).toBe(6)
      expect(game.onBattlefield(1, 'endrek')).toBeTruthy()
      expect(game.cast(1, 'Grizzly Bears', 'bears-2').ok).toBe(true)
      drain(game)
      expect(named(game, 1, 'Thrull').length).toBe(8)
      expect(game.onBattlefield(1, 'endrek')).toBeUndefined()
    })
  })

  describe('C32E Tokka & Rahzar, Terrible Twos', () => {
    it('deals 3 damage to a player who casts a spell for less mana than its mana value, not for a spell paid in full', () => {
      const game = table(cards)
      game.put(1, 'Tokka & Rahzar, Terrible Twos', 'tokka')
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      const cheap = table(cards)
      cheap.put(1, 'Tokka & Rahzar, Terrible Twos', 'tokka')
      cheap.put(1, 'Gran-Gran', 'gran')
      for (let index = 0; index < 3; index += 1) cheap.put(1, 'Aang\'s Journey', `lesson-${index}`, 'graveyardCards')
      cheap.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = cheap.cast(1, 'Sol Ring', 'ring')
      expect(cast.ok, cast.error).toBe(true)
      drain(cheap)
      expect(cheap.seats[0].lifeTotal).toBe(17)
      expect(cheap.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('C32E Zaxara, the Exemplary', () => {
    it('creates a 0/0 Hydra with X +1/+1 counters when you cast a spell with {X} in its mana cost, not another spell', () => {
      const game = table(cards)
      game.put(1, 'Zaxara, the Exemplary', 'zaxara')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(named(game, 1, 'Hydra').length).toBe(0)
      const cast = game.cast(1, 'Blaze', 'blaze', { targetSeatId: 2 }, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      const hydras = named(game, 1, 'Hydra')
      expect(hydras.length).toBe(1)
      expect([game.view(hydras[0]).power, game.view(hydras[0]).toughness]).toEqual([3, 3])
      expect(game.seats[1].lifeTotal).toBe(14)
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Blaze', 'blaze-2', { targetSeatId: 1 }, { xValue: 2 }).ok).toBe(true)
      drain(game)
      expect(named(game, 1, 'Hydra').length).toBe(1)
    })

    it('taps for two mana of one color', () => {
      const game = table(cards)
      game.put(1, 'Zaxara, the Exemplary', 'zaxara')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const result = game.activate('zaxara', { color: 'red' })
      expect(result.ok, result.error).toBe(true)
      drain(game, ['red'])
      expect(game.seats[0].manaCounters.red).toBe(2)
    })
  })

  describe('C32E Crystal, Inhuman Princess', () => {
    it('deals damage to each opponent equal to the number of colors of a noncreature spell you cast, not for a creature spell', () => {
      const game = table(cards)
      game.put(1, 'Crystal, Inhuman Princess', 'crystal')
      expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('taps for {R}, {G}, {W} or {U}', () => {
      const game = table(cards)
      game.put(1, 'Crystal, Inhuman Princess', 'crystal')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const result = game.activate('crystal', { color: 'white' })
      expect(result.ok, result.error).toBe(true)
      drain(game, ['white'])
      expect(game.seats[0].manaCounters.white).toBe(1)
      game.put(1, 'Crystal, Inhuman Princess', 'crystal-2')
      const black = game.activate('crystal-2', { color: 'black' })
      if (black.ok) drain(game, ['black'])
      expect(game.seats[0].manaCounters.black).toBe(0)
    })
  })

  describe('C32E Geometer\'s Arthropod', () => {
    it('looks at the top X cards when you cast a spell with {X}, takes one into your hand and puts the rest on the bottom', () => {
      const game = table(cards)
      game.put(1, 'Geometer\'s Arthropod', 'arthropod')
      game.seats[0].mainDeck = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...structuredClone(cards.get(id === 'e' ? 'Forest' : 'Island')), id, ownerSeatId: 1 }))
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(0)
      const cast = game.cast(1, 'Blaze', 'blaze', { targetSeatId: 2 }, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(options.sort()).toEqual(['c', 'd', 'e'])
      drain(game, ['d', 'd'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['d'])
      const deck = game.ids(game.seats[0].mainDeck)
      expect(deck.slice(0, 2).sort()).toEqual(['c', 'e'])
      expect(deck.slice(2)).toEqual(['a', 'b'])
    })
  })

  describe('C32E Kynaios and Tiro of Meletis', () => {
    it('draws at your end step, lets each player put a land from hand onto the battlefield, and each opponent who didn\'t draws a card', () => {
      const game = table(cards)
      game.put(1, 'Kynaios and Tiro of Meletis', 'kynaios')
      game.put(1, 'Forest', 'my-land', 'handCards')
      game.put(2, 'Island', 'their-land', 'handCards')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(game, ['my-land', 'their-land'])
      expect(game.onBattlefield(1, 'my-land')).toBeTruthy()
      expect(game.onBattlefield(2, 'their-land')).toBeTruthy()
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[1].handCards.length).toBe(0)
    })

    it('gives a card to an opponent who declines or has no land, but not to one who put a land', () => {
      const game = table(cards)
      game.put(1, 'Kynaios and Tiro of Meletis', 'kynaios')
      game.put(2, 'Island', 'their-land', 'handCards')
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(game, ['decline', 'decline'])
      expect(game.onBattlefield(2, 'their-land')).toBeUndefined()
      expect(game.seats[1].handCards.length).toBe(2)
      const none = table(cards)
      none.put(1, 'Kynaios and Tiro of Meletis', 'kynaios')
      none.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(none)
      // The opponent has no land card to put; you draw a land and put it (the first option).
      expect(none.seats[1].handCards.length).toBe(1)
      expect(none.seats[0].handCards.length).toBe(0)
      expect(none.seats[0].battlefieldCards.filter((card: any) => card.name === 'Island').length).toBe(1)
    })
  })

  describe('C32E The Notary Hobbits', () => {
    it('creates two nonlegendary token copies when it enters as a nontoken, and the tokens add {C} for each Halfling you control', () => {
      const game = table(cards)
      const hobbits = game.put(1, 'The Notary Hobbits', 'hobbits')
      game.trigger([{ type: 'permanent-entered', cardId: 'hobbits', seatId: 1 }])
      drain(game)
      const copies = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'The Notary Hobbits' && card.id !== 'hobbits')
      expect(copies.length).toBe(2)
      expect(copies.every((card: any) => card.isToken === true)).toBe(true)
      expect(game.view(copies[0]).typeLine).not.toMatch(/Legendary/)
      expect(game.view(hobbits).typeLine).toMatch(/Legendary/)
      game.trigger([{ type: 'permanent-entered', cardId: copies[0].id, seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
    })

    it('taps for {C} for each Halfling you control, not an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'The Notary Hobbits', 'hobbits')
      game.put(1, 'The Notary Hobbits', 'hobbits-2')
      game.put(2, 'The Notary Hobbits', 'theirs')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const result = game.activate('hobbits')
      expect(result.ok, result.error).toBe(true)
      drain(game)
      expect(game.seats[0].manaCounters.colorless).toBe(2)
    })
  })
})

describe("c33e-authored-enchantments", () => {
  const makeTable = __imp_table_1
  // C33E: authored enchantments (face form): a corrupted conditional static with flash, and a random graveyard return at upkeep.
  let cards: Map<string, any>
  const NAMES = ["Zealot's Conviction", 'Deadbridge Chant', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Lightning Bolt']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => { const view = game.view(find(game, id)); return [view.power, view.toughness] }
  const drain = (game: any) => {
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value ?? option.id)
        game.answer(choice.chooserSeatId, { value: options.includes('yes') || options.length === 0 ? 'yes' : options[0] })
      } else game.resolve()
    }
  }
  const upkeep = (game: any) => {
    game.state.step = 'untap'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }

  describe("C33E Zealot's Conviction", () => {
    it('can be cast with flash outside your main phase, only on a creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'island')
      game.state.step = 'declareBlockers'
      expect(game.cast(1, "Zealot's Conviction", 'bad', { targetCardId: 'island' }).ok).toBe(false)
      const result = game.cast(1, "Zealot's Conviction", 'aura', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(find(game, 'aura')?.attachedToCardId).toBe('bears')
      expect(game.seats[0].manaCounters.white).toBe(8)
    })
    it('gives +1/+1, and +1/+0 and first strike only while an opponent has three or more poison counters', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      const aura = game.put(1, "Zealot's Conviction", 'aura')
      aura.attachedToCardId = 'bears'
      expect(stats(game, 'bears')).toEqual([3, 3])
      expect(game.view(find(game, 'bears')).keywords).not.toContain('First Strike')
      game.seats[1].poisonCounters = 2
      expect(stats(game, 'bears')).toEqual([3, 3])
      game.seats[1].poisonCounters = 3
      expect(stats(game, 'bears')).toEqual([4, 3])
      expect(game.view(find(game, 'bears')).keywords).toContain('First Strike')
      expect(stats(game, 'giant')).toEqual([3, 3])
      // Your own poison counters don't count.
      game.seats[1].poisonCounters = 0
      game.seats[0].poisonCounters = 5
      expect(stats(game, 'bears')).toEqual([3, 3])
    })
  })

  describe('C33E Deadbridge Chant', () => {
    it('mills ten cards as it enters', () => {
      const game = table()
      game.seats[0].mainDeck = Array.from({ length: 12 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 }))
      expect(game.cast(1, 'Deadbridge Chant', 'chant').ok).toBe(true)
      game.resolve()
      drain(game)
      expect(game.seats[0].mainDeck).toHaveLength(2)
      expect(game.seats[0].graveyardCards).toHaveLength(10)
    })
    it('puts a random graveyard card onto the battlefield if it is a creature card, otherwise into your hand, and does nothing with an empty graveyard', () => {
      const creature = table()
      creature.put(1, 'Deadbridge Chant', 'chant')
      creature.put(1, 'Grizzly Bears', 'dead-bears', 'graveyardCards')
      upkeep(creature)
      drain(creature)
      expect(find(creature, 'dead-bears')).toBeTruthy()
      expect(creature.seats[0].handCards).toHaveLength(0)
      const other = table()
      other.put(1, 'Deadbridge Chant', 'chant')
      other.put(1, 'Lightning Bolt', 'dead-bolt', 'graveyardCards')
      upkeep(other)
      drain(other)
      expect(other.seats[0].handCards.map((card: any) => card.id)).toEqual(['dead-bolt'])
      expect(other.seats[0].graveyardCards).toHaveLength(0)
      const empty = table()
      empty.put(1, 'Deadbridge Chant', 'chant')
      upkeep(empty)
      drain(empty)
      expect(empty.seats[0].handCards).toHaveLength(0)
      // Not at an opponent's upkeep.
      const theirs = table()
      theirs.put(1, 'Deadbridge Chant', 'chant')
      theirs.put(1, 'Lightning Bolt', 'dead-bolt', 'graveyardCards')
      theirs.state.step = 'untap'
      theirs.state.activeSeatId = 2
      theirs.state.prioritySeatId = 2
      const next: any = advanceCombatStep(theirs.seats, theirs.state, getBattlefieldTriggeredAbilities)
      expect(next.ok, next.error).toBe(true)
      expect(next.turnState.stack).toHaveLength(0)
    })
  })
})

describe("c34c-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C34C: authored creatures that trigger when something enters or dies, played through the rules engine.
  const NAMES = ['Nightmare Shepherd', 'Buzzard-Wasp Colony', 'Grizzly Bears', 'Hill Giant', 'Island', 'Plains', 'Forest', 'Sol Ring', 'Emeria Shepherd', "Taborax, Hope's Demise", "Legate Lanius, Caesar's Ace", 'The Scorpion God', 'The Locust God', 'Liesa, Forgotten Archangel']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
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
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  // Advances from the second main phase to the end step, where the delayed triggers of the turn start.
  const toEndStep = (game: any) => {
    game.state.step = 'postcombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
    expect(game.state.step).toBe('endStep')
  }
  const named = (game: any, name: string, seat = 0) => game.seats[seat].battlefieldCards.filter((card: any) => card.name === name)

  describe('C34C enter and die triggers', () => {
    it("Nightmare Shepherd exiles a nontoken creature of yours that dies for a 1/1 Nightmare copy of it", () => {
      const game = table(cards)
      game.put(1, 'Nightmare Shepherd', 'shepherd'); game.put(1, 'Hill Giant', 'giant')
      kill(game, 'giant'); drain(game, ['yes'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['giant'])
      const copy = named(game, 'Hill Giant')[0]
      expect(copy).toBeTruthy()
      expect(game.view(copy).power).toBe(1)
      expect(game.view(copy).toughness).toBe(1)
      expect(game.view(copy).typeLine ?? copy.type_line).toMatch(/Nightmare/)
      // Declining leaves the card in the graveyard; an opponent's creature and a token don't trigger it.
      const declined = table(cards)
      declined.put(1, 'Nightmare Shepherd', 'shepherd'); declined.put(1, 'Hill Giant', 'giant')
      kill(declined, 'giant'); drain(declined, ['no'])
      expect(declined.ids(declined.seats[0].graveyardCards)).toEqual(['giant'])
      expect(named(declined, 'Hill Giant').length).toBe(0)
      const other = table(cards)
      other.put(1, 'Nightmare Shepherd', 'shepherd'); other.put(2, 'Hill Giant', 'theirs')
      kill(other, 'theirs')
      expect(other.state.stack.length).toBe(0)
      const own = table(cards)
      own.put(1, 'Nightmare Shepherd', 'shepherd')
      kill(own, 'shepherd')
      expect(own.state.stack.length).toBe(0)
    })

    it('Buzzard-Wasp Colony draws when you sacrifice an artifact or creature as it enters, and takes the counters of a creature that dies', () => {
      const game = table(cards)
      game.put(1, 'Sol Ring', 'ring')
      castAndResolve(game, 'Buzzard-Wasp Colony', 'colony'); drain(game, ['ring'])
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(1)
      // Declining sacrifices nothing and draws nothing.
      const declined = table(cards)
      declined.put(1, 'Sol Ring', 'ring')
      castAndResolve(declined, 'Buzzard-Wasp Colony', 'colony'); drain(declined, [''])
      expect(declined.onBattlefield(1, 'ring')).toBeTruthy()
      expect(declined.seats[0].handCards.length).toBe(0)
      // Another creature of yours with counters dies: its counters go onto the Colony.
      const colony = game.onBattlefield(1, 'colony')
      const bears = game.put(1, 'Grizzly Bears', 'bears'); bears.plusOneCounters = 2
      kill(game, 'bears'); drain(game)
      expect(colony.plusOneCounters).toBe(2)
      // No counters, an opponent's creature: nothing happens.
      game.put(1, 'Hill Giant', 'giant'); kill(game, 'giant')
      expect(game.state.stack.length).toBe(0)
      const theirs = game.put(2, 'Grizzly Bears', 'theirs'); theirs.plusOneCounters = 1
      kill(game, 'theirs')
      expect(game.state.stack.length).toBe(0)
      expect(colony.plusOneCounters).toBe(2)
      expect(game.view(colony).power).toBe(base('Buzzard-Wasp Colony') + 2)
    })

    it('Emeria Shepherd returns a nonland permanent card to hand on landfall, or to the battlefield when the land is a Plains', () => {
      const land = (game: any, name: string, id: string) => { game.put(1, name, id); game.trigger([{ type: 'permanent-entered', cardId: id, seatId: 1 }]) }
      const game = table(cards)
      game.put(1, 'Emeria Shepherd', 'shepherd'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, 'Island', 'spent-island', 'graveyardCards')
      land(game, 'Forest', 'forest'); drain(game, ['giant', 'yes'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['giant'])
      // A land card is not a legal target, and declining leaves the card where it is.
      land(game, 'Forest', 'forest-2'); drain(game)
      expect(game.state.stack.length).toBe(0)
      const plains = table(cards)
      plains.put(1, 'Emeria Shepherd', 'shepherd'); plains.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      land(plains, 'Plains', 'plains'); drain(plains, ['giant', 'yes', 'yes'])
      expect(plains.onBattlefield(1, 'giant')).toBeTruthy()
      const chooseHand = table(cards)
      chooseHand.put(1, 'Emeria Shepherd', 'shepherd'); chooseHand.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      land(chooseHand, 'Plains', 'plains'); drain(chooseHand, ['giant', 'yes', 'no'])
      expect(chooseHand.ids(chooseHand.seats[0].handCards)).toEqual(['giant'])
      const decline = table(cards)
      decline.put(1, 'Emeria Shepherd', 'shepherd'); decline.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      land(decline, 'Plains', 'plains'); drain(decline, ['giant', 'no'])
      expect(decline.ids(decline.seats[0].graveyardCards)).toEqual(['giant'])
      // An opponent's land doesn't trigger it.
      const theirs = table(cards)
      theirs.put(1, 'Emeria Shepherd', 'shepherd'); theirs.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      theirs.put(2, 'Plains', 'plains'); theirs.trigger([{ type: 'permanent-entered', cardId: 'plains', seatId: 2 }])
      expect(theirs.state.stack.length).toBe(0)
    })

    it('Taborax grows when another nontoken creature of yours dies, lets you draw for a Cleric at the cost of 1 life, and has lifelink with five counters', () => {
      const game = table(cards)
      const taborax = game.put(1, "Taborax, Hope's Demise", 'taborax')
      game.put(1, 'Hill Giant', 'giant')
      kill(game, 'giant'); drain(game)
      expect(taborax.plusOneCounters).toBe(1)
      expect(game.seats[0].handCards.length).toBe(0)
      const cleric = game.put(1, 'Grizzly Bears', 'cleric'); cleric.type_line = 'Creature — Human Cleric'
      kill(game, 'cleric'); drain(game, ['yes'])
      expect(taborax.plusOneCounters).toBe(2)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      const decline = game.put(1, 'Grizzly Bears', 'cleric2'); decline.type_line = 'Creature — Human Cleric'
      kill(game, 'cleric2'); drain(game, ['no'])
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(game.view(taborax).keywords ?? []).not.toContain('Lifelink')
      taborax.plusOneCounters = 5
      expect(game.view(taborax).keywords ?? []).toContain('Lifelink')
      // An opponent's creature doesn't trigger it.
      game.put(2, 'Hill Giant', 'theirs'); kill(game, 'theirs')
      expect(game.state.stack.length).toBe(0)
    })

    it("Legate Lanius makes each opponent sacrifice a tenth of their creatures, rounded up, and grows when an opponent sacrifices a creature", () => {
      const game = table(cards)
      for (let index = 0; index < 11; index += 1) game.put(2, 'Grizzly Bears', `bears-${index}`)
      game.put(1, 'Hill Giant', 'mine')
      castAndResolve(game, "Legate Lanius, Caesar's Ace", 'lanius'); drain(game, ['bears-3,bears-4'])
      // A tenth of eleven creatures is 1.1, rounded up to 2; your own creatures aren't sacrificed.
      expect(game.seats[1].battlefieldCards.length).toBe(9)
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      expect(game.seats[1].graveyardCards.length).toBe(2)
      const lanius = game.onBattlefield(1, 'lanius')
      expect(lanius.plusOneCounters).toBe(2)
      // One creature sacrifices one; none sacrifices none.
      const one = table(cards)
      one.put(2, 'Grizzly Bears', 'bears')
      castAndResolve(one, "Legate Lanius, Caesar's Ace", 'lanius'); drain(one)
      expect(one.seats[1].battlefieldCards.length).toBe(0)
      const none = table(cards)
      castAndResolve(none, "Legate Lanius, Caesar's Ace", 'lanius'); drain(none)
      expect(none.onBattlefield(1, 'lanius').plusOneCounters ?? 0).toBe(0)
    })

    it('The Scorpion God draws for a creature with a -1/-1 counter dying, puts -1/-1 counters, and returns to hand at the next end step', () => {
      const game = table(cards)
      game.put(1, 'The Scorpion God', 'god')
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      const made = game.activate('god', { targetCardId: 'bears' })
      expect(made.ok, made.error).toBe(true); drain(game)
      expect(bears.minusOneCounters).toBe(1)
      kill(game, 'bears'); drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      // A creature without a -1/-1 counter dying draws nothing.
      game.put(2, 'Hill Giant', 'giant'); kill(game, 'giant'); drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      // The Scorpion God itself is not a legal target of its own ability.
      expect(game.activate('god', { targetCardId: 'god' }).ok).toBe(false)
      kill(game, 'god'); drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('god')
      toEndStep(game); drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('god')
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('god')
    })

    it('The Locust God makes a flying, hasty Insect for each card you draw, loots, and returns to hand at the next end step', () => {
      const game = table(cards)
      game.put(1, 'The Locust God', 'god')
      game.put(1, 'Grizzly Bears', 'discard', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 1, green: 0, colorless: 2 }
      const looted = game.activate('god')
      expect(looted.ok, looted.error).toBe(true)
      drain(game, ['discard'])
      expect(game.seats[0].graveyardCards.length).toBe(1)
      const insects = named(game, 'Insect')
      expect(insects.length).toBe(1)
      expect(game.view(insects[0]).keywords ?? []).toEqual(expect.arrayContaining(['Flying', 'Haste']))
      // An opponent's draw doesn't make an Insect.
      game.trigger([{ type: 'card-drawn', seatId: 2, cardId: 'x' }])
      expect(game.state.stack.length).toBe(0)
      kill(game, 'god'); drain(game)
      toEndStep(game); drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('god')
    })

    it("Liesa returns your dead nontoken creature to hand at the next end step and exiles creatures of opponents that would die", () => {
      const game = table(cards)
      game.put(1, 'Liesa, Forgotten Archangel', 'liesa'); game.put(1, 'Hill Giant', 'giant')
      kill(game, 'giant'); drain(game)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['giant'])
      expect(game.seats[0].handCards.length).toBe(0)
      toEndStep(game); drain(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['giant'])
      expect(game.seats[0].graveyardCards.length).toBe(0)
      // An opponent's creature is exiled instead of dying, and doesn't return anything; a token isn't returned.
      const other = table(cards)
      other.put(1, 'Liesa, Forgotten Archangel', 'liesa'); other.put(2, 'Hill Giant', 'theirs')
      other.view(other.onBattlefield(1, 'liesa')) // refreshes the replacement effects of the table
      kill(other, 'theirs'); drain(other)
      expect(other.ids(other.seats[1].exileCards)).toEqual(['theirs'])
      expect(other.seats[1].graveyardCards.length).toBe(0)
      expect(other.state.stack.length).toBe(0)
      // Liesa herself dying doesn't return her (another creature only).
      const own = table(cards)
      own.put(1, 'Liesa, Forgotten Archangel', 'liesa')
      kill(own, 'liesa'); drain(own)
      toEndStep(own); drain(own)
      expect(own.ids(own.seats[0].graveyardCards)).toEqual(['liesa'])
    })
  })
})

describe("c34e-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C34E: authored creatures that trigger when they enter or die, played through the rules engine.
  const NAMES = ['Loyal Inventor', 'Swift Warkite', 'Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring', 'Bonesplitter', 'Savannah Lions', 'Vastwood Hydra', 'Matter Reshaper', 'Serra Angel', 'Lightning Bolt', 'Lobelia Sackville-Baggins', 'Deputy of Detention']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolves the stack; a library search takes the first candidate unless `picks` names one.
  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const found = resolveLandcycling(searching, searches.shift() ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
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
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  // Advances from the second main phase to the end step, where the delayed triggers of the turn start.
  const toEndStep = (game: any) => {
    game.state.step = 'postcombatMain'; game.state.activeSeatId = 1; game.state.prioritySeatId = 1
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const withArtifacts = (game: any) => {
    for (const [name, id] of [['Sol Ring', 'ring'], ['Bonesplitter', 'sword']] as const) game.seats[0].mainDeck.unshift({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
  }

  describe('C34E enter and die triggers', () => {
    it('Loyal Inventor puts a searched artifact card on top of your library, or into your hand if you control an Assassin', () => {
      const game = table(cards)
      withArtifacts(game)
      castAndResolve(game, 'Loyal Inventor', 'inventor'); drain(game, ['yes'], ['sword'])
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[0].mainDeck.at(-1).id).toBe('sword')
      const assassin = table(cards)
      withArtifacts(assassin)
      const killer = assassin.put(1, 'Grizzly Bears', 'killer'); killer.type_line = 'Creature — Assassin'
      castAndResolve(assassin, 'Loyal Inventor', 'inventor'); drain(assassin, ['yes'], ['ring'])
      expect(assassin.ids(assassin.seats[0].handCards)).toEqual(['ring'])
      // An opponent's Assassin doesn't count; declining searches for nothing.
      const foe = table(cards)
      withArtifacts(foe)
      const theirs = foe.put(2, 'Grizzly Bears', 'theirs'); theirs.type_line = 'Creature — Assassin'
      castAndResolve(foe, 'Loyal Inventor', 'inventor'); drain(foe, ['yes'], ['ring'])
      expect(foe.seats[0].handCards.length).toBe(0)
      expect(foe.seats[0].mainDeck.at(-1).id).toBe('ring')
      const declined = table(cards)
      withArtifacts(declined)
      castAndResolve(declined, 'Loyal Inventor', 'inventor'); drain(declined, ['no'])
      expect(declined.seats[0].handCards.length).toBe(0)
      expect(declined.seats[0].mainDeck.length).toBe(6)
    })

    it('Swift Warkite puts a creature card with mana value 3 or less from hand or graveyard onto the battlefield with haste, and returns it at the end step', () => {
      const game = table(cards)
      game.put(1, 'Savannah Lions', 'lions', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, 'Island', 'island', 'handCards')
      castAndResolve(game, 'Swift Warkite', 'warkite'); drain(game, ['lions'])
      const lions = game.onBattlefield(1, 'lions')
      expect(lions).toBeTruthy()
      expect(game.view(lions).keywords ?? []).toContain('Haste')
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      toEndStep(game); drain(game)
      expect(game.onBattlefield(1, 'lions')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['island', 'lions'])
      // From the hand: the creature card enters and returns to the hand too.
      const hand = table(cards)
      hand.put(1, 'Grizzly Bears', 'bears', 'handCards')
      castAndResolve(hand, 'Swift Warkite', 'warkite'); drain(hand, ['bears'])
      expect(hand.onBattlefield(1, 'bears')).toBeTruthy()
      expect(hand.seats[0].handCards.length).toBe(0)
      toEndStep(hand); drain(hand)
      expect(hand.ids(hand.seats[0].handCards)).toEqual(['bears'])
      // Mana value 4 or more isn't offered, and choosing none leaves everything where it was.
      const none = table(cards)
      none.put(1, 'Hill Giant', 'giant', 'graveyardCards'); none.put(1, 'Savannah Lions', 'lions', 'handCards')
      castAndResolve(none, 'Swift Warkite', 'warkite'); drain(none, [''])
      expect(none.onBattlefield(1, 'lions')).toBeUndefined()
      expect(none.onBattlefield(1, 'giant')).toBeUndefined()
      expect(none.state.stack.length).toBe(0)
    })

    it('Vastwood Hydra enters with X counters and distributes its counters among creatures you control when it dies', () => {
      const kill = (game: any, id: string) => {
        const events: any[] = []
        destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
        game.trigger(events)
      }
      const game = table(cards)
      const cast = game.cast(1, 'Vastwood Hydra', 'hydra', {}, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const hydra = game.onBattlefield(1, 'hydra')
      expect(hydra.plusOneCounters).toBe(3)
      const bears = game.put(1, 'Grizzly Bears', 'bears'); const giant = game.put(1, 'Hill Giant', 'giant'); const theirs = game.put(2, 'Hill Giant', 'theirs')
      kill(game, 'hydra'); game.resolve()
      // yes, then the creatures, then the split of the three counters.
      const asks = (type: string) => game.state.pendingKeywordChoice?.decision?.type === type
      game.answer(1, { value: 'yes' }); expect(asks('chooseObjects')).toBe(true)
      game.answer(1, { values: ['bears', 'giant'] })
      expect(asks('distribute')).toBe(true)
      const split: any = game.answer(1, { distribution: { 'card:bears': 2, 'card:giant': 1 } })
      if (!split.queuedTriggerCount) game.trigger(split.events ?? [])
      expect(bears.plusOneCounters).toBe(2)
      expect(giant.plusOneCounters).toBe(1)
      expect(theirs.plusOneCounters ?? 0).toBe(0)
      // Declining leaves the counters where they were; an X of 0 distributes nothing.
      const declined = table(cards)
      declined.cast(1, 'Vastwood Hydra', 'hydra', {}, { xValue: 2 }); declined.resolve()
      declined.put(1, 'Grizzly Bears', 'bears')
      kill(declined, 'hydra'); declined.resolve(); declined.answer(1, { value: 'no' })
      expect(declined.onBattlefield(1, 'bears').plusOneCounters ?? 0).toBe(0)
    })

    it('Matter Reshaper reveals the top card when it dies: a permanent card with mana value 3 or less may enter, anything else goes to your hand', () => {
      const kill = (game: any, id: string) => {
        const events: any[] = []
        destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
        game.trigger(events)
      }
      const top = (game: any, name: string) => { game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id: 'top', ownerSeatId: 1 }) }
      const run = (name: string, answers: string[]) => {
        const game = table(cards)
        game.put(1, 'Matter Reshaper', 'reshaper'); top(game, name)
        kill(game, 'reshaper'); drain(game, answers)
        return game
      }
      const bears = run('Grizzly Bears', ['yes'])
      expect(bears.onBattlefield(1, 'top')).toBeTruthy()
      expect(bears.seats[0].handCards.length).toBe(0)
      // Declining puts the eligible card into your hand.
      const declined = run('Grizzly Bears', ['no'])
      expect(declined.onBattlefield(1, 'top')).toBeUndefined()
      expect(declined.ids(declined.seats[0].handCards)).toEqual(['top'])
      // Mana value 4 or more, or a nonpermanent card, can't enter: into your hand without a question.
      const angel = run('Serra Angel', [])
      expect(angel.onBattlefield(1, 'top')).toBeUndefined()
      expect(angel.ids(angel.seats[0].handCards)).toEqual(['top'])
      const bolt = run('Lightning Bolt', [])
      expect(bolt.ids(bolt.seats[0].handCards)).toEqual(['top'])
    })

    it("Lobelia exiles an opponent's creature card put into their graveyard from the battlefield this turn and makes Treasures equal to its power", () => {
      const kill = (game: any, id: string) => {
        const events: any[] = []
        destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
        game.trigger(events)
      }
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'old', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'mine')
      kill(game, 'giant'); kill(game, 'mine')
      castAndResolve(game, 'Lobelia Sackville-Baggins', 'lobelia'); drain(game)
      expect(game.ids(game.seats[1].exileCards)).toEqual(['giant'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['old'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['mine'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(Number(cards.get('Hill Giant').power))
      // Without a creature card that died this turn in an opponent's graveyard there is no target and nothing happens.
      const none = table(cards)
      none.put(2, 'Hill Giant', 'older', 'graveyardCards'); none.put(1, 'Hill Giant', 'mine', 'graveyardCards')
      castAndResolve(none, 'Lobelia Sackville-Baggins', 'lobelia'); drain(none)
      expect(none.seats[1].exileCards.length).toBe(0)
      expect(none.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(0)
    })

    it('Deputy of Detention exiles a nonland permanent an opponent controls and its namesakes that player controls until it leaves the battlefield', () => {
      const kill = (game: any, id: string) => {
        const events: any[] = []
        destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
        game.trigger(events)
      }
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bears-1'); game.put(2, 'Grizzly Bears', 'bears-2'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Island', 'island')
      game.put(1, 'Grizzly Bears', 'mine')
      castAndResolve(game, 'Deputy of Detention', 'deputy'); drain(game, ['bears-1'])
      expect(game.ids(game.seats[1].exileCards).sort()).toEqual(['bears-1', 'bears-2'])
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      expect(game.onBattlefield(2, 'island')).toBeTruthy()
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      // When the Deputy leaves the battlefield the permanents return.
      kill(game, 'deputy'); drain(game)
      expect(game.onBattlefield(2, 'bears-1')).toBeTruthy()
      expect(game.onBattlefield(2, 'bears-2')).toBeTruthy()
      expect(game.seats[1].exileCards.length).toBe(0)
      // Only your own permanents on the table: no target, and a land can't be chosen.
      const none = table(cards)
      none.put(1, 'Grizzly Bears', 'mine'); none.put(2, 'Island', 'island')
      castAndResolve(none, 'Deputy of Detention', 'deputy'); drain(none)
      expect(none.seats[0].exileCards.length + none.seats[1].exileCards.length).toBe(0)
    })
  })
})

describe("c34f-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C34F: authored creatures that trigger when they enter or die, played through the rules engine.
  const NAMES = ['Gylwain, Casting Director', 'Lucius the Eternal', 'Hostage Taker', 'Sol Ring', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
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
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }

  describe('C34F enter and die triggers', () => {
    it('Gylwain attaches a Royal, Sorcerer or Monster Role to each nontoken creature you control that enters', () => {
      const game = table(cards)
      castAndResolve(game, 'Gylwain, Casting Director', 'gylwain'); drain(game, ['0'])
      const gylwain = game.onBattlefield(1, 'gylwain')
      const royal = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Royal Role')
      expect(royal).toBeTruthy()
      expect(royal.attachedToCardId).toBe('gylwain')
      expect(game.view(gylwain).power).toBe(base('Gylwain, Casting Director') + 1)
      // Another creature: the Monster Role gives +1/+1 and trample.
      castAndResolve(game, 'Grizzly Bears', 'bears'); drain(game, ['2'])
      const bears = game.onBattlefield(1, 'bears')
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 1)
      expect(game.view(bears).keywords ?? []).toContain('Trample')
      expect(game.seats[0].battlefieldCards.find((card: any) => card.name === 'Monster Role').attachedToCardId).toBe('bears')
      // The Sorcerer Role grants +1/+1 as well.
      castAndResolve(game, 'Hill Giant', 'giant'); drain(game, ['1'])
      expect(game.view(game.onBattlefield(1, 'giant')).power).toBe(base('Hill Giant') + 1)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Sorcerer Role')).toBe(true)
      // A token or an opponent's creature entering does nothing.
      const token = game.put(1, 'Hill Giant', 'token'); token.isToken = true
      game.trigger([{ type: 'permanent-entered', cardId: 'token', seatId: 1 }])
      game.put(2, 'Hill Giant', 'theirs'); game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })

    it('Lucius the Eternal exiles itself when it dies and returns when the creature it chose leaves the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Lucius the Eternal', 'lucius'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      kill(game, 'lucius'); drain(game, ['giant'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['lucius'])
      expect(game.seats[0].graveyardCards.length).toBe(0)
      // Another creature leaving doesn't bring it back; the chosen one does.
      kill(game, 'bears'); drain(game)
      expect(game.onBattlefield(1, 'lucius')).toBeUndefined()
      kill(game, 'giant'); drain(game)
      expect(game.onBattlefield(1, 'lucius')).toBeTruthy()
      expect(game.seats[0].exileCards.length).toBe(0)
      // With no creature an opponent controls there is no target: it stays in the graveyard.
      const alone = table(cards)
      alone.put(1, 'Lucius the Eternal', 'lucius'); alone.put(1, 'Grizzly Bears', 'mine')
      kill(alone, 'lucius'); drain(alone)
      expect(alone.ids(alone.seats[0].graveyardCards)).toEqual(['lucius'])
      expect(alone.seats[0].exileCards.length).toBe(0)
    })

    it('Hostage Taker exiles another creature or artifact until it leaves and lets you cast it with mana of any type while it stays exiled', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Sol Ring', 'ring'); game.put(1, 'Grizzly Bears', 'mine')
      castAndResolve(game, 'Hostage Taker', 'taker'); drain(game, ['giant'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['giant'])
      const exiled = game.seats[1].exileCards[0]
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', duration: 'game', anyTypeMana: true })
      expect(game.onBattlefield(2, 'ring')).toBeTruthy()
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      // When the Hostage Taker leaves the battlefield the creature returns to its owner.
      kill(game, 'taker'); drain(game)
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      expect(game.seats[1].exileCards.length).toBe(0)
      // An artifact can be taken too; the Hostage Taker itself isn't a legal target.
      const artifact = table(cards)
      artifact.put(2, 'Sol Ring', 'ring')
      castAndResolve(artifact, 'Hostage Taker', 'taker'); drain(artifact, ['ring'])
      expect(artifact.ids(artifact.seats[1].exileCards)).toEqual(['ring'])
      expect(artifact.onBattlefield(1, 'taker')).toBeTruthy()
      const alone = table(cards)
      castAndResolve(alone, 'Hostage Taker', 'taker'); drain(alone)
      expect(alone.onBattlefield(1, 'taker')).toBeTruthy()
      expect(alone.seats[0].exileCards.length + alone.seats[1].exileCards.length).toBe(0)
    })
  })
})

describe("c35d-authored-creatures-combat", () => {
  const table = __imp_table_1
  const drain = __imp_drain_2
  // C35D: authored creatures with damage, block and clash triggers (fourth group), played through the rules engine.
  const NAMES = ['Raphael, Ninja Destroyer', 'Fire Juggler', 'Bilbo, Unexpected Adventurer', 'Ramirez DePietro, Pillager', 'Clavileño, First of the Blessed', 'Vampire Nighthawk', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant',
    'Llanowar Elves', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])

  describe('C35D Raphael, Ninja Destroyer', () => {
    it('must be blocked if able', () => {
      const game = table(cards)
      const raphael = game.put(1, 'Raphael, Ninja Destroyer', 'raphael')
      expect(game.view(raphael).keywords).toContain('Must be blocked if able')
    })
    it('adds that much {R} when it is dealt damage, and nothing for damage dealt to another creature', () => {
      const game = table(cards)
      game.put(1, 'Raphael, Ninja Destroyer', 'raphael')
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'raphael' })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[0].manaCounters.red).toBe(3)
      const other = table(cards)
      other.put(1, 'Raphael, Ninja Destroyer', 'raphael')
      other.put(1, 'Grizzly Bears', 'bears')
      other.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const second = other.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' })
      expect(second.ok, second.error).toBe(true)
      drain(other)
      expect(other.seats[0].manaCounters.red).toBe(0)
    })
  })

  describe('C35D Fire Juggler', () => {
    const run = (topCard: string) => {
      const game = table(cards)
      game.put(1, 'Fire Juggler', 'juggler')
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get(topCard)), id: 'top', ownerSeatId: 1 })
      attack(game, 'juggler')
      drain(game)
      runTo(game, 'declareBlockers')
      block(game, 'giant', 'juggler')
      pass(game, 1)
      pass(game, 2)
      drain(game)
      return { game, giant }
    }
    it('deals 4 damage to each blocker when you win the clash', () => {
      const { game, giant } = run('Hill Giant')
      expect(game.ids(game.seats[1].graveyardCards)).toContain('giant')
      expect(game.ids(game.seats[1].battlefieldCards)).not.toContain('giant')
      expect(giant).toBeTruthy()
    })
    it('deals no extra damage when you lose or tie the clash', () => {
      const { game } = run('Island')
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('giant')
    })
  })

  describe('C35D Bilbo, Unexpected Adventurer', () => {
    it('puts a nonland permanent card with mana value 3 or less from a graveyard onto the battlefield under its owner\'s control', () => {
      const game = table(cards)
      game.put(1, 'Bilbo, Unexpected Adventurer', 'bilbo')
      game.put(2, 'Grizzly Bears', 'dead-bears', 'graveyardCards')
      game.put(2, 'Hill Giant', 'dead-giant', 'graveyardCards')
      game.put(2, 'Island', 'dead-island', 'graveyardCards')
      attack(game, 'bilbo')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      const choices = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
      expect(choices).toEqual(['dead-bears'])
      drain(game, ['dead-bears'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['dead-bears'])
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bilbo'])
    })
    it('cannot be blocked by power 3 or greater, and does nothing when blocked', () => {
      const game = table(cards)
      game.put(1, 'Bilbo, Unexpected Adventurer', 'bilbo')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Llanowar Elves', 'elves')
      game.put(2, 'Grizzly Bears', 'dead-bears', 'graveyardCards')
      attack(game, 'bilbo')
      drain(game)
      runTo(game, 'declareBlockers')
      const big: any = declareBlocker(game.seats, game.state, 2, 'giant', 'bilbo')
      expect(big.ok).toBe(false)
      block(game, 'elves', 'bilbo')
      pass(game, 1)
      pass(game, 2)
      drain(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('dead-bears')
    })
  })

  describe('C35D Ramirez DePietro, Pillager', () => {
    it('loses 2 life and creates two Treasures when it enters', () => {
      const game = table(cards)
      const cast = game.cast(1, 'Ramirez DePietro, Pillager', 'ramirez')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(2)
    })
    it('exiles the top card of the damaged player\'s library when a Pirate connects, and not for another creature', () => {
      const game = table(cards)
      game.put(1, 'Ramirez DePietro, Pillager', 'ramirez')
      const top = game.seats[1].mainDeck.at(-1)
      attack(game, 'ramirez')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game)
      const exiled = [...game.seats[0].exileCards, ...game.seats[1].exileCards].find((card: any) => card.id === top.id)
      expect(exiled?.landImpulsePermission).toMatchObject({ controllerSeatId: 1, duration: 'game', kind: 'castNonland' })
      expect(game.seats[1].mainDeck.length).toBe(3)
      const other = table(cards)
      other.put(1, 'Ramirez DePietro, Pillager', 'ramirez')
      other.put(1, 'Grizzly Bears', 'bears')
      attack(other, 'bears')
      drain(other)
      finishBlocks(other)
      dealCombatDamage(other)
      drain(other)
      expect(other.seats[1].mainDeck.length).toBe(4)
    })
  })

  describe('C35D Clavileño, First of the Blessed', () => {
    it('makes an attacking Vampire a Demon that draws and makes a tapped 4/3 flier when it dies', () => {
      const game = table(cards)
      game.put(1, 'Clavileño, First of the Blessed', 'clavileno')
      const vampire = game.put(1, 'Vampire Nighthawk', 'vampire')
      attack(game, 'vampire')
      drain(game, ['vampire'])
      expect(game.view(vampire).typeLine).toContain('Demon')
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'vampire'), {}, events)
      game.trigger(events)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      const token = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Vampire Demon')
      expect(token).toBeTruthy()
      expect(token.rotation).toBe(90)
      expect(game.view(token).power).toBe(4)
      expect(game.view(token).toughness).toBe(3)
      expect(game.view(token).keywords).toContain('Flying')
    })
    it('does not target a non-Vampire attacker', () => {
      const game = table(cards)
      game.put(1, 'Clavileño, First of the Blessed', 'clavileno')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'bears')
      drain(game)
      expect(game.view(bears).typeLine).not.toContain('Demon')
    })
  })
})

describe("c35e-authored-creatures-combat", () => {
  const table = __imp_table_1
  const drain = __imp_drain_2
  // C35E: authored creatures with attack and combat damage triggers (fifth group), played through the rules engine.
  const NAMES = ['Servant of the Stinger', 'Gorbag of Minas Morgul', 'Surtland Flinger', 'Leitmotif Composer', 'Treasure Cruise', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  // Like `drain`, and a pending library search takes its first candidate.
  function drainSearch(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const found = resolveLandcycling(searching, searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? []
        game.answer(choice.chooserSeatId, { value: queue.shift() ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }

  describe('C35E Servant of the Stinger', () => {
    const run = (crime: boolean, answers: string[]) => {
      const game = table(cards)
      game.put(1, 'Servant of the Stinger', 'servant')
      if (crime) {
        const cast = game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
        expect(cast.ok, cast.error).toBe(true)
        drain(game)
      }
      attack(game, 'servant')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drainSearch(game, answers)
      return game
    }
    it('sacrifices itself to search for a card when you committed a crime this turn', () => {
      const game = run(true, ['yes'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('servant')
      expect(game.seats[0].handCards.length).toBe(1)
    })
    it('keeps the creature when declined, and does not trigger without a crime', () => {
      const declined = run(true, ['no'])
      expect(declined.ids(declined.seats[0].battlefieldCards)).toEqual(['servant'])
      expect(declined.seats[0].handCards.length).toBe(0)
      const none = run(false, ['yes'])
      expect(none.ids(none.seats[0].battlefieldCards)).toEqual(['servant'])
      expect(none.seats[0].handCards.length).toBe(0)
    })
  })

  describe('C35E Gorbag of Minas Morgul', () => {
    const run = (answers: string[], attacker = 'Gorbag of Minas Morgul') => {
      const game = table(cards)
      game.put(1, attacker, 'attacker')
      attack(game, 'attacker')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game, answers)
      return game
    }
    it('sacrifices the Orc and draws a card', () => {
      const game = run(['yes', 'draw'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('attacker')
      expect(game.seats[0].handCards.length).toBe(1)
    })
    it('sacrifices the Orc and creates a Treasure', () => {
      const game = run(['yes', 'treasure'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length).toBe(1)
      expect(game.seats[0].handCards.length).toBe(0)
    })
    it('does nothing when declined, or for a creature that is not a Goblin or Orc', () => {
      const declined = run(['no'])
      expect(declined.ids(declined.seats[0].battlefieldCards)).toEqual(['attacker'])
      const bears = run(['yes', 'draw'], 'Grizzly Bears')
      expect(bears.ids(bears.seats[0].battlefieldCards)).toEqual(['attacker'])
      expect(bears.seats[0].handCards.length).toBe(0)
    })
  })

  describe('C35E Surtland Flinger', () => {
    const run = (fodder: string | null, sacrifice = true) => {
      const game = table(cards)
      game.put(1, 'Surtland Flinger', 'flinger')
      if (fodder) game.put(1, fodder, 'fodder')
      attack(game, 'flinger')
      game.resolve()
      if (fodder) game.answer(1, sacrifice ? { value: 'fodder' } : { values: [] })
      drain(game, ['2'])
      return game
    }
    it('deals damage equal to the sacrificed creature\'s power', () => {
      const game = run('Grizzly Bears')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('fodder')
      expect(game.seats[1].lifeTotal).toBe(20 - base('Grizzly Bears'))
    })
    it('deals twice that much damage when the sacrificed creature was a Giant', () => {
      const game = run('Hill Giant')
      expect(game.seats[1].lifeTotal).toBe(20 - 2 * base('Hill Giant'))
    })
    it('does nothing when the sacrifice is declined or there is no other creature', () => {
      const declined = run('Hill Giant', false)
      expect(declined.seats[1].lifeTotal).toBe(20)
      expect(declined.ids(declined.seats[0].battlefieldCards)).toContain('fodder')
      const alone = run(null)
      expect(alone.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('C35E Leitmotif Composer', () => {
    it('draws a card when it deals combat damage to a player', () => {
      const game = table(cards)
      game.put(1, 'Leitmotif Composer', 'composer')
      attack(game, 'composer')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      const blocked = table(cards)
      blocked.put(1, 'Leitmotif Composer', 'composer')
      blocked.put(2, 'Hill Giant', 'giant')
      attack(blocked, 'composer')
      drain(blocked)
      runTo(blocked, 'declareBlockers')
      block(blocked, 'giant', 'composer')
      pass(blocked, 1)
      pass(blocked, 2)
      drain(blocked)
      expect(blocked.seats[0].handCards.length).toBe(0)
    })
    it('makes a token copy when you cast an instant or sorcery with mana value 5 or greater, but not a cheaper one', () => {
      const game = table(cards)
      game.put(1, 'Leitmotif Composer', 'composer')
      const cast = game.cast(1, 'Treasure Cruise', 'act')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Leitmotif Composer').length).toBe(2)
      const cheap = table(cards)
      cheap.put(1, 'Leitmotif Composer', 'composer')
      const bolt = cheap.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(bolt.ok, bolt.error).toBe(true)
      drain(cheap)
      expect(cheap.seats[0].battlefieldCards.filter((card: any) => card.name === 'Leitmotif Composer').length).toBe(1)
    })
    it('makes creatures named Leitmotif Composer unblockable for {2}{U}', () => {
      const game = table(cards)
      const composer = game.put(1, 'Leitmotif Composer', 'composer')
      const other = game.put(1, 'Grizzly Bears', 'bears')
      const activated = game.activate('composer', { index: 0 })
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.view(composer).keywords).toContain('Can\'t be blocked')
      expect(game.view(other).keywords).not.toContain('Can\'t be blocked')
    })
  })
})

describe("c35f-authored-creatures-combat", () => {
  const table = __imp_table_1
  const drain = __imp_drain_2
  // C35F: authored creatures with triggers from the graveyard and a bloodrush ability, played through the rules engine.
  const NAMES = ['Bloodfeather Phoenix', 'Auntie\'s Snitch', 'Pyrewild Shaman', 'Vengeful Pharaoh', 'Hixus, Prison Warden', 'Lightning Bolt', 'Merfolk Windrobber', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const connect = (game: any, ...ids: string[]) => {
    attack(game, ...ids)
    drain(game)
    finishBlocks(game)
    dealCombatDamage(game)
    fill(game)
  }
  // Mana empties as steps end: give the controller mana for a payment made in the combat damage step.
  const fill = (game: any) => { game.seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }

  describe('C35F Bloodfeather Phoenix', () => {
    const run = (answers: string[], target: any = { targetSeatId: 2 }) => {
      const game = table(cards)
      game.put(1, 'Bloodfeather Phoenix', 'phoenix', 'graveyardCards')
      const cast = game.cast(1, 'Lightning Bolt', 'bolt', target)
      expect(cast.ok, cast.error).toBe(true)
      drain(game, answers)
      return game
    }
    it('returns from the graveyard with haste when you pay {R} after a spell damages an opponent', () => {
      const game = run(['pay'])
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('phoenix')
      expect(game.view(game.onBattlefield(1, 'phoenix')).keywords).toContain('Haste')
      expect(game.view(game.onBattlefield(1, 'phoenix')).keywords).toContain('Can\'t block')
    })
    it('stays in the graveyard when the payment is declined or the spell damages you', () => {
      const declined = run(['decline'])
      expect(declined.ids(declined.seats[0].graveyardCards)).toContain('phoenix')
      const own = run(['pay'], { targetSeatId: 1 })
      expect(own.ids(own.seats[0].graveyardCards)).toContain('phoenix')
    })
  })

  describe('C35F Auntie\'s Snitch', () => {
    const run = (attacker: string, answers: string[]) => {
      const game = table(cards)
      game.put(1, 'Auntie\'s Snitch', 'snitch', 'graveyardCards')
      game.put(1, attacker, 'attacker')
      connect(game, 'attacker')
      drain(game, answers)
      return game
    }
    it('returns to hand when a Rogue you control deals combat damage to a player', () => {
      const game = run('Merfolk Windrobber', ['yes'])
      expect(game.ids(game.seats[0].handCards)).toContain('snitch')
    })
    it('stays in the graveyard when declined or for a creature that is not a Goblin or Rogue', () => {
      const declined = run('Merfolk Windrobber', ['no'])
      expect(declined.ids(declined.seats[0].graveyardCards)).toContain('snitch')
      const bears = run('Grizzly Bears', ['yes'])
      expect(bears.ids(bears.seats[0].graveyardCards)).toContain('snitch')
    })
  })

  describe('C35F Pyrewild Shaman', () => {
    it('returns to hand for {3} when your creatures deal combat damage to a player', () => {
      const game = table(cards)
      game.put(1, 'Pyrewild Shaman', 'shaman', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      connect(game, 'bears')
      drain(game, ['pay'])
      expect(game.ids(game.seats[0].handCards)).toContain('shaman')
      const declined = table(cards)
      declined.put(1, 'Pyrewild Shaman', 'shaman', 'graveyardCards')
      declined.put(1, 'Grizzly Bears', 'bears')
      connect(declined, 'bears')
      drain(declined, ['decline'])
      expect(declined.ids(declined.seats[0].graveyardCards)).toContain('shaman')
    })
    it('bloodrush gives an attacking creature +3/+1 by discarding it from hand', () => {
      const game = table(cards)
      game.put(1, 'Pyrewild Shaman', 'shaman', 'handCards')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'bears')
      drain(game)
      fill(game)
      const activated = game.activate('shaman', { index: 0, targetCardId: 'bears' })
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.view(bears).power).toBe(Number(cards.get('Grizzly Bears').power) + 3)
      expect(game.view(bears).toughness).toBe(Number(cards.get('Grizzly Bears').toughness) + 1)
      expect(game.ids(game.seats[0].graveyardCards)).toContain('shaman')
    })
  })

  describe('C35F Vengeful Pharaoh', () => {
    const attacked = (zone: string) => {
      const game = table(cards)
      game.put(1, 'Vengeful Pharaoh', 'pharaoh', zone)
      game.put(2, 'Hill Giant', 'giant')
      attackAs(game, 2, 'giant')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game)
      return game
    }
    it('destroys an attacking creature and goes on top of your library when combat damage is dealt to you', () => {
      const game = attacked('graveyardCards')
      expect(game.ids(game.seats[1].graveyardCards)).toContain('giant')
      expect(game.seats[0].mainDeck.at(-1).id).toBe('pharaoh')
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('pharaoh')
    })
    it('does nothing from the battlefield, and when the attacker is blocked', () => {
      const onBattlefield = attacked('battlefieldCards')
      expect(onBattlefield.ids(onBattlefield.seats[1].battlefieldCards)).toContain('giant')
      const blocked = table(cards)
      blocked.put(1, 'Vengeful Pharaoh', 'pharaoh', 'graveyardCards')
      blocked.put(1, 'Grizzly Bears', 'bears')
      blocked.put(2, 'Hill Giant', 'giant')
      attackAs(blocked, 2, 'giant')
      drain(blocked)
      runTo(blocked, 'declareBlockers')
      block(blocked, 'bears', 'giant', 1)
      pass(blocked, 2)
      pass(blocked, 1)
      drain(blocked)
      expect(blocked.ids(blocked.seats[1].battlefieldCards)).toContain('giant')
      expect(blocked.ids(blocked.seats[0].graveyardCards)).toContain('pharaoh')
    })
  })

  describe('C35F Hixus, Prison Warden', () => {
    const run = (enteredThisTurn: boolean) => {
      const game = table(cards)
      const hixus = game.put(1, 'Hixus, Prison Warden', 'hixus')
      if (enteredThisTurn) hixus.enteredTurnNumber = game.state.turnNumber
      game.put(2, 'Hill Giant', 'giant')
      attackAs(game, 2, 'giant')
      drain(game)
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game)
      return game
    }
    it('exiles a creature that deals combat damage to you while Hixus entered this turn, until Hixus leaves', () => {
      const game = run(true)
      expect(game.ids(game.seats[1].exileCards)).toEqual(['giant'])
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual([])
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'hixus'), {}, events)
      game.trigger(events)
      drain(game)
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['giant'])
    })
    it('does nothing when Hixus did not enter this turn', () => {
      const game = run(false)
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['giant'])
      expect(game.ids(game.seats[1].exileCards)).toEqual([])
    })
  })
})
