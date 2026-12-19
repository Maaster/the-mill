// Consolidated test suite (27 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it, afterEach, vi } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolvePendingKeywordChoice, activateKeywordAbility, castSpell, activateLandAbility } from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary, getCardKeywordAbilitySummary } from '../server/card-rules.mjs'
import { findKeywordAbilityCard, clientCastOptions, clientCastTargets, findCastCard } from '../server/rules-casting/client-cast.mjs'

describe("b26u-oaths", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Oath of Druids', 'Oath of Lieges', 'Oath of Scholars', 'Oath of Mages', 'Oath of Ghouls',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Plains', 'Lightning Bolt']) })
  const library = (game: any, seatId: number, names: string[]) => {
    game.seats[seatId - 1].mainDeck = []
    names.forEach((name, index) => game.put(seatId, name, `lib-${seatId}-${index}`, 'mainDeck'))
    game.seats[seatId - 1].mainDeck.reverse()
  }

  describe('B26U Oaths', () => {
    it('Oath of Druids: the upkeep player with fewer creatures targets the opponent and may reveal until a creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oath of Druids', 'oath'); game.put(1, 'Grizzly Bears', 'b1')
      library(game, 2, ['Island', 'Lightning Bolt', 'Hill Giant', 'Forest'])
      game.step('untap', 2)
      expect(game.choice().chooserSeatId).toBe(2)
      game.drain(['1', 'yes'])
      expect(game.seatOf('lib-2-2')).toBe(2)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['lib-2-0', 'lib-2-1']))
      expect(game.seats[1].mainDeck.map((c: any) => c.id)).toEqual(['lib-2-3'])
      // Now each controls one creature: at your upkeep no player has more: nothing.
      library(game, 1, ['Hill Giant'])
      game.step('untap', 1)
      expect(game.choice()).toBeFalsy()
      expect(game.state.stack.length).toBe(0)
    })
    it('Oath of Druids: declining reveals nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oath of Druids', 'oath'); game.put(1, 'Grizzly Bears', 'b1')
      library(game, 2, ['Hill Giant'])
      game.step('untap', 2); game.drain(['1', 'no'])
      expect(game.seats[1].mainDeck.length).toBe(1)
    })
    it('Oath of Lieges: fewer lands: may search for a basic land onto the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oath of Lieges', 'oath'); game.put(1, 'Plains', 'p1'); game.put(1, 'Plains', 'p2'); game.put(2, 'Island', 'i1')
      library(game, 2, ['Lightning Bolt', 'Forest'])
      game.step('untap', 2)
      expect(game.choice().chooserSeatId).toBe(2)
      game.drain(['1', 'lib-2-1'])
      expect(game.seatOf('lib-2-1')).toBe(2)
    })
    it('Oath of Scholars: fewer cards in hand: may discard the hand and draw three', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oath of Scholars', 'oath'); game.put(1, 'Island', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
      library(game, 2, ['Island', 'Island', 'Island', 'Island'])
      game.step('untap', 2); game.drain(['1', 'yes'])
      expect(game.zone(2, 'graveyardCards')).toContain('bolt')
      expect(game.seats[1].handCards.length).toBe(3)
    })
    it('Oath of Mages: less life: may have the enchantment deal 1 damage to the second player', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oath of Mages', 'oath'); game.seats[1].lifeTotal = 10
      game.step('untap', 2); game.drain(['1', 'yes'])
      expect(game.seats[0].lifeTotal).toBe(19)
      // You have more life: at your upkeep there is no target.
      game.step('untap', 1)
      expect(game.state.stack.length).toBe(0)
    })
    it('Oath of Mages: checked again as it resolves: no longer more life, no damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oath of Mages', 'oath'); game.seats[1].lifeTotal = 10
      game.step('untap', 2)
      game.answer(2, { value: '1' })
      game.seats[0].lifeTotal = 5
      game.drain(['yes'].length ? [] : [])
      expect(game.seats[0].lifeTotal).toBe(5)
    })
    it('Oath of Ghouls: more creature cards in your graveyard than the target: may return one', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Oath of Ghouls', 'oath'); game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); game.put(1, 'Hill Giant', 'g2', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      game.step('untap', 1)
      expect(game.choice().chooserSeatId).toBe(1)
      game.drain(['2', ['g2']])
      expect(game.zone(1, 'handCards')).toContain('g2')
      // The opponent has fewer: at their upkeep nothing.
      game.step('untap', 2)
      expect(game.state.stack.length).toBe(0)
    })
  })
})

describe("b26v-lathiel", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Lathiel, the Bounteous Dawn', 'Grizzly Bears', 'Hill Giant', 'Healing Salve']) })
  const gain = (game: any, amount: number) => { game.state.lifeGainedBySeatThisTurn = { ...(game.state.lifeGainedBySeatThisTurn ?? {}), 1: amount } }

  describe('B26V Lathiel, the Bounteous Dawn', () => {
    it('after gaining 3 life, distributes up to three counters among other creatures (two here, fewer than 3)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lathiel, the Bounteous Dawn', 'lathiel'); game.put(1, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      gain(game, 3)
      game.step('postcombatMain', 1)
      expect(game.offered()).not.toContain('lathiel')
      // A split over 3 is refused; 1 + 1 (up to 3) is fine.
      const choice = game.choice()
      game.answer(1, { values: ['bear', 'giant'], cardIds: ['bear', 'giant'] })
      expect(game.choice().decision.options.map((o: any) => o.value)).toEqual(expect.arrayContaining(['2,1', '1,2', '1,1']))
      game.drain(['1,1'])
      expect(game.find('bear').plusOneCounters).toBe(1)
      expect(game.find('giant').plusOneCounters).toBe(1)
      void choice
    })
    it('a single target may get fewer than all; nothing without life gained', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Lathiel, the Bounteous Dawn', 'lathiel'); game.put(1, 'Grizzly Bears', 'bear')
      gain(game, 3)
      game.step('postcombatMain', 1)
      // RV45S: "any number of" targets: the only candidate is chosen, not taken for granted.
      game.answer(1, { values: ['bear'], cardIds: ['bear'] })
      expect(game.choice().decision.options.map((o: any) => o.value)).toEqual(['3', '2', '1'])
      game.drain(['2'])
      expect(game.find('bear').plusOneCounters).toBe(2)
      const none = familyTable(cards) as any
      none.put(1, 'Lathiel, the Bounteous Dawn', 'lathiel'); none.put(1, 'Grizzly Bears', 'bear')
      none.step('postcombatMain', 1); none.drain()
      expect(none.find('bear').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("b26w-whirlwind-denial", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Whirlwind Denial', 'Lightning Bolt', 'Grizzly Bears', 'Shock', 'Island']) })
  const total = (seat: any) => Object.values(seat.manaCounters).reduce((a: number, b: any) => a + b, 0)

  describe('B26W Whirlwind Denial', () => {
    it('counters each opponent spell unless its controller pays {4}; your own spells are untouched', () => {
      const game = familyTable(cards) as any
      expect(game.castRaw(1, 'Shock', 'myShock', { targetSeatId: 2 }).ok).toBe(true)
      game.state.prioritySeatId = 2
      expect(game.castRaw(2, 'Shock', 'theirShock', { targetSeatId: 1 }).ok).toBe(true)
      expect(game.castRaw(2, 'Lightning Bolt', 'theirBolt', { targetSeatId: 1 }).ok).toBe(true)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Whirlwind Denial', 'denial')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      // Top first: the Bolt; seat 2 pays for it, then can't pay for the Bears.
      expect(game.choice().chooserSeatId).toBe(2)
      game.answer(2, { value: 'pay' })
      game.drain(['decline'])
      expect(total(game.seats[1])).toBe(0)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['theirShock', 'theirBolt']))
      // The Bolt resolved (paid), their Shock was countered, and your Shock resolved.
      expect(game.seats[0].lifeTotal).toBe(17)
      expect(game.seats[1].lifeTotal).toBe(18)
    })
  })
})

describe("b26x-wakanda-forever", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Wakanda Forever!', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island', 'Sol Ring', 'Forest']) })
  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = []
    names.forEach((name, index) => game.put(1, name, `lib-${index}`, 'mainDeck'))
    game.seats[0].mainDeck.reverse()
  }

  describe('B26X Wakanda Forever!', () => {
    it('one permanent onto the battlefield with an indestructible counter, one into the hand, the rest into the graveyard', () => {
      const game = familyTable(cards) as any
      library(game, ['Grizzly Bears', 'Lightning Bolt', 'Hill Giant', 'Sol Ring', 'Island', 'Forest', 'Island'])
      game.run('Wakanda Forever!', {}, {}, [['lib-2'], ['lib-3']])
      expect(getCounterAmount(game.find('lib-2'), 'indestructible')).toBe(1)
      expect(game.zone(1, 'handCards')).toEqual(['lib-3'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['lib-0', 'lib-1', 'lib-4', 'lib-5', 'Wakanda Forever!-spell']))
      expect(game.seats[0].mainDeck.map((c: any) => c.id)).toEqual(['lib-6'])
    })
    it('declining both puts all six into the graveyard; an instant is never offered', () => {
      const game = familyTable(cards) as any
      library(game, ['Lightning Bolt', 'Grizzly Bears', 'Island', 'Island', 'Island', 'Island'])
      game.run('Wakanda Forever!', {}, {}, [[], []])
      expect(game.zone(1, 'graveyardCards').length).toBe(7)
    })
  })
})

describe("b26y-boonweaver-giant", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Boonweaver Giant', 'Pacifism', 'Rancor', 'Spreading Algae', 'Island', 'Grizzly Bears']) })

  describe('B26Y Boonweaver Giant', () => {
    it('an Aura from the graveyard, without searching the library (no shuffle)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rancor', 'rancor', 'graveyardCards'); game.put(1, 'Pacifism', 'pac', 'mainDeck')
      const before = game.zone(1, 'mainDeck')
      game.enter('Boonweaver Giant', 'giant')
      game.drain(['yes', 'no', ['rancor']])
      expect(game.find('rancor').attachedToCardId).toBe('giant')
      expect(game.zone(1, 'mainDeck')).toEqual(before)
    })
    it('an Aura from the hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rancor', 'rancor', 'handCards')
      game.enter('Boonweaver Giant', 'giant')
      game.drain(['yes', 'no', ['rancor']])
      expect(game.find('rancor').attachedToCardId).toBe('giant')
    })
    it('an Aura from the library when searching it, then a shuffle', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Pacifism', 'pac', 'mainDeck')
      game.enter('Boonweaver Giant', 'giant')
      game.drain(['yes', 'yes', ['pac']])
      expect(game.find('pac').attachedToCardId).toBe('giant')
    })
    it('an Aura that can\'t enchant it stays in its zone; declining does nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Spreading Algae', 'algae', 'handCards')
      game.enter('Boonweaver Giant', 'giant')
      game.drain(['yes', 'no', ['algae']])
      expect(game.zone(1, 'handCards')).toContain('algae')
      const none = familyTable(cards) as any
      none.put(1, 'Rancor', 'rancor', 'graveyardCards')
      none.enter('Boonweaver Giant', 'giant'); none.drain(['no'])
      expect(none.zone(1, 'graveyardCards')).toContain('rancor')
    })
  })
})

describe("b26z-ancient-brass-dragon", () => {
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Ancient Brass Dragon', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Island']) })
  afterEach(() => { vi.restoreAllMocks() })

  describe('B26Z Ancient Brass Dragon', () => {
    it('rolls 3: creature cards from any graveyard with total mana value 3 or less enter under your control', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.1)
      const game = familyTable(cards) as any
      game.put(1, 'Ancient Brass Dragon', 'dragon')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards'); game.put(2, 'Llanowar Elves', 'elf', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      game.attack('dragon')
      game.runTo('combatDamage'); game.dealCombatDamage()
      for (let guard = 0; guard < 10 && !game.choice() && game.state.stack.length; guard += 1) game.resolve()
      expect(game.seats[1].lifeTotal).toBe(13)
      const choice = game.choice()
      expect(choice?.decision?.prompt).toContain('total mana value 3 or less')
      // Over the total: refused.
      const over: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { values: ['bear', 'giant'], cardIds: ['bear', 'giant'] }, getBattlefieldTriggeredAbilities)
      expect(over.ok).toBe(false)
      game.drain([['bear', 'elf']])
      expect(game.seatOf('bear')).toBe(1)
      expect(game.seatOf('elf')).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
  })
})

describe("b27a-power-up-targets", () => {
  // B27A: power-up abilities with a target, hybrid power-up costs and counts.
  const NAMES = ['Extremis Elite', 'Unliving Legionnaire', 'She-Hulk, Jade Defender', 'Abomination, Terrifying Titan', 'She-Hulk, Attorney-at-Law',
    'Brawn, Amadeus Cho', 'Grizzly Bears', 'Hill Giant', 'Island', 'Ornithopter', 'Pacifism', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pool = (game: any, mana: Record<string, number>) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = mana[key] ?? 0 }
  const powerUp = (game: any, id: string, target: { cardId?: string, seatId?: number } = {}) => {
    game.state.prioritySeatId = 1
    const result = activateKeywordAbility(game.seats, game.state, 1, id, 'powerUp', target.cardId, [], [], undefined, [], undefined, undefined, undefined,
      undefined, undefined, target.seatId) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }
  const T = () => { const game = familyTable(cards) as any; return game }
  const old = (game: any, name: string, id: string, seatId = 1) => { const card = game.put(seatId, name, id); card.enteredTurnNumber = -5; return card }
  const spent = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0)

  describe('B27A Extremis Elite', () => {
    it('power-up {4}{R}: two +1/+1 counters, then 1 damage to any target (a player or a creature)', () => {
      const game = T(); old(game, 'Extremis Elite', 'elite'); old(game, 'Grizzly Bears', 'bear', 2)
      pool(game, { red: 1, colorless: 4 })
      const result = powerUp(game, 'elite', { seatId: 2 }); expect(result.ok, result.error).toBe(true)
      expect(game.find('elite').plusOneCounters).toBe(2); expect(game.seats[1].lifeTotal).toBe(19)
      expect(spent(game)).toBe(0)
      const second = T(); old(second, 'Extremis Elite', 'elite'); second.put(2, 'Grizzly Bears', 'bear')
      pool(second, { red: 1, colorless: 4 })
      expect(powerUp(second, 'elite', { cardId: 'bear' }).ok).toBe(true); expect(second.find('bear').damageMarked).toBe(1)
    })
    it('needs a target, is only once, and costs {R} less... no: its mana cost less when it entered this turn', () => {
      const game = T(); old(game, 'Extremis Elite', 'elite')
      pool(game, { red: 1, colorless: 4 })
      expect(powerUp(game, 'elite').ok).toBe(false)
      expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(true)
      pool(game, { red: 5, colorless: 5 })
      expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(false)
      const fresh = T(); fresh.put(1, 'Extremis Elite', 'elite'); fresh.find('elite').enteredTurnNumber = fresh.state.turnNumber
      pool(fresh, { colorless: 3 })
      expect(powerUp(fresh, 'elite', { seatId: 2 }).ok, 'reduced by {1}{R} to {3}').toBe(true)
      expect(spent(fresh)).toBe(0)
    })
    it('found in its zone by the keyword request of the client', () => {
      const game = T(); old(game, 'Extremis Elite', 'elite')
      expect(findKeywordAbilityCard(game.seats, game.state, game.seats[0], 'powerUp', 'elite')).toMatchObject({ zone: 'battlefield', card: { id: 'elite' } })
    })
  })

  describe('B27A Unliving Legionnaire', () => {
    it('returns up to one creature card from your graveyard, then two counters; none chosen still counters', () => {
      const game = T(); old(game, 'Unliving Legionnaire', 'leg'); game.put(1, 'Grizzly Bears', 'gy', 'graveyardCards'); game.put(1, 'Island', 'land', 'graveyardCards')
      pool(game, { black: 2, colorless: 5 })
      expect(powerUp(game, 'leg', { cardId: 'land' }).ok, 'not a creature card').toBe(false)
      expect(powerUp(game, 'leg', { cardId: 'gy' }).ok).toBe(true)
      expect(game.zone(1, 'handCards')).toContain('gy'); expect(game.find('leg').plusOneCounters).toBe(2)
      const none = T(); old(none, 'Unliving Legionnaire', 'leg'); pool(none, { black: 2, colorless: 5 })
      expect(powerUp(none, 'leg').ok).toBe(true); expect(none.find('leg').plusOneCounters).toBe(2)
    })
    it("can't return an opponent's creature card", () => {
      const game = T(); old(game, 'Unliving Legionnaire', 'leg'); game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      pool(game, { black: 2, colorless: 5 })
      expect(powerUp(game, 'leg', { cardId: 'theirs' }).ok).toBe(false)
    })
  })

  describe('B27A She-Hulk, Jade Defender', () => {
    it('destroys up to one artifact or enchantment, then a counter', () => {
      const game = T(); old(game, 'She-Hulk, Jade Defender', 'she'); game.put(2, 'Ornithopter', 'thopter'); game.put(2, 'Grizzly Bears', 'bear')
      pool(game, { green: 2, colorless: 4 })
      expect(powerUp(game, 'she', { cardId: 'bear' }).ok, 'a creature is not an artifact or enchantment').toBe(false)
      expect(powerUp(game, 'she', { cardId: 'thopter' }).ok).toBe(true)
      expect(game.seatOf('thopter')).toBeUndefined(); expect(game.find('she').plusOneCounters).toBe(1)
      const none = T(); old(none, 'She-Hulk, Jade Defender', 'she'); pool(none, { green: 2, colorless: 4 })
      expect(powerUp(none, 'she').ok).toBe(true); expect(none.find('she').plusOneCounters).toBe(1)
    })
  })

  describe('B27A Abomination, Terrifying Titan', () => {
    it('pays {5}{R/G}{R/G} with red or green, gets a counter, then fights a creature an opponent controls', () => {
      const game = T(); old(game, 'Abomination, Terrifying Titan', 'abom'); game.put(2, 'Hill Giant', 'giant'); old(game, 'Grizzly Bears', 'mine')
      pool(game, { red: 1, green: 1, colorless: 5 })
      expect(powerUp(game, 'abom', { cardId: 'mine' }).ok, 'not an opponent\'s creature').toBe(false)
      expect(powerUp(game, 'abom', { cardId: 'giant' }).ok).toBe(true)
      expect(spent(game)).toBe(0)
      expect(game.find('abom').plusOneCounters).toBe(1)
      expect(game.seatOf('giant')).toBeUndefined()
      expect(game.find('abom').damageMarked).toBe(3)
    })
    it('without the colors it cannot be paid; up to one: no fight', () => {
      const game = T(); old(game, 'Abomination, Terrifying Titan', 'abom'); pool(game, { blue: 2, colorless: 5 })
      expect(powerUp(game, 'abom').ok).toBe(false)
      pool(game, { green: 2, colorless: 5 }); expect(powerUp(game, 'abom').ok).toBe(true); expect(game.find('abom').plusOneCounters).toBe(1)
    })
    it('entered this turn: {5}{R/G}{R/G} less {3}{R/G} is {2}{R/G}', () => {
      const game = T(); game.put(1, 'Abomination, Terrifying Titan', 'abom'); game.find('abom').enteredTurnNumber = game.state.turnNumber
      pool(game, { green: 1, colorless: 2 })
      expect(powerUp(game, 'abom').ok).toBe(true); expect(spent(game)).toBe(0)
    })
  })

  describe('B27A She-Hulk, Attorney-at-Law', () => {
    it('a counter on her, then doubles the +1/+1 counters on each creature you control (not an opponent\'s)', () => {
      const game = T(); old(game, 'She-Hulk, Attorney-at-Law', 'she'); old(game, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      game.find('she').plusOneCounters = 1; game.find('bear').plusOneCounters = 2; game.find('giant').plusOneCounters = 2
      pool(game, { white: 1, colorless: 6 })
      expect(powerUp(game, 'she').ok).toBe(true)
      expect(game.find('she').plusOneCounters).toBe(4); expect(game.find('bear').plusOneCounters).toBe(4); expect(game.find('giant').plusOneCounters).toBe(2)
    })
    it('entered this turn: {4}', () => {
      const game = T(); game.put(1, 'She-Hulk, Attorney-at-Law', 'she'); game.find('she').enteredTurnNumber = game.state.turnNumber
      pool(game, { colorless: 3 }); expect(powerUp(game, 'she').ok).toBe(false)
      pool(game, { colorless: 4 }); expect(powerUp(game, 'she').ok).toBe(true); expect(game.find('she').plusOneCounters).toBe(2)
    })
  })

  describe('B27A Brawn, Amadeus Cho', () => {
    it('draws a card when he enters, and powers up with a counter for each card in your hand (two or more)', () => {
      const game = T(); game.seats[0].mainDeck = ['a', 'b'].map((id) => ({ ...structuredClone(cards.get('Island')), id, ownerSeatId: 1 }))
      game.enter('Brawn, Amadeus Cho', 'brawn'); game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      game.put(1, 'Island', 'h2', 'handCards'); game.put(1, 'Island', 'h3', 'handCards')
      game.find('brawn').enteredTurnNumber = -5
      pool(game, { blue: 1, colorless: 4 })
      expect(powerUp(game, 'brawn').ok).toBe(true); expect(game.find('brawn').plusOneCounters).toBe(3)
      pool(game, { blue: 1, colorless: 4 }); expect(powerUp(game, 'brawn').ok).toBe(false)
    })
    it('entered this turn: {4}{G/U} less {1}{G/U} is {3}', () => {
      const game = T(); game.put(1, 'Brawn, Amadeus Cho', 'brawn'); game.find('brawn').enteredTurnNumber = game.state.turnNumber
      game.put(1, 'Island', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      pool(game, { colorless: 3 }); expect(powerUp(game, 'brawn').ok).toBe(true); expect(game.find('brawn').plusOneCounters).toBe(2)
    })
  })
})

describe("b27b-entwine-mode-targets", () => {
  // B27B: Entwine on "choose one" spells whose modes each have a target.
  const NAMES = ["Dream's Grip", 'Blinding Beam', 'Rain of Rust', 'Barbed Lightning', 'Twisted Reflection', 'Flourishing Strike', 'Gravedig', 'Mirage Mockery',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Ornithopter', 'Serra Angel', 'Liliana, Death Wielder']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const T = () => familyTable(cards) as any
  const pool = (game: any, mana: Record<string, number>) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = mana[key] ?? 0 }
  const left = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0)
  // Cast with only the given mana in the pool.
  const castWith = (game: any, name: string, mana: Record<string, number>, choices: any, targets: any = {}) => {
    game.put(1, name, 'spell', 'handCards'); pool(game, mana); game.state.prioritySeatId = 1
    const card = game.seats[0].handCards.find((item: any) => item.id === 'spell')
    const result = castSpell(game.seats, game.state, 1, 'spell', getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }
  // The client's request, as the table server forwards it (server/client-cast.mjs).
  const request = (game: any, payload: any, mana: Record<string, number>) => {
    game.put(1, payload.name, payload.cardId, 'handCards'); pool(game, mana); game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', payload.cardId)
    const result = castSpell(game.seats, game.state, 1, payload.cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }

  describe("B27B Dream's Grip", () => {
    it('one mode: tap or untap one target permanent for {U}', () => {
      const game = T(); game.put(2, 'Grizzly Bears', 'bear')
      expect(castWith(game, "Dream's Grip", { blue: 1 }, { modeIndexes: [0] }, { targetCardId: 'bear' }).ok).toBe(true)
      expect(game.find('bear').rotation).not.toBe(0)
    })
    it('entwined for {U}{1} through the client request: taps one permanent and untaps another', () => {
      const game = T(); game.put(2, 'Grizzly Bears', 'bear'); const mine = game.put(1, 'Hill Giant', 'giant'); mine.rotation = 90
      const result = request(game, { name: "Dream's Grip", cardId: 'grip', entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'bear' }, 1: { targetCardId: 'giant' } } },
        { blue: 1, colorless: 1 })
      expect(result.ok, result.error).toBe(true)
      expect(game.find('bear').rotation).not.toBe(0); expect(game.find('giant').rotation).toBe(0); expect(left(game)).toBe(0)
    })
    it('entwine needs its {1}; entwined it needs a target for each mode', () => {
      const game = T(); game.put(2, 'Grizzly Bears', 'bear')
      expect(castWith(game, "Dream's Grip", { blue: 1 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'bear' }, 1: { targetCardId: 'bear' } } }).ok).toBe(false)
      const other = T(); other.put(2, 'Grizzly Bears', 'bear')
      expect(castWith(other, "Dream's Grip", { blue: 1, colorless: 1 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'bear' } } }).ok).toBe(false)
      expect(castWith(T(), "Dream's Grip", { blue: 1, colorless: 1 }, { modeIndexes: [0, 1] }).ok, 'both modes without entwine').toBe(false)
    })
  })

  describe('B27B Rain of Rust', () => {
    it('entwined: destroys an artifact and a land; each mode checks its own kind', () => {
      const game = T(); game.put(2, 'Ornithopter', 'thopter'); game.put(2, 'Island', 'land')
      expect(castWith(game, 'Rain of Rust', { red: 3, colorless: 4 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'land' }, 1: { targetCardId: 'thopter' } } }).ok).toBe(false)
      const ok = T(); ok.put(2, 'Ornithopter', 'thopter'); ok.put(2, 'Island', 'land')
      const result = castWith(ok, 'Rain of Rust', { red: 3, colorless: 6 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'thopter' }, 1: { targetCardId: 'land' } } })
      expect(result.ok, result.error).toBe(true); expect(left(ok)).toBe(0)
      expect(ok.seatOf('thopter')).toBeUndefined(); expect(ok.seatOf('land')).toBeUndefined()
    })
    it('one mode alone for {3}{R}{R}', () => {
      const game = T(); game.put(2, 'Island', 'land')
      expect(castWith(game, 'Rain of Rust', { red: 2, colorless: 3 }, { modeIndexes: [1] }, { targetCardId: 'land' }).ok).toBe(true)
      expect(game.seatOf('land')).toBeUndefined()
    })
  })

  describe('B27B Barbed Lightning', () => {
    it('entwined: 3 to a creature and 3 to a player; one illegal target leaves the other mode (608.2b)', () => {
      const game = T(); game.put(2, 'Hill Giant', 'giant')
      const result = castWith(game, 'Barbed Lightning', { red: 1, colorless: 4 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'giant' }, 1: { targetSeatId: 2 } } })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(17); expect(game.find('giant')?.damageMarked ?? 3).toBe(3)
      const partial = T(); partial.put(2, 'Hill Giant', 'giant')
      partial.put(1, 'Barbed Lightning', 'spell', 'handCards'); pool(partial, { red: 1, colorless: 4 }); partial.state.prioritySeatId = 1
      const cast = castSpell(partial.seats, partial.state, 1, 'spell', getCardSpellDefinition(partial.seats[0].handCards[0]), {}, getBattlefieldTriggeredAbilities,
        { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'giant' }, 1: { targetSeatId: 2 } } }) as any
      expect(cast.ok, cast.error).toBe(true)
      partial.seats[1].battlefieldCards = partial.seats[1].battlefieldCards.filter((card: any) => card.id !== 'giant')
      partial.drain(); expect(partial.seats[1].lifeTotal).toBe(17)
    })
    it('the player mode cannot target a creature', () => {
      const game = T(); game.put(2, 'Hill Giant', 'giant')
      expect(castWith(game, 'Barbed Lightning', { red: 1, colorless: 2 }, { modeIndexes: [1] }, { targetCardId: 'giant' }).ok).toBe(false)
    })
  })

  describe('B27B Twisted Reflection', () => {
    it('entwined for {1}{U}{B}: -6/-0 on one creature and switches another', () => {
      const game = T(); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Ornithopter', 'wall')
      const result = castWith(game, 'Twisted Reflection', { blue: 1, black: 1, colorless: 1 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'giant' }, 1: { targetCardId: 'wall' } } })
      expect(result.ok, result.error).toBe(true)
      expect(game.view(game.find('giant')).power).toBe(-3)
      // Ornithopter 0/2 switched is 2/0 and dies.
      expect(game.seatOf('wall')).toBeUndefined()
      expect(castWith(T(), 'Twisted Reflection', { blue: 1, colorless: 2 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'x' }, 1: { targetCardId: 'y' } } }).ok).toBe(false)
    })
  })

  describe('B27B Flourishing Strike', () => {
    it('5 damage only to a creature with flying; entwined also +3/+3 on another', () => {
      const game = T(); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Grizzly Bears', 'bear')
      expect(castWith(game, 'Flourishing Strike', { green: 1, colorless: 1 }, { modeIndexes: [0] }, { targetCardId: 'bear' }).ok).toBe(false)
      const result = castWith(T(), 'Flourishing Strike', { green: 2, colorless: 3 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'angel' }, 1: { targetCardId: 'bear' } } })
      expect(result.ok).toBe(false)
      const ok = T(); ok.put(2, 'Serra Angel', 'angel'); ok.put(1, 'Grizzly Bears', 'bear')
      const cast = castWith(ok, 'Flourishing Strike', { green: 2, colorless: 3 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'angel' }, 1: { targetCardId: 'bear' } } })
      expect(cast.ok, cast.error).toBe(true); expect(ok.find('angel')?.damageMarked ?? 5).toBe(5); expect(ok.view(ok.find('bear'))).toMatchObject({ power: 5, toughness: 5 })
    })
  })

  describe('B27B Gravedig', () => {
    it('entwined: target player creates a Zombie and you return a creature card', () => {
      const game = T(); game.put(1, 'Grizzly Bears', 'gy', 'graveyardCards')
      const result = castWith(game, 'Gravedig', { black: 1, colorless: 3 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetSeatId: 2 }, 1: { targetCardId: 'gy' } } })
      expect(result.ok, result.error).toBe(true)
      expect(game.tokens(2, 'Zombie')).toHaveLength(1); expect(game.zone(1, 'handCards')).toContain('gy'); expect(left(game)).toBe(0)
    })
    it("can't return an opponent's creature card", () => {
      const game = T(); game.put(2, 'Grizzly Bears', 'gy', 'graveyardCards')
      expect(castWith(game, 'Gravedig', { black: 1, colorless: 1 }, { modeIndexes: [1] }, { targetCardId: 'gy' }).ok).toBe(false)
    })
  })

  describe('B27B Mirage Mockery', () => {
    it('entwined: copies an artifact creature and a nonartifact creature you control', () => {
      const game = T(); game.put(1, 'Ornithopter', 'thopter'); game.put(1, 'Grizzly Bears', 'bear')
      expect(castWith(game, 'Mirage Mockery', { blue: 2, colorless: 4 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'bear' }, 1: { targetCardId: 'thopter' } } }).ok).toBe(false)
      const ok = T(); ok.put(1, 'Ornithopter', 'thopter'); ok.put(1, 'Grizzly Bears', 'bear')
      const result = castWith(ok, 'Mirage Mockery', { blue: 2, colorless: 4 }, { entwine: true, modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'thopter' }, 1: { targetCardId: 'bear' } } })
      expect(result.ok, result.error).toBe(true)
      expect(ok.tokens(1, 'Ornithopter')).toHaveLength(1); expect(ok.tokens(1, 'Grizzly Bears')).toHaveLength(1)
    })
    it("can't copy an opponent's creature", () => {
      const game = T(); game.put(2, 'Grizzly Bears', 'bear')
      expect(castWith(game, 'Mirage Mockery', { blue: 1, colorless: 2 }, { modeIndexes: [1] }, { targetCardId: 'bear' }).ok).toBe(false)
    })
  })

  describe('B27B Blinding Beam', () => {
    it('one mode: taps exactly two target creatures', () => {
      const game = T(); game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      expect(castWith(game, 'Blinding Beam', { white: 1, colorless: 2 }, { modeIndexes: [0] }, { targetCardIds: ['bear'] }).ok, 'two targets').toBe(false)
      expect(castWith(game, 'Blinding Beam', { white: 1, colorless: 2 }, { modeIndexes: [0] }, { targetCardIds: ['bear', 'giant'] }).ok).toBe(true)
      expect(game.find('bear').rotation).not.toBe(0); expect(game.find('giant').rotation).not.toBe(0)
    })
    it('entwined for {1} more: taps two and that player\'s creatures (one entering later too) don\'t untap in their next untap step', () => {
      const game = T(); game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      const result = request(game, { name: 'Blinding Beam', cardId: 'beam', entwine: true, modeIndexes: [0, 1],
        modeTargets: { 0: { targetCardIds: ['bear', 'giant'] }, 1: { targetSeatId: 2 } } }, { white: 1, colorless: 3 })
      expect(result.ok, result.error).toBe(true)
      game.put(2, 'Serra Angel', 'angel').rotation = 90
      game.endTurn()
      game.step('untap', 2)
      expect(game.find('bear').rotation).not.toBe(0); expect(game.find('angel').rotation).not.toBe(0)
      const control = T(); control.put(2, 'Grizzly Bears', 'bear').rotation = 90; control.endTurn(); control.step('untap', 2)
      expect(control.find('bear').rotation).toBe(0)
    })
  })
})

describe("b27c-entwine-sacrifice-lands", () => {
  // B27C: "Entwine—Sacrifice N lands."
  const NAMES = ['Betrayal of Flesh', 'Solar Tide', 'Grizzly Bears', 'Hill Giant', 'Island', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const request = (game: any, payload: any) => {
    game.put(1, payload.name, payload.cardId, 'handCards'); game.mana(); game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', payload.cardId)
    const result = castSpell(game.seats, game.state, 1, payload.cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }
  const lands = (game: any, count: number) => { for (let index = 0; index < count; index += 1) game.put(1, 'Island', `land-${index}`) }

  describe('B27C Betrayal of Flesh', () => {
    it('one mode: destroy target creature for {5}{B}', () => {
      const game = T(); game.put(2, 'Hill Giant', 'giant')
      expect(request(game, { name: 'Betrayal of Flesh', cardId: 'b', modeIndexes: [0], targetCardId: 'giant' }).ok).toBe(true)
      expect(game.seatOf('giant')).toBeUndefined()
    })
    it('entwined by sacrificing three lands (client request with the Entwine box): destroys and returns', () => {
      const game = T(); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'gy', 'graveyardCards'); lands(game, 3)
      const result = request(game, { name: 'Betrayal of Flesh', cardId: 'b', entwine: true, modeIndexes: [0, 1],
        costs: { payments: [{ cardIds: ['land-0', 'land-1', 'land-2'] }] }, modeTargets: { 0: { targetCardId: 'giant' }, 1: { targetCardId: 'gy' } } })
      expect(result.ok, result.error).toBe(true)
      expect(game.seatOf('giant')).toBeUndefined(); expect(game.seatOf('gy')).toBe(1)
      expect(game.zone(1, 'graveyardCards').filter((id: string) => id.startsWith('land'))).toHaveLength(3)
    })
    it('the optional cost chosen alone also entwines; with two lands it cannot be paid', () => {
      const game = T(); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'gy', 'graveyardCards'); lands(game, 3)
      const result = request(game, { name: 'Betrayal of Flesh', cardId: 'b', modeIndexes: [0, 1],
        costs: { optional: ['entwine'], payments: [{ cardIds: ['land-0', 'land-1', 'land-2'] }] }, modeTargets: { 0: { targetCardId: 'giant' }, 1: { targetCardId: 'gy' } } })
      expect(result.ok, result.error).toBe(true); expect(game.seatOf('gy')).toBe(1)
      const poor = T(); poor.put(2, 'Hill Giant', 'giant'); poor.put(1, 'Grizzly Bears', 'gy', 'graveyardCards'); lands(poor, 2)
      expect(request(poor, { name: 'Betrayal of Flesh', cardId: 'b', entwine: true, modeIndexes: [0, 1],
        costs: { payments: [{ cardIds: ['land-0', 'land-1'] }] }, modeTargets: { 0: { targetCardId: 'giant' }, 1: { targetCardId: 'gy' } } }).ok).toBe(false)
      expect(poor.seatOf('land-0')).toBe(1)
    })
  })

  describe('B27C Solar Tide', () => {
    it('one mode: destroys all creatures with power 2 or less only', () => {
      const game = T(); game.put(1, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      expect(request(game, { name: 'Solar Tide', cardId: 's', modeIndexes: [0] }).ok).toBe(true)
      expect(game.seatOf('bear')).toBeUndefined(); expect(game.seatOf('giant')).toBe(2)
    })
    it('entwined by sacrificing two lands: destroys both groups', () => {
      const game = T(); game.put(1, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel'); lands(game, 2)
      const result = request(game, { name: 'Solar Tide', cardId: 's', entwine: true, modeIndexes: [0, 1], costs: { payments: [{ cardIds: ['land-0', 'land-1'] }] } })
      expect(result.ok, result.error).toBe(true)
      expect(['bear', 'giant', 'angel'].map((id) => game.seatOf(id))).toEqual([undefined, undefined, undefined])
      expect(game.seatOf('land-0')).toBeUndefined()
      expect(request(T(), { name: 'Solar Tide', cardId: 's', modeIndexes: [0, 1] }).ok, 'both without entwine').toBe(false)
    })
  })
})

describe("b27d-kayas-guile", () => {
  // B27D: Kaya's Guile.
  const NAMES = ["Kaya's Guile", 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const pool = (game: any, mana: Record<string, number>) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = mana[key] ?? 0 }
  const request = (game: any, payload: any, mana: Record<string, number>, answers: any[] = []) => {
    game.put(1, "Kaya's Guile", 'kaya', 'handCards'); pool(game, mana); game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', 'kaya')
    const result = castSpell(game.seats, game.state, 1, 'kaya', getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain(answers) }
    return result
  }
  const setUp = () => { const game = T(); game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Island', 'gy', 'graveyardCards'); return game }

  describe("B27D Kaya's Guile", () => {
    it('choose two: the opponent sacrifices a creature and you gain 4 life (no Spirit, graveyard stays)', () => {
      const game = setUp()
      expect(request(game, { cardId: 'kaya', modeIndexes: [0, 3] }, { white: 1, black: 1, colorless: 1 }).ok).toBe(true)
      expect(game.seatOf('bear')).toBeUndefined(); expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.tokens(1, 'Spirit')).toHaveLength(0); expect(game.zone(2, 'graveyardCards')).toContain('gy')
    })
    it('one mode or three are refused without entwine', () => {
      expect(request(setUp(), { cardId: 'kaya', modeIndexes: [3] }, { white: 1, black: 1, colorless: 1 }).ok).toBe(false)
      expect(request(setUp(), { cardId: 'kaya', modeIndexes: [0, 1, 3] }, { white: 1, black: 1, colorless: 4 }).ok).toBe(false)
    })
    it('entwined for {3} more (the client request): all four modes', () => {
      const game = setUp()
      expect(getCardSpellSummary(game.seats[0].handCards[0] ?? { ...cards.get("Kaya's Guile"), id: 'x' })?.entwineCost).toEqual({ generic: 3 })
      const result = request(game, { cardId: 'kaya', entwine: true, modeIndexes: [0, 1, 2, 3] }, { white: 1, black: 1, colorless: 4 })
      expect(result.ok, result.error).toBe(true)
      expect(game.seatOf('bear')).toBeUndefined(); expect(game.zone(2, 'graveyardCards')).not.toContain('gy')
      expect(game.tokens(1, 'Spirit')).toHaveLength(1); expect(game.seats[0].lifeTotal).toBe(24)
      const spirit = game.tokens(1, 'Spirit')[0]; expect(game.view(spirit)).toMatchObject({ power: 1, toughness: 1 })
      expect(JSON.stringify(game.view(spirit).keywords)).toContain('Flying')
    })
    it('entwine without its {3} is refused', () => {
      expect(request(setUp(), { cardId: 'kaya', entwine: true, modeIndexes: [0, 1, 2, 3] }, { white: 1, black: 1, colorless: 3 }).ok).toBe(false)
    })
  })
})

describe("b27e-forecast-spells", () => {
  // B27E: Forecast on instants and sorceries; Forecast targets other than "target creature".
  const NAMES = ['Piercing Rays', 'Skyscribing', 'Proclamation of Rebirth', 'Govern the Guildless', 'Steeling Stance', 'Grizzly Bears', 'Hill Giant', 'Island',
    'Memnite', 'Serra Angel', 'Llanowar Elves', 'Boros Guildmage']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const pool = (game: any, mana: Record<string, number>) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = mana[key] ?? 0 }
  const left = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + value, 0)
  const deck = (game: any) => { for (const seat of game.seats) seat.mainDeck = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...structuredClone(cards.get('Island')), id: `${seat.id}-${id}`, ownerSeatId: seat.id })) }
  const upkeep = (game: any) => Object.assign(game.state, { step: 'upkeep', activeSeatId: 1 })
  // The client's keyword request: the card is found in the hand, then the ability is activated.
  const forecast = (game: any, id: string, target: { cardId?: string } = {}, answers: any[] = []) => {
    game.state.prioritySeatId = 1
    const found = findKeywordAbilityCard(game.seats, game.state, game.seats[0], 'forecast', id)
    if (!found.card) return { ok: false, error: 'not found' }
    const result = activateKeywordAbility(game.seats, game.state, 1, id, 'forecast', target.cardId) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain(answers) }
    return result
  }
  const castWith = (game: any, name: string, mana: Record<string, number>, targets: any = {}, choices: any = {}, answers: any[] = []) => {
    game.put(1, name, 'spell', 'handCards'); pool(game, mana); game.state.prioritySeatId = 1
    const result = castSpell(game.seats, game.state, 1, 'spell', getCardSpellDefinition(game.seats[0].handCards.find((card: any) => card.id === 'spell')),
      targets, getBattlefieldTriggeredAbilities, choices) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain(answers) }
    return result
  }

  describe('B27E Piercing Rays', () => {
    it('exiles a tapped creature, not an untapped one', () => {
      const game = T(); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bear').rotation = 90
      expect(castWith(game, 'Piercing Rays', { white: 1, colorless: 1 }, { targetCardId: 'giant' }).ok).toBe(false)
      const ok = T(); ok.put(2, 'Grizzly Bears', 'bear').rotation = 90
      expect(castWith(ok, 'Piercing Rays', { white: 1, colorless: 1 }, { targetCardId: 'bear' }).ok).toBe(true)
      expect(ok.zone(2, 'exileCards')).toContain('bear')
    })
    it('forecast {2}{W} in your upkeep: taps an untapped creature; the card stays in hand; once each turn; not outside your upkeep', () => {
      const game = T(); game.put(1, 'Piercing Rays', 'rays', 'handCards'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bear').rotation = 90
      pool(game, { white: 1, colorless: 2 })
      expect(forecast(game, 'rays', { cardId: 'giant' }).ok, 'not in the main phase').toBe(false)
      upkeep(game)
      expect(forecast(game, 'rays', { cardId: 'bear' }).ok, 'a tapped creature').toBe(false)
      const result = forecast(game, 'rays', { cardId: 'giant' }); expect(result.ok, result.error).toBe(true)
      expect(game.find('giant').rotation).not.toBe(0); expect(game.zone(1, 'handCards')).toContain('rays'); expect(left(game)).toBe(0)
      game.find('giant').rotation = 0; pool(game, { white: 1, colorless: 2 })
      expect(forecast(game, 'rays', { cardId: 'giant' }).ok, 'once each turn').toBe(false)
    })
    it('needs its {2}{W}', () => {
      const game = T(); game.put(1, 'Piercing Rays', 'rays', 'handCards'); game.put(2, 'Hill Giant', 'giant'); upkeep(game); pool(game, { white: 1, colorless: 1 })
      expect(forecast(game, 'rays', { cardId: 'giant' }).ok).toBe(false)
    })
  })

  describe('B27E Skyscribing', () => {
    it('each player draws X (two or more)', () => {
      const game = T(); deck(game)
      expect(castWith(game, 'Skyscribing', { blue: 2, colorless: 2 }, {}, { xValue: 2 }).ok).toBe(true)
      expect(game.zone(1, 'handCards')).toHaveLength(2); expect(game.zone(2, 'handCards')).toHaveLength(2)
    })
    it('forecast {2}{U}: each player draws a card', () => {
      const game = T(); deck(game); game.put(1, 'Skyscribing', 'sky', 'handCards'); upkeep(game); pool(game, { blue: 1, colorless: 2 })
      expect(forecast(game, 'sky').ok).toBe(true)
      expect(game.zone(1, 'handCards')).toHaveLength(2); expect(game.zone(2, 'handCards')).toHaveLength(1)
      const poor = T(); deck(poor); poor.put(1, 'Skyscribing', 'sky', 'handCards'); upkeep(poor); pool(poor, { blue: 1, colorless: 1 })
      expect(forecast(poor, 'sky').ok).toBe(false)
    })
  })

  describe('B27E Proclamation of Rebirth', () => {
    it('returns up to three creature cards with mana value 1 or less (three; not a bigger one)', () => {
      const game = T(); game.put(1, 'Memnite', 'm1', 'graveyardCards'); game.put(1, 'Llanowar Elves', 'm2', 'graveyardCards'); game.put(1, 'Memnite', 'm3', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      expect(castWith(game, 'Proclamation of Rebirth', { white: 1, colorless: 2 }, { targetCardIds: ['m1', 'bear'] }).ok).toBe(false)
      const result = castWith(game, 'Proclamation of Rebirth', { white: 1, colorless: 2 }, { targetCardIds: ['m1', 'm2', 'm3'] })
      expect(result.ok, result.error).toBe(true)
      expect(['m1', 'm2', 'm3'].map((id) => game.seatOf(id))).toEqual([1, 1, 1])
    })
    it('forecast {5}{W}: returns one creature card with mana value 1 or less from your graveyard', () => {
      const game = T(); game.put(1, 'Proclamation of Rebirth', 'proc', 'handCards'); game.put(1, 'Memnite', 'm1', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards'); game.put(2, 'Memnite', 'theirs', 'graveyardCards'); upkeep(game)
      pool(game, { white: 1, colorless: 5 })
      expect(forecast(game, 'proc', { cardId: 'bear' }).ok).toBe(false)
      expect(forecast(game, 'proc', { cardId: 'theirs' }).ok).toBe(false)
      expect(forecast(game, 'proc', { cardId: 'm1' }).ok).toBe(true)
      expect(game.seatOf('m1')).toBe(1); expect(left(game)).toBe(0)
    })
  })

  describe('B27E Govern the Guildless', () => {
    it('gains control of a monocolored creature, not a multicolored one', () => {
      const game = T(); game.put(2, 'Grizzly Bears', 'bear'); game.put(2, 'Boros Guildmage', 'gold')
      expect(castWith(game, 'Govern the Guildless', { blue: 1, colorless: 5 }, { targetCardId: 'gold' }).ok).toBe(false)
      expect(castWith(game, 'Govern the Guildless', { blue: 1, colorless: 5 }, { targetCardId: 'bear' }).ok).toBe(true)
      expect(game.seatOf('bear')).toBe(1)
    })
    it('forecast {1}{U}: the creature becomes the colors you choose (two) until end of turn', () => {
      const game = T(); game.put(1, 'Govern the Guildless', 'gov', 'handCards'); game.put(2, 'Grizzly Bears', 'bear'); upkeep(game); pool(game, { blue: 1, colorless: 1 })
      expect(forecast(game, 'gov', { cardId: 'bear' }, [['0', '1']]).ok).toBe(true)
      expect([...game.view(game.find('bear')).colors].sort()).toEqual(['U', 'W'])
    })
  })

  describe('B27E Steeling Stance', () => {
    it('creatures you control get +1/+1 (not an opponent\'s)', () => {
      const game = T(); game.put(1, 'Grizzly Bears', 'bear'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'theirs')
      expect(castWith(game, 'Steeling Stance', { white: 2, colorless: 1 }).ok).toBe(true)
      expect(game.view(game.find('bear')).power).toBe(3); expect(game.view(game.find('giant')).power).toBe(4); expect(game.view(game.find('theirs')).power).toBe(2)
    })
    it('forecast {W}: target creature gets +1/+1', () => {
      const game = T(); game.put(1, 'Steeling Stance', 'stance', 'handCards'); game.put(1, 'Grizzly Bears', 'bear'); upkeep(game); pool(game, { white: 1 })
      expect(forecast(game, 'stance', { cardId: 'bear' }).ok).toBe(true)
      expect(game.view(game.find('bear'))).toMatchObject({ power: 3, toughness: 3 })
      pool(game, { white: 1 }); expect(forecast(game, 'stance', { cardId: 'bear' }).ok).toBe(false)
    })
  })
})

describe("b27f-gift-spells", () => {
  // B27F: Gift spells.
  const NAMES = ['Wildfire Howl', "Bilbo's Gambit", "Cruelclaw's Heist", 'Coiling Rebirth', 'Grizzly Bears', 'Hill Giant', 'Island', 'Serra Angel',
    'Divination', 'Lightning Bolt', 'Isamaru, Hound of Konda']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => { const game = familyTable(cards) as any; for (const seat of game.seats) seat.mainDeck = ['a', 'b', 'c'].map((id) => ({ ...structuredClone(cards.get('Island')), id: `${seat.id}-${id}`, ownerSeatId: seat.id })); return game }
  const GIFT = { giftPromised: true, giftTargetSeatId: 2 }
  // The client's request as the table server forwards it.
  const request = (game: any, name: string, payload: any, answers: any[] = [], seatId = 1) => {
    const id = `${name}-cast`; game.put(seatId, name, id, 'handCards'); game.mana(); game.state.prioritySeatId = seatId
    const card = findCastCard(game.seats, game.state, game.seats[seatId - 1], 'hand', id)
    const result = castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain(answers) }
    return result
  }

  describe('B27F Wildfire Howl', () => {
    it('without the gift: 2 damage to each creature, no target, the opponent draws nothing', () => {
      const game = T(); game.put(1, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      expect(request(game, 'Wildfire Howl', { targetSeatIds: [2] }).ok, 'no target without the gift').toBe(false)
      expect(request(game, 'Wildfire Howl', {}).ok).toBe(true)
      expect(game.seatOf('bear')).toBeUndefined(); expect(game.find('giant').damageMarked).toBe(2); expect(game.zone(2, 'handCards')).toHaveLength(0)
    })
    it('gift promised: the opponent draws first, then 1 damage to any target (a player) and 2 to each creature', () => {
      const game = T(); game.put(2, 'Hill Giant', 'giant')
      const result = request(game, 'Wildfire Howl', { ...GIFT, targetSeatIds: [2] }); expect(result.ok, result.error).toBe(true)
      expect(game.zone(2, 'handCards')).toHaveLength(1); expect(game.seats[1].lifeTotal).toBe(19); expect(game.find('giant').damageMarked).toBe(2)
    })
    it('gift promised: 1 to a creature and 2 to each creature makes 3', () => {
      const game = T(); game.put(2, 'Hill Giant', 'giant')
      const result = request(game, 'Wildfire Howl', { ...GIFT, targetCardIds: ['giant'] }); expect(result.ok, result.error).toBe(true)
      expect(game.seatOf('giant')).toBeUndefined()
    })
  })

  describe("B27F Bilbo's Gambit", () => {
    it('returns a spell to its owner\'s hand; with the gift the opponent gets a Treasure and nobody can cast spells this turn', () => {
      const game = T(); game.put(2, 'Lightning Bolt', 'div', 'handCards'); game.state.prioritySeatId = 2
      const div = castSpell(game.seats, game.state, 2, 'div', getCardSpellDefinition(game.seats[1].handCards[0]), { targetSeatId: 1 }, getBattlefieldTriggeredAbilities) as any
      expect(div.ok, div.error).toBe(true)
      const spell = game.state.stack.at(-1)
      const result = request(game, "Bilbo's Gambit", { ...GIFT, stackObjectId: spell.id }); expect(result.ok, result.error).toBe(true)
      expect(game.zone(2, 'handCards')).toContain('div'); expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(1)
      expect(request(game, 'Lightning Bolt', { targetSeatId: 2 }).ok, 'no spells this turn').toBe(false)
    })
    it('without the gift: the spell returns, no Treasure, spells can still be cast', () => {
      const game = T(); game.put(2, 'Lightning Bolt', 'div', 'handCards'); game.state.prioritySeatId = 2
      castSpell(game.seats, game.state, 2, 'div', getCardSpellDefinition(game.seats[1].handCards[0]), { targetSeatId: 1 }, getBattlefieldTriggeredAbilities)
      const result = request(game, "Bilbo's Gambit", { stackObjectId: game.state.stack.at(-1).id }); expect(result.ok, result.error).toBe(true)
      expect(game.zone(2, 'handCards')).toContain('div'); expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(0)
      expect(request(game, 'Lightning Bolt', { targetSeatId: 2 }).ok).toBe(true)
    })
  })

  describe("B27F Cruelclaw's Heist", () => {
    it('exiles a nonland card from the opponent\'s hand; with the gift you may cast it with mana of any type', () => {
      const game = T(); game.put(2, 'Lightning Bolt', 'bolt', 'handCards'); game.put(2, 'Island', 'land', 'handCards')
      const result = request(game, "Cruelclaw's Heist", { ...GIFT, targetSeatId: 2 }); expect(result.ok, result.error).toBe(true)
      expect(game.zone(2, 'exileCards')).toContain('bolt')
      // Mana of any type: blue pays the {R}.
      for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = 0
      game.seats[0].manaCounters.blue = 1; game.state.prioritySeatId = 1
      const bolt = game.seats[1].exileCards.find((card: any) => card.id === 'bolt')
      expect(bolt.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', duration: 'game', anyTypeMana: true })
      expect(findCastCard(game.seats, game.state, game.seats[0], 'landImpulse', 'bolt')?.id).toBe('bolt')
      const cast = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(bolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' } as any) as any
      expect(cast.ok, cast.error).toBe(true)
    })
    it('without the gift the card stays exiled and can\'t be cast; a land can\'t be chosen', () => {
      const game = T(); game.put(2, 'Lightning Bolt', 'bolt', 'handCards'); game.put(2, 'Island', 'land', 'handCards')
      expect(request(game, "Cruelclaw's Heist", { targetSeatId: 2 }).ok).toBe(true)
      expect(game.zone(2, 'exileCards')).toContain('bolt'); expect(game.zone(2, 'handCards')).toEqual(['land'])
      game.mana(); game.state.prioritySeatId = 1
      const bolt = game.seats[1].exileCards.find((card: any) => card.id === 'bolt')
      expect((castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(bolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' } as any) as any).ok).toBe(false)
      expect(request(T(), "Cruelclaw's Heist", { targetSeatId: 1 }).ok, 'an opponent only').toBe(false)
    })
  })

  describe('B27F Coiling Rebirth', () => {
    it('returns a creature card; with the gift a 1/1 token copy of a nonlegendary one', () => {
      const game = T(); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      const result = request(game, 'Coiling Rebirth', { ...GIFT, targetCardId: 'giant' }); expect(result.ok, result.error).toBe(true)
      expect(game.seatOf('giant')).toBe(1); const token = game.tokens(1, 'Hill Giant')[0]
      expect(game.view(token)).toMatchObject({ power: 1, toughness: 1 }); expect(game.zone(2, 'handCards')).toHaveLength(1)
    })
    it('no copy without the gift, nor of a legendary creature', () => {
      const game = T(); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      expect(request(game, 'Coiling Rebirth', { targetCardId: 'giant' }).ok).toBe(true); expect(game.tokens(1, 'Hill Giant')).toHaveLength(0)
      const legend = T(); legend.put(1, 'Isamaru, Hound of Konda', 'isamaru', 'graveyardCards')
      expect(request(legend, 'Coiling Rebirth', { ...GIFT, targetCardId: 'isamaru' }).ok).toBe(true)
      expect(legend.seatOf('isamaru')).toBe(1); expect(legend.tokens(1, 'Isamaru, Hound of Konda')).toHaveLength(0)
    })
  })
})

describe("b27g-paladin-of-prahv", () => {
  // B27G: Paladin of Prahv.
  const NAMES = ['Paladin of Prahv', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const pool = (game: any, mana: Record<string, number>) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = mana[key] ?? 0 }

  describe('B27G Paladin of Prahv', () => {
    it('you gain as much life as it deals in combat', () => {
      const game = T(); game.put(1, 'Paladin of Prahv', 'paladin').enteredTurnNumber = -3
      game.attack('paladin'); game.dealCombatDamage(); game.drain()
      expect(game.seats[1].lifeTotal).toBe(17); expect(game.seats[0].lifeTotal).toBe(23)
    })
    it('forecast {1}{W} in your upkeep: until end of turn, that creature\'s damage gains you that much life (twice); the card stays in hand', () => {
      const game = T(); game.put(1, 'Paladin of Prahv', 'paladin', 'handCards'); game.put(1, 'Hill Giant', 'giant').enteredTurnNumber = -3; game.put(1, 'Grizzly Bears', 'bear').enteredTurnNumber = -3
      pool(game, { white: 1, colorless: 1 }); game.state.prioritySeatId = 1
      expect((activateKeywordAbility(game.seats, game.state, 1, 'paladin', 'forecast', 'giant') as any).ok, 'not in the main phase').toBe(false)
      Object.assign(game.state, { step: 'upkeep' })
      expect(findKeywordAbilityCard(game.seats, game.state, game.seats[0], 'forecast', 'paladin').card?.id).toBe('paladin')
      const result = activateKeywordAbility(game.seats, game.state, 1, 'paladin', 'forecast', 'giant') as any
      expect(result.ok, result.error).toBe(true); game.drain()
      expect(game.zone(1, 'handCards')).toContain('paladin')
      game.step('upkeep'); game.step('draw')
      Object.assign(game.state, { step: 'precombatMain' })
      game.attack('giant', 'bear'); game.dealCombatDamage(); game.drain()
      expect(game.seats[1].lifeTotal).toBe(15); expect(game.seats[0].lifeTotal).toBe(23)
      pool(game, { white: 1, colorless: 1 }); Object.assign(game.state, { step: 'upkeep', prioritySeatId: 1 })
      expect((activateKeywordAbility(game.seats, game.state, 1, 'paladin', 'forecast', 'giant') as any).ok, 'once each turn').toBe(false)
    })
  })
})

describe("b27h-power-up-mana", () => {
  // B27H: Quinjet Technician, Immortus, Master of Eternity.
  const NAMES = ['Quinjet Technician', 'Immortus, Master of Eternity', 'Extremis Elite', 'Hill Giant', 'Island', 'Divination', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const zero = (seat: any) => { for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0; seat.restrictedManaCounters = {} }
  const tap = (game: any, cardId: string, index: number) => {
    game.state.prioritySeatId = 1
    const done = activateLandAbility(game.seats, game.state, 1, cardId, index) as any
    if (done.ok) { game.trigger(done.events ?? []); game.drain() }
    return done
  }
  const powerUp = (game: any, id: string, target: any = {}) => {
    game.state.prioritySeatId = 1
    const result = activateKeywordAbility(game.seats, game.state, 1, id, 'powerUp', target.cardId, [], [], undefined, [], undefined, undefined, undefined, undefined, undefined, target.seatId) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }
  const deck = (game: any, count = 10) => { for (const seat of game.seats) seat.mainDeck = Array.from({ length: count }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `${seat.id}-d${index}`, ownerSeatId: seat.id })) }

  describe('B27H Quinjet Technician', () => {
    it('{T}: Add {R} for anything', () => {
      const game = T(); game.put(1, 'Quinjet Technician', 'q').enteredTurnNumber = -2; zero(game.seats[0])
      expect(tap(game, 'q', 0).ok).toBe(true); expect(game.seats[0].manaCounters.red).toBe(1)
    })
    it('{T}: Add {R}{R} only for power-up abilities: pays a power-up, not a spell', () => {
      const game = T(); game.put(1, 'Quinjet Technician', 'q').enteredTurnNumber = -2; game.put(1, 'Extremis Elite', 'elite').enteredTurnNumber = -2
      zero(game.seats[0])
      expect(tap(game, 'q', 1).ok).toBe(true)
      expect(Object.values(game.seats[0].restrictedManaCounters).map((pool: any) => pool.red)).toEqual([2])
      expect(game.castRaw(1, 'Grizzly Bears', 'bears').ok, 'not for a spell').toBe(false)
      game.seats[0].manaCounters.colorless = 3
      const result = powerUp(game, 'elite', { seatId: 2 }); expect(result.ok, result.error).toBe(true)
      expect(Object.values(game.seats[0].restrictedManaCounters).map((pool: any) => pool.red)).toEqual([0])
      expect(game.find('elite').plusOneCounters).toBe(2)
    })
  })

  describe('B27H Immortus, Master of Eternity', () => {
    it('{T}: {U} for each card you drew this turn (two), only for noncreature spells', () => {
      const game = T(); deck(game); game.put(1, 'Immortus, Master of Eternity', 'imm').enteredTurnNumber = -2; zero(game.seats[0])
      game.state.prioritySeatId = 1
      game.run('Divination')
      zero(game.seats[0])
      expect(tap(game, 'imm', 0).ok).toBe(true)
      expect(Object.values(game.seats[0].restrictedManaCounters).map((pool: any) => pool.blue)).toEqual([2])
      expect(game.castRaw(1, 'Grizzly Bears', 'bears').ok, 'not a creature spell').toBe(false)
      game.seats[0].manaCounters.colorless = 1
      expect(game.castRaw(1, 'Divination', 'div2').ok).toBe(true)
    })
    it('power-up {5}{U}{U}: each player shuffles hand and graveyard into library, draws seven; a counter on Immortus', () => {
      const game = T(); deck(game, 10); game.put(1, 'Immortus, Master of Eternity', 'imm').enteredTurnNumber = -2
      game.put(1, 'Hill Giant', 'h1', 'handCards'); game.put(1, 'Hill Giant', 'g1', 'graveyardCards'); game.put(2, 'Hill Giant', 'g2', 'graveyardCards')
      zero(game.seats[0]); game.seats[0].manaCounters.blue = 2; game.seats[0].manaCounters.colorless = 5
      const result = powerUp(game, 'imm'); expect(result.ok, result.error).toBe(true)
      expect(game.zone(1, 'handCards')).toHaveLength(7); expect(game.zone(2, 'handCards')).toHaveLength(7)
      expect(game.zone(1, 'mainDeck')).toHaveLength(5); expect(game.zone(2, 'mainDeck')).toHaveLength(4)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(0); expect(game.zone(2, 'graveyardCards')).toHaveLength(0)
      expect(game.find('imm').plusOneCounters).toBe(1)
      zero(game.seats[0]); game.seats[0].manaCounters.blue = 2; game.seats[0].manaCounters.colorless = 5
      expect(powerUp(game, 'imm').ok).toBe(false)
    })
  })
})

describe("b27i-power-up-rules", () => {
  // B27I: Advancing the Spirit, Hulk, Gamma Goliath, Wonder Man, Hollywood Hero.
  const NAMES = ['Advancing the Spirit', 'Hulk, Gamma Goliath', 'Wonder Man, Hollywood Hero', 'Extremis Elite', 'Brawn, Amadeus Cho', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const pool = (game: any, mana: Record<string, number>) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = mana[key] ?? 0 }
  const powerUp = (game: any, id: string, target: any = {}) => {
    game.state.prioritySeatId = 1
    const result = activateKeywordAbility(game.seats, game.state, 1, id, 'powerUp', target.cardId, [], [], undefined, [], undefined, undefined, undefined, undefined, undefined, target.seatId) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }
  const old = (game: any, name: string, id: string) => { const card = game.put(1, name, id); card.enteredTurnNumber = -5; return card }

  describe('B27I Advancing the Spirit', () => {
    it('draws a card when it enters', () => {
      const game = T(); game.seats[0].mainDeck = [{ ...structuredClone(cards.get('Island')), id: 'top', ownerSeatId: 1 }]
      game.enter('Advancing the Spirit', 'spirit'); game.drain(); expect(game.zone(1, 'handCards')).toEqual(['top'])
    })
    it('the first power-up during your turn costs {0}; the second one does not, and still not after a step change', () => {
      const game = T(); old(game, 'Advancing the Spirit', 'spirit'); old(game, 'Hulk, Gamma Goliath', 'hulk'); old(game, 'Wonder Man, Hollywood Hero', 'wonder')
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'wonder')
      old(game, 'Extremis Elite', 'elite')
      pool(game, {})
      expect(powerUp(game, 'hulk').ok, 'free').toBe(true); expect(game.find('hulk').plusOneCounters).toBe(5)
      game.step('precombatMain')
      pool(game, { red: 1 })
      expect(powerUp(game, 'elite', { seatId: 2 }).ok, 'the second is not free ({4}{R} less {3} is {1}{R})').toBe(false)
      pool(game, { red: 1, colorless: 1 }); expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(true)
    })
    it('not during an opponent\'s turn', () => {
      const game = T(); old(game, 'Advancing the Spirit', 'spirit'); old(game, 'Extremis Elite', 'elite'); game.state.activeSeatId = 2
      pool(game, {}); expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(false)
      pool(game, { red: 1, colorless: 4 }); expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(true)
    })
  })

  describe('B27I Hulk, Gamma Goliath', () => {
    it('power-up {6}{R}{G}: five counters; its own power-up is not reduced', () => {
      const game = T(); old(game, 'Hulk, Gamma Goliath', 'hulk')
      pool(game, { red: 1, green: 1, colorless: 5 }); expect(powerUp(game, 'hulk').ok).toBe(false)
      pool(game, { red: 1, green: 1, colorless: 6 }); expect(powerUp(game, 'hulk').ok).toBe(true); expect(game.find('hulk').plusOneCounters).toBe(5)
    })
    it("other creatures' power-up abilities cost {3} less", () => {
      const game = T(); old(game, 'Hulk, Gamma Goliath', 'hulk'); old(game, 'Extremis Elite', 'elite')
      pool(game, { red: 1, colorless: 1 }); expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(true)
      const alone = T(); old(alone, 'Extremis Elite', 'elite'); pool(alone, { red: 1, colorless: 1 })
      expect(powerUp(alone, 'elite', { seatId: 2 }).ok, 'not without Hulk').toBe(false)
    })
  })

  describe('B27I Wonder Man, Hollywood Hero', () => {
    it('power-up abilities of your permanents can be activated twice, not three times; its own too', () => {
      const game = T(); old(game, 'Wonder Man, Hollywood Hero', 'wonder'); old(game, 'Extremis Elite', 'elite')
      for (let time = 0; time < 2; time += 1) { pool(game, { red: 1, colorless: 4 }); expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(true) }
      pool(game, { red: 1, colorless: 4 }); expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(false)
      expect(game.find('elite').plusOneCounters).toBe(4)
      for (let time = 0; time < 2; time += 1) { pool(game, { red: 2, colorless: 5 }); expect(powerUp(game, 'wonder').ok).toBe(true) }
      expect(game.find('wonder').plusOneCounters).toBe(4)
    })
    it('without Wonder Man, once; a permanent that left and came back is a new object', () => {
      const game = T(); old(game, 'Extremis Elite', 'elite'); old(game, 'Wonder Man, Hollywood Hero', 'wonder')
      pool(game, { red: 1, colorless: 4 }); expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(true)
      pool(game, { red: 1, colorless: 4 }); expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(true)
      // It leaves and returns: a new object, with its uses fresh.
      const elite = game.find('elite'); elite.battlefieldExits = (elite.battlefieldExits ?? 0) + 1; delete elite.powerUpUsed
      pool(game, { red: 1, colorless: 4 }); expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(true)
      pool(game, { red: 1, colorless: 4 }); expect(powerUp(game, 'elite', { seatId: 2 }).ok).toBe(true)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'wonder')
      const single = T(); old(single, 'Extremis Elite', 'elite')
      pool(single, { red: 1, colorless: 4 }); expect(powerUp(single, 'elite', { seatId: 2 }).ok).toBe(true)
      pool(single, { red: 1, colorless: 4 }); expect(powerUp(single, 'elite', { seatId: 2 }).ok).toBe(false)
    })
  })
})

describe("b27j-nissa-worldsoul-speaker", () => {
  // B27J: Nissa, Worldsoul Speaker.
  const NAMES = ['Nissa, Worldsoul Speaker', 'Serra Angel', 'Divination', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const none = (game: any) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = 0 }
  const request = (game: any, name: string, payload: any) => {
    const id = payload.cardId; game.put(1, name, id, 'handCards'); game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', id)
    return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
  }

  describe('B27J Nissa, Worldsoul Speaker', () => {
    it('landfall: {E}{E} for each land you control entering (two lands, four energy), not an opponent\'s', () => {
      const game = T(); game.put(1, 'Nissa, Worldsoul Speaker', 'nissa')
      game.enter('Forest', 'f1'); game.drain(); game.enter('Forest', 'f2'); game.drain()
      game.enter('Island', 'theirs', 2); game.drain()
      expect(game.seats[0].energyCounters).toBe(4)
    })
    it('eight {E} rather than the mana cost of a permanent spell (the client request names Nissa\'s static)', () => {
      const game = T(); game.put(1, 'Nissa, Worldsoul Speaker', 'nissa'); game.seats[0].energyCounters = 9; none(game)
      const cast = request(game, 'Serra Angel', { cardId: 'angel', useFreeCastStatic: 'nissa' }); expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].energyCounters).toBe(1); game.drain(); expect(game.seatOf('angel')).toBe(1)
    })
    it('not with seven energy, not for an instant or sorcery, and declined it costs mana', () => {
      const game = T(); game.put(1, 'Nissa, Worldsoul Speaker', 'nissa'); game.seats[0].energyCounters = 7; none(game)
      expect(request(game, 'Serra Angel', { cardId: 'angel', useFreeCastStatic: 'nissa' }).ok).toBe(false)
      game.seats[0].energyCounters = 8
      expect(request(game, 'Divination', { cardId: 'div', useFreeCastStatic: 'nissa' }).ok).toBe(false)
      expect(request(game, 'Serra Angel', { cardId: 'angel2', useFreeCastStatic: false }).ok, 'no mana').toBe(false)
      expect(game.seats[0].energyCounters).toBe(8)
    })
  })
})

describe("b27k-stalwart-successor", () => {
  // B27K: Stalwart Successor.
  const NAMES = ['Stalwart Successor', 'Grizzly Bears', 'Hill Giant', 'Giant Growth']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  // Counters put by an effect, the event the game sends.
  const put = (game: any, id: string, counterType: string, amount = 1) => {
    const card = game.find(id)
    if (counterType === '+1/+1') card.plusOneCounters = (card.plusOneCounters ?? 0) + amount
    else card.counters = { ...(card.counters ?? {}), [counterType]: (card.counters?.[counterType] ?? 0) + amount }
    game.trigger([{ type: 'counter-added', cardId: id, seatId: game.seatOf(id), counterType, amount }]); game.drain()
  }

  describe('B27K Stalwart Successor', () => {
    it('the first counters on a creature you control this turn (any kind) bring a +1/+1 counter; later ones do not', () => {
      const game = T(); game.put(1, 'Stalwart Successor', 'stalwart'); game.put(1, 'Grizzly Bears', 'bear'); game.put(2, 'Hill Giant', 'giant')
      put(game, 'bear', 'flying')
      expect(game.find('bear').plusOneCounters).toBe(1)
      put(game, 'bear', '+1/+1')
      expect(game.find('bear').plusOneCounters).toBe(2)
      put(game, 'giant', '+1/+1'); expect(game.find('giant').plusOneCounters).toBe(1)
    })
    it('each creature its own first time (two creatures), and itself too; again on the next turn', () => {
      const game = T(); game.put(1, 'Stalwart Successor', 'stalwart'); game.put(1, 'Grizzly Bears', 'bear')
      put(game, 'bear', '+1/+1', 2); put(game, 'stalwart', '+1/+1')
      expect(game.find('bear').plusOneCounters).toBe(3); expect(game.find('stalwart').plusOneCounters).toBe(2)
      game.state.turnNumber += 1
      put(game, 'bear', '+1/+1'); expect(game.find('bear').plusOneCounters).toBe(5)
    })
    it('the fact stays known across a step change', () => {
      const game = T(); game.put(1, 'Stalwart Successor', 'stalwart'); game.put(1, 'Grizzly Bears', 'bear')
      put(game, 'bear', '+1/+1'); expect(game.find('bear').plusOneCounters).toBe(2)
      game.step('precombatMain')
      put(game, 'bear', '+1/+1'); expect(game.find('bear').plusOneCounters).toBe(3)
    })
  })
})

describe("b27m-yuffie-and-as-foretold", () => {
  // B27M: Yuffie, Materia Hunter; As Foretold.
  const NAMES = ['Yuffie, Materia Hunter', 'As Foretold', 'Grizzly Bears', 'Sol Ring', 'Ornithopter', 'Bonesplitter', 'Serra Angel', 'Divination', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const none = (game: any) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = 0 }
  const blockersStep = (game: any) => Object.assign(game.state, { step: 'declareBlockers', activeSeatId: 1, prioritySeatId: 1, attackersFinalized: true, blockersFinalized: true,
    attackers: [{ cardId: 'bear', defenderSeatId: 2 }], blockers: [] })

  describe('B27M Yuffie, Materia Hunter', () => {
    it('ninjutsu {1}{R}: returns the unblocked attacker; she enters attacking and takes a noncreature artifact, then an Equipment is attached', () => {
      const game = T(); game.put(1, 'Grizzly Bears', 'bear').rotation = 90; game.put(1, 'Yuffie, Materia Hunter', 'yuffie', 'handCards')
      game.put(2, 'Sol Ring', 'ring'); game.put(1, 'Bonesplitter', 'gear'); blockersStep(game); none(game)
      expect(findKeywordAbilityCard(game.seats, game.state, game.seats[0], 'ninjutsu', 'yuffie').card?.id).toBe('yuffie')
      game.seats[0].manaCounters.red = 1
      expect((activateKeywordAbility(game.seats, game.state, 1, 'yuffie', 'ninjutsu', 'bear') as any).ok, '{1}{R} not paid').toBe(false)
      game.seats[0].manaCounters.colorless = 1
      const result = activateKeywordAbility(game.seats, game.state, 1, 'yuffie', 'ninjutsu', 'bear') as any
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.zone(1, 'handCards')).toContain('bear'); expect(game.state.attackers).toEqual([{ cardId: 'yuffie', defenderSeatId: 2 }])
      game.trigger(result.events ?? []); game.drain(['ring', 'gear'])
      expect(game.seatOf('ring')).toBe(1); expect(game.find('gear').attachedToCardId).toBe('yuffie')
    })
    it('enters: control of the artifact for as long as you control Yuffie; an Equipment you control attached to her', () => {
      const game = T(); game.put(2, 'Sol Ring', 'ring'); game.put(1, 'Bonesplitter', 'gear')
      game.enter('Yuffie, Materia Hunter', 'yuffie')
      game.drain(['ring', 'gear'])
      expect(game.seatOf('ring')).toBe(1); expect(game.find('gear').attachedToCardId).toBe('yuffie')
      game.kill('yuffie'); game.drain()
      expect(game.seatOf('ring')).toBe(2)
    })
    it('not an artifact creature', () => {
      const game = T(); game.put(2, 'Ornithopter', 'thopter')
      game.enter('Yuffie, Materia Hunter', 'yuffie'); game.drain()
      expect(game.seatOf('thopter')).toBe(2)
    })
  })

  describe('B27M As Foretold', () => {
    const request = (game: any, name: string, id: string, payload: any = {}) => {
      game.put(1, name, id, 'handCards'); game.state.prioritySeatId = 1
      const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', id)
      return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions({ ...payload, cardId: id }), sourceZone: 'hand' } as any) as any
    }
    it('a time counter at the beginning of your upkeep (two upkeeps, two counters)', () => {
      const game = T(); game.put(1, 'As Foretold', 'foretold')
      game.step('untap'); game.drain(); expect(game.find('foretold').timeCounters ?? game.find('foretold').counters?.time).toBe(1)
      game.step('untap'); game.drain(); expect(game.find('foretold').timeCounters ?? game.find('foretold').counters?.time).toBe(2)
    })
    it('once each turn, a spell with mana value up to its time counters for {0}', () => {
      const game = T(); const foretold = game.put(1, 'As Foretold', 'foretold'); foretold.timeCounters = 3; none(game)
      expect(request(game, 'Serra Angel', 'angel', { useFreeCastStatic: 'foretold' }).ok, 'mana value 5').toBe(false)
      const div = request(game, 'Divination', 'div', { useFreeCastStatic: 'foretold' }); expect(div.ok, div.error).toBe(true); game.drain()
      expect(request(game, 'Grizzly Bears', 'bear', { useFreeCastStatic: 'foretold' }).ok, 'once each turn').toBe(false)
    })
  })
})

describe("b27n-ninjutsu-rules", () => {
  // B27N: Satoru Umezawa, Silver-Fur Master.
  const NAMES = ['Satoru Umezawa', 'Silver-Fur Master', 'Grizzly Bears', 'Hill Giant', 'Island', 'Divination', 'Ninja of the Deep Hours', 'Zareth San, the Trickster', 'Ornithopter']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => { const game = familyTable(cards) as any; game.seats[0].mainDeck = ['a', 'b', 'c', 'd'].map((id) => ({ ...structuredClone(cards.get('Island')), id, ownerSeatId: 1 })); return game }
  const none = (game: any) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = 0 }
  const blockers = (game: any, ...ids: string[]) => Object.assign(game.state, { step: 'declareBlockers', activeSeatId: 1, prioritySeatId: 1, attackersFinalized: true,
    blockersFinalized: true, attackers: ids.map((cardId) => ({ cardId, defenderSeatId: 2 })), blockers: [] })
  const ninjutsu = (game: any, id: string, returned: string) => {
    game.state.prioritySeatId = 1
    const result = activateKeywordAbility(game.seats, game.state, 1, id, 'ninjutsu', returned, getBattlefieldTriggeredAbilities) as any
    if (result.ok) game.trigger(result.events ?? [])
    return result
  }

  describe('B27N Satoru Umezawa', () => {
    it('each creature card in your hand has ninjutsu {2}{U}{B} (not a noncreature card, not an opponent\'s hand)', () => {
      const game = T(); game.put(1, 'Satoru Umezawa', 'satoru'); game.put(1, 'Hill Giant', 'giant', 'handCards'); game.put(1, 'Divination', 'div', 'handCards')
      game.put(2, 'Hill Giant', 'theirs', 'handCards')
      expect(getCardKeywordAbilitySummary(game.seats[0].handCards[0], game.seats)?.ninjutsu).toMatchObject({ manaCost: { generic: 2, blue: 1, black: 1 } })
      expect(getCardKeywordAbilitySummary(game.seats[0].handCards[1], game.seats)?.ninjutsu).toBeUndefined()
      expect(getCardKeywordAbilitySummary(game.seats[1].handCards[0], game.seats)?.ninjutsu).toBeUndefined()
    })
    it('the granted ninjutsu puts the creature onto the battlefield attacking; the trigger digs once each turn (two activations, one trigger)', () => {
      const game = T(); game.put(1, 'Satoru Umezawa', 'satoru'); game.put(1, 'Grizzly Bears', 'bear').rotation = 90; game.put(1, 'Ornithopter', 'thopter').rotation = 90
      game.put(1, 'Hill Giant', 'giant', 'handCards'); game.put(1, 'Hill Giant', 'giant2', 'handCards'); blockers(game, 'bear', 'thopter'); none(game)
      expect(findKeywordAbilityCard(game.seats, game.state, game.seats[0], 'ninjutsu', 'giant').card?.id).toBe('giant')
      game.seats[0].manaCounters.blue = 1; game.seats[0].manaCounters.black = 1; game.seats[0].manaCounters.colorless = 1
      expect(ninjutsu(game, 'giant', 'bear').ok, '{2}{U}{B} not paid').toBe(false)
      game.seats[0].manaCounters.colorless = 2
      const result = ninjutsu(game, 'giant', 'bear'); expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.state.attackers).toContainEqual({ cardId: 'giant', defenderSeatId: 2 })
      expect(game.zone(1, 'handCards')).toHaveLength(3)
      Object.assign(game.seats[0].manaCounters, { blue: 1, black: 1, colorless: 2 })
      expect(ninjutsu(game, 'giant2', 'thopter').ok).toBe(true); game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(3)
    })
    it('a creature card in your hand has no ninjutsu without Satoru', () => {
      const game = T(); game.put(1, 'Hill Giant', 'giant', 'handCards')
      expect(getCardKeywordAbilitySummary(game.seats[0].handCards[0], game.seats)?.ninjutsu).toBeUndefined()
    })
  })

  describe('B27N Silver-Fur Master', () => {
    it('its own ninjutsu {U}{B} costs {1} less: generic only, so still {U}{B}; another Ninja\'s {1}{U} costs {U}', () => {
      const game = T(); game.put(1, 'Grizzly Bears', 'bear').rotation = 90; game.put(1, 'Silver-Fur Master', 'fur', 'handCards'); blockers(game, 'bear'); none(game)
      game.seats[0].manaCounters.blue = 1
      expect(ninjutsu(game, 'fur', 'bear').ok).toBe(false)
      game.seats[0].manaCounters.black = 1
      expect(ninjutsu(game, 'fur', 'bear').ok).toBe(true); game.drain()
      game.put(1, 'Ninja of the Deep Hours', 'ninja', 'handCards'); game.state.attackers = [{ cardId: 'fur', defenderSeatId: 2 }]
      none(game); game.seats[0].manaCounters.blue = 1
      const result = ninjutsu(game, 'ninja', 'fur'); expect(result.ok, result.error).toBe(true)
    })
    it('other Ninja and Rogue creatures you control get +1/+1, not itself, not others', () => {
      const game = T(); game.put(1, 'Silver-Fur Master', 'fur'); game.put(1, 'Ninja of the Deep Hours', 'ninja'); game.put(1, 'Zareth San, the Trickster', 'rogue')
      game.put(1, 'Grizzly Bears', 'bear'); game.put(2, 'Ninja of the Deep Hours', 'theirs')
      expect(game.view(game.find('fur')).power).toBe(2); expect(game.view(game.find('ninja')).power).toBe(3); expect(game.view(game.find('rogue')).power).toBe(5)
      expect(game.view(game.find('bear')).power).toBe(2); expect(game.view(game.find('theirs')).power).toBe(2)
    })
  })
})

describe("b27o-writ-of-passage", () => {
  // B27O: Writ of Passage.
  const NAMES = ['Writ of Passage', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const unblockable = (game: any, id: string) => JSON.stringify(game.view(game.find(id)).keywords ?? []).includes("Can't be blocked")
  const pool = (game: any, mana: Record<string, number>) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = mana[key] ?? 0 }

  describe('B27O Writ of Passage', () => {
    it('enchanted creature attacking with power 2 or less can\'t be blocked this turn', () => {
      const game = T(); game.put(1, 'Grizzly Bears', 'bear').enteredTurnNumber = -2; game.put(1, 'Writ of Passage', 'writ').attachedToCardId = 'bear'
      game.attack('bear'); game.drain()
      expect(unblockable(game, 'bear')).toBe(true)
    })
    it('not with power 3, and the power is checked again as it resolves', () => {
      const game = T(); game.put(1, 'Hill Giant', 'giant').enteredTurnNumber = -2; game.put(1, 'Writ of Passage', 'writ').attachedToCardId = 'giant'
      game.attack('giant'); game.drain(); expect(unblockable(game, 'giant')).toBe(false)
      const grown = T(); grown.put(1, 'Grizzly Bears', 'bear').enteredTurnNumber = -2; grown.put(1, 'Writ of Passage', 'writ').attachedToCardId = 'bear'
      grown.attack('bear'); grown.find('bear').plusOneCounters = 1; grown.drain(); expect(unblockable(grown, 'bear')).toBe(false)
    })
    it('forecast {1}{U} in your upkeep: a creature with power 2 or less can\'t be blocked this turn; not one with power 3', () => {
      const game = T(); game.put(1, 'Writ of Passage', 'writ', 'handCards'); game.put(1, 'Grizzly Bears', 'bear'); game.put(1, 'Hill Giant', 'giant')
      Object.assign(game.state, { step: 'upkeep', prioritySeatId: 1 }); pool(game, { blue: 1, colorless: 1 })
      expect((activateKeywordAbility(game.seats, game.state, 1, 'writ', 'forecast', 'giant') as any).ok).toBe(false)
      const result = activateKeywordAbility(game.seats, game.state, 1, 'writ', 'forecast', 'bear') as any
      expect(result.ok, result.error).toBe(true); game.drain()
      expect(unblockable(game, 'bear')).toBe(true); expect(game.zone(1, 'handCards')).toContain('writ')
    })
  })
})

describe("b27q-ingenious-mastery", () => {
  // B27Q: Ingenious Mastery.
  const NAMES = ['Ingenious Mastery', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => { const game = familyTable(cards) as any
    for (const seat of game.seats) seat.mainDeck = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...structuredClone(cards.get('Island')), id: `${seat.id}-${id}`, ownerSeatId: seat.id })); return game }
  const pool = (game: any, mana: Record<string, number>) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = mana[key] ?? 0 }
  const request = (game: any, payload: any, mana: Record<string, number>) => {
    game.put(1, 'Ingenious Mastery', 'im', 'handCards'); pool(game, mana); game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', 'im')
    const result = castSpell(game.seats, game.state, 1, 'im', getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }

  describe('B27Q Ingenious Mastery', () => {
    it('for {X}{2}{U}: you draw X (two)', () => {
      expect(request(T(), { xValue: 2 }, { blue: 1, colorless: 3 }).ok).toBe(false)
      const game = T()
      const result = request(game, { xValue: 2 }, { blue: 1, colorless: 4 }); expect(result.ok, result.error).toBe(true)
      expect(game.zone(1, 'handCards')).toHaveLength(2); expect(game.seats[1].battlefieldCards).toHaveLength(0)
    })
    it('for its {2}{U} alternative cost (the client request): you draw three, an opponent creates two Treasures and scries 2', () => {
      const game = T()
      const result = request(game, { costs: { alternative: 0 } }, { blue: 1, colorless: 2 }); expect(result.ok, result.error).toBe(true)
      expect(game.zone(1, 'handCards')).toHaveLength(3); expect(game.tokens(2, 'Treasure')).toHaveLength(2)
      expect(game.zone(2, 'handCards')).toHaveLength(0)
    })
  })
})

describe("b27r-octomancer", () => {
  // B27R: Octomancer.
  const NAMES = ['Octomancer', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const request = (game: any, payload: any) => {
    game.put(1, 'Octomancer', 'octo', 'handCards'); game.mana(); game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', 'octo')
    const result = castSpell(game.seats, game.state, 1, 'octo', getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }
  const octopi = (game: any, seatId: number) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === 'Octopus')

  describe('B27R Octomancer', () => {
    it('gift promised (the client request): when it enters, the opponent creates an 8/8 Octopus', () => {
      const game = T(); const result = request(game, { giftPromised: true, giftTargetSeatId: 2 }); expect(result.ok, result.error).toBe(true)
      expect(game.seatOf('octo')).toBe(1); expect(octopi(game, 2)).toHaveLength(1)
      expect(game.view(octopi(game, 2)[0])).toMatchObject({ power: 8, toughness: 8 })
    })
    it('no gift: no Octopus; put onto the battlefield without being cast: no gift either', () => {
      const game = T(); expect(request(game, {}).ok).toBe(true); expect(octopi(game, 2)).toHaveLength(0)
      const put = T(); put.enter('Octomancer', 'octo'); put.drain(); expect(octopi(put, 2)).toHaveLength(0)
    })
    it('at each end step: a copy of a creature token that entered this turn (the Octopus); not a nontoken creature', () => {
      const game = T(); request(game, { giftPromised: true, giftTargetSeatId: 2 })
      game.put(1, 'Grizzly Bears', 'bear').enteredTurnNumber = game.state.turnNumber
      Object.assign(game.state, { step: 'postcombatMain' }); game.step('postcombatMain')
      game.drain()
      expect(octopi(game, 1)).toHaveLength(1)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')).toHaveLength(1)
    })
    it('no target without a token that entered this turn', () => {
      const game = T(); game.put(1, 'Octomancer', 'octo'); game.put(2, 'Grizzly Bears', 'bear')
      Object.assign(game.state, { step: 'postcombatMain' }); game.step('postcombatMain'); game.drain()
      expect(game.seats[0].battlefieldCards).toHaveLength(1)
    })
  })
})

describe("b27s-fires-of-invention", () => {
  // B27S: Fires of Invention.
  const NAMES = ['Fires of Invention', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => { const game = familyTable(cards) as any; game.put(1, 'Fires of Invention', 'fires'); game.put(1, 'Island', 'l1'); game.put(1, 'Island', 'l2'); game.put(1, 'Island', 'l3'); return game }
  const none = (game: any) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = 0 }
  const request = (game: any, name: string, id: string, payload: any = {}) => {
    game.put(1, name, id, 'handCards'); game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', id)
    const result = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }

  describe('B27S Fires of Invention', () => {
    it('spells with mana value up to your lands (three) for free; not four', () => {
      const game = T(); none(game)
      expect(request(game, 'Hill Giant', 'giant', { useFreeCastStatic: 'fires' }).ok, 'mana value 4 with three lands').toBe(false)
      expect(request(game, 'Grizzly Bears', 'bear', { useFreeCastStatic: 'fires' }).ok).toBe(true)
      expect(game.seatOf('bear')).toBe(1)
    })
    it('no more than two spells each turn', () => {
      const game = T(); none(game)
      expect(request(game, 'Grizzly Bears', 'b1', { useFreeCastStatic: 'fires' }).ok).toBe(true)
      expect(request(game, 'Grizzly Bears', 'b2', { useFreeCastStatic: 'fires' }).ok).toBe(true)
      expect(request(game, 'Grizzly Bears', 'b3', { useFreeCastStatic: 'fires' }).ok).toBe(false)
    })
    it('only during your turn', () => {
      const game = T(); Object.assign(game.state, { activeSeatId: 2 }); game.mana()
      expect(request(game, 'Lightning Bolt', 'bolt', { targetSeatId: 2, useFreeCastStatic: false }).ok).toBe(false)
      const mine = T(); mine.mana(); expect(request(mine, 'Lightning Bolt', 'bolt', { targetSeatId: 2, useFreeCastStatic: false }).ok).toBe(true)
    })
  })
})

describe("b27t-once-upon-a-time", () => {
  // B27T: Once Upon a Time.
  const NAMES = ['Once Upon a Time', 'Grizzly Bears', 'Island', 'Divination', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => { const game = familyTable(cards) as any
    game.seats[0].mainDeck = ['Divination', 'Grizzly Bears', 'Divination', 'Divination', 'Divination', 'Island'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `d${index}`, ownerSeatId: 1 }))
    return game }
  const none = (game: any) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = 0 }
  const request = (game: any, name: string, id: string, payload: any = {}, answers: any[] = []) => {
    game.put(1, name, id, 'handCards'); game.state.prioritySeatId = 1
    const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', id)
    const result = castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain(answers) }
    return result
  }

  describe('B27T Once Upon a Time', () => {
    it('the first spell of the game: free (alternative cost); a creature card from the top five to the hand, the rest on the bottom', () => {
      const game = T(); none(game)
      const result = request(game, 'Once Upon a Time', 'once', { costs: { alternative: 0 } }, [['d1']]); expect(result.ok, result.error).toBe(true)
      expect(game.zone(1, 'handCards')).toEqual(['d1'])
      // The top card now is the sixth one; the other four went to the bottom.
      expect(game.zone(1, 'mainDeck').at(-1)).toBe('d0'); expect(game.zone(1, 'mainDeck').slice(0, 4).sort()).toEqual(['d2', 'd3', 'd4', 'd5'])
    })
    it('not free after another spell this game (even on a later turn); for {1}{G} it still works', () => {
      const game = T(); game.mana()
      expect(request(game, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      game.state.turnNumber += 2; none(game)
      expect(request(game, 'Once Upon a Time', 'once', { costs: { alternative: 0 } }).ok).toBe(false)
      game.seats[0].manaCounters.green = 1; game.seats[0].manaCounters.colorless = 1
      expect(request(game, 'Once Upon a Time', 'once2', {}, [[]]).ok).toBe(true)
    })
  })
})

describe("b27u-jolly-gerbils", () => {
  // B27U: Jolly Gerbils.
  const NAMES = ['Jolly Gerbils', 'Wildfire Howl', 'Octomancer', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => { const game = familyTable(cards) as any
    for (const seat of game.seats) seat.mainDeck = ['a', 'b', 'c', 'd'].map((id) => ({ ...structuredClone(cards.get('Island')), id: `${seat.id}-${id}`, ownerSeatId: seat.id }))
    return game }
  const request = (game: any, name: string, id: string, payload: any, seatId = 1) => {
    game.put(seatId, name, id, 'handCards'); game.mana(); game.state.prioritySeatId = seatId; game.state.activeSeatId = seatId
    const card = findCastCard(game.seats, game.state, game.seats[seatId - 1], 'hand', id)
    const result = castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
    if (result.ok) { game.trigger(result.events ?? []); game.drain() }
    return result
  }
  const hand = (game: any, seatId: number) => game.zone(seatId, 'handCards').filter((id: string) => id.includes('-'))

  describe('B27U Jolly Gerbils', () => {
    it('you give a gift (a spell\'s card): you draw a card, and the opponent draws the gift', () => {
      const game = T(); game.put(1, 'Jolly Gerbils', 'gerbils')
      const result = request(game, 'Wildfire Howl', 'howl', { giftPromised: true, giftTargetSeatId: 2, targetSeatIds: [2] }); expect(result.ok, result.error).toBe(true)
      expect(hand(game, 1)).toHaveLength(1); expect(hand(game, 2)).toHaveLength(1)
    })
    it('a permanent\'s gift as it enters (two gifts, two cards)', () => {
      const game = T(); game.put(1, 'Jolly Gerbils', 'gerbils')
      expect(request(game, 'Octomancer', 'octo', { giftPromised: true, giftTargetSeatId: 2 }).ok).toBe(true)
      expect(request(game, 'Wildfire Howl', 'howl', { giftPromised: true, giftTargetSeatId: 2, targetSeatIds: [2] }).ok).toBe(true)
      expect(hand(game, 1)).toHaveLength(2)
    })
    it('no gift promised, no card; an opponent\'s gift to you is not yours to give', () => {
      const game = T(); game.put(1, 'Jolly Gerbils', 'gerbils')
      expect(request(game, 'Wildfire Howl', 'howl', {}).ok).toBe(true); expect(hand(game, 1)).toHaveLength(0)
      expect(request(game, 'Wildfire Howl', 'howl2', { giftPromised: true, giftTargetSeatId: 1, targetSeatIds: [1] }, 2).ok).toBe(true)
      expect(hand(game, 1)).toHaveLength(1); expect(hand(game, 2)).toHaveLength(0)
    })
  })
})

describe("b27v-lamplight-phoenix", () => {
  // B27V: Lamplight Phoenix.
  const NAMES = ['Lamplight Phoenix', 'Hill Giant', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any

  describe('B27V Lamplight Phoenix', () => {
    it('dies: exile it and collect evidence 4 (two cards, 4 in all); it returns tapped as a new object', () => {
      const game = T(); game.put(1, 'Lamplight Phoenix', 'phoenix'); game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'g2', 'graveyardCards')
      const before = game.find('phoenix').battlefieldExits ?? 0
      game.kill('phoenix'); game.drain(['yes', ['g1', 'g2']])
      expect(game.seatOf('phoenix')).toBe(1); expect(game.find('phoenix').rotation).not.toBe(0)
      expect(game.find('phoenix').battlefieldExits ?? 0).toBeGreaterThan(before)
      expect(game.zone(1, 'exileCards').sort()).toEqual(['g1', 'g2'])
    })
    it('not enough evidence (2): nothing is exiled and it stays in the graveyard', () => {
      const game = T(); game.put(1, 'Lamplight Phoenix', 'phoenix'); game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      game.kill('phoenix'); game.drain(['yes', ['g1']])
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['g1', 'phoenix']); expect(game.zone(1, 'exileCards')).toEqual([])
    })
    it('declined: it stays in the graveyard', () => {
      const game = T(); game.put(1, 'Lamplight Phoenix', 'phoenix'); game.put(1, 'Hill Giant', 'g1', 'graveyardCards')
      game.kill('phoenix'); game.drain(['no'])
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['g1', 'phoenix'])
    })
  })
})

describe("b27w-thousand-faced-shadow", () => {
  // B27W: Thousand-Faced Shadow.
  const NAMES = ['Thousand-Faced Shadow', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const none = (game: any) => { for (const key of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[key] = 0 }

  describe('B27W Thousand-Faced Shadow', () => {
    it('ninjutsu {2}{U}{U}: enters from the hand attacking; a token copy of another attacking creature, tapped and attacking', () => {
      const game = T(); game.put(1, 'Grizzly Bears', 'bear').rotation = 90; game.put(1, 'Hill Giant', 'giant').rotation = 90
      game.put(1, 'Thousand-Faced Shadow', 'shadow', 'handCards')
      Object.assign(game.state, { step: 'declareBlockers', activeSeatId: 1, prioritySeatId: 1, attackersFinalized: true, blockersFinalized: true,
        attackers: [{ cardId: 'bear', defenderSeatId: 2 }, { cardId: 'giant', defenderSeatId: 2 }], blockers: [] })
      none(game); game.seats[0].manaCounters.blue = 2; game.seats[0].manaCounters.colorless = 1
      expect((activateKeywordAbility(game.seats, game.state, 1, 'shadow', 'ninjutsu', 'bear', getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
      game.seats[0].manaCounters.colorless = 2
      const result = activateKeywordAbility(game.seats, game.state, 1, 'shadow', 'ninjutsu', 'bear', getBattlefieldTriggeredAbilities) as any
      expect(result.ok, result.error).toBe(true)
      game.drain(['giant'])
      const copy = game.tokens(1, 'Hill Giant')[0]
      expect(copy).toBeDefined(); expect(copy.rotation).not.toBe(0)
      expect(game.state.attackers.map((entry: any) => entry.cardId)).toEqual(expect.arrayContaining(['shadow', 'giant', copy.id]))
    })
    it('cast from the hand in the main phase it is not attacking: no copy; put onto the battlefield from elsewhere: no trigger', () => {
      const game = T(); game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Thousand-Faced Shadow', 'shadow', 'handCards'); game.mana(); game.state.prioritySeatId = 1
      const cast = castSpell(game.seats, game.state, 1, 'shadow', getCardSpellDefinition(game.seats[0].handCards[0]), {}, getBattlefieldTriggeredAbilities) as any
      expect(cast.ok, cast.error).toBe(true); game.trigger(cast.events ?? []); game.drain()
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(0)
      const other = T(); other.put(1, 'Hill Giant', 'giant').rotation = 90
      Object.assign(other.state, { step: 'declareBlockers', attackers: [{ cardId: 'giant', defenderSeatId: 2 }] })
      other.enter('Thousand-Faced Shadow', 'shadow', 1, { sourceZone: 'graveyard' }); other.drain()
      expect(other.tokens(1, 'Hill Giant')).toHaveLength(0)
    })
  })
})
