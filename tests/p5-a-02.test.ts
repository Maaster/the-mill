// Consolidated test suite (25 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareBlocker, declareAttacker } from '../server/combat-rules.mjs'
import { performStateBasedActions, sacrificePermanentForRules, canSacrificePermanentForRules } from '../server/rules-state.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { table as makeTable } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { familyTable } from './support/family-table'
import { cycleCard as __imp_cycleCard_1, activateKeywordAbility } from '../server/rules-engine.mjs'
import { addSeat } from './support/table-helpers'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { costPartError } from '../server/engine/costs.mjs'
import { getExtendedGoadingSeatIds } from '../server/engine/combat-restrictions.mjs'
import { applyStaticControlEffects } from '../server/rules-state/rules-static-control.mjs'
import { block as __imp_block_2, pass } from './support/combat-table'

describe("a13a-no-piece", () => {
  // A13A: Round 43 noted names that the engine now writes with existing pieces.
  const NAMES = ['The Super Hero Civil War', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves', 'Cloudshift']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = (): any => {
    const game = makeTable(cards)
    game.resolve = () => {
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      return resolved
    }
    return game
  }
  const find = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const seatOf = (game: any, id: string) => game.seats.find((seat: any) => seat.battlefieldCards.some((card: any) => card.id === id))?.id
  const answer = (game: any, value: any) => {
    const choice = game.state.pendingKeywordChoice
    expect(choice).toBeTruthy()
    game.answer(choice.chooserSeatId, Array.isArray(value) ? { values: value, cardIds: value } : { value })
  }
  const options = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? game.state.pendingKeywordChoice?.options ?? []).map((option: any) => option.value ?? option.id)
  const advance = (game: any) => {
    game.state.step = 'draw'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
    game.state.step = 'precombatMain'
  }

  describe('A13A The Super Hero Civil War', () => {
    const setup = (): any => {
      const game = table()
      game.put(2, 'Serra Angel', 'angel') // mana value 5
      game.put(2, 'Grizzly Bears', 'bears') // 2
      game.put(2, 'Llanowar Elves', 'elves') // 1
      game.put(1, 'Hill Giant', 'giant') // 4
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 1, green: 0, colorless: 3 }
      const cast = game.cast(1, 'The Super Hero Civil War', 'saga')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.resolve()
      return game
    }

    it('I: gains control of up to two creatures with total mana value 6 or less while the Saga remains', () => {
      const game = setup()
      // Serra Angel and Grizzly Bears total 7: refused.
      expect(() => answer(game, ['angel', 'bears'])).toThrow()
    })

    it('I: two creatures within the cap change control and come back when the Saga leaves', () => {
      const game = setup()
      answer(game, ['bears', 'elves'])
      while (game.state.stack.length) game.resolve()
      expect(seatOf(game, 'bears')).toBe(1)
      expect(seatOf(game, 'elves')).toBe(1)
      expect(seatOf(game, 'angel')).toBe(2)
      // II: +1/+1 and vigilance for creatures you control (the stolen ones too) until end of turn.
      advance(game)
      while (game.state.stack.length) game.resolve()
      expect(game.view(find(game, 'giant'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(find(game, 'bears')).keywords).toContain('Vigilance')
      expect(game.view(find(game, 'angel'))).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(find(game, 'giant')).keywords).toContain('Vigilance')
      // III: the Giant (3/3 again after the turn... still pumped this turn) fights the Angel; then the Saga is sacrificed.
      advance(game)
      expect(options(game)).toContain('giant')
      expect(options(game)).not.toContain('angel')
      answer(game, 'giant')
      expect(options(game)).not.toContain('giant')
      answer(game, 'angel')
      while (game.state.stack.length) game.resolve()
      // The Giant (4/4 this turn) and the Angel (4/4) deal 4 damage to each other.
      performStateBasedActions(game.seats, game.state)
      expect(find(game, 'angel')).toBeUndefined()
      expect(find(game, 'giant')).toBeUndefined()
      expect(find(game, 'saga')).toBeUndefined()
      // The Saga left: the control ends.
      performStateBasedActions(game.seats, game.state)
      expect(seatOf(game, 'bears')).toBe(2)
      expect(seatOf(game, 'elves')).toBe(2)
    })
  })
})

describe("a13b-artifact-landcycling", () => {
  const table = makeTable
  // A13B: "Artifact landcycling {2}" searches for an artifact land card (not any land, not any artifact).
  const NAMES = ["Sojourner's Companion", 'Seat of the Synod', 'Island', 'Ornithopter', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // The catalog's cost of the keyword (loadCommanderCardMap leaves keywordCosts out).
    cards.get("Sojourner's Companion").keywordCosts = { Cycling: { generic: 2 }, Landcycling: { generic: 2 } }
  })
  const library = (game: any, ...entries: [string, string][]) => {
    game.seats[0].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 }))
  }

  describe("A13B Sojourner's Companion", () => {
    it('artifact landcycling {2}: discards it and finds only an artifact land', () => {
      const game = table(cards) as any
      game.seats[0].handCards.push({ ...structuredClone(cards.get("Sojourner's Companion")), id: 'companion', ownerSeatId: 1 })
      library(game, ['Island', 'island'], ['Ornithopter', 'thopter'], ['Seat of the Synod', 'seat'])
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      expect(cycleCard(game.seats, game.state, 1, 'companion', getBattlefieldTriggeredAbilities, 'landcycling').ok).toBe(false)
      game.seats[0].manaCounters.colorless = 2
      const cycled: any = cycleCard(game.seats, game.state, 1, 'companion', getBattlefieldTriggeredAbilities, 'landcycling')
      expect(cycled.ok, cycled.error).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['companion'])
      game.resolve()
      expect(game.seats[0].pendingLandcycling.candidateCardIds).toEqual(['seat'])
      expect(resolveLandcycling(game.seats[0], 'island', () => 0, false, game.state, game.seats).ok).toBe(false)
      expect(resolveLandcycling(game.seats[0], 'seat', () => 0, false, game.state, game.seats).ok).toBe(true)
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['seat'])
    })
    it('affinity for artifacts: {7} less one for each artifact you control', () => {
      const game = table(cards) as any
      game.put(1, 'Ornithopter', 't1')
      game.put(1, 'Sol Ring', 't2')
      game.put(1, 'Ornithopter', 't3')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      const cast = game.cast(1, "Sojourner's Companion", 'companion')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
    })
  })
})

describe("a13c-keen-eared-sentry", () => {
  // A13C: Keen-Eared Sentry (each opponent can't venture into the dungeon more than once each turn; you have hexproof).
  const NAMES = ['Keen-Eared Sentry', 'Eccentric Apprentice', 'Lava Spike', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const LOST_MINE = 'Cave Entrance — Scry 1. (Leads to: Goblin Lair, Mine Tunnels)\nGoblin Lair — Create a 1/1 red Goblin creature token. (Leads to: Storeroom, Dark Pool)\nMine Tunnels — Create a Treasure token. (Leads to: Dark Pool, Fungi Cavern)\nStoreroom — Put a +1/+1 counter on target creature. (Leads to: Temple of Dumathoin)\nDark Pool — Each opponent loses 1 life and you gain 1 life. (Leads to: Temple of Dumathoin)\nFungi Cavern — Target creature gets -4/-0 until your next turn. (Leads to: Temple of Dumathoin)\nTemple of Dumathoin — Draw a card.'
  const dungeon = (game: any, seatId: number) => {
    const card = { id: `dungeon-${seatId}`, name: 'Lost Mine of Phandelver', type_line: 'Dungeon', oracle_text: LOST_MINE, mana_cost: '', cmc: 0, colors: [],
      keywords: [], card_faces: [], tokens: [], ownerSeatId: seatId, rotation: 0, x: 0, y: 0 }
    game.seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const venture = (game: any, seatId: number, id: string) => { game.enter('Eccentric Apprentice', id, seatId); game.drain() }

  describe('A13C Keen-Eared Sentry', () => {
    it('costs {1}{W}; an opponent ventures only once each turn, also after a step change; its controller is not limited', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Keen-Eared Sentry')
      expect(cast.ok, cast.error).toBe(true)
      expect(120 - Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(2)
      game.drain()
      const theirs: any = dungeon(game, 2)
      const mine: any = dungeon(game, 1)
      venture(game, 2, 'their-apprentice-1')
      expect(theirs.dungeonRoom).toBe(0)
      // A step change copies the turn state ({ ...turnState }): the venture of this turn is still known.
      const next = { ...game.state, step: 'beginCombat' }
      for (const key of Reflect.ownKeys(game.state)) delete game.state[key]
      Object.assign(game.state, next)
      venture(game, 2, 'their-apprentice-2')
      expect(theirs.dungeonRoom).toBe(0)
      // The controller of the Sentry ventures twice.
      venture(game, 1, 'my-apprentice-1')
      venture(game, 1, 'my-apprentice-2')
      expect(mine.dungeonRoom).not.toBe(0)
      expect(Number.isSafeInteger(mine.dungeonRoom)).toBe(true)
      // Next turn: the opponent ventures again.
      game.state.turnNumber += 1
      venture(game, 2, 'their-apprentice-3')
      expect(theirs.dungeonRoom).not.toBe(0)
    })
    it('without the Sentry (or with it under the same player) a player ventures twice in a turn', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Keen-Eared Sentry', 'sentry')
      const theirs: any = dungeon(game, 2)
      venture(game, 2, 'their-apprentice-1')
      venture(game, 2, 'their-apprentice-2')
      expect(theirs.dungeonRoom).not.toBe(0)
      expect(Number.isSafeInteger(theirs.dungeonRoom)).toBe(true)
    })
    it('you have hexproof: an opponent can\'t target you, you can target yourself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Keen-Eared Sentry', 'sentry')
      expect(game.cast('Lava Spike', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
      expect(game.cast('Lava Spike', { targetSeatId: 1 }, {}, 1).ok).toBe(true)
    })
  })
})

describe("a13d-webstrike-elite", () => {
  const cycleCard = __imp_cycleCard_1
  // A13D: Webstrike Elite (cycling {X}{G}{G}; when cycled, destroy up to one target artifact or enchantment with mana value X).
  const NAMES = ['Webstrike Elite', 'Mind Stone', 'Sol Ring', 'Pacifism', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const inHand = (game: any) => {
    game.seats[0].handCards.push({ ...structuredClone(cards.get('Webstrike Elite')), id: 'elite', ownerSeatId: 1 })
    game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: 'drawn', ownerSeatId: 1 })
  }
  const cycle = (game: any, x: number) => {
    game.state.prioritySeatId = 1
    return cycleCard(game.seats, game.state, 1, 'elite', getBattlefieldTriggeredAbilities, 'cycling', x) as any
  }
  const options = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? game.state.pendingKeywordChoice?.options ?? []).map((option: any) => option.value ?? option.id)

  describe('A13D Webstrike Elite', () => {
    it('cycling {X}{G}{G} with X 2: draws a card, and destroys up to one artifact or enchantment with mana value 2 only', () => {
      const game = familyTable(cards) as any
      inHand(game)
      game.put(2, 'Mind Stone', 'stone')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Pacifism', 'pacifism')
      game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 1 }
      expect(cycle(game, 2).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 2 }
      const result = cycle(game, 2)
      expect(result.ok, result.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      const offered = options(game)
      expect(offered).toEqual(expect.arrayContaining(['stone', 'pacifism']))
      expect(offered).not.toContain('ring')
      expect(offered).not.toContain('bears')
      game.drain(['stone'])
      expect(game.find('stone')).toBeUndefined()
      expect(game.find('ring')).toBeTruthy()
      expect(game.zone(1, 'handCards')).toContain('drawn')
      expect(game.zone(1, 'graveyardCards')).toContain('elite')
    })
    it('with X 1 only Sol Ring can be destroyed; up to one: none may be chosen', () => {
      const game = familyTable(cards) as any
      inHand(game)
      game.put(2, 'Mind Stone', 'stone')
      game.put(2, 'Sol Ring', 'ring')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 1 }
      expect(cycle(game, 1).ok).toBe(true)
      const offered = options(game)
      expect(offered).toContain('ring')
      expect(offered).not.toContain('stone')
      game.drain(['decline'])
      expect(game.find('ring')).toBeTruthy()
    })
    it('costs {G}{G}; reach', () => {
      const game = familyTable(cards) as any
      const cast = game.cast('Webstrike Elite')
      expect(cast.ok, cast.error).toBe(true)
      expect(120 - Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(2)
      game.drain()
      expect(game.view(game.find('Webstrike Elite-spell')).keywords).toContain('Reach')
    })
  })
})

describe("a13e-necromancers-magemark", () => {
  // A13E: Necromancer's Magemark (a 'dies' replacement `moveInstead` 'hand').
  const NAMES = ["Necromancer's Magemark", 'Holy Strength', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const enchant = (game: any, aura: string, id: string, hostId: string, seatId = 1) => {
    const card = game.put(seatId, aura, id)
    card.attachedToCardId = hostId
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return card
  }

  describe("A13E Necromancer's Magemark", () => {
    it('costs {2}{B}; creatures you control that are enchanted get +1/+1 (also by another Aura), others do not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Llanowar Elves', 'elves')
      game.put(2, 'Grizzly Bears', 'their-bears')
      enchant(game, 'Holy Strength', 'strength', 'giant')
      enchant(game, 'Holy Strength', 'their-strength', 'their-bears', 2)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }
      const cast = game.castRaw(1, "Necromancer's Magemark", 'magemark', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.drain()
      expect(game.find('magemark').attachedToCardId).toBe('bears')
      expect(game.view(game.find('bears'))).toMatchObject({ power: 3, toughness: 3 })
      expect(game.view(game.find('giant'))).toMatchObject({ power: 5, toughness: 6 })
      expect(game.view(game.find('elves'))).toMatchObject({ power: 1, toughness: 1 })
      expect(game.view(game.find('their-bears'))).toMatchObject({ power: 3, toughness: 4 })
    })
    it('destroyed, dealt lethal damage or sacrificed, an enchanted creature you control returns to its owner\'s hand instead of dying', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Llanowar Elves', 'elves')
      game.put(1, 'Llanowar Elves', 'plain-elves')
      enchant(game, "Necromancer's Magemark", 'magemark', 'bears')
      enchant(game, 'Holy Strength', 'strength', 'giant')
      enchant(game, 'Holy Strength', 'strength-2', 'elves')
      const events: any[] = []
      const realTrigger = game.trigger
      game.trigger = (batch: any[]) => { events.push(...batch); return realTrigger(batch) }
      // Destroyed.
      game.kill('giant')
      expect(game.zone(1, 'handCards')).toContain('giant')
      expect(game.zone(1, 'graveyardCards')).not.toContain('giant')
      expect(events.some((event) => event.type === 'creature-died' && event.cardId === 'giant')).toBe(false)
      // Lethal damage (state-based actions).
      game.find('elves').damageMarked = 5
      performStateBasedActions(game.seats, game.state)
      expect(game.zone(1, 'handCards')).toContain('elves')
      // Sacrificed.
      const sacrificed: any = sacrificePermanentForRules(game.seats, game.state, 'bears')
      expect(sacrificed.event?.type).toBe('permanent-left-battlefield')
      expect(game.zone(1, 'handCards')).toContain('bears')
      performStateBasedActions(game.seats, game.state)
      // The Auras go to the graveyard; an unenchanted creature still dies.
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['magemark', 'strength', 'strength-2']))
      game.put(1, "Necromancer's Magemark", 'magemark-2')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.kill('plain-elves')
      expect(game.zone(1, 'graveyardCards')).toContain('plain-elves')
    })
    it("an opponent's enchanted creature still dies", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      enchant(game, "Necromancer's Magemark", 'magemark', 'bears')
      game.put(2, 'Hill Giant', 'their-giant')
      enchant(game, 'Holy Strength', 'their-strength', 'their-giant', 2)
      game.kill('their-giant')
      expect(game.zone(2, 'graveyardCards')).toContain('their-giant')
      expect(game.zone(2, 'handCards')).not.toContain('their-giant')
    })
  })
})

describe("a13f-reunion-of-the-house", () => {
  // A13F: Reunion of the House (any number of target creature cards with total power 10 or less: `maxTotalPower`).
  const NAMES = ['Reunion of the House', 'Craw Wurm', 'Serra Angel', 'Grizzly Bears', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const toGraveyard = (game: any, seatId: number, name: string, id: string) =>
    game.seats[seatId - 1].graveyardCards.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatId })
  const cast = (game: any, targetCardIds: string[], id = 'reunion') => {
    game.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
    return game.castRaw(1, 'Reunion of the House', id, { targetCardIds })
  }

  describe('A13F Reunion of the House', () => {
    const setup = (): any => {
      const game = familyTable(cards) as any
      toGraveyard(game, 1, 'Craw Wurm', 'wurm') // power 6
      toGraveyard(game, 1, 'Serra Angel', 'angel') // 4
      toGraveyard(game, 1, 'Grizzly Bears', 'bears') // 2
      toGraveyard(game, 2, 'Hill Giant', 'their-giant')
      return game
    }
    it('costs {5}{W}{W}; returns target creature cards with total power 10 (6 + 4) and exiles itself', () => {
      const game = setup()
      const result = cast(game, ['wurm', 'angel'])
      expect(result.ok, result.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.drain()
      expect(game.find('wurm')).toBeTruthy()
      expect(game.find('angel')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toEqual(['bears'])
      expect(game.zone(1, 'exileCards')).toContain('reunion')
    })
    it('refuses a total power over 10 (6 + 4 + 2) and a card from another graveyard; none may be chosen', () => {
      const game = setup()
      expect(cast(game, ['wurm', 'angel', 'bears']).ok).toBe(false)
      expect(cast(game, ['bears', 'their-giant']).ok).toBe(false)
      const result = cast(game, [])
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(['wurm', 'angel', 'bears'])
      expect(game.zone(1, 'exileCards')).toContain('reunion')
    })
  })
})

describe("a13g-archangel-of-strife", () => {
  // A13G: Archangel of Strife (each player chooses war or peace as it enters; their creatures get +3/+0 or +0/+3).
  const NAMES = ['Archangel of Strife', 'Grizzly Bears', 'Hill Giant', 'Cloudshift']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }

  describe('A13G Archangel of Strife', () => {
    it('costs {5}{W}{W}; flying; you choose war, the opponent peace: your creatures +3/+0, theirs +0/+3, also ones entering later', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      const cast = game.castRaw(1, 'Archangel of Strife', 'angel')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.resolve()
      // Each player chooses, the caster first.
      expect(game.choice().chooserSeatId).toBe(1)
      expect(game.offered()).toEqual(['War', 'Peace'])
      game.drain(['War', 'Peace'])
      expect(stats(game, 'bears')).toEqual([5, 2])
      expect(stats(game, 'angel')).toEqual([9, 6])
      expect(game.view(game.find('angel')).keywords).toContain('Flying')
      expect(stats(game, 'giant')).toEqual([3, 6])
      game.put(2, 'Grizzly Bears', 'their-bears')
      expect(stats(game, 'their-bears')).toEqual([2, 5])
    })
    it('entering without being cast still asks each player; both choosing peace gives +0/+3 to all', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.enter('Archangel of Strife', 'angel')
      game.drain(['Peace', 'Peace'])
      expect(stats(game, 'bears')).toEqual([2, 5])
      expect(stats(game, 'giant')).toEqual([3, 6])
    })
    it('flickered, it is a new object and asks again', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.enter('Archangel of Strife', 'angel')
      game.drain(['War', 'War'])
      expect(stats(game, 'giant')).toEqual([6, 3])
      game.run('Cloudshift', { targetCardId: 'angel' }, {}, ['Peace', 'Peace'])
      expect(stats(game, 'giant')).toEqual([3, 6])
    })
  })
})

describe("a13h-sower-of-discord", () => {
  // A13H: Sower of Discord (choose two players as it enters; damage to one makes the other lose that much life).
  const NAMES = ['Sower of Discord', 'Lava Spike', 'Lightning Bolt', 'Island', 'Cloudshift']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const life = (game: any) => game.seats.map((seat: any) => seat.lifeTotal)
  const seatsOffered = (game: any) => (game.choice()?.decision?.options ?? []).map((option: any) => option.seatId)
  const pick = (game: any, seatId: number) => game.answer(game.choice().chooserSeatId, { seatId })

  describe('A13H Sower of Discord', () => {
    it('costs {4}{B}{B}; flying; two different players are chosen; damage to one makes the other lose that much life, not a third player', () => {
      const game = familyTable(cards) as any
      addSeat(game, cards)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Sower of Discord', 'sower')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.resolve()
      expect(seatsOffered(game)).toEqual([1, 2, 3])
      pick(game, 2)
      // The second choice can't be the first player again.
      expect(seatsOffered(game)).toEqual([1, 3])
      pick(game, 3)
      game.drain()
      expect(game.find('sower').chosenPlayerSeatIds).toEqual([2, 3])
      expect(game.view(game.find('sower')).keywords).toContain('Flying')
      // 3 damage to seat 2: seat 3 loses 3; seat 1 (not chosen) nothing.
      const spike = game.cast('Lava Spike', { targetSeatId: 2 })
      expect(spike.ok).toBe(true)
      game.resolve()
      game.drain()
      expect(life(game)).toEqual([20, 17, 17])
      game.run('Lightning Bolt', { targetSeatId: 3 })
      expect(life(game)).toEqual([20, 14, 14])
      // Damage to a player who isn't chosen does nothing.
      game.run('Lightning Bolt', { targetSeatId: 1 })
      expect(life(game)).toEqual([17, 14, 14])
    })
    it('entering without being cast (and flickered: a new object) asks again', () => {
      const game = familyTable(cards) as any
      game.enter('Sower of Discord', 'sower')
      pick(game, 1)
      // With two players the second is the only one left.
      game.drain()
      expect(game.find('sower').chosenPlayerSeatIds).toEqual([1, 2])
      game.run('Lava Spike', { targetSeatId: 1 })
      expect(life(game)).toEqual([17, 17])
      const flicker = game.cast('Cloudshift', { targetCardId: 'sower' })
      expect(flicker.ok, flicker.error).toBe(true)
      game.resolve()
      pick(game, 2)
      game.drain()
      expect(game.find('sower').chosenPlayerSeatIds).toEqual([2, 1])
    })
  })
})

describe("a13i-frenzied-gorespawn", () => {
  // A13I: Frenzied Gorespawn (for each opponent, goad target creature that player controls; attackers of an opponent gain menace).
  const NAMES = ['Frenzied Gorespawn', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const goaded = (game: any, id: string) => game.state.continuousEffects.some((effect: any) => effect.targetCardId === id && effect.operation?.type === 'goad')
    || JSON.stringify(game.find(id)).includes('goad')

  describe('A13I Frenzied Gorespawn', () => {
    it('costs {3}{B}{R}; goads one creature of each opponent (two opponents), not two of one opponent, not your own', () => {
      const game = familyTable(cards) as any
      addSeat(game, cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(3, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'mine')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 1, green: 0, colorless: 3 }
      const cast = game.castRaw(1, 'Frenzied Gorespawn', 'gorespawn')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.resolve()
      expect(game.offered()).not.toContain('mine')
      expect(() => game.answer(game.choice().chooserSeatId, { values: ['giant', 'bears'], cardIds: ['giant', 'bears'] })).toThrow()
      game.drain([['giant', 'angel']])
      expect(goaded(game, 'giant')).toBe(true)
      expect(goaded(game, 'angel')).toBe(true)
      expect(goaded(game, 'bears')).toBe(false)
    })
    it('whenever creatures attack an opponent, those creatures gain menace until end of turn ', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Frenzied Gorespawn', 'gorespawn')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Serra Angel', 'stays-home')
      game.attack('bears', 'giant')
      game.drain()
      expect(game.view(game.find('bears')).keywords).toContain('Menace')
      expect(game.view(game.find('giant')).keywords).toContain('Menace')
      expect(game.view(game.find('stays-home')).keywords).not.toContain('Menace')
      expect(game.state.continuousEffects.filter((effect: any) => effect.targetCardId === 'bears').map((effect: any) => effect.duration)).toContain('untilEndOfTurn')
    })
    it("an opponent's creatures attacking you don't trigger it", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Frenzied Gorespawn', 'gorespawn')
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.attackAs(2, 'their-bears')
      expect(game.stacked('gorespawn')).toBe(0)
      expect(game.view(game.find('their-bears')).keywords).not.toContain('Menace')
    })
  })
})

describe("a13j-squall-gunblade-duelist", () => {
  // A13J: Squall, Gunblade Duelist (choose a number as it enters; attackers with that power or toughness: damage equal to its power).
  const NAMES = ['Squall, Gunblade Duelist', 'Grizzly Bears', 'Hill Giant', 'Cloudshift']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A13J Squall, Gunblade Duelist', () => {
    it('costs {R}{W}{B}; first strike; choosing 3, an attack with Hill Giant (3/3) deals 3 (its power) to the defending player', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 1, red: 1, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Squall, Gunblade Duelist', 'squall')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.resolve()
      expect(game.choice().decision.type).toBe('chooseNumber')
      game.answer(1, { value: 3 })
      game.drain()
      expect(game.find('squall').chosenNumber).toBe(3)
      expect(game.view(game.find('squall')).keywords.map((k: string) => k.toLowerCase())).toContain('first strike')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('giant', 'bears')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('choosing 2 (power or toughness): Grizzly Bears attacking alone triggers it; choosing 5, no attacker matches', () => {
      const game = familyTable(cards) as any
      game.enter('Squall, Gunblade Duelist', 'squall')
      game.answer(1, { value: 2 })
      game.drain()
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      const other = familyTable(cards) as any
      other.enter('Squall, Gunblade Duelist', 'squall')
      other.answer(1, { value: 5 })
      other.drain()
      other.put(1, 'Hill Giant', 'giant')
      other.attack('giant')
      expect(other.stacked('squall')).toBe(0)
      other.drain()
      expect(other.seats[1].lifeTotal).toBe(20)
    })
    it("the intervening if is checked again: a matching attacker whose power changes before it resolves doesn't deal damage", () => {
      const game = familyTable(cards) as any
      game.enter('Squall, Gunblade Duelist', 'squall')
      game.answer(1, { value: 3 })
      game.drain()
      game.put(1, 'Hill Giant', 'giant')
      game.attack('giant')
      expect(game.stacked('squall')).toBe(1)
      game.find('giant').plusOneCounters = 1
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
    })
  })
})

describe("a13k-tamiyo-upriser-crowned", () => {
  // A13K: Tamiyo, Upriser Crowned (monarch as it enters; combat damage to you while you're the monarch taps and stuns those creatures).
  const NAMES = ['Tamiyo, Upriser Crowned', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A13K Tamiyo, Upriser Crowned', () => {
    it('costs {4}{R}{W}; flying, double strike, haste; entering makes you the monarch', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 1, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Tamiyo, Upriser Crowned', 'tamiyo')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.drain()
      expect(game.state.monarchSeatId).toBe(1)
      const keywords = game.view(game.find('tamiyo')).keywords.map((k: string) => k.toLowerCase())
      expect(keywords).toEqual(expect.arrayContaining(['flying', 'double strike', 'haste']))
    })
    it('two creatures dealing combat damage to you while you are the monarch are tapped and stunned (though the crown moves to their controller)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tamiyo, Upriser Crowned', 'tamiyo')
      game.state.monarchSeatId = 1
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Llanowar Elves', 'elves')
      game.attackAs(2, 'bears', 'giant')
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(15)
      expect(game.state.monarchSeatId).toBe(2)
      // (Untapped before the trigger resolves, to see the tap.)
      game.find('bears').rotation = 0
      game.find('giant').rotation = 0
      game.drain()
      for (const id of ['bears', 'giant']) {
        expect(getCounterAmount(game.find(id), 'stun')).toBe(1)
        expect(game.find(id).rotation).toBe(90)
      }
      expect(getCounterAmount(game.find('elves'), 'stun')).toBe(0)
    })
    it("not while you aren't the monarch", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Tamiyo, Upriser Crowned', 'tamiyo')
      game.state.monarchSeatId = 2
      game.put(2, 'Grizzly Bears', 'bears')
      game.attackAs(2, 'bears')
      game.dealCombatDamage()
      game.drain()
      expect(getCounterAmount(game.find('bears'), 'stun')).toBe(0)
    })
  })
})

describe("a13l-jared-carthalion", () => {
  // A13L: Jared Carthalion, True Heir (target opponent becomes the monarch; you can't become the monarch this turn; damage to it
  // while you're the monarch becomes +1/+1 counters).
  const NAMES = ['Jared Carthalion, True Heir', 'Grizzly Bears', 'Lightning Bolt', 'Shock', 'Palace Siege']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const nextStep = (game: any, step: string) => {
    const next = { ...game.state, step }
    for (const key of Reflect.ownKeys(game.state)) delete game.state[key]
    Object.assign(game.state, next)
  }

  describe('A13L Jared Carthalion, True Heir', () => {
    it('costs {R}{G}{W}; the target opponent becomes the monarch; combat damage to them does not give you the crown this turn (also after a step change)', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 1, green: 1, colorless: 0 }
      const cast = game.castRaw(1, 'Jared Carthalion, True Heir', 'jared')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.resolve()
      game.drain([])
      expect(game.state.monarchSeatId).toBe(2)
      nextStep(game, 'precombatMain')
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.state.monarchSeatId).toBe(2)
    })
    it('next turn combat damage to the monarch gives you the crown again', () => {
      const game = familyTable(cards) as any
      game.enter('Jared Carthalion, True Heir', 'jared')
      game.drain([])
      expect(game.state.monarchSeatId).toBe(2)
      game.state.turnNumber += 1
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.dealCombatDamage()
      expect(game.state.monarchSeatId).toBe(1)
    })
    it('while you are the monarch, damage to it is prevented and becomes that many +1/+1 counters (3 and 2); not while you are not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Jared Carthalion, True Heir', 'jared')
      game.state.monarchSeatId = 1
      game.run('Lightning Bolt', { targetCardId: 'jared' })
      expect(game.find('jared').plusOneCounters).toBe(3)
      expect(game.find('jared').damageMarked ?? 0).toBe(0)
      game.run('Shock', { targetCardId: 'jared' })
      expect(game.find('jared').plusOneCounters).toBe(5)
      game.state.monarchSeatId = 2
      game.run('Shock', { targetCardId: 'jared' })
      expect(game.find('jared').plusOneCounters).toBe(5)
      expect(game.find('jared').damageMarked).toBe(2)
    })
  })
})

describe("a13m-palace-jailer", () => {
  // A13M: Palace Jailer (you become the monarch; exile target creature an opponent controls until an opponent becomes the monarch).
  const NAMES = ['Palace Jailer', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A13M Palace Jailer', () => {
    const setup = (): any => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'mine')
      game.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Palace Jailer', 'jailer')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.resolve()
      return game
    }
    it('costs {2}{W}{W}; you become the monarch and the target creature an opponent controls is exiled (not your own)', () => {
      const game = setup()
      expect(game.offered()).not.toContain('mine')
      game.drain(['bears'])
      expect(game.state.monarchSeatId).toBe(1)
      expect(game.zone(2, 'exileCards')).toContain('bears')
    })
    it('the creature returns under its owner\'s control as the opponent takes the crown by combat damage; not when the Jailer leaves', () => {
      const game = setup()
      game.drain(['bears'])
      // The Jailer leaving doesn't end it.
      game.run('Lightning Bolt', { targetCardId: 'jailer' })
      expect(game.find('jailer')).toBeUndefined()
      expect(game.zone(2, 'exileCards')).toContain('bears')
      game.attackAs(2, 'giant')
      game.dealCombatDamage()
      expect(game.state.monarchSeatId).toBe(2)
      expect(game.seatOf('bears')).toBe(2)
      expect(game.zone(2, 'exileCards')).not.toContain('bears')
    })
    it('entering without being cast also exiles until an opponent becomes the monarch', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.state.monarchSeatId = 2
      game.enter('Palace Jailer', 'jailer')
      game.drain(['bears'])
      expect(game.state.monarchSeatId).toBe(1)
      expect(game.zone(2, 'exileCards')).toContain('bears')
    })
  })
})

describe("a13n-undercellar-sweep", () => {
  // A13N: Undercellar Sweep (take the initiative; whenever you attack, if you or a player you're attacking has the initiative,
  // two 1/1 Soldiers tapped and attacking).
  const NAMES = ['Undercellar Sweep', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const soldiers = (game: any) => game.tokens(1, 'Soldier')

  describe('A13N Undercellar Sweep', () => {
    it('costs {4}{W}; you take the initiative (and venture into Undercity)', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Undercellar Sweep', 'sweep')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.drain()
      expect(game.state.initiativeSeatId).toBe(1)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Undercity')).toBe(true)
    })
    it('you have the initiative: attacking makes two tapped attacking Soldiers', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Undercellar Sweep', 'sweep')
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.initiativeSeatId = 1
      game.attack('bears')
      game.drain()
      expect(soldiers(game)).toHaveLength(2)
      for (const token of soldiers(game)) {
        expect(token.rotation).toBe(90)
        expect(game.state.attackers.some((attack: any) => attack.cardId === token.id)).toBe(true)
      }
    })
    it('the player you attack has the initiative: Soldiers too; nobody has it: none', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Undercellar Sweep', 'sweep')
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.initiativeSeatId = 2
      game.attack('bears')
      game.drain()
      expect(soldiers(game)).toHaveLength(2)
      const none = familyTable(cards) as any
      none.put(1, 'Undercellar Sweep', 'sweep')
      none.put(1, 'Grizzly Bears', 'bears')
      none.attack('bears')
      none.drain()
      expect(soldiers(none)).toHaveLength(0)
    })
    it("an opponent you aren't attacking has the initiative: none", () => {
      const game = familyTable(cards) as any
      addSeat(game, new Map([...cards, ['Island', { name: 'Island', type_line: 'Basic Land — Island' }]]))
      game.put(1, 'Undercellar Sweep', 'sweep')
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.initiativeSeatId = 3
      game.attack('bears')
      game.drain()
      expect(soldiers(game)).toHaveLength(0)
    })
  })
})

describe("a13o-communal-brewing", () => {
  // A13O: Communal Brewing (target opponents each draw; ingredient counters; creature spells you cast enter with that many +1/+1 counters).
  const NAMES = ['Communal Brewing', 'Grizzly Bears', 'Island', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A13O Communal Brewing', () => {
    it('costs {2}{G}; two target opponents each draw a card: 1 + 2 ingredient counters; a creature spell you cast enters with 3 +1/+1 counters', () => {
      const game = familyTable(cards) as any
      addSeat(game, cards)
      game.seats[1].mainDeck.push({ ...structuredClone(cards.get('Island')), id: 'deck-2', ownerSeatId: 2 })
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 2 }
      const cast = game.castRaw(1, 'Communal Brewing', 'brewing')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.resolve()
      expect(game.offered()).not.toContain('seat:1')
      game.answer(game.choice().chooserSeatId, { values: ['seat:2', 'seat:3'], cardIds: ['seat:2', 'seat:3'] })
      game.drain()
      expect(game.seats[1].handCards).toHaveLength(1)
      expect(game.seats[2].handCards).toHaveLength(1)
      expect(getCounterAmount(game.find('brewing'), 'ingredient')).toBe(3)
      game.run('Grizzly Bears')
      expect(game.find('Grizzly Bears-spell').plusOneCounters).toBe(3)
    })
    it('no target opponent: one ingredient counter; an opponent with an empty library draws nothing: no counter for it', () => {
      const game = familyTable(cards) as any
      game.enter('Communal Brewing', 'brewing')
      game.drain([[]])
      expect(getCounterAmount(game.find('brewing'), 'ingredient')).toBe(1)
      const empty = familyTable(cards) as any
      empty.seats[1].mainDeck = []
      empty.enter('Communal Brewing', 'brewing')
      empty.drain([['seat:2']])
      expect(getCounterAmount(empty.find('brewing'), 'ingredient')).toBe(1)
    })
  })
})

describe("a13p-donatellos-science-lesson", () => {
  // A13P: Donatello's Science Lesson (up to two target creatures tapped; up to two target players each draw: a counted player group).
  const NAMES = ["Donatello's Science Lesson", 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const cast = (game: any, cardIds: string[], seatIds: number[]) => {
    game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 }
    return game.castRaw(1, "Donatello's Science Lesson", 'lesson', { targetGroups: [{ cardIds }, { seatIds }] })
  }
  const deck = (game: any) => game.seats.forEach((seat: any) => seat.mainDeck.push({ ...structuredClone(cards.get('Island')), id: `top-${seat.id}`, ownerSeatId: seat.id }))

  describe("A13P Donatello's Science Lesson", () => {
    it('costs {2}{U}; taps two target creatures and two target players each draw a card', () => {
      const game = familyTable(cards) as any
      deck(game)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Serra Angel', 'angel')
      const hands = game.seats.map((seat: any) => seat.handCards.length)
      const result = cast(game, ['bears', 'giant'], [1, 2])
      expect(result.ok, result.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.drain()
      expect(game.find('bears').rotation).toBe(90)
      expect(game.find('giant').rotation).toBe(90)
      expect(game.find('angel').rotation).toBe(0)
      expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([hands[0] + 1, hands[1] + 1])
    })
    it('up to: no creature and one player; three creatures or one player twice are refused', () => {
      const game = familyTable(cards) as any
      deck(game)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Serra Angel', 'angel')
      expect(cast(game, ['bears', 'giant', 'angel'], [2]).ok).toBe(false)
      expect(cast(game, [], [2, 2]).ok).toBe(false)
      const hands = game.seats.map((seat: any) => seat.handCards.length)
      const result = cast(game, [], [2])
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([hands[0], hands[1] + 1])
      expect(game.find('bears').rotation).toBe(0)
    })
  })
})

describe("a13q-ancient-hellkite", () => {
  // A13Q: Ancient Hellkite ({R}: 1 damage to target creature defending player controls; only while attacking).
  const NAMES = ['Ancient Hellkite', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A13Q Ancient Hellkite', () => {
    it('costs {4}{R}{R}{R}; flying', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Ancient Hellkite', 'hellkite')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.drain()
      expect(game.view(game.find('hellkite')).keywords).toContain('Flying')
    })
    it('attacking: {R} deals 1 damage to a creature of the defending player (twice), not of another opponent or yours; not when not attacking', () => {
      const game = familyTable(cards) as any
      addSeat(game, cards)
      game.put(1, 'Ancient Hellkite', 'hellkite')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      game.put(3, 'Grizzly Bears', 'other')
      expect(game.activate('hellkite', { targetCardId: 'giant' }).ok).toBe(false)
      game.attack('hellkite')
      expect(game.state.attackers.find((attack: any) => attack.cardId === 'hellkite').defenderSeatId).toBe(2)
      game.state.prioritySeatId = 1
      expect(game.activate('hellkite', { targetCardId: 'other' }).ok).toBe(false)
      expect(game.activate('hellkite', { targetCardId: 'mine' }).ok).toBe(false)
      const red = 20
      const result = game.activate('hellkite', { targetCardId: 'giant' })
      expect(result.ok, result.error).toBe(true)
      expect(game.seats[0].manaCounters.red).toBe(red - 1)
      game.drain()
      game.act('hellkite', { targetCardId: 'giant' })
      expect(game.find('giant').damageMarked).toBe(2)
    })
  })
})

describe("a13r-light-paws", () => {
  // A13R: Light-Paws, Emperor's Voice (a cast Aura you control: search an Aura with mana value at most its own and a new name,
  // attached to Light-Paws).
  const NAMES = ["Light-Paws, Emperor's Voice", 'Pacifism', 'Holy Strength', "Serra's Embrace", 'Spirit Link', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const library = (game: any, ...entries: [string, string][]) => {
    game.seats[0].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 }))
  }
  const options = (game: any) => (game.choice()?.decision?.options ?? []).map((option: any) => option.id ?? option.value)

  describe("A13R Light-Paws, Emperor's Voice", () => {
    it('costs {1}{W}; a cast Pacifism (2) finds an Aura of mana value 2 or less with a new name, attached to Light-Paws', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      const cast = game.castRaw(1, "Light-Paws, Emperor's Voice", 'paws')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.drain()
      game.put(2, 'Grizzly Bears', 'bears')
      library(game, ['Holy Strength', 'strength'], ['Pacifism', 'second-pacifism'], ["Serra's Embrace", 'embrace'], ['Spirit Link', 'link'])
      const aura = game.cast('Pacifism', { targetCardId: 'bears' })
      expect(aura.ok, aura.error).toBe(true)
      game.resolve()
      game.drain()
      const found = game.find('strength') ?? game.find('link')
      expect(found).toBeTruthy()
      expect(found.attachedToCardId).toBe('paws')
    })
    it('offers only Auras with mana value at most 2 and a name no Aura you control has; a second, uncast Aura does not trigger', () => {
      const game = familyTable(cards) as any
      game.put(1, "Light-Paws, Emperor's Voice", 'paws')
      game.put(2, 'Grizzly Bears', 'bears')
      library(game, ['Holy Strength', 'strength'], ['Pacifism', 'second-pacifism'], ["Serra's Embrace", 'embrace'], ['Spirit Link', 'link'])
      expect(game.cast('Pacifism', { targetCardId: 'bears' }).ok).toBe(true)
      game.resolve()
      expect(game.stacked('paws')).toBe(1)
      game.resolve()
      game.answer(game.choice().chooserSeatId, { value: 'yes' })
      const offered = options(game)
      expect(offered).toEqual(expect.arrayContaining(['strength', 'link']))
      expect(offered).not.toContain('second-pacifism')
      expect(offered).not.toContain('embrace')
      game.answer(game.choice().chooserSeatId, { cardIds: ['link'], values: ['link'] })
      game.drain()
      expect(game.find('link').attachedToCardId).toBe('paws')
      // The Aura put onto the battlefield wasn't cast: no further search.
      expect(game.state.stack).toHaveLength(0)
      expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['strength', 'second-pacifism', 'embrace']))
    })
    it("an Aura put onto the battlefield without being cast, or an opponent's cast Aura, doesn't trigger it", () => {
      const game = familyTable(cards) as any
      game.put(1, "Light-Paws, Emperor's Voice", 'paws')
      game.put(1, 'Grizzly Bears', 'mine')
      library(game, ['Holy Strength', 'strength'])
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
      game.mana()
      const theirs: any = game.castRaw(2, 'Pacifism', 'their-pacifism', { targetCardId: 'mine' })
      expect(theirs.ok, theirs.error).toBe(true)
      game.resolve()
      expect(game.state.stack).toHaveLength(0)
      expect(game.choice()).toBeFalsy()
    })
  })
})

describe("a13s-ezuris-predation", () => {
  // A13S: Ezuri's Predation (a 4/4 Beast for each creature your opponents control; each token fights a different one of them).
  const NAMES = ["Ezuri's Predation", 'Grizzly Bears', 'Hill Giant', 'Craw Wurm']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe("A13S Ezuri's Predation", () => {
    it('costs {5}{G}{G}{G}; three opposing creatures: three Beasts, each fights a different one', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Craw Wurm', 'wurm')
      game.put(1, 'Grizzly Bears', 'mine')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 3, colorless: 5 }
      const cast = game.castRaw(1, "Ezuri's Predation", 'predation')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.drain()
      // Bears (2/2) and Giant (3/3) die; the Wurm (6/4) dies to 4 damage and kills its Beast.
      for (const id of ['bears', 'giant', 'wurm']) expect(game.find(id)).toBeUndefined()
      const beasts = game.tokens(1, 'Phyrexian Beast')
      expect(beasts).toHaveLength(2)
      expect(beasts.map((beast: any) => beast.damageMarked).sort()).toEqual([2, 3])
      expect(game.find('mine').damageMarked ?? 0).toBe(0)
    })
    it('no opposing creature: no token', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine')
      game.run("Ezuri's Predation")
      expect(game.tokens(1, 'Phyrexian Beast')).toHaveLength(0)
    })
  })
})

describe("a13t-vaevictis-asmadi", () => {
  // A13T: Vaevictis Asmadi, the Dire (a target permanent of each player is sacrificed; each of those players reveals the top card and
  // puts it onto the battlefield if it's a permanent card).
  const NAMES = ['Vaevictis Asmadi, the Dire', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Lightning Bolt', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const top = (game: any, seatId: number, name: string, id: string) => game.seats[seatId - 1].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatId })

  describe('A13T Vaevictis Asmadi, the Dire', () => {
    it('costs {3}{B}{R}{G}; flying', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 1, green: 1, colorless: 3 }
      const cast = game.castRaw(1, 'Vaevictis Asmadi, the Dire', 'dragon')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.drain()
      expect(game.view(game.find('dragon')).keywords).toContain('Flying')
    })
    it('attacking: one permanent of each player (two players) is sacrificed; each reveals the top card, a permanent card enters, a spell stays', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vaevictis Asmadi, the Dire', 'dragon')
      game.put(1, 'Forest', 'my-forest')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Sol Ring', 'ring')
      top(game, 1, 'Hill Giant', 'my-top')
      top(game, 2, 'Lightning Bolt', 'their-top')
      game.attack('dragon')
      // Not two permanents of one player.
      expect(() => game.answer(game.choice().chooserSeatId, { values: ['bears', 'ring'], cardIds: ['bears', 'ring'] })).toThrow()
      game.drain([['my-forest', 'bears']])
      expect(game.find('my-forest')).toBeUndefined()
      expect(game.find('bears')).toBeUndefined()
      expect(game.find('ring')).toBeTruthy()
      expect(game.find('my-top')).toBeTruthy()
      expect(game.seatOf('my-top')).toBe(1)
      expect(game.find('their-top')).toBeUndefined()
      expect(game.zone(2, 'mainDeck')).toContain('their-top')
    })
    it('a player who controls no permanent sacrifices nothing and reveals nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vaevictis Asmadi, the Dire', 'dragon')
      game.put(1, 'Forest', 'my-forest')
      top(game, 1, 'Hill Giant', 'my-top')
      top(game, 2, 'Island', 'their-top')
      game.attack('dragon')
      game.drain([['my-forest']])
      expect(game.find('my-top')).toBeTruthy()
      expect(game.find('their-top')).toBeUndefined()
      expect(game.zone(2, 'mainDeck')).toContain('their-top')
    })
  })
})

describe("a13u-awesome-presence", () => {
  // A13U: Awesome Presence (enchanted creature can't be blocked unless the defending player pays {3} for each blocker).
  const NAMES = ['Awesome Presence', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const block = (game: any, blockerId: string, attackerId: string) => declareBlocker(game.seats, game.state, 2, blockerId, attackerId) as any
  const pool = (seat: any, colorless: number) => { seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless } }

  describe('A13U Awesome Presence', () => {
    it('costs {U}; enchants a creature', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = game.castRaw(1, 'Awesome Presence', 'presence', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(0)
      game.drain()
      expect(game.find('presence').attachedToCardId).toBe('giant')
    })
    it('each of two blockers of the enchanted creature costs {3}; an unenchanted attacker is blocked for free', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Llanowar Elves', 'elves')
      game.put(1, 'Awesome Presence', 'presence').attachedToCardId = 'giant'
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'bears-2')
      game.put(2, 'Llanowar Elves', 'their-elves')
      game.attack('giant', 'elves')
      game.runTo('declareBlockers')
      expect(game.state.step).toBe('declareBlockers')
      pool(game.seats[1], 2)
      expect(block(game, 'bears', 'giant').ok).toBe(false)
      pool(game.seats[1], 3)
      const first = block(game, 'bears', 'giant')
      expect(first.ok, first.error).toBe(true)
      expect(game.seats[1].manaCounters.colorless).toBe(0)
      pool(game.seats[1], 3)
      expect(block(game, 'bears-2', 'giant').ok).toBe(true)
      expect(game.seats[1].manaCounters.colorless).toBe(0)
      pool(game.seats[1], 0)
      expect(block(game, 'their-elves', 'elves').ok).toBe(true)
    })
  })
})

describe("a13v-champions-of-minas-tirith", () => {
  // A13V: Champions of Minas Tirith (monarch; at each opponent's beginning of combat, if you're the monarch, they may pay {X} (cards in
  // hand) or they can't attack you this combat).
  const NAMES = ['Champions of Minas Tirith', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const hand = (game: any, count: number) => {
    game.seats[1].handCards = Array.from({ length: count }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `hand-${index}`, ownerSeatId: 2 }))
  }
  const toCombat = (game: any) => {
    game.step('precombatMain', 2)
    expect(game.state.step).toBe('beginningOfCombat')
  }
  const declare = (game: any) => {
    game.state.stack = []
    game.step('beginningOfCombat', 2)
    return declareAttacker(game.seats, game.state, 2, 'bears', 1) as any
  }
  const pay = (game: any, answer: string) => {
    game.resolve()
    const choice = game.choice()
    expect(choice?.chooserSeatId).toBe(2)
    game.answer(2, { value: answer })
    while (game.state.stack.length) game.resolve()
  }

  describe('A13V Champions of Minas Tirith', () => {
    it('costs {5}{W}; you become the monarch', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      const cast = game.castRaw(1, 'Champions of Minas Tirith', 'champions')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.drain()
      expect(game.state.monarchSeatId).toBe(1)
    })
    it("the opponent with two cards in hand doesn't pay {2}: they can't attack you this combat", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Champions of Minas Tirith', 'champions')
      game.put(2, 'Grizzly Bears', 'bears')
      game.state.monarchSeatId = 1
      hand(game, 2)
      toCombat(game)
      expect(game.stacked('champions')).toBe(1)
      pay(game, 'decline')
      expect(declare(game).ok).toBe(false)
    })
    it('the opponent pays {2} (two cards in hand): they can attack you', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Champions of Minas Tirith', 'champions')
      game.put(2, 'Grizzly Bears', 'bears')
      game.state.monarchSeatId = 1
      hand(game, 2)
      toCombat(game)
      game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      pay(game, 'pay')
      expect(game.seats[1].manaCounters.colorless).toBe(0)
      const result = declare(game)
      expect(result.ok, result.error).toBe(true)
    })
    it("not while you aren't the monarch", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Champions of Minas Tirith', 'champions')
      game.put(2, 'Grizzly Bears', 'bears')
      game.state.monarchSeatId = 2
      hand(game, 2)
      toCombat(game)
      expect(game.stacked('champions')).toBe(0)
    })
  })
})

describe("a13w-alexios", () => {
  // A13W: Alexios, Deimos of Kosmos (can't be sacrificed; can't attack its owner; each upkeep its player takes, untaps and grows it).
  const NAMES = ['Alexios, Deimos of Kosmos', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('A13W Alexios, Deimos of Kosmos', () => {
    it('costs {3}{R}; trample; it can\'t be sacrificed', () => {
      const game = familyTable(cards) as any
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 3 }
      const cast = game.castRaw(1, 'Alexios, Deimos of Kosmos', 'alexios')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
      game.drain()
      expect(game.view(game.find('alexios')).keywords).toContain('Trample')
      expect(canSacrificePermanentForRules(game.seats, 'alexios')).toBe(false)
      game.put(1, 'Grizzly Bears', 'bears')
      expect(canSacrificePermanentForRules(game.seats, 'bears')).toBe(true)
    })
    it("each player's upkeep: that player gains control, untaps it and puts a +1/+1 counter on it (twice: two upkeeps); it can't attack its owner", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Alexios, Deimos of Kosmos', 'alexios')
      game.find('alexios').rotation = 90
      game.step('untap', 2)
      game.drain()
      expect(game.seatOf('alexios')).toBe(2)
      expect(game.find('alexios').plusOneCounters).toBe(1)
      expect(game.find('alexios').rotation).toBe(0)
      expect(game.view(game.find('alexios')).keywords).toContain('Haste')
      // Controlled by seat 2, it can't attack seat 1 (its owner).
      game.step('beginningOfCombat', 2)
      const attack: any = declareAttacker(game.seats, game.state, 2, 'alexios', 1)
      expect(attack.ok).toBe(false)
      expect(attack.error).toMatch(/owner/)
      // Seat 1's upkeep: back to its owner, a second counter.
      game.state.turnNumber += 1
      game.step('untap', 1)
      game.drain()
      expect(game.seatOf('alexios')).toBe(1)
      expect(game.find('alexios').plusOneCounters).toBe(2)
      // It attacks each combat if able: seat 1 can't end the declaration without it.
      game.step('beginningOfCombat', 1)
      expect(game.state.step).toBe('declareAttackers')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const skipped: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(skipped.ok).toBe(false)
      const declared: any = declareAttacker(game.seats, game.state, 1, 'alexios', 2)
      expect(declared.ok, declared.error).toBe(true)
    })
  })
})

describe("a14b-tap-untap-costs", () => {
  // A14B: tap two creatures that share a creature type (Weight of Conscience), {Q} and "untap two tapped blue creatures"
  // (Crackleburr), and "Tap enchanted creature" (Nature's Chosen).
  const NAMES = ['Weight of Conscience', 'Crackleburr', "Nature's Chosen", 'Goblin Piker', 'Raging Goblin', 'Grizzly Bears', 'Hill Giant',
    'Woodland Changeling', 'Serra Angel', 'Savannah Lions', 'Merfolk Looter', 'Coral Merfolk', 'Island', 'Ornithopter', 'Llanowar Elves',
    'Solitary Sanctuary', 'Blinding Mage', 'Pressure Point']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = (): any => familyTable(cards) as any
  const tapped = (game: any, id: string) => (game.find(id)?.rotation ?? 0) !== 0

  describe('A14B the cost parts', () => {
    it('validates sharesCreatureType (two or more) and untapTapped', () => {
      expect(costPartError({ tapUntapped: { filter: { types: ['Creature'] }, count: 2, sharesCreatureType: true } })).toBeNull()
      expect(costPartError({ tapUntapped: { filter: { types: ['Creature'] }, count: 1, sharesCreatureType: true } })).not.toBeNull()
      expect(costPartError({ untapTapped: { filter: { types: ['Creature'], hasColor: 'U' }, count: 2 } })).toBeNull()
    })
  })

  describe('A14B Weight of Conscience', () => {
    it('the enchanted creature can\'t attack; tapping two creatures that share a type exiles it', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Weight of Conscience', 'weight').attachedToCardId = 'angel'
      expect(() => game.attack('angel')).toThrow()
      game.state.prioritySeatId = 2
      game.put(2, 'Goblin Piker', 'piker'); game.put(2, 'Raging Goblin', 'raging')
      const result = game.activate('weight', { seatId: 2, costPayments: [{ cardIds: ['piker', 'raging'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(tapped(game, 'piker') && tapped(game, 'raging')).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('angel')
    })
    it('two creatures with no common type can\'t pay; a changeling shares a type with any creature', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Weight of Conscience', 'weight').attachedToCardId = 'angel'
      game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Woodland Changeling', 'changeling')
      game.state.prioritySeatId = 2
      expect(game.activate('weight', { seatId: 2, costPayments: [{ cardIds: ['bears', 'giant'] }] }).ok).toBe(false)
      expect(tapped(game, 'bears') || tapped(game, 'giant')).toBe(false)
      const result = game.activate('weight', { seatId: 2, costPayments: [{ cardIds: ['bears', 'changeling'] }] })
      expect(result.ok, result.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('angel')
    })
  })

  describe('A14B Crackleburr', () => {
    it('{U/R}{U/R}, {T}, tap two untapped red creatures: 3 damage to any target', () => {
      const game = table()
      game.put(1, 'Crackleburr', 'burr'); game.put(1, 'Goblin Piker', 'piker'); game.put(1, 'Raging Goblin', 'raging')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('burr', { targetSeatId: 2, costPayments: [{ cardIds: ['piker', 'bears'] }] }).ok).toBe(false)
      const result = game.activate('burr', { targetSeatId: 2, hybrid: ['red', 'blue'], costPayments: [{ cardIds: ['piker', 'raging'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(tapped(game, 'burr') && tapped(game, 'piker') && tapped(game, 'raging')).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('{U/R}{U/R}, {Q}, untap two tapped blue creatures: return target creature to its owner\'s hand', () => {
      const game = table()
      game.put(1, 'Crackleburr', 'burr').rotation = 90
      game.put(1, 'Merfolk Looter', 'looter').rotation = 90; game.put(1, 'Coral Merfolk', 'coral').rotation = 90; game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      game.put(2, 'Hill Giant', 'giant')
      // A blue creature that is untapped, or a nonblue one, can't pay; an untapped Crackleburr can't pay {Q}.
      expect(game.activate('burr', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['looter', 'bears'] }] }).ok).toBe(false)
      const result = game.activate('burr', { index: 1, targetCardId: 'giant', hybrid: ['blue', 'blue'], costPayments: [{ cardIds: ['looter', 'coral'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(tapped(game, 'burr') || tapped(game, 'looter') || tapped(game, 'coral')).toBe(false)
      expect(tapped(game, 'bears')).toBe(true)
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('giant')
      game.find('looter').rotation = 90; game.find('coral').rotation = 90
      expect(game.activate('burr', { index: 1, targetCardId: 'bears', costPayments: [{ cardIds: ['looter', 'coral'] }] }).ok).toBe(false)
    })
  })

  describe('A14B Nature\'s Chosen', () => {
    it('{0}: untap the enchanted creature, only during your turn and once each turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears').rotation = 90
      game.put(1, 'Nature\'s Chosen', 'chosen').attachedToCardId = 'bears'
      game.act('chosen')
      expect(tapped(game, 'bears')).toBe(false)
      game.find('bears').rotation = 90
      expect(game.activate('chosen').ok).toBe(false)
      const theirs: any = table()
      theirs.put(1, 'Grizzly Bears', 'bears').rotation = 90
      theirs.put(1, 'Nature\'s Chosen', 'chosen').attachedToCardId = 'bears'
      theirs.state.activeSeatId = 2
      expect(theirs.activate('chosen').ok).toBe(false)
    })
    it('tap a white enchanted creature: untap target artifact, creature, or land, once each turn; not if it isn\'t white', () => {
      const game = table()
      game.put(1, 'Savannah Lions', 'lions')
      game.put(1, 'Nature\'s Chosen', 'chosen').attachedToCardId = 'lions'
      game.put(1, 'Island', 'island').rotation = 90; game.put(2, 'Ornithopter', 'thopter').rotation = 90
      game.act('chosen', { index: 1, targetCardId: 'island', costPayments: [{ cardIds: ['lions'] }] })
      expect(tapped(game, 'lions')).toBe(true)
      expect(tapped(game, 'island')).toBe(false)
      game.find('lions').rotation = 0
      expect(game.activate('chosen', { index: 1, targetCardId: 'thopter', costPayments: [{ cardIds: ['lions'] }] }).ok).toBe(false)
      const green = table()
      green.put(1, 'Grizzly Bears', 'bears')
      green.put(1, 'Nature\'s Chosen', 'chosen').attachedToCardId = 'bears'
      green.put(1, 'Island', 'island').rotation = 90
      expect(green.activate('chosen', { index: 1, targetCardId: 'island', costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      expect(tapped(green, 'bears')).toBe(false)
    })
  })

  describe('A14B Solitary Sanctuary', () => {
    it('enters: taps an opponent\'s creature with a stun counter; that tap and each later one you make puts a +1/+1 counter on your creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Coral Merfolk', 'coral')
      game.enter('Solitary Sanctuary', 'sanctuary')
      game.drain(['giant', 'bears'])
      expect(tapped(game, 'giant')).toBe(true)
      expect(game.find('giant').stunCounters).toBe(1)
      expect(game.find('bears').plusOneCounters ?? 0).toBe(1)
      // Pressure Point taps a creature: another counter; tapping an already tapped creature or your own does nothing.
      game.run('Pressure Point', { targetCardId: 'coral' }, {}, ['bears'])
      expect(game.find('bears').plusOneCounters).toBe(2)
      game.run('Pressure Point', { targetCardId: 'giant' })
      expect(game.find('bears').plusOneCounters).toBe(2)
    })
    it('not when an opponent taps the creature, nor for your own creatures', () => {
      const game = table()
      game.put(1, 'Solitary Sanctuary', 'sanctuary'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.cast('Pressure Point', { targetCardId: 'bears' })
      game.drain()
      expect(game.find('bears').plusOneCounters ?? 0).toBe(0)
      const theirs: any = table()
      theirs.put(1, 'Solitary Sanctuary', 'sanctuary'); theirs.put(1, 'Grizzly Bears', 'bears'); theirs.put(2, 'Hill Giant', 'giant')
      const cast = theirs.cast('Pressure Point', { targetCardId: 'giant' }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      theirs.drain()
      expect(tapped(theirs, 'giant')).toBe(true)
      expect(theirs.find('bears').plusOneCounters ?? 0).toBe(0)
    })
  })
})

describe("a14d-combat-and-control", () => {
  const block = __imp_block_2
  // A14D: combat, phase, control and Equipment follow-ups.
  const NAMES = ['Zack Fair', 'Giant Growth', 'Old Man of the Sea', 'Aetherplasm', 'Fealty to the Realm', 'Vislor Turlough', 'Halfdane', 'Serra Angel', 'Dwalin, Weaponmaster', 'Bonesplitter', 'Short Sword', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = (): any => familyTable(cards) as any
  const power = (game: any, id: string) => game.view(game.find(id)).power
  const equip = (game: any, equipment: string, creature: string) => {
    game.mana()
    const result: any = activateKeywordAbility(game.seats, game.state, 1, equipment, 'equip', creature)
    expect(result.ok, result.error).toBe(true)
    game.drain()
    expect(game.find(equipment).attachedToCardId).toBe(creature)
  }

  describe('A14D Dwalin, Weaponmaster', () => {
    it('enters and attacks: a hone counter on each Equipment you control; each gives the equipped creature +1/+0', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Short Sword', 'sword'); game.put(1, 'Bonesplitter', 'split')
      game.put(2, 'Bonesplitter', 'theirs')
      equip(game, 'sword', 'bears')
      const base = power(game, 'bears')
      game.enter('Dwalin, Weaponmaster', 'dwalin'); game.drain()
      expect(getCounterAmount(game.find('sword'), 'hone')).toBe(1)
      expect(getCounterAmount(game.find('split'), 'hone')).toBe(1)
      expect(getCounterAmount(game.find('theirs'), 'hone')).toBe(0)
      expect(power(game, 'bears')).toBe(base + 1)
      expect(game.view(game.find('bears')).toughness).toBe(3)
      game.find('dwalin').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.attack('dwalin'); game.drain()
      expect(getCounterAmount(game.find('sword'), 'hone')).toBe(2)
      expect(power(game, 'bears')).toBe(base + 2)
      // The counters stay on the Equipment: moved to another creature, it brings their bonus; the first one loses it.
      game.state.step = 'postcombatMain'; game.state.attackers = []
      equip(game, 'sword', 'dwalin')
      expect(power(game, 'bears')).toBe(2)
      expect(power(game, 'dwalin')).toBe(2 + 1 + 2)
      // An unattached Equipment with hone counters gives nothing.
      expect(power(game, 'split')).toBeFalsy()
    })
  })

  describe('A14D Halfdane', () => {
    it('your upkeep: base P/T of another target creature until the end of your next upkeep (not the opponent\'s upkeep)', () => {
      const game = table()
      game.put(1, 'Halfdane', 'halfdane'); game.put(2, 'Serra Angel', 'angel')
      for (let index = 0; index < 6; index += 1) { game.put(1, 'Island', `d1-${index}`, 'mainDeck'); game.put(2, 'Island', `d2-${index}`, 'mainDeck') }
      game.step('untap', 1)
      expect(game.state.step).toBe('upkeep')
      expect(game.offered()).not.toContain('halfdane')
      game.drain(['angel'])
      expect(game.view(game.find('halfdane'))).toMatchObject({ power: 4, toughness: 4 })
      game.step('upkeep', 1)
      expect(game.view(game.find('halfdane'))).toMatchObject({ power: 4, toughness: 4 })
      // The opponent's turn: no trigger, and the effect lasts through their upkeep.
      game.step('untap', 2); game.drain()
      game.step('upkeep', 2)
      expect(game.view(game.find('halfdane'))).toMatchObject({ power: 4, toughness: 4 })
      // Your next upkeep: no other creature to target; the effect lasts until that upkeep ends.
      game.kill('angel')
      game.state.turnNumber += 1
      game.step('untap', 1)
      expect(game.state.step).toBe('upkeep')
      game.drain()
      expect(game.view(game.find('halfdane'))).toMatchObject({ power: 4, toughness: 4 })
      game.step('upkeep', 1)
      expect(game.view(game.find('halfdane'))).toMatchObject({ power: 3, toughness: 3 })
    })
  })

  describe('A14D Vislor Turlough', () => {
    it('enters: you may have an opponent gain control of it; it is goaded by you for as long as they control it', () => {
      const game = table()
      game.enter('Vislor Turlough', 'vislor')
      game.drain(['yes'])
      expect(game.seatOf('vislor')).toBe(2)
      expect(getExtendedGoadingSeatIds(game.find('vislor'), game.seats, game.state)).toEqual([1])
      // Back under your control it is no longer goaded; a later gain of control by them doesn't goad it again.
      const card = game.seats[1].battlefieldCards.splice(game.seats[1].battlefieldCards.findIndex((entry: any) => entry.id === 'vislor'), 1)[0]
      game.seats[0].battlefieldCards.push(card)
      expect(getExtendedGoadingSeatIds(game.find('vislor'), game.seats, game.state)).toEqual([])
      const declined = table()
      declined.enter('Vislor Turlough', 'vislor')
      declined.drain(['no'])
      expect(declined.seatOf('vislor')).toBe(1)
      expect(getExtendedGoadingSeatIds(declined.find('vislor'), declined.seats, declined.state)).toEqual([])
    })
    it('your end step: draw a card, then lose life equal to the cards in your hand (two or more)', () => {
      const game = table()
      game.put(1, 'Vislor Turlough', 'vislor')
      for (let index = 0; index < 3; index += 1) game.put(1, 'Island', `d-${index}`, 'mainDeck')
      game.put(1, 'Island', 'h1', 'handCards'); game.put(1, 'Island', 'h2', 'handCards')
      game.step('postcombatMain', 1)
      expect(game.state.step).toBe('endStep')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.seats[0].lifeTotal).toBe(17)
      // Under an opponent's control it is their end step's trigger.
      const stolen = table()
      stolen.put(2, 'Vislor Turlough', 'vislor')
      for (let index = 0; index < 3; index += 1) stolen.put(2, 'Island', `d-${index}`, 'mainDeck')
      stolen.step('postcombatMain', 1); stolen.drain()
      expect(stolen.seats[0].lifeTotal).toBe(20)
      stolen.step('postcombatMain', 2); stolen.drain()
      expect(stolen.seats[1].lifeTotal).toBe(19)
    })
  })

  describe('A14D Fealty to the Realm', () => {
    it('you become the monarch; the monarch controls the enchanted creature, which follows the monarchy', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Fealty to the Realm', { targetCardId: 'giant' })
      expect(game.state.monarchSeatId).toBe(1)
      applyStaticControlEffects(game.seats, game.state)
      expect(game.seatOf('giant')).toBe(1)
      game.state.monarchSeatId = 2
      applyStaticControlEffects(game.seats, game.state)
      expect(game.seatOf('giant')).toBe(2)
      // Under the opponent it can't attack you (the Aura's controller).
      game.find('giant').enteredTurnNumber = 0; game.state.cardsEnteredOrChangedControlThisTurn = []
      expect(() => game.attackAs(2, 'giant')).toThrow()
      // With no monarch the static does nothing: it stays with its controller.
      delete game.state.monarchSeatId
      applyStaticControlEffects(game.seats, game.state)
      expect(game.seatOf('giant')).toBe(2)
    })
  })

  describe('A14D Aetherplasm', () => {
    const blocked = () => {
      const game = table()
      game.put(1, 'Aetherplasm', 'plasm'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Serra Angel', 'angel', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.find('giant').enteredTurnNumber = 0
      game.attackAs(2, 'giant')
      expect(game.state.step).toBe('declareBlockers')
      block(game, 'plasm', 'giant', 1)
      pass(game, 2); pass(game, 1)
      expect(game.stacked('plasm')).toBe(1)
      return game
    }
    it('blocks: returns to hand; a creature card from your hand enters blocking that creature and deals and takes its damage', () => {
      const game = blocked()
      game.drain(['yes', 'angel'])
      expect(game.zone(1, 'handCards')).toContain('plasm')
      expect(game.seatOf('angel')).toBe(1)
      expect(game.state.blockers).toEqual(expect.arrayContaining([{ cardId: 'angel', attackerId: 'giant' }]))
      game.dealCombatDamage()
      game.drain()
      expect(game.find('giant')).toBeUndefined()
      expect(game.find('angel')).toBeTruthy()
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('may decline either part: kept blocking, or returned without a new blocker (the attacker stays blocked)', () => {
      const kept = blocked()
      kept.drain(['no'])
      expect(kept.find('plasm')).toBeTruthy()
      const returned = blocked()
      returned.drain(['yes', 'decline'])
      expect(returned.zone(1, 'handCards')).toEqual(expect.arrayContaining(['plasm', 'angel', 'bears']))
      returned.dealCombatDamage()
      expect(returned.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('A14D Old Man of the Sea', () => {
    it('{T}: control of a creature with power at most its own while it stays tapped; it ends for good once that power is greater', () => {
      const game = table()
      game.put(1, 'Old Man of the Sea', 'old'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('old', { targetCardId: 'giant' }).ok).toBe(false)
      game.act('old', { targetCardId: 'bears' })
      expect(game.seatOf('bears')).toBe(1)
      performStateBasedActions(game.seats, game.state)
      expect(game.seatOf('bears')).toBe(1)
      game.run('Giant Growth', { targetCardId: 'bears' })
      performStateBasedActions(game.seats, game.state)
      expect(game.seatOf('bears')).toBe(2)
      // The pump ends: the control doesn't come back.
      game.state.continuousEffects = []
      performStateBasedActions(game.seats, game.state)
      expect(game.seatOf('bears')).toBe(2)
      expect(game.find('old').rotation).toBe(90)
    })
  })

  describe('A14D Zack Fair', () => {
    it('enters with a +1/+1 counter; {1}, sacrifice: indestructible, its counters (two) and its Equipment go to your target creature', () => {
      const game = table()
      game.run('Zack Fair')
      const zack = game.find('Zack Fair-spell')
      expect(zack.plusOneCounters).toBe(1)
      zack.plusOneCounters = 2
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Short Sword', 'sword'); game.put(1, 'Bonesplitter', 'loose')
      equip(game, 'sword', 'Zack Fair-spell')
      game.act('Zack Fair-spell', { targetCardId: 'bears' })
      expect(game.find('Zack Fair-spell')).toBeUndefined()
      expect(game.find('bears').plusOneCounters).toBe(2)
      expect(game.find('sword').attachedToCardId).toBe('bears')
      expect(game.find('loose').attachedToCardId).toBeUndefined()
      expect(game.view(game.find('bears')).keywords).toContain('Indestructible')
    })
    it('without an Equipment attached nothing is attached; not an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Zack Fair', 'zack').plusOneCounters = 1
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Short Sword', 'sword'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('zack', { targetCardId: 'giant' }).ok).toBe(false)
      game.act('zack', { targetCardId: 'bears' })
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.find('sword').attachedToCardId).toBeUndefined()
    })
  })
})
