// Consolidated test suite (9 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { table as __imp_table_1 } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { advance, attack, ready, runTo as __imp_runTo_2 } from './support/combat-table'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'

describe("c36b-authored-creatures-steps-casts", () => {
  const table = __imp_table_1
  // C36B: authored creatures that trigger on steps and casts (modal cast trigger, each-player triggers, library look, graveyard return), played through the rules engine.
  const NAMES = ['It That Betrays', 'Sin Prodder', 'Diabolic Edict', 'Ojutai Exemplars', 'Agitator Ant', 'Cheering Crowd', 'Star Charter', 'Mirko, Obsessive Theorist',
    'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Forest', 'Island', 'Mountain', 'Plains', 'Swamp', 'Shock', 'Ornithopter', 'Serra Angel', 'Elvish Mystic', 'Murder']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function settle(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const next = queue.shift()
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        game.answer(choice.chooserSeatId, next ?? { value: options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const endStep = (game: any, seatId = 1) => game.trigger([{ type: 'turn-end-step-begins', seatId }])
  const counters = (card: any, type: string) => getCounterAmount(card, type)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C36B Ojutai Exemplars', () => {
    const cast = (game: any) => {
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      const pending = game.state.pendingKeywordChoice
      return pending
    }

    it('taps target creature on mode one', () => {
      const game = table(cards)
      game.put(1, 'Ojutai Exemplars', 'exemplars')
      game.put(2, 'Hill Giant', 'giant')
      cast(game)
      settle(game, [{ cardIds: ['0'] }, { value: 'giant' }])
      expect(game.onBattlefield(2, 'giant').rotation).not.toBe(0)
    })

    it('gives itself first strike and lifelink until end of turn on mode two', () => {
      const game = table(cards)
      game.put(1, 'Ojutai Exemplars', 'exemplars')
      cast(game)
      settle(game, [{ cardIds: ['1'] }])
      expect(game.view(game.onBattlefield(1, 'exemplars')).keywords).toEqual(expect.arrayContaining(['First strike', 'Lifelink']))
    })

    it('blinks itself tapped on mode three, and does nothing for a creature spell', () => {
      const game = table(cards)
      game.put(1, 'Ojutai Exemplars', 'exemplars')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      expect(game.state.pendingKeywordChoice ?? null).toBeNull()
      settle(game)
      cast(game)
      settle(game, [{ cardIds: ['2'] }])
      const back = game.onBattlefield(1, 'exemplars')
      expect(back).toBeTruthy()
      expect(back.rotation).not.toBe(0)
    })
  })

  describe('C36B Agitator Ant', () => {
    it('lets each player put two counters on a creature they control and goads those creatures', () => {
      const game = table(cards)
      game.put(1, 'Agitator Ant', 'ant')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      endStep(game)
      settle(game, [{ cardIds: ['mine'] }, { cardIds: ['theirs'] }])
      expect(counters(game.onBattlefield(1, 'mine'), '+1/+1')).toBe(2)
      expect(counters(game.onBattlefield(2, 'theirs'), '+1/+1')).toBe(2)
      expect(game.onBattlefield(1, 'mine').goadedBySeatIds).toEqual([1])
      expect(game.onBattlefield(2, 'theirs').goadedBySeatIds).toEqual([1])
      expect(counters(game.onBattlefield(1, 'ant'), '+1/+1')).toBe(0)
    })

    it('does nothing for a player who declines, and not at an opponent\'s end step', () => {
      const game = table(cards)
      game.put(1, 'Agitator Ant', 'ant')
      game.put(2, 'Hill Giant', 'theirs')
      endStep(game, 2)
      expect(game.state.stack.length).toBe(0)
      endStep(game)
      settle(game, [{ cardIds: [] }, { cardIds: [] }])
      expect(counters(game.onBattlefield(2, 'theirs'), '+1/+1')).toBe(0)
      expect(game.onBattlefield(2, 'theirs').goadedBySeatIds ?? []).toEqual([])
    })
  })

  describe('C36B Cheering Crowd', () => {
    const mainPhase = (game: any, seatId: number) => game.trigger([{ type: 'first-main-phase-begins', seatId }])

    it('lets the active player grow it and add {C} for each counter, then the next player too', () => {
      const game = table(cards)
      game.put(1, 'Cheering Crowd', 'crowd')
      for (const seat of game.seats) seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      mainPhase(game, 1)
      settle(game, [{ value: 'yes' }])
      expect(counters(game.onBattlefield(1, 'crowd'), '+1/+1')).toBe(1)
      expect(game.seats[0].manaCounters.colorless).toBe(1)
      mainPhase(game, 2)
      settle(game, [{ value: 'yes' }])
      expect(counters(game.onBattlefield(1, 'crowd'), '+1/+1')).toBe(2)
      expect(game.seats[1].manaCounters.colorless).toBe(2)
      expect(game.seats[0].manaCounters.colorless).toBe(1)
    })

    it('does nothing when the player declines', () => {
      const game = table(cards)
      game.put(1, 'Cheering Crowd', 'crowd')
      for (const seat of game.seats) seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      mainPhase(game, 2)
      settle(game, [{ value: 'no' }])
      expect(counters(game.onBattlefield(1, 'crowd'), '+1/+1')).toBe(0)
      expect(game.seats[1].manaCounters.colorless).toBe(0)
    })
  })

  describe('C36B Star Charter', () => {
    const stack = (game: any) => {
      game.seats[0].mainDeck = [['Ornithopter', 'a'], ['Serra Angel', 'b'], ['Grizzly Bears', 'c'], ['Island', 'd'], ['Forest', 'e']]
        .map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 }))
    }

    it('takes a creature with power 3 or less from the top four and puts the rest on the bottom, only if you gained or lost life', () => {
      const game = table(cards)
      game.put(1, 'Star Charter', 'charter')
      stack(game)
      endStep(game)
      expect(game.state.stack.length).toBe(0)
      game.state.lifeLostBySeatThisTurn = { 1: 2 }
      endStep(game)
      settle(game, [{ cardIds: ['c'] }])
      expect(game.ids(game.seats[0].handCards)).toEqual(['c'])
      // The top of the library is the end of the array: e, d, c, b were looked at, so a is on top now and the rest are underneath it.
      expect(game.seats[0].mainDeck.length).toBe(4)
      expect(game.seats[0].mainDeck[3].id).toBe('a')
      expect(new Set(game.seats[0].mainDeck.slice(0, 3).map((card: any) => card.id))).toEqual(new Set(['b', 'd', 'e']))
    })

    it('does not offer a creature with power above 3', () => {
      const game = table(cards)
      game.put(1, 'Star Charter', 'charter')
      stack(game)
      game.seats[0].mainDeck = game.seats[0].mainDeck.filter((card: any) => card.id !== 'c' && card.id !== 'a')
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['b', 'd', 'e'])
      game.state.lifeGainedBySeatThisTurn = { 1: 1 }
      endStep(game)
      settle(game, [{ cardIds: ['b'] }])
      expect(game.seats[0].handCards.length).toBe(0)
    })
  })

  describe('C36B Mirko, Obsessive Theorist', () => {
    it('grows when you surveil, not when an opponent does', () => {
      const game = table(cards)
      game.put(1, 'Mirko, Obsessive Theorist', 'mirko')
      // The surveil choice itself is a library inspection the player answers in the client; the rules send surveil-completed when it is done.
      game.trigger([{ type: 'surveil-completed', seatId: 2 }])
      settle(game)
      expect(counters(game.onBattlefield(1, 'mirko'), '+1/+1')).toBe(0)
      game.trigger([{ type: 'surveil-completed', seatId: 1 }])
      settle(game)
      expect(counters(game.onBattlefield(1, 'mirko'), '+1/+1')).toBe(1)
    })

    it('returns a creature card with lesser power from your graveyard with a finality counter at your end step', () => {
      const game = table(cards)
      const mirko = game.put(1, 'Mirko, Obsessive Theorist', 'mirko')
      mirko.plusOneCounters = 2
      game.put(1, 'Grizzly Bears', 'small', 'graveyardCards')
      game.put(1, 'Hill Giant', 'big', 'graveyardCards')
      game.put(2, 'Ornithopter', 'theirs', 'graveyardCards')
      endStep(game)
      settle(game, [{ value: 'small' }, { value: 'yes' }])
      const back = game.onBattlefield(1, 'small')
      expect(back).toBeTruthy()
      expect(back.finalityCounters).toBe(1)
      expect(game.onBattlefield(1, 'big')).toBeUndefined()
      expect(game.onBattlefield(1, 'theirs')).toBeUndefined()
      expect(game.onBattlefield(2, 'theirs')).toBeUndefined()
    })
  })

  describe('C36C It That Betrays', () => {
    it('puts a nontoken permanent an opponent sacrificed onto the battlefield under your control', () => {
      const game = table(cards)
      game.put(1, 'It That Betrays', 'betrayer')
      game.put(2, 'Grizzly Bears', 'victim')
      expect(game.cast(1, 'Diabolic Edict', 'edict', { targetSeatId: 2 }).ok).toBe(true)
      settle(game, [{ cardIds: ['victim'] }])
      const stolen = game.onBattlefield(1, 'victim')
      expect(stolen).toBeTruthy()
      expect(game.onBattlefield(2, 'victim')).toBeUndefined()
      expect(game.seats[1].graveyardCards.length).toBe(0)
    })

    it('ignores a token, and a permanent its own controller sacrifices', () => {
      const game = table(cards)
      game.put(1, 'It That Betrays', 'betrayer')
      const token = game.put(2, 'Grizzly Bears', 'token')
      token.isToken = true
      expect(game.cast(1, 'Diabolic Edict', 'edict', { targetSeatId: 2 }).ok).toBe(true)
      settle(game, [{ cardIds: ['token'] }])
      expect(game.onBattlefield(1, 'token')).toBeUndefined()
      const mine = table(cards)
      mine.put(1, 'It That Betrays', 'betrayer')
      mine.put(1, 'Grizzly Bears', 'bears')
      expect(mine.cast(2, 'Diabolic Edict', 'edict', { targetSeatId: 1 }).ok).toBe(true)
      settle(mine, [{ cardIds: ['bears'] }])
      expect(mine.onBattlefield(1, 'bears')).toBeUndefined()
      expect(mine.seats[0].graveyardCards.map((card: any) => card.id)).toContain('bears')
    })
  })

  describe('C36C Sin Prodder', () => {
    const topCard = (game: any, name: string) => {
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get(name)), id: 'revealed', ownerSeatId: 1 })
    }

    it('puts the card into your hand when no opponent objects', () => {
      const game = table(cards)
      game.put(1, 'Sin Prodder', 'prodder')
      topCard(game, 'Hill Giant')
      game.trigger([{ type: 'upkeep-begins', cardId: 'prodder', seatId: 1 }])
      settle(game, [{ value: 'no' }])
      expect(game.ids(game.seats[0].handCards)).toEqual(['revealed'])
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('puts the card into your graveyard and damages the opponent by its mana value when they ask', () => {
      const game = table(cards)
      game.put(1, 'Sin Prodder', 'prodder')
      topCard(game, 'Hill Giant')
      game.trigger([{ type: 'upkeep-begins', cardId: 'prodder', seatId: 1 }])
      settle(game, [{ value: 'yes' }])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['revealed'])
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(20 - Number(cards.get('Hill Giant').cmc))
    })
  })
})

describe("c36c-authored-creatures-steps-casts", () => {
  const table = __imp_table_1
  const runTo = __imp_runTo_2
  // C36C: authored creatures with devotion statics, parity gates and opponent choices, played through the rules engine.
  const NAMES = ['Heliod, Sun-Crowned', 'Thassa, God of the Sea', 'Sab-Sunen, Luxa Embodied', 'Perforating Artist', 'Reservoir Kraken',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Plains', 'Island', 'Swamp', 'Sol Ring', 'Healing Salve', 'Air Elemental', 'Mulldrifter', 'Wall of Omens']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function settle(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const next = queue.shift()
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        game.answer(choice.chooserSeatId, next ?? { value: options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const endStep = (game: any, seatId = 1) => game.trigger([{ type: 'turn-end-step-begins', seatId }])
  const counters = (card: any, type: string) => getCounterAmount(card, type)
  const isCreature = (game: any, card: any) => /\bCreature\b/.test(game.view(card).typeLine)

  describe('C36C Heliod, Sun-Crowned', () => {
    it('is not a creature below five devotion to white and is one at five or more', () => {
      const game = table(cards)
      const heliod = game.put(1, 'Heliod, Sun-Crowned', 'heliod')
      expect(isCreature(game, heliod)).toBe(false)
      expect(game.view(heliod).typeLine).toContain('Enchantment')
      game.put(1, 'Serra Angel', 'angel')
      expect(isCreature(game, heliod)).toBe(false)
      game.put(1, 'Serra Angel', 'angel2')
      expect(isCreature(game, heliod)).toBe(true)
      game.put(2, 'Serra Angel', 'theirs')
      game.onBattlefield(1, 'angel2').mana_cost = '{3}'
      expect(isCreature(game, heliod)).toBe(false)
    })

    it('puts a +1/+1 counter on a creature or enchantment you control when you gain life, not when an opponent does', () => {
      const game = table(cards)
      game.put(1, 'Heliod, Sun-Crowned', 'heliod')
      game.put(1, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'life-changed', seatId: 2, delta: 3 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'life-changed', seatId: 1, delta: 3 }])
      settle(game, [{ value: 'bears' }])
      expect(counters(game.onBattlefield(1, 'bears'), '+1/+1')).toBe(1)
    })

    it('gives another target creature lifelink for {1}{W}, but not itself', () => {
      const game = table(cards)
      game.put(1, 'Heliod, Sun-Crowned', 'heliod')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('heliod', { targetCardId: 'heliod' }).ok).toBe(false)
      const result = game.activate('heliod', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      settle(game)
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Lifelink')
    })
  })

  describe('C36C Thassa, God of the Sea', () => {
    it('is not a creature below five devotion to blue and is one at five or more', () => {
      const game = table(cards)
      const thassa = game.put(1, 'Thassa, God of the Sea', 'thassa')
      expect(isCreature(game, thassa)).toBe(false)
      game.put(1, 'Air Elemental', 'air')
      game.put(1, 'Mulldrifter', 'mull')
      expect(isCreature(game, thassa)).toBe(false)
      game.put(1, 'Air Elemental', 'air2')
      expect(isCreature(game, thassa)).toBe(true)
    })

    it('scries 1 at your upkeep and makes a creature you control unblockable for {1}{U}', () => {
      const game = table(cards)
      game.put(1, 'Thassa, God of the Sea', 'thassa')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('thassa', { targetCardId: 'giant' }).ok).toBe(false)
      const result = game.activate('thassa', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      settle(game)
      expect(game.view(game.onBattlefield(1, 'bears')).keywords).toContain('Can\'t be blocked')
    })

    it('scries 1 at your upkeep, not at an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Thassa, God of the Sea', 'thassa')
      game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'upkeep-begins', cardId: 'thassa', seatId: 1 }])
      expect(game.state.stack.length).toBe(1)
      game.resolve()
      expect(game.seats[0].pendingInspection).toBe('scry')
    })
  })

  describe('C36C Sab-Sunen, Luxa Embodied', () => {
    const main = (game: any, seatId = 1) => game.trigger([{ type: 'first-main-phase-begins', seatId }])

    it('draws two cards when the counter makes the total odd, and none when it makes it even', () => {
      const game = table(cards)
      game.put(1, 'Sab-Sunen, Luxa Embodied', 'sab')
      main(game)
      settle(game)
      expect(counters(game.onBattlefield(1, 'sab'), '+1/+1')).toBe(1)
      expect(game.seats[0].handCards.length).toBe(2)
      main(game)
      settle(game)
      expect(counters(game.onBattlefield(1, 'sab'), '+1/+1')).toBe(2)
      expect(game.seats[0].handCards.length).toBe(2)
    })

    it('cannot attack or block with an odd number of counters, and can with an even number', () => {
      const game = table(cards)
      const sab = game.put(1, 'Sab-Sunen, Luxa Embodied', 'sab')
      game.put(2, 'Sab-Sunen, Luxa Embodied', 'theirs')
      game.put(1, 'Grizzly Bears', 'attacker')
      ready(game, 'sab')
      sab.plusOneCounters = 1
      advance(game, 'beginningOfCombat', 1)
      expect((declareAttacker(game.seats, game.state, 1, 'sab', 2) as any).ok).toBe(false)
      sab.plusOneCounters = 2
      expect((declareAttacker(game.seats, game.state, 1, 'sab', 2) as any).ok).toBe(true)
    })

    it('cannot block with an odd number of counters, and can with an even number', () => {
      const game = table(cards)
      game.put(2, 'Sab-Sunen, Luxa Embodied', 'theirs')
      game.put(1, 'Grizzly Bears', 'attacker')
      ready(game, 'attacker')
      attack(game, 'attacker')
      runTo(game, 'declareBlockers')
      expect(game.state.step).toBe('declareBlockers')
      game.onBattlefield(2, 'theirs').plusOneCounters = 1
      game.view(game.onBattlefield(2, 'theirs'))
      expect((declareBlocker(game.seats, game.state, 2, 'theirs', 'attacker') as any).ok).toBe(false)
      game.onBattlefield(2, 'theirs').plusOneCounters = 2
      game.view(game.onBattlefield(2, 'theirs'))
      expect((declareBlocker(game.seats, game.state, 2, 'theirs', 'attacker') as any).ok).toBe(true)
    })
  })

  describe('C36C Perforating Artist', () => {
    const attacked = (game: any) => { game.state.attackedCreatureEntriesThisTurn = [{ seatId: 1, cardId: 'bears' }] }

    it('does nothing unless you attacked this turn', () => {
      const game = table(cards)
      game.put(1, 'Perforating Artist', 'artist')
      endStep(game)
      expect(game.state.stack.length).toBe(0)
    })

    it('makes the opponent lose 3 life, sacrifice a nonland permanent, or discard a card', () => {
      const lose = table(cards)
      lose.put(1, 'Perforating Artist', 'artist')
      attacked(lose)
      endStep(lose)
      settle(lose, [{ value: 'life' }])
      expect(lose.seats[1].lifeTotal).toBe(17)
      const sac = table(cards)
      sac.put(1, 'Perforating Artist', 'artist')
      sac.put(2, 'Grizzly Bears', 'bears')
      sac.put(2, 'Plains', 'land')
      attacked(sac)
      endStep(sac)
      settle(sac, [{ value: 'sacrifice' }, { cardIds: ['bears'] }])
      expect(sac.seats[1].lifeTotal).toBe(20)
      expect(sac.onBattlefield(2, 'bears')).toBeUndefined()
      expect(sac.onBattlefield(2, 'land')).toBeTruthy()
      const dis = table(cards)
      dis.put(1, 'Perforating Artist', 'artist')
      dis.put(2, 'Hill Giant', 'held', 'handCards')
      attacked(dis)
      endStep(dis)
      settle(dis, [{ value: 'discard' }, { value: 'held' }])
      expect(dis.seats[1].lifeTotal).toBe(20)
      expect(dis.seats[1].handCards.length).toBe(0)
    })

    it('costs the life when the chosen way is not possible', () => {
      const game = table(cards)
      game.put(1, 'Perforating Artist', 'artist')
      game.put(2, 'Plains', 'land')
      attacked(game)
      endStep(game)
      settle(game, [{ value: 'sacrifice' }])
      expect(game.seats[1].lifeTotal).toBe(17)
      const hand = table(cards)
      hand.put(1, 'Perforating Artist', 'artist')
      attacked(hand)
      endStep(hand)
      settle(hand, [{ value: 'discard' }])
      expect(hand.seats[1].lifeTotal).toBe(17)
    })
  })

  describe('C36C Reservoir Kraken', () => {
    const combat = (game: any) => game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])

    it('taps and makes an unblockable Fish when an opponent taps one of their creatures', () => {
      const game = table(cards)
      game.put(1, 'Reservoir Kraken', 'kraken')
      game.put(2, 'Hill Giant', 'giant')
      combat(game)
      settle(game, [{ cardIds: ['giant'] }])
      expect(game.onBattlefield(2, 'giant').rotation).not.toBe(0)
      expect(game.onBattlefield(1, 'kraken').rotation).not.toBe(0)
      const [fish] = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Fish')
      expect(fish).toBeTruthy()
      expect(game.view(fish).keywords).toContain('Can\'t be blocked')
    })

    it('does nothing when the opponent declines, has no untapped creature, or the Kraken is tapped', () => {
      const declined = table(cards)
      declined.put(1, 'Reservoir Kraken', 'kraken')
      declined.put(2, 'Hill Giant', 'giant')
      combat(declined)
      settle(declined, [{ cardIds: [] }])
      expect(declined.onBattlefield(1, 'kraken').rotation ?? 0).toBe(0)
      expect(declined.seats[0].battlefieldCards.filter((card: any) => card.name === 'Fish').length).toBe(0)
      const tapped = table(cards)
      tapped.put(1, 'Reservoir Kraken', 'kraken').rotation = 90
      tapped.put(2, 'Hill Giant', 'giant')
      combat(tapped)
      expect(tapped.state.stack.length).toBe(0)
      const empty = table(cards)
      empty.put(1, 'Reservoir Kraken', 'kraken')
      combat(empty)
      settle(empty)
      expect(empty.onBattlefield(1, 'kraken').rotation ?? 0).toBe(0)
    })
  })
})

describe("c36e-authored-creatures-steps-casts", () => {
  const table = __imp_table_1
  // C36E: authored creatures with each-player step triggers, library reveals and impulse exile, played through the rules engine.
  const NAMES = ['Charging Cinderhorn', 'Asylum Visitor', 'Dreamshaper Shaman', 'Bonehoard Dracosaur', 'Cait Sith, Fortune Teller',
    'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island', 'Forest', 'Mountain', 'Mind Stone', 'Plains']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function settle(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const next = queue.shift()
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        game.answer(choice.chooserSeatId, next ?? { value: options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const endStep = (game: any, seatId = 1) => game.trigger([{ type: 'turn-end-step-begins', seatId }])
  const counters = (card: any, type: string) => getCounterAmount(card, type)
  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}-${name}`, ownerSeatId: 1 }))
  }

  describe('C36E Charging Cinderhorn', () => {
    it('grows and damages the player whose end step it is when no creatures attacked this turn', () => {
      const game = table(cards)
      game.put(1, 'Charging Cinderhorn', 'horn')
      endStep(game, 1)
      settle(game)
      expect(counters(game.onBattlefield(1, 'horn'), 'fury')).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      endStep(game, 2)
      settle(game)
      expect(counters(game.onBattlefield(1, 'horn'), 'fury')).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(18)
    })

    it('does nothing when a creature of either player attacked this turn', () => {
      for (const seatId of [1, 2]) {
        const game = table(cards)
        game.put(1, 'Charging Cinderhorn', 'horn')
        game.state.attackedCreatureEntriesThisTurn = [{ seatId, cardId: 'someone' }]
        endStep(game, 1)
        settle(game)
        expect(counters(game.onBattlefield(1, 'horn'), 'fury')).toBe(0)
        expect(game.seats[0].lifeTotal).toBe(20)
      }
    })
  })

  describe('C36E Asylum Visitor', () => {
    const upkeep = (game: any, seatId: number) => game.trigger([{ type: 'turn-upkeep-begins', seatId }])

    it('draws a card and loses 1 life when a player with no cards in hand begins their upkeep', () => {
      const game = table(cards)
      game.put(1, 'Asylum Visitor', 'visitor')
      upkeep(game, 2)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      game.seats[0].handCards = []
      upkeep(game, 1)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(18)
    })

    it('does nothing when that player has a card in hand', () => {
      const game = table(cards)
      game.put(1, 'Asylum Visitor', 'visitor')
      game.put(2, 'Island', 'held', 'handCards')
      upkeep(game, 2)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('C36E Dreamshaper Shaman', () => {
    it('pays {2}{R}, sacrifices a nonland permanent and puts the first nonland permanent card of the library onto the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Dreamshaper Shaman', 'shaman')
      game.put(1, 'Grizzly Bears', 'fodder')
      game.put(1, 'Forest', 'land')
      library(game, ['Plains', 'Mountain', 'Hill Giant', 'Lightning Bolt', 'Island'])
      endStep(game)
      settle(game, [{ value: 'pay' }, { cardIds: ['fodder'] }])
      expect(game.onBattlefield(1, 'fodder')).toBeUndefined()
      expect(game.onBattlefield(1, 'land')).toBeTruthy()
      expect(game.onBattlefield(1, 'lib-2-Hill Giant')).toBeTruthy()
      expect(game.seats[0].mainDeck.length).toBe(4)
      expect(game.seats[0].manaCounters.red).toBe(8)
      // The top of the library is the end of the array: Island, Lightning Bolt and Hill Giant were revealed; the first two go to the bottom, the rest stay on top.
      const ids = game.seats[0].mainDeck.map((card: any) => card.id)
      expect(ids.slice(2)).toEqual(['lib-0-Plains', 'lib-1-Mountain'])
      expect(new Set(ids.slice(0, 2))).toEqual(new Set(['lib-3-Lightning Bolt', 'lib-4-Island']))
    })

    it('does nothing when you decline, and never sacrifices a land', () => {
      const game = table(cards)
      game.put(1, 'Dreamshaper Shaman', 'shaman')
      library(game, ['Hill Giant'])
      endStep(game)
      settle(game, [{ value: 'decline' }])
      expect(game.onBattlefield(1, 'shaman')).toBeTruthy()
      expect(game.seats[0].mainDeck.length).toBe(1)
      expect(game.seats[0].manaCounters.red).toBe(9)
      const lone = table(cards)
      lone.put(1, 'Dreamshaper Shaman', 'shaman')
      lone.put(1, 'Forest', 'land')
      library(lone, ['Hill Giant'])
      endStep(lone)
      settle(lone, [{ value: 'pay' }, { cardIds: ['shaman'] }])
      expect(lone.onBattlefield(1, 'land')).toBeTruthy()
      expect(lone.onBattlefield(1, 'shaman')).toBeUndefined()
    })
  })

  describe('C36E Bonehoard Dracosaur', () => {
    const upkeep = (game: any) => game.trigger([{ type: 'upkeep-begins', cardId: 'saur', seatId: 1 }])
    const tokens = (game: any, name: string) => game.seats[0].battlefieldCards.filter((card: any) => card.name === name).length

    it('exiles the top two cards and makes a Dinosaur for a land and a Treasure for a nonland card', () => {
      const game = table(cards)
      game.put(1, 'Bonehoard Dracosaur', 'saur')
      library(game, ['Mountain', 'Island', 'Grizzly Bears'])
      upkeep(game)
      settle(game)
      expect(game.seats[0].mainDeck.length).toBe(1)
      expect(game.seats[0].exileCards.map((card: any) => card.name).sort()).toEqual(['Grizzly Bears', 'Island'])
      expect(tokens(game, 'Dinosaur')).toBe(1)
      expect(tokens(game, 'Treasure')).toBe(1)
      expect(game.seats[0].exileCards.every((card: any) => card.landImpulsePermission?.kind === 'play')).toBe(true)
    })

    it('makes only a Dinosaur for two lands and only a Treasure for two nonland cards', () => {
      const lands = table(cards)
      lands.put(1, 'Bonehoard Dracosaur', 'saur')
      library(lands, ['Mountain', 'Forest', 'Island'])
      upkeep(lands)
      settle(lands)
      expect(tokens(lands, 'Dinosaur')).toBe(1)
      expect(tokens(lands, 'Treasure')).toBe(0)
      const spells = table(cards)
      spells.put(1, 'Bonehoard Dracosaur', 'saur')
      library(spells, ['Mountain', 'Hill Giant', 'Lightning Bolt'])
      upkeep(spells)
      settle(spells)
      expect(tokens(spells, 'Dinosaur')).toBe(0)
      expect(tokens(spells, 'Treasure')).toBe(1)
    })
  })

  describe('C36E Cait Sith, Fortune Teller', () => {
    const combat = (game: any) => game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
    // A scry: keep every card on top, then let the program go on.
    const finishScry = (game: any) => {
      const seat = game.seats.find((candidate: any) => candidate.pendingInspection)
      expect(seat, 'a scry is waiting').toBeDefined()
      expect(resolveInspection(seat, ['top'], [0]).ok).toBe(true)
      delete game.state.pendingInspectionSeatId
      delete game.state.pendingInspectionStackObjectId
    }

    it('scries, exiles the top card to play this turn, and pumps a creature by its mana value', () => {
      const game = table(cards)
      game.put(1, 'Cait Sith, Fortune Teller', 'cait')
      game.put(1, 'Grizzly Bears', 'bears')
      library(game, ['Island', 'Hill Giant'])
      combat(game)
      game.resolve()
      finishScry(game)
      settle(game, [{ value: 'bears' }])
      expect(game.seats[0].exileCards.map((card: any) => card.name)).toEqual(['Hill Giant'])
      expect(game.seats[0].exileCards[0].landImpulsePermission?.kind).toBe('play')
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(Number(cards.get('Grizzly Bears').power) + 4)
    })

    it('gives +0/+0 for a land and does nothing on an opponent\'s turn', () => {
      const game = table(cards)
      game.put(1, 'Cait Sith, Fortune Teller', 'cait')
      game.put(1, 'Grizzly Bears', 'bears')
      library(game, ['Hill Giant', 'Island'])
      combat(game)
      game.resolve()
      finishScry(game)
      settle(game, [{ value: 'bears' }])
      expect(game.seats[0].exileCards.map((card: any) => card.name)).toEqual(['Island'])
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(Number(cards.get('Grizzly Bears').power))
      const other = table(cards)
      other.put(1, 'Cait Sith, Fortune Teller', 'cait')
      other.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(other.state.stack.length).toBe(0)
    })
  })
})

describe("c36g-authored-creatures-steps-casts", () => {
  const table = __imp_table_1
  // C36G: a cast trigger that steals a creature and grants a triggered ability until end of turn, played through the rules engine.
  const NAMES = ['Flayer of Loyalties', 'Hill Giant', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function settle(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const next = queue.shift()
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        game.answer(choice.chooserSeatId, next ?? { value: options[0] ?? 'yes' })
      } else game.resolve()
    }
  }

  describe('C36G Flayer of Loyalties', () => {
    it('gains control of a creature until end of turn, untaps it and makes it a 10/10 with trample and haste', () => {
      const game = table(cards)
      const giant = game.put(2, 'Hill Giant', 'giant')
      giant.rotation = 90
      const cast = game.cast(1, 'Flayer of Loyalties', 'flayer')
      expect(cast.ok, cast.error).toBe(true)
      settle(game, [{ value: 'giant' }])
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(giant.rotation).toBe(0)
      const view = game.view(giant)
      expect([view.power, view.toughness]).toEqual([10, 10])
      expect(view.keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
      expect(game.onBattlefield(1, 'flayer')).toBeTruthy()
    })

    it('gives the stolen creature annihilator 2 until end of turn', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      for (const id of ['a', 'b', 'c']) game.put(2, 'Grizzly Bears', id)
      expect(game.cast(1, 'Flayer of Loyalties', 'flayer').ok).toBe(true)
      settle(game, [{ value: 'giant' }])
      const giant = game.onBattlefield(1, 'giant')
      ready(game, 'giant')
      giant.enteredTurnNumber = 0
      attack(game, 'giant')
      expect(game.state.stack.length).toBeGreaterThan(0)
      settle(game, [{ cardIds: ['a', 'b'] }])
      expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['c'])
    })
  })
})

describe("c37a-authored-spells-counts", () => {
  // C37A: authored instants and sorceries (spellAbility): cast-from-graveyard counts, kicker, converge, X and mill counts.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Increasing Savagery', 'Increasing Devotion', 'Moment of Glory', 'Savage Punch', 'Torch the Witness', "Orim's Thunder",
      'Besmirch', 'Dwarven Landslide', 'Magma Burst', 'Dread Summons', "Uncle's Musings", 'Exert Influence',
      'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const ok = (result: any) => expect(result.ok, result.error).toBe(true)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const stats = (game: any, id: string) => {
    const characteristics = deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
    return [characteristics.power, characteristics.toughness]
  }
  const counters = (game: any, id: string) => permanent(game, id)?.plusOneCounters ?? 0
  // Cast from the graveyard (flashback): the card sits in seat 1's graveyard.
  const flashback = (game: any, name: string, targets: Record<string, unknown> = {}) => {
    const card = { ...structuredClone(cards.get(name)), id: `${name}-gy`, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0 }
    game.seats[0].graveyardCards.push(card)
    return castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
  }
  const tokens = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C37A flashback counts', () => {
    it('Increasing Savagery puts five counters from hand and ten from the graveyard', () => {
      const hand = table()
      ok(hand.cast('Increasing Savagery', { targetCardId: 'bears-1' }))
      hand.resolve()
      expect(counters(hand, 'bears-1')).toBe(5)
      const grave = table()
      ok(flashback(grave, 'Increasing Savagery', { targetCardId: 'bears-1' }))
      grave.resolve()
      expect(counters(grave, 'bears-1')).toBe(10)
      expect(grave.ids(1, 'exileCards')).toContain('Increasing Savagery-gy')
      expect(table().cast('Increasing Savagery', { targetCardId: 'jace-1' }).ok).toBe(false)
    })

    it('Increasing Devotion creates five Humans from hand and ten from the graveyard', () => {
      const hand = table()
      ok(hand.cast('Increasing Devotion'))
      hand.resolve()
      expect(tokens(hand, 1, 'Human')).toHaveLength(5)
      const grave = table()
      ok(flashback(grave, 'Increasing Devotion'))
      grave.resolve()
      expect(tokens(grave, 1, 'Human')).toHaveLength(10)
    })

    it('Moment of Glory counters only the target from hand and every other creature you control from the graveyard', () => {
      const hand = table()
      ok(hand.cast('Moment of Glory', { targetCardId: 'bears-1' }))
      hand.resolve()
      expect([counters(hand, 'bears-1'), counters(hand, 'giant-1')]).toEqual([1, 0])
      expect(table().cast('Moment of Glory', { targetCardId: 'bears-2' }).ok).toBe(false)
      const grave = table()
      ok(flashback(grave, 'Moment of Glory', { targetCardId: 'bears-1' }))
      grave.resolve()
      expect([counters(grave, 'bears-1'), counters(grave, 'giant-1'), counters(grave, 'giant-2'), counters(grave, 'jace-1')]).toEqual([1, 1, 0, 0])
    })
  })

  describe('C37A fights, damage and kicker', () => {
    it('Savage Punch gives +2/+2 before the fight only while you control a creature with power 4 or greater', () => {
      const plain = table()
      ok(plain.cast('Savage Punch', { targetCardId: 'bears-1', secondTargetCardId: 'giant-2' }))
      plain.resolve()
      expect(plain.ids(1)).not.toContain('bears-1')
      expect(plain.ids(2)).toContain('giant-2')
      const big = table((copy, seats) => seats[0].battlefieldCards.push(copy('Craw Wurm', 'wurm-1', 1)))
      ok(big.cast('Savage Punch', { targetCardId: 'bears-1', secondTargetCardId: 'giant-2' }))
      big.resolve()
      expect(big.ids(1)).toContain('bears-1')
      expect(big.ids(2)).not.toContain('giant-2')
      expect(stats(big, 'bears-1')).toEqual([4, 4])
      expect(table().cast('Savage Punch', { targetCardId: 'bears-1', secondTargetCardId: 'giant-1' }).ok).toBe(false)
      expect(table().cast('Savage Punch', { targetCardId: 'bears-2', secondTargetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Torch the Witness deals twice X damage and investigates only on excess damage', () => {
      const exact = table()
      ok(exact.cast('Torch the Witness', { targetCardId: 'bears-2' }, { xValue: 1 }))
      exact.resolve()
      expect(exact.ids(2)).not.toContain('bears-2')
      expect(tokens(exact, 1, 'Clue')).toHaveLength(0)
      const excess = table()
      ok(excess.cast('Torch the Witness', { targetCardId: 'bears-2' }, { xValue: 2 }))
      excess.resolve()
      expect(excess.ids(2)).not.toContain('bears-2')
      expect(tokens(excess, 1, 'Clue')).toHaveLength(1)
      const survives = table()
      ok(survives.cast('Torch the Witness', { targetCardId: 'giant-2' }, { xValue: 1 }))
      survives.resolve()
      expect(survives.ids(2)).toContain('giant-2')
      expect(tokens(survives, 1, 'Clue')).toHaveLength(0)
      expect(table().cast('Torch the Witness', { targetCardId: 'jace-2' }, { xValue: 1 }).ok).toBe(false)
    })

    it("Orim's Thunder destroys an artifact or enchantment and, kicked, deals its mana value as damage to a creature", () => {
      const plain = table()
      ok(plain.cast("Orim's Thunder", { targetCardId: 'pacifism-2' }))
      plain.resolve()
      expect(plain.ids(2)).not.toContain('pacifism-2')
      expect(plain.ids(2)).toContain('bears-2')
      const kicked = table()
      const cast = kicked.cast("Orim's Thunder", { targetCardId: 'pacifism-2', secondTargetCardId: 'bears-2' }, { costs: { optional: ['kicker'] } })
      ok(cast)
      kicked.resolve()
      expect(kicked.ids(2)).not.toContain('pacifism-2')
      expect(kicked.ids(2)).not.toContain('bears-2')
      const small = table()
      ok(small.cast("Orim's Thunder", { targetCardId: 'ring-2', secondTargetCardId: 'bears-1' }, { costs: { optional: ['kicker'] } }))
      small.resolve()
      expect(small.ids(1)).toContain('bears-1')
      expect(table().cast("Orim's Thunder", { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Dwarven Landslide destroys one land, or two when kicked by sacrificing a land', () => {
      const lands = (copy: any, seats: any[]) => { seats[0].battlefieldCards.push(copy('Forest', 'forest-1b', 1)); seats[1].battlefieldCards.push(copy('Forest', 'forest-2b', 2)) }
      const plain = table(lands)
      ok(plain.cast('Dwarven Landslide', { targetCardId: 'forest-2' }))
      plain.resolve()
      expect(plain.ids(2)).not.toContain('forest-2')
      expect(plain.ids(2)).toContain('forest-2b')
      const kicked = table(lands)
      const cast = kicked.cast('Dwarven Landslide', { targetCardId: 'forest-2', secondTargetCardId: 'forest-2b' },
        { costs: { optional: ['kicker'], payments: [{}, { cardIds: ['forest-1b'] }] } })
      ok(cast)
      kicked.resolve()
      expect(kicked.ids(2)).not.toContain('forest-2')
      expect(kicked.ids(2)).not.toContain('forest-2b')
      expect(kicked.ids(1)).not.toContain('forest-1b')
      expect(table(lands).cast('Dwarven Landslide', { targetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Magma Burst deals 3 damage to one target, or to a second target when two lands are sacrificed', () => {
      const lands = (copy: any, seats: any[]) => { seats[0].battlefieldCards.push(copy('Forest', 'forest-1b', 1)) }
      const plain = table(lands)
      ok(plain.cast('Magma Burst', { targetSeatId: 2 }))
      plain.resolve()
      expect(plain.seats[1].lifeTotal).toBe(17)
      expect(plain.seats[0].lifeTotal).toBe(20)
      const kicked = table(lands)
      const cast = kicked.cast('Magma Burst', { targetSeatId: 2, secondTargetCardId: 'giant-2' },
        { costs: { optional: ['kicker'], payments: [{ cardIds: ['forest-1', 'forest-1b'] }] } })
      ok(cast)
      kicked.resolve()
      expect(kicked.seats[1].lifeTotal).toBe(17)
      expect(kicked.ids(2)).not.toContain('giant-2')
      expect(kicked.ids(1)).not.toContain('forest-1')
      const one = table(lands)
      ok(one.cast('Magma Burst', { targetCardId: 'giant-2' }, { costs: { payments: [] } }))
      one.resolve()
      expect(one.ids(2)).not.toContain('giant-2')
      expect(one.seats[1].lifeTotal).toBe(20)
    })

    it('Besmirch steals a creature until end of turn, untaps it, gives haste and goads it', () => {
      const game = table((copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'bears-2').rotation = 90 })
      ok(game.cast('Besmirch', { targetCardId: 'bears-2' }))
      game.resolve()
      expect(game.ids(1)).toContain('bears-2')
      expect(permanent(game, 'bears-2').rotation).toBe(0)
      expect(permanent(game, 'bears-2').goadedBySeatIds).toEqual([1])
      const characteristics = deriveCardCharacteristics(permanent(game, 'bears-2'), game.state.continuousEffects, game.seats, game.state)
      expect(characteristics.keywords).toContain('Haste')
      expect(table().cast('Besmirch', { targetCardId: 'ring-2' }).ok).toBe(false)
    })
  })

  describe('C37A converge and mill counts', () => {
    it('Exert Influence takes a creature only if its power is at most the colors of mana spent', () => {
      const run = (mana: Record<string, number>, target: string) => {
        const game = table()
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
        ok(game.cast('Exert Influence', { targetCardId: target }))
        game.resolve()
        return game
      }
      expect(run({ blue: 3, red: 2 }, 'bears-2').ids(1)).toContain('bears-2')
      expect(run({ blue: 3, red: 2 }, 'giant-2').ids(2)).toContain('giant-2')
      expect(run({ blue: 3, red: 1, green: 1 }, 'giant-2').ids(1)).toContain('giant-2')
      expect(run({ blue: 5 }, 'bears-2').ids(2)).toContain('bears-2')
      expect(table().cast('Exert Influence', { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it("Uncle's Musings returns up to as many permanent cards as colors spent, then exiles itself", () => {
      const graves = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Grizzly Bears', 'gy-bears', 1), copy('Hill Giant', 'gy-giant', 1), copy('Forest', 'gy-forest', 1))
      const run = (mana: Record<string, number>, pick: string) => {
        const game = table(graves)
        game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
        ok(game.cast("Uncle's Musings"))
        game.resolve([pick])
        return game
      }
      const one = run({ green: 4 }, 'gy-bears')
      expect(one.ids(1, 'handCards')).toEqual(['gy-bears'])
      expect(one.ids(1, 'exileCards')).toEqual(["Uncle's Musings-card"])
      const three = run({ green: 2, red: 1, white: 1 }, 'gy-bears,gy-giant,gy-forest')
      expect(three.ids(1, 'handCards')).toEqual(['gy-bears', 'gy-forest', 'gy-giant'])
      expect(three.ids(1, 'graveyardCards')).toEqual(['grave-1'])
    })

    it('Dread Summons mills X cards from each library and makes a tapped Zombie for each creature card milled', () => {
      const decks = (copy: any, seats: any[]) => {
        seats[0].mainDeck = [copy('Island', 'a1', 1), copy('Grizzly Bears', 'a2', 1), copy('Grizzly Bears', 'a3', 1)]
        seats[1].mainDeck = [copy('Island', 'b1', 2), copy('Island', 'b2', 2), copy('Grizzly Bears', 'b3', 2)]
      }
      const two = table(decks)
      ok(two.cast('Dread Summons', {}, { xValue: 2 }))
      two.resolve()
      expect(two.ids(1, 'graveyardCards')).toEqual(['Dread Summons-card', 'a2', 'a3', 'grave-1'])
      expect(two.ids(2, 'graveyardCards')).toEqual(['b2', 'b3', 'grave-2'])
      expect(tokens(two, 1, 'Zombie')).toHaveLength(3)
      expect(tokens(two, 1, 'Zombie').every((card: any) => card.rotation === 90)).toBe(true)
      expect(tokens(two, 2, 'Zombie')).toHaveLength(0)
      const one = table(decks)
      ok(one.cast('Dread Summons', {}, { xValue: 1 }))
      one.resolve()
      expect(tokens(one, 1, 'Zombie')).toHaveLength(2)
      const none = table(decks)
      ok(none.cast('Dread Summons', {}, { xValue: 0 }))
      none.resolve()
      expect(tokens(none, 1, 'Zombie')).toHaveLength(0)
    })
  })
})

describe("c37c-authored-spells-counts", () => {
  // C37C: authored instants and sorceries (spellAbility and face): triggers from the graveyard, hand reveals, persist, jump-start, X and hand shuffles.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(["Killian's Confidence", 'Asgardian Inspiration', 'Pulse of the Dross', 'Cauldron Haze', 'Risk Factor', "White Sun's Twilight",
      "Isildur's Fateful Strike", 'Molten Psyche', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const ok = (result: any) => expect(result.ok, result.error).toBe(true)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const characteristics = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const hand = (game: any, seat = 1) => game.ids(seat, 'handCards')
  // What the events trigger (including abilities of cards in a graveyard); the number put on the stack.
  const fire = (game: any, events: any[]) => {
    const before = game.state.stack.length
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    return game.state.stack.length - before
  }
  const damage = (event: Record<string, unknown>) => ({ type: 'damage-dealt', amount: 2, ...event })

  describe('C37C triggers from the graveyard', () => {
    it("Killian's Confidence pumps and draws, and returns from the graveyard when your creature deals combat damage to a player and you pay {W/B}", () => {
      const decks = (copy: any, seats: any[]) => { seats[0].mainDeck.push(copy('Island', 'draw-1', 1)) }
      const spell = table(decks)
      ok(spell.cast("Killian's Confidence", { targetCardId: 'bears-1' }))
      spell.resolve()
      expect(characteristics(spell, 'bears-1').power).toBe(3)
      expect(hand(spell)).toEqual(['draw-1'])
      expect(table().cast("Killian's Confidence", { targetCardId: 'jace-1' }).ok).toBe(false)
      const grave = (pay: string) => {
        const game = table((copy, seats) => seats[0].graveyardCards.push(copy("Killian's Confidence", 'kc', 1)))
        expect(fire(game, [damage({ sourceCardId: 'bears-1', targetSeatId: 2 })])).toBe(0)
        expect(fire(game, [damage({ sourceCardId: 'bears-2', targetSeatId: 1, combatDamage: true })])).toBe(0)
        expect(fire(game, [damage({ sourceCardId: 'bears-1', targetSeatId: 2, combatDamage: true })])).toBe(1)
        game.resolve([pay])
        return game
      }
      const paid = grave('pay')
      expect(hand(paid)).toEqual(['kc'])
      expect(paid.ids(1, 'graveyardCards')).not.toContain('kc')
      const declined = grave('decline')
      expect(hand(declined)).toEqual([])
      expect(declined.ids(1, 'graveyardCards')).toContain('kc')
    })

    it('Asgardian Inspiration exiles the top card to play, and returns from the graveyard on noncombat damage to an opponent when you pay {2}', () => {
      const spell = table()
      ok(spell.cast('Asgardian Inspiration'))
      spell.resolve()
      expect(spell.ids(1, 'exileCards')).toEqual(['deck-1-3'])
      expect(spell.seats[0].mainDeck).toHaveLength(2)
      const game = table((copy, seats) => seats[0].graveyardCards.push(copy('Asgardian Inspiration', 'ai', 1)))
      expect(fire(game, [damage({ sourceCardId: 'bears-1', targetSeatId: 2, combatDamage: true })])).toBe(0)
      expect(fire(game, [damage({ sourceCardId: 'bears-2', targetSeatId: 1 })])).toBe(0)
      expect(fire(game, [damage({ sourceCardId: 'bears-1', targetSeatId: 1 })])).toBe(0)
      expect(fire(game, [damage({ sourceCardId: 'bears-1', targetSeatId: 2 })])).toBe(1)
      game.resolve(['pay'])
      expect(hand(game)).toEqual(['ai'])
      const declined = table((copy, seats) => seats[0].graveyardCards.push(copy('Asgardian Inspiration', 'ai', 1)))
      expect(fire(declined, [damage({ sourceCardId: 'bears-1', targetSeatId: 2 })])).toBe(1)
      declined.resolve(['decline'])
      expect(hand(declined)).toEqual([])
    })
  })

  describe('C37C hands and counts', () => {
    it('Pulse of the Dross takes a revealed card of your choice and returns to hand only if the target has more cards in hand than you', () => {
      const hands = (copy: any, seats: any[]) => seats[1].handCards.push(...['a', 'b', 'c', 'd'].map((id) => copy('Island', id, 2)))
      const returns = table(hands)
      ok(returns.cast('Pulse of the Dross', { targetSeatId: 2 }))
      returns.resolve(['a,b,c', 'b'])
      expect(hand(returns, 2)).toEqual(['a', 'c', 'd'])
      expect(returns.ids(2, 'graveyardCards')).toContain('b')
      expect(hand(returns)).toEqual(['Pulse of the Dross-card'])
      const stays = table((copy, seats) => { hands(copy, seats); seats[0].handCards.push(...['x', 'y', 'z'].map((id) => copy('Island', id, 1))) })
      ok(stays.cast('Pulse of the Dross', { targetSeatId: 2 }))
      stays.resolve(['a,b,c', 'c'])
      expect(hand(stays, 2)).toEqual(['a', 'b', 'd'])
      expect(hand(stays)).toEqual(['x', 'y', 'z'])
      expect(stays.ids(1, 'graveyardCards')).toContain('Pulse of the Dross-card')
      const short = table((copy, seats) => seats[1].handCards.push(copy('Island', 'only', 2)))
      ok(short.cast('Pulse of the Dross', { targetSeatId: 2 }))
      short.resolve()
      expect(hand(short, 2)).toEqual([])
    })

    it('Cauldron Haze gives persist to any number of target creatures until end of turn', () => {
      const game = table()
      ok(game.cast('Cauldron Haze', { targetCardIds: ['bears-1', 'giant-2'] }, { hybridManaPayments: ['white'] }))
      game.resolve()
      expect(characteristics(game, 'bears-1').keywords).toContain('Persist')
      expect(characteristics(game, 'giant-2').keywords).toContain('Persist')
      expect(characteristics(game, 'giant-1').keywords).not.toContain('Persist')
      const none = table()
      ok(none.cast('Cauldron Haze', { targetCardIds: [] }, { hybridManaPayments: ['black'] }))
      none.resolve()
      expect(characteristics(none, 'bears-1').keywords).not.toContain('Persist')
      expect(table().cast('Cauldron Haze', { targetCardIds: ['forest-2'] }, { hybridManaPayments: ['white'] }).ok).toBe(false)
    })

    it('Risk Factor deals 4 damage to the opponent who accepts, otherwise you draw three cards; it has jump-start', () => {
      const decks = (copy: any, seats: any[]) => seats[0].mainDeck.push(copy('Island', 'x1', 1), copy('Island', 'x2', 1))
      const taken = table(decks)
      ok(taken.cast('Risk Factor', { targetSeatId: 2 }))
      taken.resolve(['damage'])
      expect(taken.seats[1].lifeTotal).toBe(16)
      expect(hand(taken)).toEqual([])
      const refused = table(decks)
      ok(refused.cast('Risk Factor', { targetSeatId: 2 }))
      refused.resolve(['draw'])
      expect(refused.seats[1].lifeTotal).toBe(20)
      expect(hand(refused)).toHaveLength(3)
      expect(table().cast('Risk Factor', { targetSeatId: 1 }).ok).toBe(false)
      expect(getCardSpellDefinition(table().copy('Risk Factor', 'x', 1))?.jumpStart).toBe(true)
    })

    it("White Sun's Twilight gains X life and makes X Mites, destroying all other creatures only with X of 5 or more", () => {
      const four = table()
      ok(four.cast("White Sun's Twilight", {}, { xValue: 4 }))
      four.resolve()
      expect(four.seats[0].lifeTotal).toBe(24)
      const mites = four.seats[0].battlefieldCards.filter((card: any) => card.name === 'Phyrexian Mite')
      expect(mites).toHaveLength(4)
      expect(characteristics(four, mites[0].id).keywords).toEqual(expect.arrayContaining(['Toxic', "Can't block"]))
      expect(four.ids(2)).toContain('giant-2')
      const five = table()
      ok(five.cast("White Sun's Twilight", {}, { xValue: 5 }))
      five.resolve()
      expect(five.seats[0].lifeTotal).toBe(25)
      expect(five.seats[0].battlefieldCards.filter((card: any) => card.name === 'Phyrexian Mite')).toHaveLength(5)
      for (const id of ['bears-1', 'giant-1', 'bears-2', 'giant-2']) expect(permanent(five, id)).toBeUndefined()
      expect(permanent(five, 'jace-1')).toBeDefined()
      const zero = table()
      ok(zero.cast("White Sun's Twilight", {}, { xValue: 0 }))
      zero.resolve()
      expect(zero.seats[0].lifeTotal).toBe(20)
    })

    it("Isildur's Fateful Strike needs a legendary creature or planeswalker and makes a big hand exile down to four cards", () => {
      const legendary = (copy: any, seats: any[]) => { seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').type_line = 'Legendary Creature — Bear' }
      const cards6 = (copy: any, seats: any[]) => { legendary(copy, seats); seats[1].handCards.push(...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((id) => copy('Island', id, 2))) }
      const nobody = (copy: any, seats: any[]) => { seats[0].battlefieldCards = seats[0].battlefieldCards.filter((card: any) => card.id !== 'jace-1') }
      expect(table(nobody).cast("Isildur's Fateful Strike", { targetCardId: 'giant-2' }).ok).toBe(false)
      // An opponent's legendary permanent doesn't count (their Jace stays).
      expect(table(nobody).cast("Isildur's Fateful Strike", { targetCardId: 'jace-2' }).ok).toBe(false)
      const big = table(cards6)
      ok(big.cast("Isildur's Fateful Strike", { targetCardId: 'giant-2' }))
      big.resolve(['h2,h5'])
      expect(big.ids(2)).not.toContain('giant-2')
      expect(hand(big, 2)).toEqual(['h1', 'h3', 'h4', 'h6'])
      expect(big.ids(2, 'exileCards')).toEqual(['h2', 'h5'])
      const exact = table((copy, seats) => { legendary(copy, seats); seats[1].handCards.push(...['h1', 'h2', 'h3', 'h4'].map((id) => copy('Island', id, 2))) })
      ok(exact.cast("Isildur's Fateful Strike", { targetCardId: 'giant-2' }))
      exact.resolve()
      expect(hand(exact, 2)).toHaveLength(4)
      expect(exact.ids(2, 'exileCards')).toEqual([])
      ok(table().cast("Isildur's Fateful Strike", { targetCardId: 'bears-2' }))
      expect(table(cards6).cast("Isildur's Fateful Strike", { targetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Molten Psyche shuffles each hand into its library and redraws it; with three artifacts each opponent takes damage for the cards drawn this turn', () => {
      const setup = (artifacts: number) => (copy: any, seats: any[]) => {
        seats[0].handCards.push(copy('Island', 'p1', 1), copy('Island', 'p2', 1))
        seats[1].handCards.push(copy('Island', 'q1', 2), copy('Island', 'q2', 2), copy('Island', 'q3', 2))
        for (let index = 0; index < artifacts; index += 1) seats[0].battlefieldCards.push(copy('Sol Ring', `extra-ring-${index}`, 1))
      }
      const plain = table(setup(1))
      ok(plain.cast('Molten Psyche'))
      plain.resolve()
      expect(hand(plain)).toHaveLength(2)
      expect(hand(plain, 2)).toHaveLength(3)
      expect(plain.seats[0].mainDeck).toHaveLength(3)
      expect(plain.seats[1].lifeTotal).toBe(20)
      const metal = table(setup(2))
      ok(metal.cast('Molten Psyche'))
      metal.resolve()
      expect(hand(metal, 2)).toHaveLength(3)
      expect(metal.seats[1].lifeTotal).toBe(17)
      expect(metal.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("c37d-authored-spells-counts", () => {
  // C37D: authored instants and sorceries (spellAbility): library looks with a choice, a counter with a free-cast permission, a modal spell with a conditional second mode,
  // a return at the next end step, a metalcraft sacrifice, a cost reduction with tokens that must attack, and Role tokens.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Planar Genesis', "Thranduil's Decree", 'Soul Transfer', "Teferi's Time Twist", 'Dispense Justice', 'Furygale Flocking', 'Become Brutes', "Goldwardens' Gambit", 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Jace Beleren',
      'Forest', 'Island', 'Mountain', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Shock'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const ok = (result: any) => expect(result.ok, result.error).toBe(true)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const hand = (game: any, seat = 1) => game.ids(seat, 'handCards')
  const resolveOnce = (game: any) => { const result: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities); expect(result.ok, result.error).toBe(true) }
  const answer = (game: any, reply: any) => { const result: any = resolvePendingKeywordChoice(game.seats, game.state, game.state.pendingKeywordChoice.chooserSeatId, reply); expect(result.ok, result.error).toBe(true) }
  const characteristics = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const runTo = (game: any, step: string) => {
    for (let guard = 0; guard < 80 && game.state.step !== step; guard += 1) {
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
        continue
      }
      const result: any = passPriority(game.seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      Object.assign(game.state, result.turnState ?? {})
    }
    expect(game.state.step).toBe(step)
  }
  const opposing = (game: any, name: string, targets: Record<string, unknown> = {}) => {
    ok(game.castAs(2, name, targets))
    return game.state.stack.at(-1).id as string
  }

  describe('C37D libraries and counters', () => {
    const decks = (copy: any, seats: any[]) => {
      seats[0].mainDeck = [copy('Island', 'd0', 1), copy('Swamp', 'd1', 1), copy('Grizzly Bears', 'd2', 1), copy('Forest', 'd3', 1), copy('Hill Giant', 'd4', 1)]
    }

    it('Planar Genesis puts a land from the top four onto the battlefield tapped, or else a card into your hand', () => {
      const land = table(decks)
      ok(land.cast('Planar Genesis'))
      resolveOnce(land)
      expect(land.state.pendingKeywordChoice.decision.options.map((option: any) => option.cardId ?? option.id).sort()).toEqual(['d1', 'd3'])
      answer(land, { cardIds: ['d3'] })
      land.resolve()
      expect(land.ids(1)).toContain('d3')
      expect(permanent(land, 'd3').rotation).toBe(90)
      expect(hand(land)).toEqual([])
      expect(land.seats[0].mainDeck).toHaveLength(4)
      expect(land.seats[0].mainDeck.at(-1).id).not.toBe('d3')
      const card = table(decks)
      ok(card.cast('Planar Genesis'))
      resolveOnce(card)
      answer(card, { cardIds: [] })
      card.resolve(['d2'])
      expect(hand(card)).toEqual(['d2'])
      expect(card.ids(1)).not.toContain('d1')
      expect(card.seats[0].mainDeck).toHaveLength(4)
      const noLands = table((copy, seats) => { seats[0].mainDeck = [copy('Island', 'd0', 1), copy('Grizzly Bears', 'd1', 1), copy('Hill Giant', 'd2', 1), copy('Serra Angel', 'd3', 1), copy('Shock', 'd4', 1)] })
      ok(noLands.cast('Planar Genesis'))
      noLands.resolve(['d3'])
      expect(hand(noLands)).toEqual(['d3'])
    })

    it("Thranduil's Decree counters a spell, exiling a permanent spell and letting you cast it for free", () => {
      const permanentSpell = table()
      const bears = opposing(permanentSpell, 'Grizzly Bears')
      ok(permanentSpell.cast("Thranduil's Decree", { stackObjectId: bears }))
      permanentSpell.resolve()
      expect(permanentSpell.state.stack).toHaveLength(0)
      expect(permanentSpell.ids(2, 'exileCards')).toEqual(['Grizzly Bears-card-2'])
      expect(permanentSpell.ids(2, 'graveyardCards')).not.toContain('Grizzly Bears-card-2')
      const exiled = permanentSpell.seats[1].exileCards[0]
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', duration: 'game' })
      expect(exiled.landImpulsePermission.free).toBe(true)
      const instant = table()
      const shock = opposing(instant, 'Shock', { targetSeatId: 1 })
      ok(instant.cast("Thranduil's Decree", { stackObjectId: shock }))
      instant.resolve()
      expect(instant.seats[0].lifeTotal).toBe(20)
      expect(instant.ids(2, 'graveyardCards')).toContain('Shock-card-2')
      expect(instant.ids(2, 'exileCards')).toEqual([])
      expect(table().cast("Thranduil's Decree", {}).ok).toBe(false)
    })
  })

  describe('C37D modal spells', () => {
    it('Soul Transfer chooses one mode, or both with an artifact and an enchantment', () => {
      const graves = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Hill Giant', 'gy-giant', 1), copy('Island', 'gy-land', 1))
      const exile = table(graves)
      ok(exile.cast('Soul Transfer', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'bears-2' } } }))
      exile.resolve()
      expect(exile.ids(2, 'exileCards')).toEqual(['bears-2'])
      expect(table(graves).cast('Soul Transfer', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'forest-2' } } }).ok).toBe(false)
      const back = table(graves)
      ok(back.cast('Soul Transfer', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'gy-giant' } } }))
      back.resolve()
      expect(hand(back)).toEqual(['gy-giant'])
      expect(table(graves).cast('Soul Transfer', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'gy-land' } } }).ok).toBe(false)
      const refused = table(graves)
      expect(refused.cast('Soul Transfer', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'bears-2' }, 1: { targetCardId: 'gy-giant' } } }).ok).toBe(false)
      const both = table((copy, seats) => { graves(copy, seats); seats[0].battlefieldCards.push(copy('Pacifism', 'pacifism-1', 1)) })
      const cast = both.cast('Soul Transfer', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'bears-2' }, 1: { targetCardId: 'gy-giant' } } })
      ok(cast)
      both.resolve()
      expect(both.ids(2, 'exileCards')).toEqual(['bears-2'])
      expect(hand(both)).toEqual(['gy-giant'])
    })
  })

  describe('C37D end step, sacrifice, tokens and Roles', () => {
    it("Teferi's Time Twist exiles your permanent and returns it at the next end step, with a +1/+1 counter if it is a creature", () => {
      const game = table()
      ok(game.cast("Teferi's Time Twist", { targetCardId: 'bears-1' }))
      game.resolve()
      ok(game.cast("Teferi's Time Twist", { targetCardId: 'ring-1' }))
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(1)).not.toContain('ring-1')
      expect(game.ids(1, 'exileCards')).toEqual(['bears-1', 'ring-1'])
      runTo(game, 'endStep')
      game.resolve()
      expect(game.ids(1)).toEqual(expect.arrayContaining(['bears-1', 'ring-1']))
      expect(permanent(game, 'bears-1').plusOneCounters).toBe(1)
      expect(characteristics(game, 'bears-1').power).toBe(3)
      expect(permanent(game, 'ring-1').plusOneCounters ?? 0).toBe(0)
      expect(table().cast("Teferi's Time Twist", { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Dispense Justice makes the target player sacrifice an attacking creature, or two with three artifacts', () => {
      const attackers = (game: any) => { game.state.attackers = ['bears-2', 'giant-2'].map((cardId) => ({ cardId, defenderSeatId: 1 })) }
      const one = table()
      attackers(one)
      ok(one.cast('Dispense Justice', { targetSeatId: 2 }))
      one.resolve(['giant-2'])
      expect(one.ids(2)).not.toContain('giant-2')
      expect(one.ids(2)).toContain('bears-2')
      const metal = table((copy, seats) => seats[0].battlefieldCards.push(copy('Sol Ring', 'ring-1b', 1), copy('Sol Ring', 'ring-1c', 1)))
      attackers(metal)
      ok(metal.cast('Dispense Justice', { targetSeatId: 2 }))
      metal.resolve()
      expect(metal.ids(2)).not.toContain('giant-2')
      expect(metal.ids(2)).not.toContain('bears-2')
      const none = table()
      ok(none.cast('Dispense Justice', { targetSeatId: 2 }))
      none.resolve()
      expect(none.ids(2)).toEqual(expect.arrayContaining(['bears-2', 'giant-2']))
    })

    it('Furygale Flocking makes two hasty flying Elementals that must attack each opponent, and costs less with instants and sorceries in the graveyard', () => {
      const game = table()
      const before = Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0) as number
      ok(game.cast('Furygale Flocking'))
      const spent = before - (Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0) as number)
      expect(spent).toBe(10)
      game.resolve()
      const elementals = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Elemental')
      expect(elementals).toHaveLength(2)
      for (const elemental of elementals) {
        expect(characteristics(game, elemental.id).keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
        expect(elemental.mustAttackPlayer).toMatchObject({ seatId: 2 })
      }
      const cheap = table((copy, seats) => seats[0].graveyardCards.push(copy('Shock', 'gy-shock', 1), copy('Lightning Bolt', 'gy-bolt', 1), copy('Grizzly Bears', 'gy-bears', 1)))
      const start = Object.values(cheap.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0) as number
      ok(cheap.cast('Furygale Flocking'))
      expect(start - (Object.values(cheap.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0) as number)).toBe(8)
    })

    it('Become Brutes gives one or two creatures haste and a Monster Role each', () => {
      const two = table()
      ok(two.cast('Become Brutes', { targetCardIds: ['bears-1', 'giant-2'] }))
      two.resolve()
      expect(characteristics(two, 'bears-1').keywords).toContain('Haste')
      expect(characteristics(two, 'giant-2').keywords).toContain('Haste')
      const roles = two.seats.flatMap((seat: any) => seat.battlefieldCards).filter((card: any) => card.name === 'Monster Role')
      expect(roles.map((role: any) => role.attachedToCardId).sort()).toEqual(['bears-1', 'giant-2'])
      expect(characteristics(two, 'bears-1').power).toBe(3)
      expect(characteristics(two, 'bears-1').keywords).toContain('Trample')
      const one = table()
      ok(one.cast('Become Brutes', { targetCardIds: ['bears-1'] }))
      one.resolve()
      expect(one.seats[0].battlefieldCards.filter((card: any) => card.name === 'Monster Role')).toHaveLength(1)
      expect(table().cast('Become Brutes', { targetCardIds: [] }).ok).toBe(false)
      expect(table().cast('Become Brutes', { targetCardIds: ['bears-1', 'giant-1', 'bears-2'] }).ok).toBe(false)
      expect(table().cast('Become Brutes', { targetCardIds: ['forest-2'] }).ok).toBe(false)
    })

    it("Goldwardens' Gambit makes five hasty Rebels and lets you attach Equipment to them, costing {1} less for each Equipment", () => {
      const equipped = (copy: any, seats: any[]) => seats[0].battlefieldCards.push(copy('Bonesplitter', 'splitter-1', 1))
      const game = table(equipped)
      const total = (item: any) => Object.values(item.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0) as number
      const before = total(game)
      ok(game.cast("Goldwardens' Gambit"))
      expect(before - total(game)).toBe(7)
      resolveOnce(game)
      answer(game, { cardIds: ['splitter-1'] })
      for (let guard = 0; guard < 10 && game.state.pendingKeywordChoice; guard += 1) answer(game, { cardIds: [] })
      game.resolve()
      const rebels = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Rebel')
      expect(rebels).toHaveLength(5)
      for (const rebel of rebels) expect(characteristics(game, rebel.id).keywords).toContain('Haste')
      expect(permanent(game, 'splitter-1').attachedToCardId).toBe(rebels[0].id)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.attachedToCardId === rebels[0].id)).toHaveLength(1)
      const bare = table()
      const start = total(bare)
      ok(bare.cast("Goldwardens' Gambit"))
      expect(start - total(bare)).toBe(8)
      bare.resolve()
      expect(bare.seats[0].battlefieldCards.filter((card: any) => card.name === 'Rebel')).toHaveLength(5)
    })
  })
})

describe("c38a-authored-spells-zones-and-counters", () => {
  // C38A: authored instants and sorceries (spellAbility): X-sized library digs, modes with X, player-targeted pumps, an opponent's choice from a graveyard.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Devour in Flames', 'Mass Diminish', 'Stargaze', 'Practiced Offense', 'Purphoros\'s Intervention', 'United Battlefront',
      'Kayla\'s Reconstruction', 'Scrounge', 'Thassa\'s Intervention', 'Dark Ritual',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Serra Angel'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const derived = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const stats = (game: any, id: string) => [derived(game, id).power, derived(game, id).toughness]
  // A library of known cards for seat 1 (top first).
  const library = (names: string[]) => (copy: any, seats: any[]) => { seats[0].mainDeck = names.map((name, index) => copy(name, `lib-${index}`, 1)).reverse() }
  // Top of the library first.
  const libraryIds = (game: any) => game.seats[0].mainDeck.map((card: any) => card.id).reverse()

  describe('C38A authored spells', () => {
    it('Devour in Flames returns a land as a cost and deals 5 damage to a creature or planeswalker', () => {
      const game = table()
      expect(game.cast('Devour in Flames', { targetCardId: 'forest-2' }, { costs: { payments: [{ cardIds: ['forest-1'] }] } }).ok).toBe(false)
      expect(game.cast('Devour in Flames', { targetCardId: 'giant-2' }).ok).toBe(false)
      const cast = game.cast('Devour in Flames', { targetCardId: 'giant-2' }, { costs: { payments: [{ cardIds: ['forest-1'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2, 'graveyardCards')).toContain('giant-2')
      expect(game.ids(1)).not.toContain('forest-1')
      expect(game.ids(1, 'handCards')).toContain('forest-1')
      const walker = table((_copy, seats) => { seats[1].battlefieldCards.find((card: any) => card.id === 'jace-2').numberCounter = 7 })
      expect(walker.cast('Devour in Flames', { targetCardId: 'jace-2' }, { costs: { payments: [{ cardIds: ['forest-1'] }] } }).ok).toBe(true)
      walker.resolve()
      expect(walker.ids(2)).toContain('jace-2')
      expect(permanent(walker, 'jace-2').numberCounter).toBe(2)
    })

    it('Mass Diminish makes the target player\'s creatures base 1/1 until your next turn', () => {
      const game = table()
      expect(game.cast('Mass Diminish', {}).ok).toBe(false)
      expect(game.cast('Mass Diminish', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      expect(stats(game, 'giant-2')).toEqual([1, 1])
      expect(stats(game, 'bears-2')).toEqual([1, 1])
      expect(stats(game, 'giant-1')).toEqual([3, 3])
    })

    it('Stargaze looks at twice X, puts X into your hand, the rest into your graveyard and loses X life', () => {
      const game = table(library(['Island', 'Forest', 'Grizzly Bears', 'Hill Giant', 'Sol Ring']))
      const cast = game.cast('Stargaze', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(['lib-0,lib-2'])
      expect(game.ids(1, 'handCards')).toEqual(expect.arrayContaining(['lib-0', 'lib-2']))
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['lib-1', 'lib-3']))
      expect(libraryIds(game)).toEqual(['lib-4'])
      expect(game.seats[0].lifeTotal).toBe(18)
    })

    it('Practiced Offense puts counters on the target player\'s creatures and gives the target creature your choice of keyword', () => {
      const game = table()
      expect(game.cast('Practiced Offense', { targetSeatId: 2 }).ok).toBe(false)
      expect(game.cast('Practiced Offense', { targetSeatId: 1, secondTargetCardId: 'jace-1' }).ok).toBe(false)
      expect(game.cast('Practiced Offense', { targetSeatId: 1, secondTargetCardId: 'bears-2' }).ok).toBe(true)
      game.resolve(['lifelink'])
      expect(stats(game, 'bears-1')).toEqual([3, 3])
      expect(stats(game, 'giant-1')).toEqual([4, 4])
      expect(stats(game, 'bears-2')).toEqual([2, 2])
      expect(derived(game, 'bears-2').keywords).toContain('Lifelink')
      expect(derived(game, 'bears-2').keywords).not.toContain('Double Strike')
    })

    it('Purphoros\'s Intervention makes an X/1 token or deals twice X damage', () => {
      const tokenGame = table()
      const cast = tokenGame.cast('Purphoros\'s Intervention', {}, { xValue: 3, modeIndexes: [0] })
      expect(cast.ok, cast.error).toBe(true)
      tokenGame.resolve()
      const token = tokenGame.seats[0].battlefieldCards.find((card: any) => card.name === 'Elemental')
      expect(token).toBeTruthy()
      expect(stats(tokenGame, token.id)).toEqual([3, 1])
      expect(derived(tokenGame, token.id).keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
      const damage = table()
      expect(damage.cast('Purphoros\'s Intervention', { targetCardId: 'forest-2' }, { xValue: 2, modeIndexes: [1] }).ok).toBe(false)
      expect(damage.cast('Purphoros\'s Intervention', { targetCardId: 'giant-2' }, { xValue: 1, modeIndexes: [1] }).ok).toBe(true)
      damage.resolve()
      expect(permanent(damage, 'giant-2').damageMarked).toBe(2)
    })

    it('United Battlefront puts up to two cheap noncreature nonland permanents onto the battlefield and the rest on the bottom', () => {
      const game = table(library(['Grizzly Bears', 'Bonesplitter', 'Island', 'Pacifism', 'Sol Ring', 'Jace Beleren', 'Hill Giant', 'Forest']))
      expect(game.cast('United Battlefront').ok).toBe(true)
      game.resolve(['lib-1,lib-3'])
      expect(game.ids(1)).toEqual(expect.arrayContaining(['lib-1', 'lib-3']))
      expect(game.ids(1)).not.toContain('lib-0')
      expect(libraryIds(game).slice(0, 1)).toEqual(['lib-7'])
      expect(libraryIds(game)).toHaveLength(6)
      // Creatures, lands and a card with a mana value above 3 can't be chosen: nothing is offered.
      const refused = table(library(['Grizzly Bears', 'Serra Angel', 'Island', 'Hill Giant', 'Forest', 'Forest', 'Forest', 'Forest']))
      expect(refused.cast('United Battlefront').ok).toBe(true)
      refused.resolve()
      expect(refused.ids(1)).not.toContain('lib-0')
      expect(libraryIds(refused)).toHaveLength(8)
    })

    it('Kayla\'s Reconstruction puts up to X artifact and creature cards with mana value 3 or less onto the battlefield', () => {
      const game = table(library(['Grizzly Bears', 'Sol Ring', 'Hill Giant', 'Island', 'Bonesplitter', 'Forest', 'Pacifism']))
      expect(game.cast('Kayla\'s Reconstruction', {}, { xValue: 2 }).ok).toBe(true)
      game.resolve(['lib-0,lib-1'])
      expect(game.ids(1)).toEqual(expect.arrayContaining(['lib-0', 'lib-1']))
      expect(libraryIds(game)).toHaveLength(5)
      const capped = table(library(['Grizzly Bears', 'Sol Ring', 'Hill Giant', 'Island', 'Bonesplitter', 'Forest', 'Pacifism']))
      expect(capped.cast('Kayla\'s Reconstruction', {}, { xValue: 1 }).ok).toBe(true)
      capped.resolve(['lib-1'])
      expect(capped.ids(1)).toContain('lib-1')
      expect(capped.ids(1)).not.toContain('lib-0')
      expect(libraryIds(capped)).toHaveLength(6)
    })

    it('Scrounge lets the target opponent choose an artifact card in their graveyard for you to take', () => {
      const game = table((copy, seats) => seats[1].graveyardCards.push(copy('Sol Ring', 'grave-ring', 2), copy('Bonesplitter', 'grave-splitter', 2)))
      expect(game.cast('Scrounge', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.cast('Scrounge', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve(['grave-splitter'])
      expect(game.ids(1)).toContain('grave-splitter')
      expect(game.ids(2, 'graveyardCards')).toContain('grave-ring')
      expect(permanent(game, 'grave-splitter').controllerSeatId ?? 1).toBe(1)
    })

    it('Thassa\'s Intervention looks at the top X or counters a spell unless twice X is paid', () => {
      const dig = table(library(['Grizzly Bears', 'Hill Giant', 'Island', 'Forest']))
      expect(dig.cast('Thassa\'s Intervention', {}, { xValue: 3, modeIndexes: [0] }).ok).toBe(true)
      dig.resolve(['lib-0,lib-2'])
      expect(dig.ids(1, 'handCards')).toEqual(expect.arrayContaining(['lib-0', 'lib-2']))
      expect(libraryIds(dig).sort()).toEqual(['lib-1', 'lib-3'])
      expect(libraryIds(dig)).toHaveLength(2)
      const counter = table()
      expect(counter.cast('Thassa\'s Intervention', {}, { xValue: 1, modeIndexes: [1] }).ok).toBe(false)
      expect(counter.castAs(2, 'Dark Ritual').ok).toBe(true)
      const target = { stackObjectId: counter.state.stack[0].id }
      expect(counter.cast('Thassa\'s Intervention', target, { xValue: 2, modeIndexes: [1] }).ok).toBe(true)
      counter.resolve(['decline'])
      expect(counter.ids(2, 'graveyardCards')).toContain('Dark Ritual-card-2')
      const paid = table()
      expect(paid.castAs(2, 'Dark Ritual').ok).toBe(true)
      expect(paid.cast('Thassa\'s Intervention', { stackObjectId: paid.state.stack[0].id }, { xValue: 2, modeIndexes: [1] }).ok).toBe(true)
      paid.resolve(['pay'])
      expect(paid.seats[1].manaCounters.black).toBeGreaterThan(9)
    })
  })
})

describe("c38b-authored-spells-commands-and-charms", () => {
  // C38B: authored instants and sorceries (spellAbility): choose-two Commands, Charms, threshold, flashback tokens, impulse exile and a library dig that splits lands and creatures.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Kayla\'s Command', 'Witherbloom Command', 'Gix\'s Command', 'Trystan\'s Command', 'Mardu Charm', 'Shatter the Source', 'Grizzly Fate',
      'Vengeful Regrowth', 'Riveteers Charm', 'Lidless Gaze', 'Zimone\'s Experiment', 'Perplex', 'Dark Ritual', 'Llanowar Elves', 'Plains', 'Serra Angel',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const derived = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const stats = (game: any, id: string) => [derived(game, id).power, derived(game, id).toughness]
  const library = (names: string[]) => (copy: any, seats: any[]) => { seats[0].mainDeck = names.map((name, index) => copy(name, `lib-${index}`, 1)).reverse() }
  const libraryIds = (game: any) => game.seats[0].mainDeck.map((card: any) => card.id).reverse()
  const tokens = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C38B authored spells', () => {
    it('Kayla\'s Command makes a Construct, puts a counter and double strike on a creature, and can gain life and scry', () => {
      const game = table()
      expect(game.cast('Kayla\'s Command', {}, { modeIndexes: [0] }).ok).toBe(false)
      expect(game.cast('Kayla\'s Command', {}, { modeIndexes: [0, 1] }).ok).toBe(true)
      game.resolve(['giant-1'])
      expect(tokens(game, 1, 'Construct')).toHaveLength(1)
      expect(stats(game, tokens(game, 1, 'Construct')[0].id)).toEqual([2, 2])
      expect(derived(game, tokens(game, 1, 'Construct')[0].id).typeLine).toMatch(/Artifact/)
      expect(stats(game, 'giant-1')).toEqual([4, 4])
      expect(derived(game, 'giant-1').keywords).toContain('Double Strike')
      const life = table()
      expect(life.cast('Kayla\'s Command', {}, { modeIndexes: [3, 0] }).ok).toBe(true)
      life.resolve()
      expect(life.seats[0].lifeTotal).toBe(22)
      const search = table(library(['Island', 'Plains', 'Forest']))
      expect(search.cast('Kayla\'s Command', {}, { modeIndexes: [2, 0] }).ok).toBe(true)
      search.resolve(['lib-1'])
      expect(search.ids(1, 'handCards')).toContain('lib-1')
    })

    it('Witherbloom Command mills and returns a land, destroys a cheap noncreature nonland permanent, shrinks and drains', () => {
      const setup = (copy: any, seats: any[]) => { seats[0].graveyardCards.push(copy('Forest', 'grave-forest', 1)) }
      const game = table(setup)
      expect(game.cast('Witherbloom Command', { }, { modeIndexes: [1, 2], modeTargets: { 1: { targetCardId: 'giant-2' }, 2: { targetCardId: 'bears-2' } } }).ok).toBe(false)
      expect(game.cast('Witherbloom Command', {}, { modeIndexes: [1, 2], modeTargets: { 1: { targetCardId: 'splitter-2' }, 2: { targetCardId: 'bears-2' } } }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('splitter-2')
      expect(stats(game, 'bears-2')).toEqual([-1, 1])
      const other = table(setup)
      expect(other.cast('Witherbloom Command', {}, { modeIndexes: [0, 3], modeTargets: { 0: { targetSeatId: 2 }, 3: { targetSeatId: 2 } } }).ok).toBe(true)
      other.resolve(['grave-forest'])
      expect(other.ids(1, 'handCards')).toContain('grave-forest')
      expect(other.seats[1].lifeTotal).toBe(18)
      expect(other.seats[0].lifeTotal).toBe(22)
      expect(other.seats[1].graveyardCards.length).toBe(4)
      const tough = table()
      expect(tough.cast('Witherbloom Command', {}, { modeIndexes: [1, 3], modeTargets: { 1: { targetCardId: 'jace-2' }, 3: { targetSeatId: 2 } } }).ok).toBe(false)
    })

    it('Gix\'s Command pumps, destroys small creatures, returns creature cards and makes each opponent sacrifice their strongest', () => {
      const setup = (copy: any, seats: any[]) => { seats[0].graveyardCards.push(copy('Grizzly Bears', 'grave-bears', 1), copy('Hill Giant', 'grave-giant', 1)) }
      const game = table(setup)
      expect(game.cast('Gix\'s Command', {}, { modeIndexes: [1, 3] }).ok).toBe(true)
      game.resolve(['giant-2'])
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(1)).toContain('giant-1')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).not.toContain('giant-2')
      const other = table(setup)
      expect(other.cast('Gix\'s Command', {}, { modeIndexes: [0, 2] }).ok).toBe(true)
      other.resolve(['bears-1', 'grave-bears,grave-giant'])
      expect(stats(other, 'bears-1')).toEqual([4, 4])
      expect(derived(other, 'bears-1').keywords).toContain('Lifelink')
      expect(other.ids(1, 'handCards')).toEqual(expect.arrayContaining(['grave-bears', 'grave-giant']))
    })

    it('Trystan\'s Command copies an Elf, returns permanent cards, destroys a creature or enchantment and pumps and untaps', () => {
      const setup = (copy: any, seats: any[]) => {
        seats[0].battlefieldCards.push(copy('Llanowar Elves', 'elf-1', 1))
        seats[0].graveyardCards.push(copy('Sol Ring', 'grave-ring', 1), copy('Pacifism', 'grave-pacifism', 1), copy('Dark Ritual', 'grave-ritual', 1))
      }
      const game = table(setup)
      expect(game.cast('Trystan\'s Command', {}, { modeIndexes: [0, 2], modeTargets: { 0: { targetCardId: 'bears-1' }, 2: { targetCardId: 'giant-2' } } }).ok).toBe(false)
      expect(game.cast('Trystan\'s Command', {}, { modeIndexes: [0, 2], modeTargets: { 0: { targetCardId: 'elf-1' }, 2: { targetCardId: 'pacifism-2' } } }).ok).toBe(true)
      game.resolve()
      expect(tokens(game, 1, 'Llanowar Elves')).toHaveLength(2)
      expect(game.ids(2)).not.toContain('pacifism-2')
      const other = table(setup)
      other.seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').rotation = 90
      expect(other.cast('Trystan\'s Command', {}, { modeIndexes: [1, 3], modeTargets: { 1: { targetCardIds: ['grave-ring', 'grave-pacifism'] }, 3: { targetSeatId: 1 } } }).ok).toBe(true)
      other.resolve()
      expect(other.ids(1, 'handCards')).toEqual(expect.arrayContaining(['grave-ring', 'grave-pacifism']))
      expect(stats(other, 'bears-1')).toEqual([5, 5])
      expect(permanent(other, 'bears-1').rotation).toBe(0)
      const dead = table(setup)
      expect(dead.cast('Trystan\'s Command', {}, { modeIndexes: [1, 3], modeTargets: { 1: { targetCardIds: ['grave-ritual'] }, 3: { targetSeatId: 1 } } }).ok).toBe(false)
    })

    it('Mardu Charm deals 4 damage, makes two first-strike Warriors, or has an opponent discard a noncreature nonland card', () => {
      const damage = table()
      expect(damage.cast('Mardu Charm', { targetCardId: 'jace-2' }, { modeIndexes: [0] }).ok).toBe(false)
      expect(damage.cast('Mardu Charm', { targetCardId: 'giant-2' }, { modeIndexes: [0] }).ok).toBe(true)
      damage.resolve()
      expect(damage.ids(2)).not.toContain('giant-2')
      const warriors = table()
      expect(warriors.cast('Mardu Charm', {}, { modeIndexes: [1] }).ok).toBe(true)
      warriors.resolve()
      const made = tokens(warriors, 1, 'Warrior')
      expect(made).toHaveLength(2)
      expect(derived(warriors, made[0].id).keywords).toContain('First strike')
      expect(stats(warriors, made[0].id)).toEqual([1, 1])
      const discard = table((copy, seats) => seats[1].handCards.push(copy('Grizzly Bears', 'h-bears', 2), copy('Forest', 'h-forest', 2), copy('Dark Ritual', 'h-ritual', 2)))
      expect(discard.cast('Mardu Charm', { targetSeatId: 1 }, { modeIndexes: [2] }).ok).toBe(false)
      expect(discard.cast('Mardu Charm', { targetSeatId: 2 }, { modeIndexes: [2] }).ok).toBe(true)
      discard.resolve(['h-ritual'])
      expect(discard.ids(2, 'graveyardCards')).toContain('h-ritual')
      expect(discard.ids(2, 'handCards')).toEqual(['h-bears', 'h-forest'])
    })

    it('Shatter the Source deals 6 damage to a creature, planeswalker or battle, or destroys an artifact', () => {
      const game = table()
      expect(game.cast('Shatter the Source', { targetCardId: 'ring-2' }, { modeIndexes: [0] }).ok).toBe(false)
      expect(game.cast('Shatter the Source', { targetCardId: 'giant-2' }, { modeIndexes: [0] }).ok).toBe(true)
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      const artifact = table()
      expect(artifact.cast('Shatter the Source', { targetCardId: 'giant-2' }, { modeIndexes: [1] }).ok).toBe(false)
      expect(artifact.cast('Shatter the Source', { targetCardId: 'ring-2' }, { modeIndexes: [1] }).ok).toBe(true)
      artifact.resolve()
      expect(artifact.ids(2)).not.toContain('ring-2')
    })

    it('Grizzly Fate makes two Bears, or four with seven cards in your graveyard', () => {
      const few = table()
      expect(few.cast('Grizzly Fate').ok).toBe(true)
      few.resolve()
      expect(tokens(few, 1, 'Bear')).toHaveLength(2)
      const threshold = table((copy, seats) => { for (let index = 0; index < 6; index += 1) seats[0].graveyardCards.push(copy('Island', `extra-${index}`, 1)) })
      expect(threshold.cast('Grizzly Fate').ok).toBe(true)
      threshold.resolve()
      expect(tokens(threshold, 1, 'Bear')).toHaveLength(4)
      expect(stats(threshold, tokens(threshold, 1, 'Bear')[0].id)).toEqual([2, 2])
    })

    it('Vengeful Regrowth returns up to three lands tapped and makes a Plant Warrior for each', () => {
      const setup = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Forest', 'g-forest-1', 1), copy('Forest', 'g-forest-2', 1), copy('Island', 'g-island', 1), copy('Swamp', 'g-swamp', 1))
      const game = table(setup)
      expect(game.cast('Vengeful Regrowth', { targetCardIds: ['grave-1'] }).ok).toBe(true)
      game.resolve()
      expect(tokens(game, 1, 'Plant Warrior')).toHaveLength(1)
      const many = table(setup)
      expect(many.cast('Vengeful Regrowth', { targetCardIds: ['g-forest-1', 'g-forest-2', 'g-island'] }).ok).toBe(true)
      many.resolve()
      expect(tokens(many, 1, 'Plant Warrior')).toHaveLength(3)
      expect(stats(many, tokens(many, 1, 'Plant Warrior')[0].id)).toEqual([4, 2])
      expect(derived(many, tokens(many, 1, 'Plant Warrior')[0].id).keywords).toContain('Reach')
      expect(permanent(many, 'g-forest-1').rotation).toBe(90)
      expect(many.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['g-swamp']))
      expect(many.cast('Vengeful Regrowth', { targetCardIds: ['g-forest-1', 'g-forest-2', 'g-island', 'g-swamp'] }).ok).toBe(false)
    })

    it('Riveteers Charm makes an opponent sacrifice their highest mana value permanent, exiles cards to play or exiles a graveyard', () => {
      const sacrifice = table()
      expect(sacrifice.cast('Riveteers Charm', { targetSeatId: 1 }, { modeIndexes: [0] }).ok).toBe(false)
      expect(sacrifice.cast('Riveteers Charm', { targetSeatId: 2 }, { modeIndexes: [0] }).ok).toBe(true)
      sacrifice.resolve(['giant-2'])
      expect(sacrifice.ids(2)).not.toContain('giant-2')
      expect(sacrifice.ids(2)).toContain('jace-2')
      const exile = table(library(['Grizzly Bears', 'Hill Giant', 'Island', 'Forest']))
      expect(exile.cast('Riveteers Charm', {}, { modeIndexes: [1] }).ok).toBe(true)
      exile.resolve()
      expect(exile.ids(1, 'exileCards')).toEqual(['lib-0', 'lib-1', 'lib-2'])
      expect(libraryIds(exile)).toEqual(['lib-3'])
      const graveyard = table()
      expect(graveyard.cast('Riveteers Charm', { targetSeatId: 2 }, { modeIndexes: [2] }).ok).toBe(true)
      graveyard.resolve()
      expect(graveyard.ids(2, 'graveyardCards')).toEqual([])
      expect(graveyard.ids(2, 'exileCards')).toContain('grave-2')
    })

    it('Lidless Gaze exiles the top card of each library for you to play', () => {
      const game = table(library(['Grizzly Bears', 'Forest']))
      game.seats[1].mainDeck = [game.copy('Hill Giant', 'opp-lib', 2)]
      expect(game.cast('Lidless Gaze').ok).toBe(true)
      game.resolve()
      expect(game.ids(1, 'exileCards')).toContain('lib-0')
      expect(game.ids(2, 'exileCards')).toEqual([])
      expect(game.ids(1, 'exileCards')).toContain('opp-lib')
      expect(libraryIds(game)).toEqual(['lib-1'])
      expect(game.seats[1].mainDeck).toHaveLength(0)
    })

    it('Zimone\'s Experiment puts revealed lands onto the battlefield tapped and creatures into your hand', () => {
      const game = table(library(['Forest', 'Grizzly Bears', 'Island', 'Hill Giant', 'Sol Ring', 'Swamp']))
      expect(game.cast('Zimone\'s Experiment').ok).toBe(true)
      game.resolve(['lib-0,lib-1'])
      expect(game.ids(1)).toContain('lib-0')
      expect(permanent(game, 'lib-0').rotation).toBe(90)
      expect(game.ids(1, 'handCards')).toContain('lib-1')
      expect(game.ids(1)).not.toContain('lib-2')
      expect(libraryIds(game)).toHaveLength(4)
      expect(libraryIds(game).sort()).toEqual(['lib-2', 'lib-3', 'lib-4', 'lib-5'])
      const refused = table(library(['Forest', 'Grizzly Bears', 'Island', 'Hill Giant', 'Sol Ring', 'Swamp']))
      expect(refused.cast('Zimone\'s Experiment').ok).toBe(true)
      refused.resolve(['lib-0'])
      expect(refused.ids(1)).toContain('lib-0')
      expect(refused.ids(1, 'handCards')).not.toContain('lib-1')
      expect(refused.ids(1)).not.toContain('lib-4')
      expect(libraryIds(refused)).toHaveLength(5)
    })

    it('Perplex counters a spell unless its controller discards their hand', () => {
      const decline = table()
      expect(decline.cast('Perplex', {}).ok).toBe(false)
      expect(decline.castAs(2, 'Dark Ritual').ok).toBe(true)
      decline.seats[1].handCards.push(decline.copy('Island', 'h1', 2), decline.copy('Forest', 'h2', 2))
      expect(decline.cast('Perplex', { stackObjectId: decline.state.stack[0].id }).ok).toBe(true)
      decline.resolve(['no'])
      expect(decline.ids(2, 'graveyardCards')).toContain('Dark Ritual-card-2')
      expect(decline.ids(2, 'handCards')).toEqual(['h1', 'h2'])
      const discard = table()
      expect(discard.castAs(2, 'Dark Ritual').ok).toBe(true)
      discard.seats[1].handCards.push(discard.copy('Island', 'h1', 2), discard.copy('Forest', 'h2', 2))
      expect(discard.cast('Perplex', { stackObjectId: discard.state.stack[0].id }).ok).toBe(true)
      discard.resolve(['yes'])
      expect(discard.ids(2, 'handCards')).toEqual([])
      expect(discard.ids(2, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
    })
  })
})
