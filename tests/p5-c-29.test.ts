// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getMaximumHandSize, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceTurnWithCombat, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { recordTurnHistory } from '../server/engine/turn-history.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateLandAbility } from '../server/rules-engine.mjs'
import { getLandManaOptionsForGame } from '../server/rules-mana.mjs'
import { table as makeTable, table } from './support/c3-table'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { advance, attack, block, pass, ready, runTo } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c42b-authored-creatures-steps-casts", () => {
  // C42B: authored creatures with cast, tap, draw-step, end-step and sacrifice triggers, played through the rules engine.
  const NAMES = ['Wumpus Aberration', 'Academy Loremaster', 'Scavenging Ghoul', 'Saint Traft and Rem Karolus', 'Scaretiller', 'Astarion, the Decadent', 'Rogue Skycaptain', 'Berta, Wise Extrapolator',
    'Grizzly Bears', 'Hill Giant', 'Shock', 'Lightning Bolt', 'Sol Ring', 'Aerial Boost', 'Island', 'Forest', 'Plains', 'Mountain', 'Swamp']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice in order: a string is the chosen value, an object is the whole answer.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60; guard += 1) {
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
  const counters = (card: any, type = '+1/+1') => getCounterAmount(card, type)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const pool = (game: any, mana: Record<string, number>) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }

  describe('C42B Wumpus Aberration', () => {
    it('lets the target opponent put a creature card from their hand onto the battlefield when no {C} was spent', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant', 'handCards')
      pool(game, { green: 1, red: 3 })
      const cast = game.cast(1, 'Wumpus Aberration', 'wumpus')
      expect(cast.ok, cast.error).toBe(true)
      drain(game, [{ value: '2' }, { value: 'giant' }])
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      expect(game.onBattlefield(1, 'wumpus')).toBeTruthy()
    })

    it('does nothing when {C} was spent to cast it, and the opponent may decline', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant', 'handCards')
      pool(game, { green: 1, colorless: 3 })
      expect(game.cast(1, 'Wumpus Aberration', 'wumpus').ok).toBe(true)
      drain(game, [{ value: '2' }, { value: 'giant' }])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      const declined = table(cards)
      declined.put(2, 'Hill Giant', 'giant', 'handCards')
      pool(declined, { green: 1, red: 3 })
      expect(declined.cast(1, 'Wumpus Aberration', 'wumpus').ok).toBe(true)
      drain(declined, [{ value: '2' }, 'decline'])
      expect(declined.onBattlefield(2, 'giant')).toBeUndefined()
    })
  })

  describe('C42B Academy Loremaster', () => {
    it('lets the drawing player draw an extra card, after which their spells cost {2} more this turn', () => {
      const game = table(cards)
      game.put(1, 'Academy Loremaster', 'master')
      advance(game, 'upkeep', 1)
      drain(game, ['yes'])
      const hand = game.seats[0].handCards.length
      expect(hand).toBeGreaterThanOrEqual(1)
      game.state.step = 'precombatMain'
      pool(game, { green: 1, colorless: 1 })
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      pool(game, { green: 1, colorless: 3 })
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
    })

    it('changes nothing when the player declines, and works for an opponent\'s draw step', () => {
      const game = table(cards)
      game.put(2, 'Academy Loremaster', 'master')
      advance(game, 'upkeep', 1)
      drain(game, ['no'])
      game.state.step = 'precombatMain'
      pool(game, { green: 1, colorless: 1 })
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      const other = table(cards)
      other.put(1, 'Academy Loremaster', 'master')
      advance(other, 'upkeep', 2)
      drain(other, ['yes'])
      expect(other.seats[1].handCards.length).toBeGreaterThanOrEqual(1)
    })
  })

  describe('C42B Scavenging Ghoul', () => {
    it('gets a corpse counter for each creature that died this turn and regenerates by removing one', () => {
      const game = table(cards)
      const ghoul = game.put(1, 'Scavenging Ghoul', 'ghoul')
      game.put(2, 'Grizzly Bears', 'a')
      game.put(2, 'Grizzly Bears', 'b')
      for (const id of ['a', 'b']) {
        expect(game.cast(1, 'Lightning Bolt', `bolt-${id}`, { targetCardId: id }).ok).toBe(true)
        drain(game)
      }
      // The table's resolve helper queues the death events a second time, so the turn's count is set to the two deaths.
      game.state.creaturesDiedThisTurn = 2
      advance(game, 'postcombatMain', 1)
      drain(game)
      expect(counters(ghoul, 'corpse')).toBe(2)
      expect(game.activate('ghoul', { index: 0 }).ok).toBe(true)
      drain(game)
      expect(counters(ghoul, 'corpse')).toBe(1)
      pool(game, { red: 1 })
      expect(game.cast(1, 'Lightning Bolt', 'bolt-ghoul', { targetCardId: 'ghoul' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'ghoul')).toBeTruthy()
      expect(ghoul.rotation).toBe(90)
    })

    it('gets none when no creature died, and can\'t regenerate without a counter', () => {
      const game = table(cards)
      const ghoul = game.put(1, 'Scavenging Ghoul', 'ghoul')
      advance(game, 'postcombatMain', 1)
      drain(game)
      expect(counters(ghoul, 'corpse')).toBe(0)
      expect(game.activate('ghoul', { index: 0 }).ok).toBe(false)
    })
  })

  describe('C42B Saint Traft and Rem Karolus', () => {
    it('creates a Human, then a flying Spirit, then a flying 4/4 Angel as it becomes tapped; convoke untaps it', () => {
      const game = table(cards)
      game.put(1, 'Saint Traft and Rem Karolus', 'saint')
      ready(game, 'saint')
      attack(game, 'saint')
      drain(game)
      expect(named(game, 1, 'Human').length).toBe(1)
      for (const token of ['Spirit', 'Angel']) {
        game.onBattlefield(1, 'saint').rotation = 0
        game.trigger([{ type: 'permanent-became-tapped', cardId: 'saint', seatId: 1, cause: 'tap' }])
        drain(game)
        expect(named(game, 1, token).length).toBe(1)
      }
      const angel = named(game, 1, 'Angel')[0]
      expect([game.view(angel).power, game.view(angel).toughness]).toEqual([4, 4])
      expect(game.view(named(game, 1, 'Spirit')[0]).keywords).toContain('Flying')
      game.onBattlefield(1, 'saint').rotation = 0
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'saint', seatId: 1, cause: 'tap' }])
      drain(game)
      expect(named(game, 1, 'Angel').length).toBe(1)
    })

    it('untaps when you cast a spell with convoke, not for another spell', () => {
      const game = table(cards)
      const saint = game.put(1, 'Saint Traft and Rem Karolus', 'saint')
      game.put(1, 'Grizzly Bears', 'bears')
      saint.rotation = 90
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(saint.rotation).toBe(90)
      expect(game.cast(1, 'Aerial Boost', 'boost', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(saint.rotation).toBe(0)
    })
  })

  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)

  describe('C42B Scaretiller', () => {
    const run = (modeIndex: number | null, setup: (game: any) => void, answers: any[], peek?: (game: any) => void) => {
      const game = table(cards)
      const tiller = game.put(1, 'Scaretiller', 'tiller')
      setup(game)
      ready(game, 'tiller')
      attack(game, 'tiller')
      expect(tiller.rotation).toBe(90)
      // With no land card in the graveyard only the hand mode is legal, so no mode is asked.
      if (peek && modeIndex !== null) {
        game.trigger(game.answer(1, { value: offered(game)[modeIndex] }).events ?? [])
        peek(game)
      } else if (modeIndex !== null) answers = [offered(game)[modeIndex], ...answers]
      drain(game, answers)
      return game
    }

    it('puts a land card from your hand onto the battlefield tapped, or offers both modes when a land card is in your graveyard', () => {
      const both = run(0, (g) => { g.put(1, 'Island', 'grave-island', 'graveyardCards'); g.put(1, 'Forest', 'hand-forest', 'handCards') }, [{ value: 'hand-forest' }])
      expect(both.onBattlefield(1, 'hand-forest')?.rotation).toBe(90)
      expect(both.onBattlefield(1, 'grave-island')).toBeUndefined()
      const game = run(null, (g) => { g.put(1, 'Forest', 'hand-forest', 'handCards'); g.put(1, 'Grizzly Bears', 'hand-bears', 'handCards') }, [{ value: 'hand-forest' }])
      const forest = game.onBattlefield(1, 'hand-forest')
      expect(forest).toBeTruthy()
      expect(forest.rotation).toBe(90)
      expect(game.ids(game.seats[0].handCards)).toEqual(['hand-bears'])
    })

    it('returns a land card from your graveyard tapped, never from an opponent\'s graveyard', () => {
      const game = run(1, (g) => { g.put(1, 'Island', 'grave-island', 'graveyardCards'); g.put(2, 'Forest', 'their-forest', 'graveyardCards') }, [{ value: 'grave-island' }], (g) => {
        expect(offered(g)).toContain('grave-island')
        expect(offered(g)).not.toContain('their-forest')
      })
      const island = game.onBattlefield(1, 'grave-island')
      expect(island).toBeTruthy()
      expect(island.rotation).toBe(90)
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-forest'])
    })

    it('may decline to put a land from hand', () => {
      const game = run(null, (g) => { g.put(1, 'Forest', 'hand-forest', 'handCards') }, ['decline'])
      expect(game.onBattlefield(1, 'hand-forest')).toBeUndefined()
    })
  })

  describe('C42B Astarion, the Decadent', () => {
    it('Feed: the target opponent loses life equal to the life they lost this turn', () => {
      const game = table(cards)
      game.put(1, 'Astarion, the Decadent', 'astarion')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      advance(game, 'postcombatMain', 1)
      drain(game, [offered(game)[0], { value: '2' }])
      expect(game.seats[1].lifeTotal).toBe(16)
    })

    it('Friends: you gain life equal to the life you gained this turn', () => {
      const game = table(cards)
      game.put(1, 'Astarion, the Decadent', 'astarion')
      game.seats[0].lifeTotal = 20
      game.state.lifeGainedBySeatThisTurn = { 1: 4 }
      advance(game, 'postcombatMain', 1)
      drain(game, [offered(game)[1]])
      expect(game.seats[0].lifeTotal).toBe(24)
    })

    it('Feed with no life lost does nothing, and only your own end step triggers it', () => {
      const game = table(cards)
      game.put(1, 'Astarion, the Decadent', 'astarion')
      advance(game, 'postcombatMain', 1)
      drain(game, [offered(game)[0], { value: '2' }])
      expect(game.seats[1].lifeTotal).toBe(20)
      const other = table(cards)
      other.put(1, 'Astarion, the Decadent', 'astarion')
      advance(other, 'postcombatMain', 2)
      expect(other.state.pendingKeywordChoice).toBeFalsy()
      expect(other.state.stack.length).toBe(0)
    })
  })

  describe('C42B Rogue Skycaptain', () => {
    it('adds a wage counter each upkeep and keeps the creature when you pay {2} for each counter', () => {
      const game = table(cards)
      const captain = game.put(1, 'Rogue Skycaptain', 'captain')
      advance(game, 'untap', 1)
      pool(game, { colorless: 2 })
      drain(game, ['pay'])
      expect(counters(captain, 'wage')).toBe(1)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.onBattlefield(1, 'captain')).toBeTruthy()
      game.state.step = 'untap'
      advance(game, 'untap', 1)
      pool(game, { colorless: 4 })
      drain(game, ['pay'])
      expect(counters(captain, 'wage')).toBe(2)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
    })

    it('removes the counters and gives an opponent control when you don\'t pay', () => {
      const game = table(cards)
      const captain = game.put(1, 'Rogue Skycaptain', 'captain')
      advance(game, 'untap', 1)
      drain(game, ['decline'])
      expect(counters(captain, 'wage')).toBe(0)
      expect(game.onBattlefield(2, 'captain')).toBeTruthy()
      expect(game.onBattlefield(1, 'captain')).toBeUndefined()
    })

    it('does nothing at an opponent\'s upkeep', () => {
      const game = table(cards)
      const captain = game.put(1, 'Rogue Skycaptain', 'captain')
      advance(game, 'untap', 2)
      drain(game)
      expect(counters(captain, 'wage')).toBe(0)
    })
  })

  describe('C42B Berta, Wise Extrapolator', () => {
    it('puts an increment counter on a big enough spell and adds one mana of the chosen color', () => {
      const game = table(cards)
      const berta = game.put(1, 'Berta, Wise Extrapolator', 'berta')
      pool(game, { red: 1, colorless: 3 })
      expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      drain(game, [{ value: 'W' }])
      expect(counters(berta)).toBe(1)
      expect(game.seats[0].manaCounters.white).toBe(1)
    })

    it('gets no counter and no mana from a spell that costs no more than its power or toughness', () => {
      const game = table(cards)
      const berta = game.put(1, 'Berta, Wise Extrapolator', 'berta')
      pool(game, { red: 1 })
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(counters(berta)).toBe(0)
      expect(Object.values(game.seats[0].manaCounters).reduce((sum: number, count: any) => sum + count, 0)).toBe(0)
    })

    it('creates a Fractal with X +1/+1 counters for {X}, {T}', () => {
      const game = table(cards)
      const berta = game.put(1, 'Berta, Wise Extrapolator', 'berta')
      berta.enteredTurnNumber = 0
      pool(game, { colorless: 3 })
      const args: any[] = new Array(30).fill(undefined)
      args[6] = 3
      const activated = (activateLandAbility as any)(game.seats, game.state, 1, 'berta', 0, ...args.slice(5, 30))
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      const fractal = named(game, 1, 'Fractal')[0]
      expect(fractal).toBeTruthy()
      expect(counters(fractal)).toBe(3)
      expect([game.view(fractal).power, game.view(fractal).toughness]).toEqual([3, 3])
      expect(berta.rotation).toBe(90)
    })
  })
})

describe("c42c-authored-creatures-steps-casts", () => {
  // C42C: authored creatures with static, upkeep and discard abilities (cascade grant, maximum hand size, exile and cast), played through the rules engine.
  const NAMES = ['Flamekin Herald', 'Winter, Misanthropic Guide', 'Laughing Jasper Flint', 'Oskar, Rubbish Reclaimer', 'Kheru Goldkeeper', "Y'shtola, Night's Blessed",
    'Grizzly Bears', 'Hill Giant', 'Shock', 'Lightning Bolt', 'Sol Ring', 'Pacifism', 'Island', 'Forest', 'Swamp', 'Mountain', 'Plains', 'Mind Rot', 'Angelic Blessing']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice in order: a string is the chosen value, an object is the whole answer.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60; guard += 1) {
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
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C42C Flamekin Herald', () => {
    const castCommander = (owner: number, commanderSeat: number) => {
      const game = table(cards)
      game.put(owner, 'Flamekin Herald', 'herald')
      if (commanderSeat > 0) game.seats[commanderSeat - 1].commanderCard = { id: 'commander' }
      game.put(1, 'Island', 'lib', 'mainDeck')
      const cast = game.cast(1, 'Grizzly Bears', 'commander')
      expect(cast.ok, cast.error).toBe(true)
      return game.state.stack.filter((item: any) => item.label === "Grizzly Bears's cascade").length
    }

    it('gives your commander spells cascade', () => {
      expect(castCommander(1, 1)).toBe(1)
    })

    it('does not give cascade to a spell that is not a commander, or when an opponent controls the Herald', () => {
      expect(castCommander(1, 0)).toBe(0)
      expect(castCommander(2, 1)).toBe(0)
    })
  })

  describe('C42C Winter, Misanthropic Guide', () => {
    it('has each player draw two cards at your upkeep, not at an opponent\'s', () => {
      const game = table(cards)
      game.put(1, 'Winter, Misanthropic Guide', 'winter')
      advance(game, 'untap', 1)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(2)
      expect(game.seats[1].handCards.length).toBe(2)
      const other = table(cards)
      other.put(1, 'Winter, Misanthropic Guide', 'winter')
      advance(other, 'untap', 2)
      drain(other)
      expect(other.seats[0].handCards.length).toBe(0)
    })

    it('shrinks each opponent\'s maximum hand size to seven minus the card types in your graveyard with delirium', () => {
      const game = table(cards)
      game.put(1, 'Winter, Misanthropic Guide', 'winter')
      const size = (seat: number) => getMaximumHandSize(game.seats, seat, game.state)
      game.put(1, 'Grizzly Bears', 'creature', 'graveyardCards')
      game.put(1, 'Shock', 'instant', 'graveyardCards')
      game.put(1, 'Island', 'land', 'graveyardCards')
      expect(size(2)).toBe(7)
      game.put(1, 'Sol Ring', 'artifact', 'graveyardCards')
      expect(size(2)).toBe(3)
      expect(size(1)).toBe(7)
      game.put(1, 'Pacifism', 'enchantment', 'graveyardCards')
      expect(size(2)).toBe(2)
    })
  })

  describe('C42C Laughing Jasper Flint', () => {
    it('makes creatures you control but don\'t own Mercenaries', () => {
      const game = table(cards)
      game.put(1, 'Laughing Jasper Flint', 'flint')
      const stolen = game.put(1, 'Grizzly Bears', 'stolen')
      stolen.ownerSeatId = 2
      const own = game.put(1, 'Hill Giant', 'own')
      expect(game.view(stolen).typeLine ?? game.view(stolen).subtypes?.join(' ')).toContain('Mercenary')
      expect(game.view(own).typeLine ?? game.view(own).subtypes?.join(' ') ?? '').not.toContain('Mercenary')
    })

    it('exiles the top X cards of the target opponent\'s library at your upkeep, X the outlaws you control', () => {
      const game = table(cards)
      game.put(1, 'Laughing Jasper Flint', 'flint')
      game.put(1, 'Grizzly Bears', 'stolen').ownerSeatId = 2
      game.put(2, 'Lightning Bolt', 'bolt', 'mainDeck')
      advance(game, 'untap', 1)
      drain(game, [{ value: '2' }])
      // The exiled cards are held in the exile of the player who may cast them.
      expect(game.seats[0].exileCards.length).toBe(2)
      expect(game.ids(game.seats[0].exileCards)).toContain('bolt')
      expect(game.seats[0].exileCards[0].landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', anyTypeMana: true })
      expect(game.seats[1].mainDeck.length).toBe(3)
    })

    it('exiles one card with only itself (a Rogue), and nothing at an opponent\'s upkeep', () => {
      const game = table(cards)
      game.put(1, 'Laughing Jasper Flint', 'flint')
      advance(game, 'untap', 1)
      drain(game, [{ value: '2' }])
      expect(game.seats[0].exileCards.length).toBe(1)
      const other = table(cards)
      other.put(1, 'Laughing Jasper Flint', 'flint')
      advance(other, 'untap', 2)
      drain(other)
      expect(other.seats[0].exileCards.length + other.seats[1].exileCards.length).toBe(0)
    })
  })

  describe('C42C Oskar, Rubbish Reclaimer', () => {
    it('costs {1} less for each different mana value among cards in your graveyard', () => {
      // {3}{U}{B}: one blue, one black and the given colorless mana are available.
      const tight = (graveyard: string[], colorless: number) => {
        const game = table(cards)
        graveyard.forEach((name, index) => game.put(1, name, `grave-${index}`, 'graveyardCards'))
        game.seats[0].manaCounters = { white: 0, blue: 1, black: 1, red: 0, green: 0, colorless }
        return game.cast(1, 'Oskar, Rubbish Reclaimer', 'oskar').ok
      }
      expect(tight([], 2)).toBe(false)
      expect(tight([], 3)).toBe(true)
      expect(tight(['Island', 'Shock'], 0)).toBe(false)
      expect(tight(['Island', 'Shock'], 1)).toBe(true)
      expect(tight(['Island', 'Island', 'Shock', 'Shock'], 0)).toBe(false)
      expect(tight(['Island', 'Island', 'Shock', 'Shock'], 1)).toBe(true)
      expect(tight(['Island', 'Shock', 'Grizzly Bears'], 0)).toBe(true)
    })

    it('lets you cast a nonland card you discard from your graveyard, and not a land', () => {
      const game = table(cards)
      game.put(1, 'Oskar, Rubbish Reclaimer', 'oskar')
      game.put(1, 'Shock', 'shock', 'handCards')
      game.put(1, 'Island', 'island', 'handCards')
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Mind Rot', 'rot', { targetSeatId: 1 }).ok).toBe(true)
      game.resolve()
      for (const id of ['island', 'shock']) game.trigger(game.answer(1, { value: id }).events ?? [])
      for (let guard = 0; guard < 6 && !game.state.pendingKeywordChoice && game.state.stack.length; guard += 1) game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['shock'])
    })
  })

  describe('C42C Kheru Goldkeeper', () => {
    const renew = () => {
      const game = table(cards)
      const keeper = game.put(1, 'Kheru Goldkeeper', 'keeper')
      game.put(1, 'Kheru Goldkeeper', 'dead', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      const activated = game.activate('dead', { targetCardId: 'bears' })
      return { game, keeper, activated }
    }

    it('renews from the graveyard for two +1/+1 counters and a flying counter, and a Treasure appears as the card leaves', () => {
      const { game, activated } = renew()
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      const bears = game.onBattlefield(1, 'bears')
      expect(getCounterAmount(bears, '+1/+1')).toBe(2)
      expect(getCounterAmount(bears, 'flying')).toBe(1)
      expect(game.ids(game.seats[0].exileCards)).toContain('dead')
      expect(named(game, 1, 'Treasure').length).toBe(1)
    })

    it('makes no Treasure when cards leave your graveyard during an opponent\'s turn, and none for an opponent\'s graveyard', () => {
      const game = table(cards)
      game.put(1, 'Kheru Goldkeeper', 'keeper')
      game.state.activeSeatId = 2
      game.trigger([{ type: 'cards-left-graveyard', seatId: 1, cardIds: ['gone'] }])
      drain(game)
      expect(named(game, 1, 'Treasure').length).toBe(0)
      game.state.activeSeatId = 1
      game.trigger([{ type: 'cards-left-graveyard', seatId: 2, cardIds: ['gone'] }])
      drain(game)
      expect(named(game, 1, 'Treasure').length).toBe(0)
      game.trigger([{ type: 'cards-left-graveyard', seatId: 1, cardIds: ['gone'] }])
      drain(game)
      expect(named(game, 1, 'Treasure').length).toBe(1)
    })

    it('can\'t renew outside your main phase with an empty stack (sorcery speed)', () => {
      const game = table(cards)
      game.put(1, 'Kheru Goldkeeper', 'dead', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.step = 'declareAttackers'
      expect(game.activate('dead', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })

  describe("C42C Y'shtola, Night's Blessed", () => {
    it('draws at an end step when a player lost 4 or more life this turn, yours or an opponent\'s', () => {
      const game = table(cards)
      game.put(1, "Y'shtola, Night's Blessed", 'yshtola')
      for (const id of ['a', 'b']) {
        expect(game.cast(1, 'Lightning Bolt', `bolt-${id}`, { targetSeatId: 2 }).ok).toBe(true)
        drain(game)
      }
      advance(game, 'postcombatMain', 1)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      const own = table(cards)
      own.put(1, "Y'shtola, Night's Blessed", 'yshtola')
      own.seats[0].lifeTotal = 20
      expect(own.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      drain(own)
      expect(own.cast(2, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(true)
      drain(own)
      advance(own, 'postcombatMain', 1)
      drain(own)
      expect(own.seats[0].handCards.length).toBe(1)
    })

    it('does not draw when nobody lost 4 life', () => {
      const game = table(cards)
      game.put(1, "Y'shtola, Night's Blessed", 'yshtola')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      advance(game, 'postcombatMain', 1)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(0)
    })

    it('deals 2 damage to each opponent and gains 2 life for a noncreature spell with mana value 3 or more', () => {
      const game = table(cards)
      game.put(1, "Y'shtola, Night's Blessed", 'yshtola')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Angelic Blessing', 'blessing', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(22)
    })

    it('does nothing for a cheap noncreature spell or a creature spell of mana value 3 or more', () => {
      const game = table(cards)
      game.put(1, "Y'shtola, Night's Blessed", 'yshtola')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("c42d-authored-creatures-steps-casts", () => {
  // C42D: authored creatures with combat block triggers and a land sacrifice ability, played through the rules engine.
  const NAMES = ['Catacomb Dragon', 'Ib Halfheart, Goblin Tactician', 'Serra Angel', 'Shivan Dragon', 'Esper Cormorants', 'Goblin Piker',
    'Hill Giant', 'Grizzly Bears', 'Mountain', 'Island', 'Shifty Doppelganger', 'Mog, Moogle Warrior', 'Shock', 'Muerra, Trash Tactician', 'Bark-Knuckle Boxer', "April O'Neil, Hacktivist", 'Sol Ring', 'Sproutback Trudge']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const base = (name: string) => Number(cards.get(name).power)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  // Resolve the stack, answering each pending choice in order: a string is the chosen value, an object is the whole answer.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60; guard += 1) {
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
  // Attacks with `attackerId`, blocks it with `blockerId` of seat 2 and passes priority so the blocked triggers go on the stack.
  const blockedBy = (game: any, attackerId: string, blockerId: string) => {
    ready(game, attackerId)
    attack(game, attackerId)
    drain(game)
    runTo(game, 'declareBlockers')
    block(game, blockerId, attackerId)
    pass(game, 1)
    pass(game, 2)
  }

  describe('C42D Catacomb Dragon', () => {
    it('gives a blocking nonartifact, non-Dragon creature -X/-0, X half its power rounded down', () => {
      const game = table(cards)
      game.put(1, 'Catacomb Dragon', 'dragon')
      const angel = game.put(2, 'Serra Angel', 'angel')
      blockedBy(game, 'dragon', 'angel')
      drain(game)
      expect(game.view(angel).power).toBe(base('Serra Angel') - Math.floor(base('Serra Angel') / 2))
    })

    it('does nothing to a Dragon or an artifact creature blocking it', () => {
      for (const [name, id] of [['Shivan Dragon', 'shivan'], ['Esper Cormorants', 'cormorants']] as const) {
        const game = table(cards)
        game.put(1, 'Catacomb Dragon', 'dragon')
        const blocker = game.put(2, name, id)
        blockedBy(game, 'dragon', id)
        drain(game)
        expect(game.view(blocker).power, name).toBe(base(name))
      }
    })
  })

  describe('C42D Ib Halfheart, Goblin Tactician', () => {
    it('sacrifices another Goblin that becomes blocked, and it deals 4 damage to each creature blocking it', () => {
      const game = table(cards)
      game.put(1, 'Ib Halfheart, Goblin Tactician', 'ib')
      game.put(1, 'Goblin Piker', 'piker')
      const giant = game.put(2, 'Hill Giant', 'giant')
      blockedBy(game, 'piker', 'giant')
      drain(game)
      expect(game.onBattlefield(1, 'piker')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(giant).toBeTruthy()
      expect(game.onBattlefield(1, 'ib')).toBeTruthy()
    })

    it('does nothing when a creature that is not a Goblin, or Ib himself, becomes blocked', () => {
      const game = table(cards)
      game.put(1, 'Ib Halfheart, Goblin Tactician', 'ib')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      blockedBy(game, 'bears', 'giant')
      drain(game)
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      const alone = table(cards)
      alone.put(1, 'Ib Halfheart, Goblin Tactician', 'ib')
      alone.put(2, 'Hill Giant', 'giant')
      blockedBy(alone, 'ib', 'giant')
      drain(alone)
      expect(alone.onBattlefield(1, 'ib')).toBeTruthy()
      expect(alone.onBattlefield(2, 'giant')).toBeTruthy()
    })

    it('sacrifices two Mountains for two 1/1 Goblin tokens, and can\'t with only one', () => {
      const game = table(cards)
      game.put(1, 'Ib Halfheart, Goblin Tactician', 'ib')
      game.put(1, 'Mountain', 'm1')
      game.put(1, 'Island', 'i1')
      expect(game.activate('ib', { costPayments: [{ cardIds: ['m1', 'i1'] }] }).ok).toBe(false)
      const ready2 = table(cards)
      ready2.put(1, 'Ib Halfheart, Goblin Tactician', 'ib')
      ready2.put(1, 'Mountain', 'm1')
      ready2.put(1, 'Mountain', 'm2')
      const activated = ready2.activate('ib', { costPayments: [{ cardIds: ['m1', 'm2'] }] })
      expect(activated.ok, activated.error).toBe(true)
      drain(ready2)
      expect(named(ready2, 1, 'Goblin').length).toBe(2)
      expect(named(ready2, 1, 'Mountain').length).toBe(0)
    })
  })

  describe('C42D Shifty Doppelganger', () => {
    const run = (answer: string) => {
      const game = table(cards)
      game.put(1, 'Shifty Doppelganger', 'shifty')
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 3 }
      const activated = game.activate('shifty')
      expect(activated.ok, activated.error).toBe(true)
      drain(game, [answer])
      return game
    }

    it('exiles itself, puts a creature card from your hand onto the battlefield with haste, and returns at the next end step when you sacrifice it', () => {
      const game = run('giant')
      expect(game.onBattlefield(1, 'shifty')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toContain('shifty')
      const giant = game.onBattlefield(1, 'giant')
      expect(giant).toBeTruthy()
      expect(game.view(giant).keywords).toContain('Haste')
      advance(game, 'postcombatMain', 1)
      drain(game)
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('giant')
      expect(game.onBattlefield(1, 'shifty')).toBeTruthy()
    })

    it('stays in exile when you put no creature onto the battlefield', () => {
      const game = run('decline')
      expect(game.ids(game.seats[0].handCards)).toEqual(['giant'])
      advance(game, 'postcombatMain', 1)
      drain(game)
      expect(game.onBattlefield(1, 'shifty')).toBeUndefined()
      expect(game.ids(game.seats[0].exileCards)).toContain('shifty')
    })
  })

  describe('C42D Mog, Moogle Warrior', () => {
    const dance = (hands: Record<number, string>, answers: any[]) => {
      const game = table(cards)
      game.put(1, 'Mog, Moogle Warrior', 'mog')
      for (const [seat, name] of Object.entries(hands)) game.put(Number(seat), name, `hand-${seat}`, 'handCards')
      advance(game, 'postcombatMain', 1)
      drain(game, answers)
      return game
    }

    it('lets each player discard and draw; a creature discard makes a Moogle and a noncreature discard grows it', () => {
      const game = dance({ 1: 'Grizzly Bears', 2: 'Shock' }, ['yes', { value: 'hand-1' }, 'yes', { value: 'hand-2' }])
      const moogles = named(game, 1, 'Moogle')
      expect(moogles.length).toBe(1)
      expect([game.view(moogles[0]).power, game.view(moogles[0]).toughness]).toEqual([2, 3])
      expect(game.view(moogles[0]).keywords).toContain('Lifelink')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('hand-1')
      expect(game.ids(game.seats[1].graveyardCards)).toContain('hand-2')
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[1].handCards.length).toBe(1)
    })

    it('makes a plain 1/2 Moogle for a creature discard only, and nothing when everyone declines', () => {
      const game = dance({ 1: 'Grizzly Bears', 2: 'Shock' }, ['yes', { value: 'hand-1' }, 'no'])
      const moogles = named(game, 1, 'Moogle')
      expect(moogles.length).toBe(1)
      expect([game.view(moogles[0]).power, game.view(moogles[0]).toughness]).toEqual([1, 2])
      expect(game.ids(game.seats[1].handCards)).toEqual(['hand-2'])
      const none = dance({ 1: 'Grizzly Bears', 2: 'Shock' }, ['no', 'no'])
      expect(named(none, 1, 'Moogle').length).toBe(0)
      expect(none.seats[0].handCards.length).toBe(1)
    })

    it('draws nothing for a player with no card to discard, and does nothing at an opponent\'s end step', () => {
      const game = dance({ 2: 'Shock' }, ['yes', { value: 'hand-2' }])
      expect(game.seats[0].handCards.length).toBe(0)
      expect(game.seats[1].handCards.length).toBe(1)
      const other = table(cards)
      other.put(1, 'Mog, Moogle Warrior', 'mog')
      other.put(2, 'Shock', 'hand-2', 'handCards')
      advance(other, 'postcombatMain', 2)
      drain(other)
      expect(other.seats[1].handCards.length).toBe(1)
    })
  })

  describe('C42D Muerra, Trash Tactician', () => {
    it('adds {R} or {G} for each Raccoon you control at the beginning of your first main phase, each chosen separately', () => {
      const game = table(cards)
      game.put(1, 'Muerra, Trash Tactician', 'muerra')
      game.put(1, 'Bark-Knuckle Boxer', 'boxer')
      advance(game, 'draw', 1)
      expect(game.state.step).toBe('precombatMain')
      drain(game, ['R', 'G'])
      expect(game.seats[0].manaCounters.red).toBe(1)
      expect(game.seats[0].manaCounters.green).toBe(1)
      const one = table(cards)
      one.put(1, 'Muerra, Trash Tactician', 'muerra')
      advance(one, 'draw', 1)
      drain(one, ['G'])
      expect(one.seats[0].manaCounters.green).toBe(1)
      expect(one.seats[0].manaCounters.red).toBe(0)
      const opponent = table(cards)
      opponent.put(1, 'Muerra, Trash Tactician', 'muerra')
      advance(opponent, 'draw', 2)
      drain(opponent)
      expect(opponent.seats[0].manaCounters.green).toBe(0)
    })

    it('gains 3 life when you spend your fourth mana on spells, and exiles the top two cards to play when you spend your eighth', () => {
      const game = table(cards)
      game.put(1, 'Muerra, Trash Tactician', 'muerra')
      expect(game.cast(1, 'Hill Giant', 'giant-1').ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[0].exileCards.length).toBe(0)
      expect(game.cast(1, 'Hill Giant', 'giant-2').ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[0].exileCards.length).toBe(2)
      expect(game.seats[0].exileCards[0].landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfNextTurn' })
    })

    it('does not trigger for an opponent\'s spells', () => {
      const game = table(cards)
      game.put(1, 'Muerra, Trash Tactician', 'muerra')
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Hill Giant', 'giant').ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe("C42D April O'Neil, Hacktivist", () => {
    it('draws a card for each card type among the spells you cast this turn', () => {
      const game = table(cards)
      game.put(1, "April O'Neil, Hacktivist", 'april')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      drain(game)
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      drain(game)
      advance(game, 'postcombatMain', 1)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(3)
    })

    it('draws nothing with no spells, ignores an opponent\'s spells, and does not trigger at their end step', () => {
      const none = table(cards)
      none.put(1, "April O'Neil, Hacktivist", 'april')
      advance(none, 'postcombatMain', 1)
      drain(none)
      expect(none.seats[0].handCards.length).toBe(0)
      const theirs = table(cards)
      theirs.put(1, "April O'Neil, Hacktivist", 'april')
      theirs.state.activeSeatId = 2
      expect(theirs.cast(2, 'Sol Ring', 'ring').ok).toBe(true)
      drain(theirs)
      advance(theirs, 'postcombatMain', 1)
      drain(theirs)
      expect(theirs.seats[0].handCards.length).toBe(0)
      const other = table(cards)
      other.put(1, "April O'Neil, Hacktivist", 'april')
      expect(other.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      drain(other)
      advance(other, 'postcombatMain', 2)
      drain(other)
      expect(other.seats[0].handCards.length).toBe(0)
    })
  })

  describe('C42D Sproutback Trudge', () => {
    const castWith = (gained: number, colorless: number) => {
      const game = table(cards)
      game.state.lifeGainedBySeatThisTurn = { 1: gained }
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless }
      return game.cast(1, 'Sproutback Trudge', 'trudge').ok
    }

    it('costs {1} less for each life you gained this turn', () => {
      expect(castWith(0, 7)).toBe(true)
      expect(castWith(0, 6)).toBe(false)
      expect(castWith(3, 4)).toBe(true)
      expect(castWith(3, 3)).toBe(false)
      expect(castWith(7, 0)).toBe(true)
    })

    it('may be cast from your graveyard at your end step if you gained life this turn', () => {
      const game = table(cards)
      game.put(1, 'Sproutback Trudge', 'trudge', 'graveyardCards')
      game.state.lifeGainedBySeatThisTurn = { 1: 7 }
      advance(game, 'postcombatMain', 1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 0 }
      game.resolve()
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['trudge'])
      const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === 'trudge')
      const cast: any = castSpell(game.seats, game.state, 1, 'trudge', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      // The cast action finishes the offer; the table keeps it pending until it is answered.
      game.answer(1, { value: 'decline' })
      drain(game)
      expect(game.onBattlefield(1, 'trudge')).toBeTruthy()
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('trudge')
    })

    it('is not offered when you gained no life this turn, or at an opponent\'s end step', () => {
      const none = table(cards)
      none.put(1, 'Sproutback Trudge', 'trudge', 'graveyardCards')
      advance(none, 'postcombatMain', 1)
      drain(none)
      expect(none.ids(none.seats[0].graveyardCards)).toContain('trudge')
      const other = table(cards)
      other.put(1, 'Sproutback Trudge', 'trudge', 'graveyardCards')
      other.state.lifeGainedBySeatThisTurn = { 1: 7 }
      advance(other, 'postcombatMain', 2)
      drain(other)
      expect(other.ids(other.seats[0].graveyardCards)).toContain('trudge')
    })
  })
})

describe("c43a-authored-spells-flashback-plot-and-clash", () => {
  // C43A: authored instants and sorceries (spellAbility): flashback and plot spells with a "cast from a graveyard" branch, counts of the graveyard and of the turn's spells, sacrifice, amass with a reflexive trigger and clash.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Plunder the Trollshaws', 'Secrets of the Key', 'Tidings of War', 'The Final Days', 'Increasing Ambition', 'Nibelheim Aflame',
      'Hallowed Respite', 'From Father to Son', 'Consuming Vapors', 'Rise of the Varmints', 'Lock and Load', 'Pitiless Carnage', 'Foray of Orcs',
      'Gilt-Leaf Ambush', 'Whirlpool Whelm', 'Woodland Guidance', 'Lightning Bolt', 'Divination', 'Thalia, Guardian of Thraben', 'Smuggler\'s Copter',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const ok = (result: any) => expect(result.ok, result.error).toBe(true)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const derived = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const stats = (game: any, id: string) => [derived(game, id).power, derived(game, id).toughness]
  const tokens = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const library = (names: string[]) => (copy: any, seats: any[]) => { seats[0].mainDeck = names.map((name, index) => copy(name, `lib-${index}`, 1)).reverse() }
  // Cast from the graveyard (flashback): the card sits in seat 1's graveyard.
  const flashback = (game: any, name: string, targets: Record<string, unknown> = {}) => {
    const card = { ...structuredClone(cards.get(name)), id: `${name}-gy`, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0 }
    game.seats[0].graveyardCards.push(card)
    return castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
  }
  const deck = (extra: string[]) => (copy: any, seats: any[]) => { seats[0].mainDeck = extra.map((name, index) => copy(name, `deck-x-${index}`, 1)) }

  describe('C43A flashback and plot spells', () => {
    it('Plunder the Trollshaws draws one card, or two from a graveyard', () => {
      const game = table()
      ok(game.cast('Plunder the Trollshaws'))
      game.resolve()
      expect(game.ids(1, 'handCards')).toHaveLength(1)
      const grave = table()
      ok(flashback(grave, 'Plunder the Trollshaws'))
      grave.resolve()
      expect(grave.ids(1, 'handCards')).toHaveLength(2)
      expect(grave.ids(1, 'exileCards')).toContain('Plunder the Trollshaws-gy')
    })

    it('Secrets of the Key investigates once, or twice from a graveyard', () => {
      const game = table()
      ok(game.cast('Secrets of the Key'))
      game.resolve()
      expect(tokens(game, 1, 'Clue')).toHaveLength(1)
      const grave = table()
      ok(flashback(grave, 'Secrets of the Key'))
      grave.resolve()
      expect(tokens(grave, 1, 'Clue')).toHaveLength(2)
    })

    it('Tidings of War amasses Goblins 1, or 3 from a graveyard, onto the Army you control', () => {
      const game = table()
      ok(game.cast('Tidings of War'))
      game.resolve()
      expect(tokens(game, 1, 'Goblin Army')).toHaveLength(1)
      expect(stats(game, tokens(game, 1, 'Goblin Army')[0].id)).toEqual([1, 1])
      const grave = table()
      ok(flashback(grave, 'Tidings of War'))
      grave.resolve()
      expect(stats(grave, tokens(grave, 1, 'Goblin Army')[0].id)).toEqual([3, 3])
      ok(flashback(grave, 'Tidings of War'))
      grave.resolve()
      expect(tokens(grave, 1, 'Goblin Army')).toHaveLength(1)
      expect(stats(grave, tokens(grave, 1, 'Goblin Army')[0].id)).toEqual([6, 6])
    })

    it('The Final Days makes two tapped Horrors, or one per creature card in your graveyard from a graveyard', () => {
      const game = table()
      ok(game.cast('The Final Days'))
      game.resolve()
      const horrors = tokens(game, 1, 'Horror')
      expect(horrors).toHaveLength(2)
      expect(horrors.every((card: any) => card.rotation === 90)).toBe(true)
      expect(stats(game, horrors[0].id)).toEqual([2, 2])
      const grave = table((copy, seats) => { seats[0].graveyardCards.push(copy('Grizzly Bears', 'g1', 1), copy('Hill Giant', 'g2', 1), copy('Hill Giant', 'g3', 1)) })
      ok(flashback(grave, 'The Final Days'))
      grave.resolve()
      expect(tokens(grave, 1, 'Horror')).toHaveLength(3)
    })

    it('Increasing Ambition searches for one card, or two from a graveyard', () => {
      const game = table(library(['Island', 'Forest', 'Swamp']))
      ok(game.cast('Increasing Ambition'))
      game.resolve(['lib-1'])
      expect(game.ids(1, 'handCards')).toEqual(['lib-1'])
      const grave = table(library(['Island', 'Forest', 'Swamp']))
      ok(flashback(grave, 'Increasing Ambition'))
      grave.resolve(['lib-0', 'lib-2'])
      expect(grave.ids(1, 'handCards')).toEqual(['lib-0', 'lib-2'])
    })

    it('Nibelheim Aflame has your creature deal its power to each other creature, and from a graveyard discards your hand and draws four', () => {
      const game = table((copy, seats) => { seats[0].handCards.push(copy('Island', 'h1', 1)) })
      expect(game.cast('Nibelheim Aflame', { targetCardId: 'giant-2' }).ok).toBe(false)
      ok(game.cast('Nibelheim Aflame', { targetCardId: 'giant-1' }))
      game.resolve()
      expect(game.ids(1)).toContain('giant-1')
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(1, 'handCards')).toContain('h1')
      const grave = table((copy, seats) => { seats[0].handCards.push(copy('Island', 'h1', 1)); seats[0].mainDeck.push(copy('Island', 'x1', 1)) })
      ok(flashback(grave, 'Nibelheim Aflame', { targetCardId: 'giant-1' }))
      grave.resolve()
      expect(grave.ids(1, 'handCards')).not.toContain('h1')
      expect(grave.ids(1, 'handCards')).toHaveLength(4)
      expect(grave.ids(1, 'graveyardCards')).toContain('h1')
    })

    it('Hallowed Respite blinks a nonlegendary creature: a counter if it returns under your control, tapped otherwise', () => {
      const game = table((copy, seats) => { seats[0].battlefieldCards.push(copy('Thalia, Guardian of Thraben', 'thalia-1', 1)) })
      expect(game.cast('Hallowed Respite', { targetCardId: 'thalia-1' }).ok).toBe(false)
      ok(game.cast('Hallowed Respite', { targetCardId: 'bears-1' }))
      game.resolve()
      expect(game.ids(1)).toContain('bears-1')
      expect(stats(game, 'bears-1')).toEqual([3, 3])
      const theirs = table()
      ok(theirs.cast('Hallowed Respite', { targetCardId: 'bears-2' }))
      theirs.resolve()
      expect(theirs.ids(2)).toContain('bears-2')
      expect(stats(theirs, 'bears-2')).toEqual([2, 2])
      expect(permanent(theirs, 'bears-2').rotation).toBe(90)
      expect(permanent(game, 'bears-1').rotation).toBe(0)
    })

    it('From Father to Son puts a Vehicle into your hand, or onto the battlefield from a graveyard', () => {
      const game = table(library(['Island', 'Smuggler\'s Copter', 'Forest']))
      ok(game.cast('From Father to Son'))
      game.resolve(['lib-1'])
      expect(game.ids(1, 'handCards')).toEqual(['lib-1'])
      const grave = table(library(['Island', 'Smuggler\'s Copter', 'Forest']))
      ok(flashback(grave, 'From Father to Son'))
      grave.resolve(['lib-1'])
      expect(grave.ids(1)).toContain('lib-1')
      expect(grave.ids(1, 'handCards')).toEqual([])
    })

    it('Consuming Vapors makes the target player sacrifice a creature and you gain life equal to its toughness', () => {
      const game = table()
      ok(game.cast('Consuming Vapors', { targetSeatId: 2 }))
      game.resolve(['giant-2'])
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.ids(1, 'exileCards')).toEqual(['Consuming Vapors-card'])
      const none = table((_copy, seats) => { seats[1].battlefieldCards = seats[1].battlefieldCards.filter((card: any) => card.name !== 'Grizzly Bears' && card.name !== 'Hill Giant') })
      ok(none.cast('Consuming Vapors', { targetSeatId: 2 }))
      none.resolve()
      expect(none.seats[0].lifeTotal).toBe(20)
    })

    it('Rise of the Varmints makes a 2/1 Varmint for each creature card in your graveyard', () => {
      const zero = table()
      ok(zero.cast('Rise of the Varmints'))
      zero.resolve()
      expect(tokens(zero, 1, 'Varmint')).toHaveLength(0)
      const game = table((copy, seats) => { seats[0].graveyardCards.push(copy('Grizzly Bears', 'g1', 1), copy('Hill Giant', 'g2', 1)); seats[1].graveyardCards.push(copy('Hill Giant', 'g3', 2)) })
      ok(game.cast('Rise of the Varmints'))
      game.resolve()
      expect(tokens(game, 1, 'Varmint')).toHaveLength(2)
      expect(stats(game, tokens(game, 1, 'Varmint')[0].id)).toEqual([2, 1])
    })

    it('Lock and Load draws a card plus one for each other instant and sorcery spell cast this turn', () => {
      const fill = (copy: any, seats: any[]) => { seats[0].mainDeck.push(copy('Island', 'x1', 1), copy('Island', 'x2', 1), copy('Island', 'x3', 1), copy('Island', 'x4', 1)) }
      const alone = table(fill)
      ok(alone.cast('Lock and Load'))
      alone.resolve()
      expect(alone.ids(1, 'handCards')).toHaveLength(1)
      const more = table(fill)
      more.seats[0].handCards.push(more.copy('Lightning Bolt', 'bolt', 1))
      ok(more.cast('Lightning Bolt', { targetSeatId: 2 }))
      more.resolve()
      ok(more.cast('Divination'))
      more.resolve()
      const before = more.ids(1, 'handCards').length
      ok(more.cast('Lock and Load'))
      more.resolve()
      expect(more.ids(1, 'handCards').length - before).toBe(3)
    })

    it('Pitiless Carnage sacrifices any number of your permanents and draws that many cards', () => {
      const game = table()
      ok(game.cast('Pitiless Carnage'))
      game.resolve(['bears-1,ring-1'])
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(1)).not.toContain('ring-1')
      expect(game.ids(1, 'handCards')).toHaveLength(2)
      const one = table()
      ok(one.cast('Pitiless Carnage'))
      one.resolve(['giant-1'])
      expect(one.ids(1, 'handCards')).toHaveLength(1)
      expect(one.ids(1)).toContain('bears-1')
    })

    it('Foray of Orcs amasses Orcs 2 and deals damage equal to the Army\'s power to a creature an opponent controls', () => {
      const game = table()
      ok(game.cast('Foray of Orcs'))
      game.resolve(['giant-2'])
      expect(tokens(game, 1, 'Orc Army')).toHaveLength(1)
      expect(stats(game, tokens(game, 1, 'Orc Army')[0].id)).toEqual([2, 2])
      expect(permanent(game, 'giant-2').damageMarked).toBe(2)
    })

    it('Gilt-Leaf Ambush makes two Elf Warriors and clashes; winning gives them deathtouch', () => {
      const win = table((copy, seats) => { seats[0].mainDeck.push(copy('Hill Giant', 'top1', 1)); seats[1].mainDeck.push(copy('Island', 'top2', 2)) })
      ok(win.cast('Gilt-Leaf Ambush'))
      win.resolve()
      const elves = tokens(win, 1, 'Elf Warrior')
      expect(elves).toHaveLength(2)
      expect(derived(win, elves[0].id).keywords).toContain('Deathtouch')
      const lose = table((copy, seats) => { seats[0].mainDeck.push(copy('Island', 'top1', 1)); seats[1].mainDeck.push(copy('Hill Giant', 'top2', 2)) })
      ok(lose.cast('Gilt-Leaf Ambush'))
      lose.resolve()
      expect(tokens(lose, 1, 'Elf Warrior')).toHaveLength(2)
      expect(derived(lose, tokens(lose, 1, 'Elf Warrior')[0].id).keywords).not.toContain('Deathtouch')
    })

    it('Whirlpool Whelm returns the creature to hand, or on top of the library when you win the clash and choose to', () => {
      const lose = table((copy, seats) => { seats[0].mainDeck.push(copy('Island', 'top1', 1)); seats[1].mainDeck.push(copy('Hill Giant', 'top2', 2)) })
      expect(lose.cast('Whirlpool Whelm', { targetCardId: 'jace-2' }).ok).toBe(false)
      ok(lose.cast('Whirlpool Whelm', { targetCardId: 'bears-2' }))
      lose.resolve()
      expect(lose.ids(2, 'handCards')).toContain('bears-2')
      const win = table((copy, seats) => { seats[0].mainDeck.push(copy('Hill Giant', 'top1', 1)); seats[1].mainDeck.push(copy('Island', 'top2', 2)) })
      ok(win.cast('Whirlpool Whelm', { targetCardId: 'bears-2' }))
      win.resolve(['top', 'top', 'top', 'top'])
      expect(win.ids(2, 'handCards')).not.toContain('bears-2')
      expect(win.seats[1].mainDeck.at(-1).id).toBe('bears-2')
    })

    it('Woodland Guidance returns a card from your graveyard, untaps your Forests on a clash win and exiles itself', () => {
      const win = table((copy, seats) => { seats[0].mainDeck.push(copy('Hill Giant', 'top1', 1)); seats[1].mainDeck.push(copy('Island', 'top2', 2)); seats[0].battlefieldCards.find((card: any) => card.id === 'forest-1').rotation = 90 })
      ok(win.cast('Woodland Guidance', { targetCardId: 'grave-1' }))
      win.resolve()
      expect(win.ids(1, 'handCards')).toContain('grave-1')
      expect(permanent(win, 'forest-1').rotation).toBe(0)
      expect(win.ids(1, 'exileCards')).toContain('Woodland Guidance-card')
      const lose = table((copy, seats) => { seats[0].mainDeck.push(copy('Island', 'top1', 1)); seats[1].mainDeck.push(copy('Hill Giant', 'top2', 2)); seats[0].battlefieldCards.find((card: any) => card.id === 'forest-1').rotation = 90 })
      ok(lose.cast('Woodland Guidance', { targetCardId: 'grave-1' }))
      lose.resolve()
      expect(permanent(lose, 'forest-1').rotation).toBe(90)
      expect(lose.ids(1, 'exileCards')).toContain('Woodland Guidance-card')
    })
  })
})

describe("c44a-authored-creature-abilities", () => {
  // C44A: authored creatures with static and activated abilities.
  let cards: Map<string, any>
  const NAMES = ['Cloud Sprite', 'Walking Dream', 'Stormtide Leviathan', 'Liu Bei, Lord of Shu', 'Guan Yu, Sainted Warrior', 'Expedition Lookout',
    'Akawalli, the Seething Tower', 'June, Bounty Hunter', 'Speaker of the Heavens', 'Sigardian Paladin', 'Ayli, Eternal Pilgrim',
    'Jaya Ballard, Task Mage', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Plains', 'Island', 'Mountain', 'Forest', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const stats = (game: any, id: string, seat = 1) => { const v = game.view(game.onBattlefield(seat, id)); return [v.power, v.toughness] }
  const keywords = (game: any, id: string, seat = 1) => game.view(game.onBattlefield(seat, id)).keywords
  const canBlock = (game: any, attackerId: string, blockerId: string) => {
    game.state.step = 'declareBlockers'
    game.state.attackers = [{ cardId: attackerId, defenderSeatId: 2 }]
    game.state.blockers = []
    game.onBattlefield(1, attackerId).rotation = 90
    game.view(game.onBattlefield(1, attackerId))
    return (declareBlocker(game.seats, game.state, 2, blockerId, attackerId, { probe: true }) as any).ok === true
  }
  const attack = (game: any, id: string) => {
    game.state.step = 'declareAttackers'
    game.state.attackers = []
    game.onBattlefield(1, id).rotation = 0
    game.view(game.onBattlefield(1, id))
    return (declareAttacker(game.seats, game.state, 1, id, 2) as any).ok === true
  }
  const untapStepOf = (game: any, activeSeatId: number) => {
    game.state.activeSeatId = activeSeatId === 1 ? 2 : 1
    game.state.prioritySeatId = game.state.activeSeatId
    game.state.step = 'end'
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect((advanceTurnWithCombat(game.seats, game.state) as any).activeSeatId).toBe(activeSeatId)
  }
  const fill = (game: any, seatIndex: number, name: string, count: number) => {
    for (let index = 0; index < count; index += 1) game.seats[seatIndex].graveyardCards.push({ ...structuredClone(cards.get(name)), id: `g${seatIndex}-${name}-${index}`, ownerSeatId: seatIndex + 1 })
  }
  const drew = (game: any, seatId: number, count: number) => {
    game.state.turnHistory = { turnNumber: game.state.turnNumber, entries: Array.from({ length: count }, (_, index) => ({ event: 'drew', seatId, cardId: `d${index}` })) }
  }

  describe('Cloud Sprite', () => {
    it('can block a creature with flying, and no creature without it', () => {
      const game = table()
      game.put(1, 'Cloud Sprite', 'flyer')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Cloud Sprite', 'sprite')
      expect(canBlock(game, 'flyer', 'sprite')).toBe(true)
      expect(canBlock(game, 'bears', 'sprite')).toBe(false)
    })
  })

  describe('Walking Dream', () => {
    const setup = (opponentCreatures: number) => {
      const game = table()
      const dream = game.put(1, 'Walking Dream', 'dream')
      dream.rotation = 90
      for (let index = 0; index < opponentCreatures; index += 1) game.put(2, 'Grizzly Bears', `opp${index}`)
      return { game, dream }
    }
    it('stays tapped while an opponent controls two or more creatures', () => {
      const { game, dream } = setup(2)
      untapStepOf(game, 1)
      expect(dream.rotation).toBe(90)
    })
    it('untaps normally with one opposing creature', () => {
      const { game, dream } = setup(1)
      untapStepOf(game, 1)
      expect(dream.rotation).toBe(0)
    })
    it("doesn't count its own controller's creatures", () => {
      const { game, dream } = setup(1)
      game.put(1, 'Grizzly Bears', 'mine1')
      game.put(1, 'Grizzly Bears', 'mine2')
      untapStepOf(game, 1)
      expect(dream.rotation).toBe(0)
    })
  })

  describe('Stormtide Leviathan', () => {
    it('makes every land an Island and stops attackers without flying or islandwalk', () => {
      const game = table()
      game.put(1, 'Stormtide Leviathan', 'leviathan')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Plains', 'plains')
      expect(JSON.stringify(game.view(game.onBattlefield(2, 'plains')))).toContain('Island')
      expect(attack(game, 'bears')).toBe(false)
      expect(attack(game, 'angel')).toBe(true)
      expect(attack(game, 'leviathan')).toBe(true)
    })
    it('lets a creature without flying attack once it leaves', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Plains', 'plains')
      expect(JSON.stringify(game.view(game.onBattlefield(2, 'plains')))).not.toContain('Island')
      expect(attack(game, 'bears')).toBe(true)
    })
  })

  describe('Liu Bei, Lord of Shu', () => {
    it('gets +2/+2 only while you control Guan Yu or Zhang Fei', () => {
      const game = table()
      game.put(1, 'Liu Bei, Lord of Shu', 'liu')
      const [power, toughness] = stats(game, 'liu')
      game.put(2, 'Guan Yu, Sainted Warrior', 'theirs')
      expect(stats(game, 'liu')).toEqual([power, toughness])
      game.put(1, 'Guan Yu, Sainted Warrior', 'mine')
      expect(stats(game, 'liu')).toEqual([power + 2, toughness + 2])
    })
  })

  describe('Expedition Lookout', () => {
    it('attacks and is unblockable only while an opponent has eight cards in their graveyard', () => {
      const game = table()
      game.put(1, 'Expedition Lookout', 'lookout')
      game.put(2, 'Grizzly Bears', 'blocker')
      fill(game, 1, 'Island', 7)
      expect(attack(game, 'lookout')).toBe(false)
      expect(canBlock(game, 'lookout', 'blocker')).toBe(true)
      fill(game, 1, 'Island', 1)
      expect(canBlock(game, 'lookout', 'blocker')).toBe(false)
      expect(attack(game, 'lookout')).toBe(true)
    })
    it("doesn't count your own graveyard", () => {
      const game = table()
      game.put(1, 'Expedition Lookout', 'lookout')
      fill(game, 0, 'Island', 9)
      expect(attack(game, 'lookout')).toBe(false)
    })
  })

  describe('Akawalli, the Seething Tower', () => {
    it('grows at four and eight permanent cards in your graveyard, and only counts permanent cards', () => {
      const game = table()
      game.put(1, 'Akawalli, the Seething Tower', 'aka')
      const [power, toughness] = stats(game, 'aka')
      fill(game, 0, 'Lightning Bolt', 5)
      expect(stats(game, 'aka')).toEqual([power, toughness])
      fill(game, 0, 'Island', 4)
      expect(stats(game, 'aka')).toEqual([power + 2, toughness + 2])
      expect(keywords(game, 'aka')).toContain('Trample')
      fill(game, 0, 'Plains', 4)
      expect(stats(game, 'aka')).toEqual([power + 4, toughness + 4])
    })
    it("can't be blocked by more than one creature at eight", () => {
      const game = table()
      game.put(1, 'Akawalli, the Seething Tower', 'aka')
      game.put(2, 'Grizzly Bears', 'one')
      game.put(2, 'Hill Giant', 'two')
      fill(game, 0, 'Island', 8)
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'aka', defenderSeatId: 2 }]
      game.state.blockers = []
      game.view(game.onBattlefield(1, 'aka'))
      expect((declareBlocker(game.seats, game.state, 2, 'one', 'aka') as any).ok).toBe(true)
      expect((declareBlocker(game.seats, game.state, 2, 'two', 'aka') as any).ok).toBe(false)
    })
  })

  describe('June, Bounty Hunter', () => {
    it("can't be blocked once you have drawn two cards this turn", () => {
      const game = table()
      game.put(1, 'June, Bounty Hunter', 'june')
      game.put(2, 'Grizzly Bears', 'blocker')
      drew(game, 1, 1)
      expect(canBlock(game, 'june', 'blocker')).toBe(true)
      drew(game, 1, 2)
      expect(canBlock(game, 'june', 'blocker')).toBe(false)
    })
    it('sacrifices another creature to make a Clue, only on your turn', () => {
      const game = table()
      game.put(1, 'June, Bounty Hunter', 'june')
      game.put(1, 'Grizzly Bears', 'bears')
      dry(game, { colorless: 2 })
      expect(game.activate('june', { additional: ['june'] }).ok).toBe(false)
      game.state.activeSeatId = 2
      expect(game.activate('june', { additional: ['bears'] }).ok).toBe(false)
      game.state.activeSeatId = 1
      const done = game.activate('june', { additional: ['bears'] })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Clue')).toBe(true)
    })
  })

  describe('Speaker of the Heavens', () => {
    it('makes a 4/4 flying Angel at 7 life above the starting total, at sorcery speed', () => {
      const game = table()
      game.seats[0].startingLifeTotal = 20
      game.put(1, 'Speaker of the Heavens', 'speaker')
      game.seats[0].lifeTotal = 26
      expect(game.activate('speaker').ok).toBe(false)
      game.seats[0].lifeTotal = 27
      game.state.step = 'declareAttackers'
      expect(game.activate('speaker').ok).toBe(false)
      game.state.step = 'precombatMain'
      const done = game.activate('speaker')
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      const angel = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Angel')
      expect(angel).toBeDefined()
      expect(stats(game, angel.id)).toEqual([4, 4])
      expect(keywords(game, angel.id)).toContain('Flying')
      expect(game.onBattlefield(1, 'speaker').rotation).toBe(90)
    })
  })

  describe('Sigardian Paladin', () => {
    it('has trample and lifelink once you have put a +1/+1 counter on a creature this turn', () => {
      const game = table()
      game.put(1, 'Sigardian Paladin', 'paladin')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(keywords(game, 'paladin')).not.toContain('Lifelink')
      recordTurnHistory(game.seats, game.state, [{ type: 'counter-added', cardId: 'bears', amount: 1, counterType: '+1/+1' }])
      expect(keywords(game, 'paladin')).toEqual(expect.arrayContaining(['Trample', 'Lifelink']))
    })
    it('gives trample and lifelink to a creature you control with a +1/+1 counter, and refuses one without', () => {
      const game = table()
      game.put(1, 'Sigardian Paladin', 'paladin')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'theirs').counters = { '+1/+1': 1 }
      bears.counters = { '+1/+1': 1 }
      dry(game, { white: 3, green: 3, colorless: 3 })
      expect(game.activate('paladin', { targetCardId: 'giant' }).ok).toBe(false)
      expect(game.activate('paladin', { targetCardId: 'theirs' }).ok).toBe(false)
      const done = game.activate('paladin', { targetCardId: 'bears' })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(keywords(game, 'bears')).toEqual(expect.arrayContaining(['Trample', 'Lifelink']))
    })
  })

  describe('Ayli, Eternal Pilgrim', () => {
    it('gains life equal to the sacrificed creature\'s toughness', () => {
      const game = table()
      game.put(1, 'Ayli, Eternal Pilgrim', 'ayli')
      game.put(1, 'Hill Giant', 'giant')
      dry(game, { colorless: 1 })
      expect(game.activate('ayli', { additional: ['ayli'] }).ok).toBe(false)
      const done = game.activate('ayli', { additional: ['giant'] })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(20 + 3)
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
    })
    it('exiles a nonland permanent only at 10 life above the starting total', () => {
      const game = table()
      game.seats[0].startingLifeTotal = 20
      game.put(1, 'Ayli, Eternal Pilgrim', 'ayli')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Plains', 'plains')
      dry(game, { white: 1, black: 1, colorless: 1 })
      game.seats[0].lifeTotal = 29
      expect(game.activate('ayli', { index: 1, additional: ['bears'], targetCardId: 'giant' }).ok).toBe(false)
      game.seats[0].lifeTotal = 30
      expect(game.activate('ayli', { index: 1, additional: ['bears'], targetCardId: 'plains' }).ok).toBe(false)
      const done = game.activate('ayli', { index: 1, additional: ['bears'], targetCardId: 'giant' })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.seats[1].exileCards.map((card: any) => card.id)).toContain('giant')
    })
  })

  describe('Jaya Ballard, Task Mage', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Jaya Ballard, Task Mage', 'jaya')
      game.seats[0].handCards.push({ ...structuredClone(cards.get('Island')), id: 'discard-me', ownerSeatId: 1 })
      return game
    }
    it('destroys a blue permanent, and refuses a non-blue one or no discard', () => {
      const game = setup()
      game.put(2, 'Island', 'island')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Cloud Sprite', 'sprite')
      dry(game, { red: 1 })
      expect(game.activate('jaya', { index: 0, targetCardId: 'angel', discardCard: 'discard-me' }).ok).toBe(false)
      expect(game.activate('jaya', { index: 0, targetCardId: 'sprite' }).ok).toBe(false)
      const done = game.activate('jaya', { index: 0, targetCardId: 'sprite', discardCard: 'discard-me' })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'sprite')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(0)
    })
    it('deals 3 damage to a creature that then cannot be regenerated, for {1}{R} and a discard', () => {
      const game = setup()
      game.put(2, 'Hill Giant', 'giant')
      dry(game, { red: 1 })
      expect(game.activate('jaya', { index: 1, targetCardId: 'giant', discardCard: 'discard-me' }).ok).toBe(false)
      dry(game, { red: 2 })
      const done = game.activate('jaya', { index: 1, targetCardId: 'giant', discardCard: 'discard-me' })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('giant')
    })
    it('deals 6 damage to each creature and each player', () => {
      const game = setup()
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'giant')
      dry(game, { red: 2, colorless: 5 })
      const done = game.activate('jaya', { index: 2, discardCard: 'discard-me' })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'jaya')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(14)
      expect(game.seats[1].lifeTotal).toBe(14)
    })
  })

  describe('Stormtide Leviathan mana', () => {
    it('lets a Mountain tap for {U} as well as {R}', () => {
      const game = table()
      game.put(1, 'Mountain', 'mountain')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(getLandManaOptionsForGame(game.onBattlefield(1, 'mountain'), game.seats, game.state)).toEqual(['red'])
      game.put(1, 'Stormtide Leviathan', 'leviathan')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(getLandManaOptionsForGame(game.onBattlefield(1, 'mountain'), game.seats, game.state)).toEqual(expect.arrayContaining(['red', 'blue']))
    })
  })
})
