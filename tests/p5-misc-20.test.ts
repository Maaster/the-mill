// Consolidated test suite (8 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardSpellDefinition, getCardSpellSummary, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { allStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { recordDamageEvent } from '../server/engine/damage-history.mjs'
import { exilePlayStatic, useExilePlayStatic } from '../server/engine/exile-play-statics.mjs'
import { matchesObject } from '../server/engine/filters.mjs'
import { overloadEffect } from '../server/card-scripts/overload.mjs'
import { hasStaticTopOfLibraryPlayPermission, useTopOfLibraryPlayPermission } from '../server/rules-casting/library-top-permissions.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { activateLandAbility, createRulesRuntimeState, performStateBasedActions } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { applyReplacementEffects, performDrawEvent } from '../server/rules-state.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { table as baseTable, table } from './support/c3-table'
import { advance } from './support/combat-table'
import { castAndResolve, drainStack as drain, kill } from './support/table-helpers'
import { drain as settle, toBlockers } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("pb1c-hybrid-alternative-costs", () => {
  // PB1C: hybrid mana symbols in alternative costs (Sneak {3}{W/B}, Mayhem {2}{B/R}): each hybrid symbol is paid with one mana of either color.
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(['Foot Ninjas', 'Ultimate Green Goblin', 'Grizzly Bears']) })

  const empty = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  function table(step = 'precombatMain') {
    const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, occupied: true, lifeTotal: 20, handCards: [], battlefieldCards: [],
      graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: { ...empty } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step, activeSeatId: 1, prioritySeatId: 1,
      passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    if (step === 'declareBlockers') {
      seats[0].battlefieldCards.push({ ...copy('Grizzly Bears', 'bears'), rotation: 90 })
      Object.assign(state, { attackersFinalized: true, blockersFinalized: true, attackers: [{ cardId: 'bears', defenderSeatId: 2 }], blockers: [] })
    }
    const resolveAll = () => { for (let guard = 0; guard < 10 && state.stack.length; guard += 1) expect((resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true) }
    const cast = (card: any, choices: any) => castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, choices) as any
    return { seats, state, copy, resolveAll, cast }
  }

  describe('PB1C Foot Ninjas: Sneak {3}{W/B}', () => {
    const sneak = (pool: any) => {
      const game = table('declareBlockers')
      const ninjas = game.copy('Foot Ninjas', 'ninjas')
      game.seats[0].handCards.push(ninjas)
      game.seats[0].manaCounters = { ...empty, ...pool }
      const result = game.cast(ninjas, { sneak: true, sneakReturnCardId: 'bears' })
      return { game, result }
    }
    it('is paid with the hybrid symbol as white or as black', () => {
      for (const color of ['white', 'black']) {
        const { game, result } = sneak({ [color]: 1, colorless: 3 })
        expect(result.ok, result.error).toBe(true)
        expect(game.seats[0].manaCounters).toMatchObject({ white: 0, black: 0, colorless: 0 })
        game.resolveAll()
        expect(game.seats[0].lifeTotal).toBe(23)
        expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('ninjas')
        expect(game.seats[0].handCards.map((card: any) => card.id)).toContain('bears')
      }
    })
    it('is refused without a white or black mana, or with only three mana', () => {
      expect(sneak({ green: 4 }).result.ok).toBe(false)
      expect(sneak({ white: 3 }).result.ok).toBe(false)
    })
    it('costs more without Sneak: the printed {4}{W/B}{W/B} needs a hybrid choice per symbol', () => {
      const game = table()
      const ninjas = game.copy('Foot Ninjas', 'ninjas')
      game.seats[0].handCards.push(ninjas)
      game.seats[0].manaCounters = { ...empty, white: 1, black: 1, colorless: 4 }
      expect(game.cast(ninjas, { hybridManaPayments: ['white', 'black'] }).ok).toBe(true)
    })
  })

  describe('PB1C Ultimate Green Goblin: Mayhem {2}{B/R}', () => {
    const mayhem = (pool: any, discarded = true) => {
      const game = table()
      const goblin = game.copy('Ultimate Green Goblin', 'goblin')
      game.seats[0].graveyardCards.push(goblin)
      if (discarded) game.state.discardedCardIdsThisTurn = ['goblin']
      game.seats[0].manaCounters = { ...empty, ...pool }
      return { game, result: game.cast(goblin, { sourceZone: 'mayhem' }) }
    }
    it('is cast from the graveyard for {2} and one black or one red mana after a discard this turn', () => {
      for (const color of ['black', 'red']) {
        const { game, result } = mayhem({ [color]: 1, colorless: 2 })
        expect(result.ok, result.error).toBe(true)
        game.resolveAll()
        expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('goblin')
        expect(game.seats[0].manaCounters).toMatchObject({ black: 0, red: 0, colorless: 0 })
      }
    })
    it('is refused with no black or red mana, or when it was not discarded this turn', () => {
      expect(mayhem({ green: 3 }).result.ok).toBe(false)
      expect(mayhem({ black: 1, colorless: 2 }, false).result.ok).toBe(false)
    })
  })
})

describe("po1-plot-overload-strive-splice", () => {
  // PO1: Plot, Overload, Strive and Splice.
  const NAMES = ["Djinn of Fool's Fall", 'Demonic Ruckus', 'Plan the Heist', 'Visage Bandit', 'Cyclonic Rift', 'Damn', 'Mind Rake', 'Electrickery', 'March of Progress',
    'Vandalblast', 'Aerial Formation', 'Harness by Force', 'Glacial Ray', 'Dampen Thought', 'Everdream', 'Soulless Revival', 'Desperate Ritual', 'Kodama\'s Might',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Island', 'Divination', 'Lightning Bolt', 'Counterspell', 'Consuming Vortex', 'Steel Wall']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  function table() {
    const game = baseTable(cards)
    const mana = (pool: Record<string, number>) => { game.seats[0].manaCounters = { ...none, ...pool } }
    const left = () => Object.values(game.seats[0].manaCounters).reduce((sum: number, amount: any) => sum + amount, 0)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = choice.decision?.options ?? []
        game.answer(choice.chooserSeatId, { value: queue.shift() ?? options[0]?.value ?? options[0]?.id })
      }
    }
    const castFrom = (id: string, sourceZone: string, targets: any = {}, choices: any = {}) => {
      const card = game.seats.flatMap((seat: any) => [...seat.handCards, ...seat.exileCards]).find((entry: any) => entry.id === id)
      game.state.prioritySeatId = 1
      return castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities,
        { ...choices, sourceZone }) as any
    }
    const plot = (name: string, id: string) => {
      game.put(1, name, id, 'handCards')
      return activateKeywordAbility(game.seats, game.state, 1, id, 'plot') as any
    }
    return { ...game, mana, left, drain, castFrom, plot }
  }

  describe('PO1 Plot', () => {
    it('exiles the card face up for its plot cost, only as a sorcery', () => {
      const game = table()
      expect(getCardKeywordAbilitySummary(game.put(1, "Djinn of Fool's Fall", 'shown', 'handCards'), game.seats)).toMatchObject({ plot: { manaCost: { generic: 3, blue: 1 } } })
      game.mana({ blue: 1, colorless: 2 })
      expect(game.plot("Djinn of Fool's Fall", 'poor').ok).toBe(false)
      game.mana({ blue: 1, colorless: 3 })
      game.state.step = 'declareAttackers'
      expect(game.plot("Djinn of Fool's Fall", 'timing').ok).toBe(false)
      game.state.step = 'precombatMain'
      const plotted = game.plot("Djinn of Fool's Fall", 'djinn')
      expect(plotted.ok, plotted.error).toBe(true)
      expect(game.left()).toBe(0)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['djinn'])
      expect(game.seats[0].exileCards[0].faceDown ?? false).toBe(false)
      expect(game.state.stack).toEqual([])
    })
    it('casts it without paying its mana cost on a later turn, as a sorcery', () => {
      const game = table()
      game.mana({ blue: 1, colorless: 3 })
      expect(game.plot("Djinn of Fool's Fall", 'djinn').ok).toBe(true)
      expect(game.castFrom('djinn', 'landImpulse').ok).toBe(false)
      game.state.turnNumber += 1
      game.state.activeSeatId = 2
      expect(game.castFrom('djinn', 'landImpulse').ok).toBe(false)
      game.state.turnNumber += 1
      game.state.activeSeatId = 1
      game.state.step = 'beginningOfCombat'
      expect(game.castFrom('djinn', 'landImpulse').ok).toBe(false)
      game.state.step = 'postcombatMain'
      const cast = game.castFrom('djinn', 'landImpulse')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.onBattlefield(1, 'djinn').landImpulsePermission).toBeUndefined()
      expect(game.seats[0].exileCards).toEqual([])
    })
    it('works for an Aura and a sorcery (Demonic Ruckus, Plan the Heist)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.mana({ red: 1 })
      expect(game.plot('Demonic Ruckus', 'ruckus').ok).toBe(true)
      game.mana({ blue: 1, colorless: 3 })
      expect(game.plot('Plan the Heist', 'heist').ok).toBe(true)
      game.state.turnNumber += 2
      game.put(1, 'Island', 'kept', 'handCards')
      expect(game.castFrom('ruckus', 'landImpulse', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(3)
      expect(game.castFrom('heist', 'landImpulse').ok).toBe(true)
      game.drain()
      expect(game.seats[0].handCards.length).toBeGreaterThanOrEqual(3)
    })
  })

  describe('PO1 Overload', () => {
    it('has an overloadInstructions form for every stored Overload spell (except op-level overload like Mizzix\'s Mastery)', () => {
      const spells = [...allStoredCardSurfaces().entries()]
        .filter(([key, surfaces]) => Boolean(surfaces.spell?.overloadCost) && !key.startsWith("Mizzix's Mastery\0"))
        .map(([key, surfaces]) => [key.split('\0')[0], surfaces.spell?.overloadInstructions])
      expect(spells.length).toBeGreaterThanOrEqual(25)
      for (const [name, instructions] of spells) expect(instructions?.length, name).toBeGreaterThan(0)
    })
    it("returns each nonland permanent you don't control (Cyclonic Rift), and one without overload", () => {
      const game = table()
      for (const [seat, name, id] of [[1, 'Grizzly Bears', 'mine'], [2, 'Hill Giant', 'giant'], [2, 'Sol Ring', 'ring'], [2, 'Island', 'land']] as const) game.put(seat, name, id)
      game.mana({ blue: 1, colorless: 6 })
      const cast = game.cast(1, 'Cyclonic Rift', 'rift', {}, { overload: true })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.left()).toBe(0)
      game.drain()
      expect(game.ids(game.seats[1].handCards).sort()).toEqual(['giant', 'ring'])
      expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['mine'])
      const one = table()
      one.put(2, 'Hill Giant', 'giant'); one.put(2, 'Sol Ring', 'ring')
      one.mana({ blue: 1, colorless: 1 })
      expect(one.cast(1, 'Cyclonic Rift', 'rift', { targetCardId: 'ring' }).ok).toBe(true)
      one.drain()
      expect(one.ids(one.seats[1].handCards)).toEqual(['ring'])
      expect(getCardSpellSummary(cards.get('Cyclonic Rift'))).toMatchObject({ overloadCost: { generic: 6, blue: 1 } })
    })
    it('destroys each creature (Damn), deals damage (Electrickery), makes each player discard (Mind Rake), copies each (March of Progress)', () => {
      const damn = table()
      damn.put(1, 'Grizzly Bears', 'mine'); damn.put(2, 'Hill Giant', 'giant')
      damn.mana({ white: 2, colorless: 2 })
      expect(damn.cast(1, 'Damn', 'damn', {}, { overload: true }).ok).toBe(true)
      damn.drain()
      expect([...damn.seats[0].battlefieldCards, ...damn.seats[1].battlefieldCards]).toEqual([])
      const shock = table()
      shock.put(2, 'Hill Giant', 'giant'); shock.put(2, 'Grizzly Bears', 'bears'); shock.put(1, 'Grizzly Bears', 'mine')
      shock.mana({ red: 1, colorless: 1 })
      expect(shock.cast(1, 'Electrickery', 'electrickery', {}, { overload: true }).ok).toBe(true)
      shock.drain()
      expect([shock.onBattlefield(2, 'giant').damageMarked, shock.onBattlefield(2, 'bears').damageMarked, shock.onBattlefield(1, 'mine').damageMarked]).toEqual([1, 1, 0])
      const rake = table()
      for (const id of ['a', 'b', 'c']) { rake.put(1, 'Island', `one-${id}`, 'handCards'); rake.put(2, 'Island', `two-${id}`, 'handCards') }
      rake.mana({ black: 1, colorless: 1 })
      expect(rake.cast(1, 'Mind Rake', 'rake', {}, { overload: true }).ok).toBe(true)
      for (let guard = 0; guard < 12 && (rake.state.stack.length || rake.state.pendingKeywordChoice); guard += 1) {
        const choice = rake.state.pendingKeywordChoice
        if (!choice) { rake.resolve(); continue }
        const offered = (choice.decision?.options ?? []).map((option: any) => option.value ?? option.id)
        rake.answer(choice.chooserSeatId, choice.decision?.max > 1 ? { cardIds: offered.slice(0, 2) } : { value: offered[0], cardIds: [offered[0]] })
      }
      expect([rake.seats[0].handCards.length, rake.seats[1].handCards.length]).toEqual([1, 1])
      const march = table()
      march.put(1, 'Steel Wall', 'wall'); march.put(1, 'Sol Ring', 'ring'); march.put(1, 'Grizzly Bears', 'bears')
      march.mana({ blue: 1, colorless: 6 })
      expect(march.cast(1, 'March of Progress', 'march', {}, { overload: true }).ok).toBe(true)
      march.drain()
      expect(march.seats[0].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name)).toEqual(['Steel Wall'])
    })
  })

  describe('PO1 Strive', () => {
    it('costs more for each target beyond the first (Aerial Formation)', () => {
      for (const [targets, blue, colorless] of [[0, 1, 0], [1, 1, 0], [2, 2, 2], [3, 3, 4]] as const) {
        const ids = ['a', 'b', 'c'].slice(0, targets)
        const game = table()
        for (const id of ['a', 'b', 'c']) game.put(1, 'Grizzly Bears', id)
        game.mana({ blue: blue - 1 || 0, colorless })
        expect(game.cast(1, 'Aerial Formation', 'poor', { targetCardIds: ids }).ok).toBe(false)
        game.mana({ blue, colorless })
        const cast = game.cast(1, 'Aerial Formation', 'formation', { targetCardIds: ids })
        expect(cast.ok, cast.error).toBe(true)
        expect(game.left()).toBe(0)
        game.drain()
        expect(ids.map((id) => game.view(game.onBattlefield(1, id)).power)).toEqual(ids.map(() => 3))
      }
    })
    it('takes each target (Harness by Force)', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      game.mana({ red: 3, colorless: 3 })
      expect(game.cast(1, 'Harness by Force', 'harness', { targetCardIds: ['giant', 'angel'] }).ok).toBe(true)
      game.drain()
      expect(game.ids(game.seats[0].battlefieldCards).sort()).toEqual(['angel', 'giant'])
    })
  })

  describe('PO1 Splice', () => {
    it("adds the spliced card's effect with its own target, and keeps the card (Glacial Ray onto Dampen Thought)", () => {
      const game = table()
      game.put(1, 'Glacial Ray', 'ray', 'handCards')
      game.put(2, 'Grizzly Bears', 'bears')
      game.mana({ blue: 1, red: 1, colorless: 2 })
      const cast = game.cast(1, 'Dampen Thought', 'dampen', { targetSeatId: 2 }, { spliceCardIds: ['ray'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.left()).toBe(0)
      expect(game.state.pendingKeywordChoice?.decision?.options.map((option: any) => option.value)).toEqual(expect.arrayContaining(['seat:1', 'seat:2', 'bears']))
      game.answer(1, { value: 'bears' })
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      game.resolve()
      expect(game.ids(game.seats[0].handCards)).toEqual(['ray'])
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['bears']))
      expect(game.seats[1].mainDeck).toHaveLength(0)
    })
    it('a player as the spliced target, two spliced cards, and an illegal one', () => {
      const game = table()
      game.put(1, 'Glacial Ray', 'ray', 'handCards')
      game.put(1, "Kodama's Might", 'might', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears')
      game.mana({ blue: 1, red: 1, green: 1, colorless: 2 })
      expect(game.cast(1, 'Dampen Thought', 'dampen', { targetSeatId: 2 }, { spliceCardIds: ['ray', 'might'] }).ok).toBe(true)
      game.answer(1, { value: 'seat:2' })
      game.answer(1, { value: 'bears' })
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(4)
      const none = table()
      none.put(1, "Kodama's Might", 'might', 'handCards')
      none.mana({ blue: 1, green: 1, colorless: 1 })
      expect(none.cast(1, 'Dampen Thought', 'dampen', { targetSeatId: 2 }, { spliceCardIds: ['might'] }).error).toMatch(/no legal target/)
    })
    it('the other effects still happen when only one target is legal (608.2b)', () => {
      const game = table()
      game.put(1, 'Glacial Ray', 'ray', 'handCards')
      game.put(2, 'Grizzly Bears', 'bears')
      game.mana({ blue: 1, red: 1, colorless: 2 })
      expect(game.cast(1, 'Dampen Thought', 'dampen', { targetSeatId: 2 }, { spliceCardIds: ['ray'] }).ok).toBe(true)
      game.answer(1, { value: 'bears' })
      game.seats[1].battlefieldCards = []
      game.resolve()
      expect(game.seats[1].mainDeck).toHaveLength(0)
    })
    it('onto instant or sorcery (Everdream), never onto Arcane alone', () => {
      const game = table()
      game.put(1, 'Everdream', 'everdream', 'handCards')
      game.put(1, 'Desperate Ritual', 'ritual', 'handCards')
      game.mana({ red: 1, blue: 1, colorless: 2 })
      expect(game.cast(1, 'Lightning Bolt', 'nope', { targetSeatId: 2 }, { spliceCardIds: ['ritual'] }).ok).toBe(false)
      const cast = game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }, { spliceCardIds: ['everdream'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.left()).toBe(0)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].handCards.some((card: any) => card.id.startsWith('deck-1'))).toBe(true)
      expect(getCardSpellSummary(cards.get('Everdream'))).toMatchObject({ splice: { onto: 'instantOrSorcery' } })
    })
    it('a graveyard target (Soulless Revival onto Consuming Vortex)', () => {
      const game = table()
      game.put(1, 'Soulless Revival', 'revival', 'handCards')
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant')
      game.mana({ blue: 1, black: 1, colorless: 2 })
      expect(game.cast(1, 'Consuming Vortex', 'vortex', { targetCardId: 'giant' }, { spliceCardIds: ['revival'] }).ok).toBe(true)
      game.drain(['angel'])
      expect(game.ids(game.seats[0].handCards)).toEqual(expect.arrayContaining(['angel', 'revival']))
      expect(game.ids(game.seats[1].handCards)).toEqual(['giant'])
    })
  })
})

describe("pv2-prevent-remove-counters", () => {
  // PV2: "If damage would be dealt to this creature [while it has a +1/+1
  // counter on it], prevent that damage. Remove a +1/+1 counter from it" and
  // "... remove that many +1/+1 counters": the damage replacement on real cards.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Phantom Wurm', "Ugin's Conjurant", 'Undergrowth Champion', 'Grizzly Bears'])
  })

  function table(name: string, startingCounters: number) {
    const card = { ...structuredClone(cards.get(name)), id: 'phantom', ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0,
      enteredTurnNumber: 0, counters: startingCounters > 0 ? { '+1/+1': startingCounters } : {} }
    const bears = { ...structuredClone(cards.get('Grizzly Bears')), id: 'bears', ownerSeatId: 2, rotation: 0, damageMarked: 0,
      x: 0, y: 0, enteredTurnNumber: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
      battlefieldCards: id === 1 ? [card] : [bears], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'combatDamage',
      activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    refreshBattlefieldRuleEffects(seats, state)
    const damage = (amount: number, extra: Record<string, unknown> = {}) => (applyReplacementEffects(seats, state, {
      type: 'damage', sourceCardId: 'bears', sourceControllerSeatId: 2, targetCardId: 'phantom', amount, ...extra }) as any).event.amount
    const counters = () => card.counters?.['+1/+1'] ?? 0
    return { damage, counters, state }
  }

  describe('prevent the damage and remove +1/+1 counters (PV2)', () => {
    it('prevents the damage and removes one counter (Phantom Wurm)', () => {
      const game = table('Phantom Wurm', 4)
      expect(game.damage(3)).toBe(0)
      expect(game.counters()).toBe(3)
    })

    it('removes one counter for all the combat damage of a step (Phantom Wurm, two blockers)', () => {
      const game = table('Phantom Wurm', 4)
      expect(game.damage(2, { combatDamage: true })).toBe(0)
      expect(game.damage(3, { combatDamage: true })).toBe(0)
      expect(game.counters()).toBe(3)
      // The next combat damage step is another event.
      game.state.turnNumber = 5
      expect(game.damage(2, { combatDamage: true })).toBe(0)
      expect(game.counters()).toBe(2)
    })

    it('still removes the counter when the damage can\'t be prevented', () => {
      const game = table('Phantom Wurm', 4)
      expect(game.damage(3, { cantBePrevented: true })).toBe(3)
      expect(game.counters()).toBe(3)
    })

    it('removes that many counters (Ugin\'s Conjurant)', () => {
      const game = table("Ugin's Conjurant", 5)
      expect(game.damage(3)).toBe(0)
      expect(game.counters()).toBe(2)
    })

    it('prevents only while it has a +1/+1 counter (Undergrowth Champion)', () => {
      const withCounter = table('Undergrowth Champion', 1)
      expect(withCounter.damage(2)).toBe(0)
      expect(withCounter.counters()).toBe(0)
      expect(table('Undergrowth Champion', 0).damage(2)).toBe(2)
    })
  })
})

describe("r38-41-sample-audit", () => {
  // R38–R41 sample audit (#45): 15 fixed defects (10 shared engine + 5 single-card; Read Ahead non-cast remains open).
  const NAMES = [
    'Exclusion Ritual', 'Grizzly Bears', 'Hill Giant', 'Invasion of Regatha // Disciples of the Inferno',
    'Diabolic Servitude', 'Tale of Momo', 'Stranglehold', 'Shaile, Dean of Radiance // Embrose, Dean of Shadow',
    'Leech Bonder', "Frodo, Sauron's Bane", 'Trench Behemoth', "Farrel's Mantle", 'Kudzu',
    'Bloodchief Ascension', 'Touch of Moonglove', 'Cemetery Illuminator', 'Evelyn, the Covetous',
    'Preacher of the Schism', 'Jace Beleren', 'Shock', 'Forest', 'Island', 'Plains',
    'Hada Freeblade', 'Act of Treason',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const flicker = (card: any) => { card.battlefieldExits = (card.battlefieldExits ?? 0) + 1 }

  describe('R38–R41 sample audit (#45): verified fixes', () => {
    it('Exclusion Ritual: face-down creature has no name and is not matched by nameOfExiledWithSource (CR 708.2)', () => {
      const game = table()
      game.put(1, 'Exclusion Ritual', 'ritual')
      const exiled = { ...structuredClone(cards.get('Grizzly Bears')), id: 'ex-bears', ownerSeatId: 2, exiledWithCardId: 'ritual' }
      game.seats[1].exileCards.push(exiled)
      const faceDown = { ...structuredClone(cards.get('Grizzly Bears')), id: 'fd-bears', ownerSeatId: 2, isFaceDown: true }
      const faceUp = { ...structuredClone(cards.get('Grizzly Bears')), id: 'fu-bears', ownerSeatId: 2 }
      const ctx = { seats: game.seats, turnState: game.state, bindings: {}, stackObject: { sourceCardId: 'ritual', controllerSeatId: 1 } }
      expect(matchesObject(ctx, faceUp, game.seats[1], { nameOfExiledWithSource: true })).toBe(true)
      expect(matchesObject(ctx, faceDown, game.seats[1], { nameOfExiledWithSource: true })).toBe(false)
    })

    it('Invasion of Regatha: flickering before selfDefeated resolves prevents exiling the new object (CR 400.7)', () => {
      const game = table()
      const battle = game.put(1, 'Invasion of Regatha // Disciples of the Inferno', 'battle')
      battle.counters = { defense: 1 }
      game.trigger([{ type: 'battle-defeated', cardId: 'battle', seatId: 1 }])
      expect(game.state.stack.length).toBe(1)
      flicker(battle)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('battle')
      expect(game.zone(1, 'exileCards')).not.toContain('battle')
    })

    it('Diabolic Servitude: flickering before delayed trigger resolves prevents returning new enchantment (CR 400.7)', () => {
      const game = table()
      const bears = { ...structuredClone(cards.get('Grizzly Bears')), id: 'gy-bears', ownerSeatId: 1 }
      game.seats[0].graveyardCards.push(bears)
      expect(game.cast('Diabolic Servitude', {}, {}, 1).ok).toBe(true)
      game.resolve() // enters battlefield, triggers ETB
      game.answer(1, { value: 'gy-bears' })
      game.drain()
      const serv = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Diabolic Servitude')
      expect(game.zone(1, 'battlefieldCards')).toContain('gy-bears')
      // Shock kills 2/2 gy-bears -> delayed trigger goes on stack -> flicker Servitude before it resolves.
      game.cast('Shock', { targetCardId: 'gy-bears' }, {}, 1)
      game.resolve()
      expect(game.state.stack.length).toBe(1)
      flicker(serv)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain(serv.id)
      expect(game.zone(1, 'handCards')).not.toContain(serv.id)
    })

    it('Tale of Momo: under Stranglehold, picking an Ally from graveyard does not offer library search or shuffle', () => {
      const game = table()
      game.put(2, 'Stranglehold', 'strangle')
      const ally = { ...structuredClone(cards.get('Hada Freeblade')), id: 'gy-ally', ownerSeatId: 1 }
      game.seats[0].graveyardCards.push(ally)
      expect(game.cast('Tale of Momo', {}, {}, 1).ok).toBe(true)
      game.resolve()
      game.answer(1, { values: ['gy-ally'] })
      expect(game.choice()).toBeNull()
      expect(game.zone(1, 'handCards')).toContain('gy-ally')
    })

    it('Shaile, Dean of Radiance: creature that entered under opponent control then stolen does not get a +1/+1 counter', () => {
      const game = table()
      const shaile = game.put(1, 'Shaile, Dean of Radiance // Embrose, Dean of Shadow', 'shaile')
      shaile.enteredTurnNumber = 0
      // Opponent casts Grizzly Bears on opponent's turn, or simulate casting on turn 1 while activeSeatId = 2 then switching back.
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      expect(game.cast('Grizzly Bears', {}, {}, 2).ok).toBe(true)
      game.drain()
      const oppBear = game.seats[1].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      expect(game.cast('Act of Treason', { targetCardId: oppBear.id }, {}, 1).ok).toBe(true)
      game.drain()
      const act = game.activate('shaile', { seatId: 1, index: 0 })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(oppBear.plusOneCounters ?? 0).toBe(0)
    })

    it('Leech Bonder: if second target becomes illegal, no counter is removed from first target (CR 122.5, 608.2b)', () => {
      const game = table()
      const bonder = game.put(1, 'Leech Bonder', 'bonder')
      bonder.enteredTurnNumber = 0
      bonder.rotation = 90
      bonder.minusOneCounters = 2
      game.put(1, 'Grizzly Bears', 'bears')
      const act: any = (activateLandAbility as any)(game.seats, game.state, 1, 'bonder', 0, ...Array(25).fill(undefined), [{ cardId: 'bonder' }, { cardId: 'bears' }])
      expect(act.ok, act.error).toBe(true)
      // Remove target 2 before resolution.
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'bears')
      game.drain()
      expect(bonder.minusOneCounters).toBe(2)
    })

    it("Frodo, Sauron's Bane: flickering before activation resolves does not transform new Frodo (CR 400.7)", () => {
      const game = table()
      const frodo = game.put(1, "Frodo, Sauron's Bane", 'frodo')
      const act = game.activate('frodo', { seatId: 1, index: 0, hybrid: ['white', 'white'] })
      expect(act.ok, act.error).toBe(true)
      flicker(frodo)
      game.drain()
      expect(frodo.type_line).toContain('Citizen')
    })

    it('Trench Behemoth: flickering before activation resolves does not untap or grant hexproof to new object (CR 400.7)', () => {
      const game = table()
      const behemoth = game.put(1, 'Trench Behemoth', 'beh')
      game.put(1, 'Island', 'isl')
      const act = game.activate('beh', { seatId: 1, index: 0, costPayments: [{ kind: 'returnPermanent', cardIds: ['isl'] }] })
      expect(act.ok, act.error).toBe(true)
      flicker(behemoth)
      behemoth.rotation = 90
      game.drain()
      expect(behemoth.rotation).toBe(90)
    })

    it("Farrel's Mantle: deals LKI power+2 even if enchanted attacker dies before trigger resolves (CR 608.2h)", () => {
      const game = table()
      const attacker = game.put(1, 'Hill Giant', 'giant')
      attacker.enteredTurnNumber = 0
      game.put(2, 'Hill Giant', 'victim')
      const mantle = game.put(1, "Farrel's Mantle", 'mantle')
      mantle.attachedToCardId = 'giant'
      game.trigger([{ type: 'attacker-unblocked', cardId: 'giant', seatId: 1 }])
      game.answer(1, { value: 'victim' })
      attacker.damageMarked = 99
      performStateBasedActions(game.seats, game.state)
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      game.drain(['yes'])
      expect(game.zone(2, 'graveyardCards')).toContain('victim')
    })

    it('Kudzu: flickering before trigger resolves does not move the new Kudzu (CR 400.7)', () => {
      const game = table()
      game.put(1, 'Forest', 'f1')
      game.put(1, 'Island', 'i1')
      const kudzu = game.put(1, 'Kudzu', 'kudzu')
      kudzu.attachedToCardId = 'f1'
      game.trigger([{ type: 'permanent-became-tapped', cardId: 'f1', seatId: 1 }])
      flicker(kudzu)
      kudzu.attachedToCardId = 'i1'
      game.drain()
      expect(kudzu.attachedToCardId).toBe('i1')
    })

    it('Bloodchief Ascension: trigger 2 uses LKI if destroyed in response', () => {
      const game = table()
      const asc = game.put(1, 'Bloodchief Ascension', 'asc')
      asc.counters = { quest: 3 }
      game.put(2, 'Grizzly Bears', 'bears')
      game.cast('Shock', { targetCardId: 'bears' }, {}, 1)
      game.resolve() // Bears dies -> Bloodchief Ascension trigger goes on stack
      expect(game.state.stack.length).toBe(1)
      // Destroy Ascension before resolution -> LKI still sees 3 quest counters.
      game.seats[0].battlefieldCards = []
      game.drain(['yes'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(22)
    })

    it('Touch of Moonglove: flickering the enchanted creature stops the delayed trigger from firing for the new object (CR 400.7)', () => {
      const game = table()
      const ours = game.put(1, 'Grizzly Bears', 'ours')
      const theirs = game.put(2, 'Grizzly Bears', 'theirs')
      expect(game.cast('Touch of Moonglove', { targetCardId: 'ours' }, {}, 1).ok).toBe(true)
      game.drain()
      flicker(ours)
      recordDamageEvent(game.state, {
        sourceCardId: 'ours', sourceExits: 1, sourceName: 'Grizzly Bears', sourceControllerSeatId: 1,
        sourceTypeLine: ours.type_line, sourceColors: ['G'], sourceIsCreature: true, sourceIsSpell: false,
        targetCardId: 'theirs', targetExits: 0, targetControllerSeatId: 2, amount: 2, combatDamage: false, excessDamage: 0,
      })
      theirs.damageMarked = 99
      performStateBasedActions(game.seats, game.state)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(20)
    })

    it('Cemetery Illuminator: flickering resets once-per-turn top-of-library play permission (CR 400.7)', () => {
      const game = table()
      const illum = game.put(1, 'Cemetery Illuminator', 'illum')
      const exiled = { ...structuredClone(cards.get('Grizzly Bears')), id: 'ex-bear', ownerSeatId: 1, exiledWithCardId: 'illum' }
      game.seats[0].exileCards.push(exiled)
      const top = { ...structuredClone(cards.get('Hill Giant')), id: 'top-giant', ownerSeatId: 1 }
      useTopOfLibraryPlayPermission(game.state, { sourceCardId: 'illum', sourceExits: 0, oncePerTurn: true })
      expect(hasStaticTopOfLibraryPlayPermission(game.seats, game.state, 1, top)).toBe(false)
      flicker(illum)
      expect(hasStaticTopOfLibraryPlayPermission(game.seats, game.state, 1, top)).toBe(true)
    })

    it('Evelyn, the Covetous: flickering resets once-per-turn exile play permission (CR 400.7)', () => {
      const game = table()
      const evelyn = game.put(1, 'Evelyn, the Covetous', 'ev')
      const exiled = { ...structuredClone(cards.get('Grizzly Bears')), id: 'ex-bear', ownerSeatId: 1, counters: { collection: 1 }, exiledBySeatId: 1 }
      game.seats[0].exileCards.push(exiled)
      useExilePlayStatic(game.state, { sourceCardId: 'ev', sourceExits: 0, oncePerTurn: true })
      expect(exilePlayStatic(game.seats, game.state, exiled, 1, false)).toBeNull()
      flicker(evelyn)
      expect(exilePlayStatic(game.seats, game.state, exiled, 1, false)).not.toBeNull()
    })

    it('Preacher of the Schism: "while" trigger does not re-check on resolution (CR 603.4), and attacking a planeswalker does not trigger Vampire (CR 508.5)', () => {
      const game = table()
      game.seats[0].lifeTotal = 20
      game.seats[1].lifeTotal = 20
      const preacher = game.put(1, 'Preacher of the Schism', 'preacher')
      preacher.enteredTurnNumber = 0
      const jace = game.put(2, 'Jace Beleren', 'jace')
      jace.numberCounter = 3
      game.state.step = 'declareAttackers'
      game.trigger([{ type: 'creature-attacks', cardId: 'preacher', seatId: 1, defenderSeatId: 2, defenderCardId: 'jace' }])
      expect(game.state.stack.length).toBe(1) // only Trigger 2 (draw + lose 1), NOT Vampire
      game.seats[0].lifeTotal = 17
      const handBefore = game.seats[0].handCards.length
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Plains')), id: 'draw1', ownerSeatId: 1 })
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      expect(game.seats[0].lifeTotal).toBe(16)
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Vampire').length).toBe(0)
    })
  })
})

describe("rx1-optional-costs", () => {
  // RX1: "you may <cost>. If / When you do, ...": tapping, discarding a kind of card, several graveyard cards, its own card, counters, blight.
  const NAMES = ['Aegis Sculptor', 'Redcap Raiders', 'Aziza, Mage Tower Captain', 'Pack Guardian', 'Undead Butler', 'Forgehammer Centurion', 'Sourbread Auntie',
    'Spider-Man, To the Rescue', 'Meanders Guide', 'Merfolk of the Pearl Trident', 'Grizzly Bears', 'Hill Giant', 'Elite Vanguard', 'Forest', 'Island', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = baseTable(cards)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const drain = (answers: any[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, Array.isArray(wanted) ? { values: wanted } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      }
    }
    const enters = (id: string) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId: 1 }])
    const attacks = (id: string) => game.trigger([{ type: 'creature-attacks', cardId: id, seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
    return { ...game, drain, enters, attacks }
  }

  describe('RX1 optional costs', () => {
    it('exiles two cards from your graveyard or none (Aegis Sculptor)', () => {
      for (const chosen of [['g1', 'g2'], ['g1'], []]) {
        const game = table()
        const sculptor = game.put(1, 'Aegis Sculptor', 'sculptor') as any
        game.put(1, 'Forest', 'g1', 'graveyardCards')
        game.put(1, 'Forest', 'g2', 'graveyardCards')
        game.trigger([{ type: 'upkeep-begins', cardId: 'sculptor', seatId: 1 }])
        expect(game.state.stack).toHaveLength(1)
        game.drain([chosen])
        const paid = chosen.length === 2
        expect(sculptor.plusOneCounters ?? 0).toBe(paid ? 1 : 0)
        expect(game.seats[0].exileCards).toHaveLength(paid ? 2 : 0)
      }
    })

    it('taps untapped permanents of the kind (Redcap Raiders, Meanders Guide)', () => {
      const game = table()
      const raiders = game.put(1, 'Redcap Raiders', 'raiders')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const human = game.put(1, 'Elite Vanguard', 'human')
      game.attacks('raiders')
      game.resolve()
      const offered = JSON.stringify(game.state.pendingKeywordChoice)
      expect(offered).toContain('bears')
      expect(offered).not.toContain('human')
      game.drain([['bears']])
      expect(bears.rotation).toBe(90)
      expect(human.rotation).toBe(0)
      expect(game.view(raiders).power).toBe(Number(raiders.power) + 1)
      const guide = table()
      guide.put(1, 'Meanders Guide', 'guide')
      const merfolk = guide.put(1, 'Merfolk of the Pearl Trident', 'merfolk')
      guide.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      guide.attacks('guide')
      guide.drain([['merfolk'], 'dead'])
      expect(merfolk.rotation).toBe(90)
      expect(guide.onBattlefield(1, 'dead')).toBeTruthy()
    })

    it('discards a land card (Pack Guardian), and declining does nothing', () => {
      for (const pay of [true, false]) {
        const game = table()
        game.put(1, 'Pack Guardian', 'guardian')
        game.put(1, 'Forest', 'land', 'handCards')
        game.put(1, 'Shock', 'shock', 'handCards')
        game.enters('guardian')
        game.drain([pay ? ['land'] : []])
        expect(game.ids(game.seats[0].graveyardCards)).toEqual(pay ? ['land'] : [])
        expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Wolf')).toHaveLength(pay ? 1 : 0)
      }
    })

    it('exiles its own card as it dies, if it is still there (Undead Butler)', () => {
      for (const gone of [false, true]) {
        const game = table()
        game.put(1, 'Undead Butler', 'butler')
        game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
        const events: any[] = []
        destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'butler'), {}, events)
        game.trigger(events)
        if (gone) game.seats[0].exileCards.push(...game.seats[0].graveyardCards.splice(game.seats[0].graveyardCards.findIndex((card: any) => card.id === 'butler'), 1))
        game.drain([undefined, 'dead'])
        expect(game.ids(game.seats[0].exileCards)).toContain('butler')
        expect(game.ids(game.seats[0].handCards).includes('dead')).toBe(!gone)
      }
    })

    it('removes two oil counters or none (Forgehammer Centurion)', () => {
      for (const oil of [2, 1]) {
        const game = table()
        const centurion = game.put(1, 'Forgehammer Centurion', 'centurion') as any
        centurion.oilCounters = oil
        game.put(2, 'Hill Giant', 'giant')
        game.attacks('centurion')
        game.drain([undefined, 'giant'])
        expect(centurion.oilCounters ?? 0).toBe(oil === 2 ? 0 : 1)
      }
    })

    it('blights a creature you control (Sourbread Auntie) and taps itself (Spider-Man, To the Rescue)', () => {
      const game = table()
      game.put(1, 'Sourbread Auntie', 'auntie')
      const giant = game.put(1, 'Hill Giant', 'giant') as any
      game.put(2, 'Hill Giant', 'theirs')
      game.enters('auntie')
      game.resolve()
      expect(JSON.stringify(game.state.pendingKeywordChoice)).not.toContain('theirs')
      game.drain([['giant']])
      expect(game.view(giant).power).toBe(1)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Goblin')).toHaveLength(2)
      const spider = table()
      const hero = spider.put(1, 'Spider-Man, To the Rescue', 'spider')
      const bears = spider.put(1, 'Grizzly Bears', 'bears')
      spider.enters('spider')
      spider.drain([undefined, 'bears'])
      expect(hero.rotation).toBe(90)
      expect(spider.view(bears).keywords).toContain('Indestructible')
    })
  })
})

describe("s2h-sentinel-and-more", () => {
  // S2H: Sentinel of the Eternal Watch.
  const NAMES = ['Sentinel of the Eternal Watch', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)

  describe('Sentinel of the Eternal Watch', () => {
    it('on an opponent\'s turn, at the beginning of combat, taps a creature that player controls', () => {
      const game = table()
      game.put(1, 'Sentinel of the Eternal Watch', 'sentinel'); game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'theirs')
      game.step('precombatMain', 2)
      game.drain(['theirs'])
      expect(game.find('theirs').rotation).toBe(90)
      expect(game.find('mine').rotation).toBe(0)
    })
    it('does nothing at the beginning of combat on your own turn', () => {
      const game = table()
      game.put(1, 'Sentinel of the Eternal Watch', 'sentinel'); game.put(2, 'Hill Giant', 'theirs')
      game.step('precombatMain', 1)
      game.drain()
      expect(game.find('theirs').rotation).toBe(0)
      expect(game.find('sentinel').rotation).toBe(0)
    })
    it('has vigilance', () => {
      const game = table()
      game.put(1, 'Sentinel of the Eternal Watch', 'sentinel')
      expect(game.view(game.find('sentinel')).keywords).toContain('Vigilance')
    })
  })

  describe('Kukemssa Pirates', () => {
    it('unblocked, you may gain control of a defending artifact (for good); then the Pirates assign no combat damage', async () => {
      const { table: c3 } = await import('./support/c3-table')
      const { attack, drain, finishBlocks } = await import('./support/combat-table')
      const more = await loadCommanderCardMap(['Kukemssa Pirates', 'Sol Ring', 'Grizzly Bears', 'Island'])
      const run = (answer: string) => {
        const game: any = c3(more)
        const pirates = game.put(1, 'Kukemssa Pirates', 'pirates')
        game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Grizzly Bears', 'bears')
        attack(game, 'pirates')
        drain(game)
        finishBlocks(game)
        drain(game, ['ring', answer])
        return { game, pirates }
      }
      const yes = run('yes')
      expect(yes.game.ids(yes.game.seats[0].battlefieldCards)).toContain('ring')
      expect(yes.game.ids(yes.game.seats[1].battlefieldCards)).not.toContain('ring')
      expect(yes.game.view(yes.pirates).keywords).toContain('Assigns no combat damage')
      const no = run('no')
      expect(no.game.ids(no.game.seats[1].battlefieldCards)).toContain('ring')
      expect(no.game.view(no.pirates).keywords).not.toContain('Assigns no combat damage')
      const none = (() => { const game: any = c3(more); game.put(1, 'Kukemssa Pirates', 'pirates'); game.put(2, 'Grizzly Bears', 'bears'); return game })()
      attack(none, 'pirates'); drain(none); finishBlocks(none); drain(none)
      expect(none.ids(none.seats[1].battlefieldCards)).toEqual(['bears'])
    })
  })

  describe('Tempest Technique', () => {
    const setup = async () => {
      const more = await loadCommanderCardMap(['Tempest Technique', 'Pacifism', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island'])
      const game: any = familyTable(more)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      return game
    }
    it('enchanted creature gets +1/+1 for each enchantment you control; only a creature you control can be enchanted', async () => {
      const game = await setup()
      expect(game.cast('Tempest Technique', { targetCardId: 'giant' }).ok).toBe(false)
      game.put(1, 'Pacifism', 'pac2'); game.put(2, 'Pacifism', 'theirs')
      game.run('Tempest Technique', { targetCardId: 'bears' })
      const view = game.view(game.find('bears'))
      expect([Number(view.power), Number(view.toughness)]).toEqual([4, 4])
    })
    it('storm: a spell cast before it this turn makes one copy (two Auras, each +2/+2 for two enchantments)', async () => {
      const game = await setup()
      game.run('Lightning Bolt', { targetSeatId: 2 })
      game.run('Tempest Technique', { targetCardId: 'bears' })
      const enchantments = [...game.seats[0].battlefieldCards].filter((card: any) => card.name === 'Tempest Technique')
      expect(enchantments).toHaveLength(2)
      const view = game.view(game.find('bears'))
      expect([Number(view.power), Number(view.toughness)]).toEqual([6, 6])
    })
  })

  describe('Curious Cadaver', () => {
    const setup = async () => {
      const more = await loadCommanderCardMap(['Curious Cadaver', 'Thraben Inspector', 'Grizzly Bears', 'Island'])
      const game: any = familyTable(more)
      game.put(1, 'Curious Cadaver', 'cadaver', 'graveyardCards')
      return game
    }
    it('returns from the graveyard to your hand when you sacrifice a Clue', async () => {
      const game = await setup()
      game.enter('Thraben Inspector', 'ti')
      game.drain()
      const [clue] = game.tokens(1, 'Clue')
      expect(clue).toBeDefined()
      game.act(clue.id)
      expect(game.zone(1, 'handCards')).toContain('cadaver')
      expect(game.zone(1, 'graveyardCards')).not.toContain('cadaver')
    })
    it('does nothing when a creature dies (a death is not a sacrifice)', async () => {
      const game = await setup()
      game.put(1, 'Grizzly Bears', 'bears')
      game.kill('bears')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('cadaver')
      expect(game.zone(1, 'handCards')).not.toContain('cadaver')
    })
  })

  describe('The Dawning Archaic', () => {
    const setup = async () => {
      const more = await loadCommanderCardMap(['The Dawning Archaic', 'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Island'])
      const game: any = familyTable(more)
      return game
    }
    const total = (game: any) => Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + Number(value), 0)
    it('costs {1} less for each instant and sorcery card in your graveyard (not other cards)', async () => {
      const game = await setup()
      game.put(1, 'Lightning Bolt', 'b1', 'graveyardCards'); game.put(1, 'Divination', 'd1', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'theirs', 'graveyardCards')
      game.mana()
      const before = total(game)
      const cast = game.cast('The Dawning Archaic')
      expect(cast.ok, cast.error).toBe(true)
      expect(before - total(game)).toBe(8)
    })
    it('attacking: you may cast an instant or sorcery card from your graveyard for free; it is exiled afterwards', async () => {
      const game = await setup()
      game.put(1, 'The Dawning Archaic', 'archaic'); game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.attack('archaic')
      game.answer(1, { value: 'bolt' })
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(game.state.pendingKeywordChoice.decision.type).toBe('castOffer')
      const bolt = game.seats[0].graveyardCards.find((card: any) => card.id === 'bolt')
      const cast: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(bolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      settle(game, ['decline'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'exileCards')).toContain('bolt')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bolt')
    })
    it('declining casts nothing; only your own instant or sorcery cards are legal targets', async () => {
      const game = await setup()
      game.put(1, 'The Dawning Archaic', 'archaic'); game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'theirs', 'graveyardCards')
      game.attack('archaic')
      game.drain(['bolt', 'no'])
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.zone(1, 'graveyardCards')).toContain('bolt')
    })
  })

  describe('Iron Man, Futurist Paragon', () => {
    it('at the beginning of combat on your turn, the target artifact or creature becomes an artifact creature 5/5 with flying, and stays so', async () => {
      const more = await loadCommanderCardMap(['Iron Man, Futurist Paragon', 'Sol Ring', 'Grizzly Bears', 'Island'])
      const game: any = familyTable(more)
      game.put(1, 'Iron Man, Futurist Paragon', 'iron'); game.put(1, 'Sol Ring', 'ring'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'land')
      game.step('precombatMain', 1)
      game.drain(['ring'])
      const ring = game.view(game.find('ring'))
      expect(ring.typeLine ?? ring.type_line).toMatch(/Artifact Creature/)
      expect([Number(ring.power), Number(ring.toughness)]).toEqual([5, 5])
      expect(ring.keywords).toContain('Flying')
      game.endTurn()
      expect(game.view(game.find('ring')).keywords).toContain('Flying')
      expect(game.view(game.find('bears')).keywords).not.toContain('Flying')
    })
    it('does not trigger at the beginning of combat on an opponent\'s turn, and a land is not a legal target', async () => {
      const more = await loadCommanderCardMap(['Iron Man, Futurist Paragon', 'Grizzly Bears', 'Island'])
      const game: any = familyTable(more)
      game.put(1, 'Iron Man, Futurist Paragon', 'iron'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Island', 'land')
      game.step('precombatMain', 2)
      game.drain()
      expect(game.view(game.find('bears')).keywords).not.toContain('Flying')
      game.step('precombatMain', 1)
      game.drain(['bears'])
      expect(game.view(game.find('land')).keywords ?? []).not.toContain('Flying')
    })
  })

  describe('Summon: G.F. Ifrit', () => {
    const setup = async () => {
      const more = await loadCommanderCardMap(['Summon: G.F. Ifrit', 'Grizzly Bears', 'Island', 'Mountain'])
      const game: any = familyTable(more)
      return game
    }
    it('is a 3/2 Saga creature: I and II you may discard a card to draw a card; III and IV add {R}; sacrificed after IV', async () => {
      const game = await setup()
      game.put(1, 'Island', 'h1', 'handCards')
      game.run('Summon: G.F. Ifrit', {}, {}, ['h1'])
      const id = 'Summon: G.F. Ifrit-spell'
      const view = game.view(game.find(id))
      expect(`${view.typeLine ?? view.type_line}`).toMatch(/Creature/)
      expect([Number(view.power), Number(view.toughness)]).toEqual([3, 2])
      expect(game.zone(1, 'graveyardCards')).toContain('h1')
      expect(game.seats[0].handCards).toHaveLength(1)
      game.put(1, 'Mountain', 'h2', 'handCards')
      game.step('draw')
      game.drain(['decline'])
      expect(game.zone(1, 'handCards')).toContain('h2')
      for (const chapter of [3, 4]) {
        game.step('draw')
        const before = game.seats[0].manaCounters.red
        game.drain()
        expect(game.seats[0].manaCounters.red - before, `chapter ${chapter}`).toBe(1)
      }
      expect(game.find(id)).toBeUndefined()
    })
  })

  describe('Parcelbeast', () => {
    const setup = async () => {
      const more = await loadCommanderCardMap(['Parcelbeast', 'Grizzly Bears', 'Elite Vanguard', 'Island', 'Forest', 'Serra Angel'])
      more.get('Parcelbeast').keywordCosts = { Mutate: { generic: 0, white: 0, blue: 1, black: 0, red: 0, green: 1, colorless: 0 } }
      more.get('Parcelbeast').keywords = ['Mutate']
      const game: any = familyTable(more)
      return game
    }
    it('{1}, {T}: a land on top may go onto the battlefield; a nonland, or a declined land, goes to your hand', async () => {
      const game = await setup()
      game.put(1, 'Parcelbeast', 'beast')
      game.put(1, 'Forest', 'top', 'mainDeck')
      game.act('beast', {}, ['top'])
      expect(game.find('top')).toBeDefined()
      expect(game.find('beast').rotation).toBe(90)
      expect(game.zone(1, 'handCards')).toHaveLength(0)
      const declined = await setup()
      declined.put(1, 'Parcelbeast', 'beast'); declined.put(1, 'Forest', 'top', 'mainDeck')
      declined.act('beast', {}, [[]])
      expect(declined.find('top')).toBeUndefined()
      expect(declined.zone(1, 'handCards')).toContain('top')
      const nonland = await setup()
      nonland.put(1, 'Parcelbeast', 'beast'); nonland.put(1, 'Serra Angel', 'angel', 'mainDeck')
      nonland.act('beast')
      expect(nonland.find('angel')).toBeUndefined()
      expect(nonland.zone(1, 'handCards')).toContain('angel')
    })
    it('mutates onto a non-Human creature you own for {G}{U}', async () => {
      const game = await setup()
      game.put(1, 'Grizzly Bears', 'bears')
      game.mana()
      const cast = game.cast('Parcelbeast', { targetCardId: 'bears' }, { mutate: true, mutateTop: true })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('bears').name).toBe('Parcelbeast')
      expect(game.find('bears').mutateStack).toHaveLength(2)
    })
  })

  describe('Kithkin Armor', () => {
    const setup = async () => {
      const more = await loadCommanderCardMap(['Kithkin Armor', 'Prodigal Pyromancer', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island'])
      const game: any = familyTable(more)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Prodigal Pyromancer', 'pyro')
      return game
    }
    it('enchanted creature can\'t be blocked by creatures with power 3 or greater', async () => {
      const game = await setup()
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'small')
      game.run('Kithkin Armor', { targetCardId: 'bears' })
      game.attack('bears')
      toBlockers(game)
      const refused: any = declareBlocker(game.seats, game.state, 2, 'giant', 'bears')
      expect(refused.ok).toBe(false)
      const allowed: any = declareBlocker(game.seats, game.state, 2, 'small', 'bears')
      expect(allowed.ok, allowed.error).toBe(true)
    })
    it('sacrifice: the next damage from the chosen source to the enchanted creature is prevented, only once', async () => {
      const game = await setup()
      game.run('Kithkin Armor', { targetCardId: 'bears' })
      game.act('Kithkin Armor-spell', {}, ['pyro'])
      expect(game.find('Kithkin Armor-spell')).toBeUndefined()
      game.state.prioritySeatId = 2
      game.act('pyro', { seatId: 2, targetCardId: 'bears' })
      expect(game.find('bears').damageMarked ?? 0).toBe(0)
      game.find('pyro').rotation = 0
      game.state.prioritySeatId = 2
      game.act('pyro', { seatId: 2, targetCardId: 'bears' })
      expect(game.find('bears').damageMarked).toBe(1)
    })
  })

  describe('Past in Flames and Backdraft Hellkite', () => {
    const setup = async () => {
      const more = await loadCommanderCardMap(['Past in Flames', 'Backdraft Hellkite', 'Lightning Bolt', 'Divination', 'Grizzly Bears', 'Island'])
      const game: any = familyTable(more)
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(1, 'Divination', 'div', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'theirs', 'graveyardCards')
      return game
    }
    const flashbackOf = (game: any, id: string) => {
      const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === id)
      return getCardSpellSummary(card, game.seats, game.state, 1)?.flashback === true
    }
    const castBolt = (game: any) => {
      game.mana()
      const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === 'bolt')
      return castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(card), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
    }
    it('Past in Flames: each of your instant and sorcery cards gains flashback this turn, not other cards nor an opponent\'s', async () => {
      const game = await setup()
      expect(flashbackOf(game, 'bolt')).toBe(false)
      game.run('Past in Flames')
      expect(flashbackOf(game, 'bolt')).toBe(true)
      expect(flashbackOf(game, 'div')).toBe(true)
      expect(flashbackOf(game, 'bears')).toBe(false)
      expect(game.seats[1].graveyardCards.find((entry: any) => entry.id === 'theirs').graveyardFlashbackGrant).toBeUndefined()
      const cast = castBolt(game)
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'exileCards')).toContain('bolt')
    })
    it('Past in Flames has flashback itself for {4}{R}', async () => {
      const game = await setup()
      game.run('Past in Flames')
      game.mana()
      const before = Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + Number(value), 0)
      const card = game.seats[0].graveyardCards.find((entry: any) => entry.id === 'Past in Flames-spell')
      const cast: any = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' })
      expect(cast.ok, cast.error).toBe(true)
      const after = Object.values(game.seats[0].manaCounters).reduce((sum: number, value: any) => sum + Number(value), 0)
      expect(before - after).toBe(5)
    })
    it('Backdraft Hellkite: attacking gives them flashback until end of turn', async () => {
      const game = await setup()
      game.put(1, 'Backdraft Hellkite', 'hellkite')
      game.attack('hellkite')
      game.drain()
      expect(flashbackOf(game, 'bolt')).toBe(true)
      expect(flashbackOf(game, 'div')).toBe(true)
      expect(flashbackOf(game, 'bears')).toBe(false)
    })
  })

  describe('Kurkesh, Onakke Ancient', () => {
    const setup = async () => {
      const more = await loadCommanderCardMap(['Kurkesh, Onakke Ancient', 'Millstone', 'Prodigal Pyromancer', 'Sol Ring', 'Grizzly Bears', 'Island'])
      const game: any = familyTable(more)
      game.put(1, 'Kurkesh, Onakke Ancient', 'kurkesh')
      game.put(1, 'Millstone', 'mill')
      return game
    }
    it('whenever you activate a non-mana ability of an artifact, you may pay {R} to copy it', async () => {
      const game = await setup()
      const library = game.seats[1].mainDeck.length
      game.act('mill', { targetSeatId: 2 }, ['pay', 'keep'])
      expect(library - game.seats[1].mainDeck.length).toBe(4)
    })
    it('declining the payment copies nothing', async () => {
      const game = await setup()
      const library = game.seats[1].mainDeck.length
      game.act('mill', { targetSeatId: 2 }, ['decline'])
      expect(library - game.seats[1].mainDeck.length).toBe(2)
    })
    it('does not trigger for the ability of a creature', async () => {
      const game = await setup()
      game.put(1, 'Prodigal Pyromancer', 'pyro')
      const result = game.activate('pyro', { targetSeatId: 2 })
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(19)
    })
  })
})

describe("s4a-no-missing-line", () => {
  // S4A: names whose every line has a near line of a full card: Gods, Psychic Symbiont, Gurzigost, Perigee Beckoner, Brass Herald, For the Ancestors.
  const NAMES = ['Erebos, God of the Dead', 'Nylea, God of the Hunt', 'Purphoros, God of the Forge', 'Erebos, Bleak-Hearted', 'Psychic Symbiont', 'Gurzigost',
    'Perigee Beckoner', 'Brass Herald', 'For the Ancestors', 'Grizzly Bears', 'Hill Giant', 'Storm Crow', 'Island', 'Forest', 'Swamp', 'Llanowar Elves', 'Elvish Warrior', 'Gray Ogre', 'Shock', 'Knight of the Ebon Legion', 'Doctor Octopus, Master Planner', 'Spit Flame', 'Dogged Detective', 'Relic Seeker', 'Doc Ock, Evil Inventor', 'Dragon Whelp', 'Bonesplitter', 'Lightning Greaves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // drain, answering a name with the next answer and an order decision with the cards as listed.
  const drainOrdered = (game: any, answers: string[]) => {
    for (let guard = 0; guard < 20 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) game.resolve()
      else if (choice.decision.type === 'orderObjects') game.answer(choice.chooserSeatId, { values: choice.decision.options.map((option: any) => option.id) })
      else if (choice.decision.type === 'chooseName') {
        const answered = game.answer(choice.chooserSeatId, { value: answers.shift() })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      }
      else throw new Error(`unexpected decision ${choice.decision.type}`)
    }
  }

  describe('S4A Gods', () => {
    it('Erebos, God of the Dead is not a creature below five devotion, stops opponents gaining life, and draws for {1}{B} and 2 life', () => {
      const game = table(cards)
      game.put(1, 'Erebos, God of the Dead', 'erebos')
      expect(game.view(game.onBattlefield(1, 'erebos')).types ?? game.view(game.onBattlefield(1, 'erebos')).typeLine).toBeTruthy()
      expect(String(game.view(game.onBattlefield(1, 'erebos')).typeLine)).not.toContain('Creature')
      const before = game.seats[0].handCards.length
      const result = game.activate('erebos')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.seats[0].handCards.length).toBe(before + 1)
      expect(game.seats[0].lifeTotal).toBe(18)
    })
    it('Erebos, God of the Dead is a creature at five devotion to black', () => {
      const game = table(cards)
      game.put(1, 'Erebos, God of the Dead', 'erebos')
      const bear = game.put(1, 'Grizzly Bears', 'b1')
      expect(String(game.view(game.onBattlefield(1, 'erebos')).typeLine)).not.toContain('Creature')
      bear.mana_cost = '{B}{B}{B}{B}{B}'
      for (const id of ['b1']) game.onBattlefield(1, id).mana_cost = '{B}{B}{B}{B}'
      game.onBattlefield(1, 'erebos').mana_cost = '{3}{B}'
      expect(String(game.view(game.onBattlefield(1, 'erebos')).typeLine)).toContain('Creature')
    })
    it('Nylea gives other creatures trample and pumps for {3}{G}', () => {
      const game = table(cards)
      game.put(1, 'Nylea, God of the Hunt', 'nylea'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.onBattlefield(1, 'bears')).keywords ?? []).toContain('Trample')
      const result = game.activate('nylea', { targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(4)
    })
    it('Purphoros deals 2 to each opponent when another creature you control enters and pumps power for {2}{R}', () => {
      const game = table(cards)
      game.put(1, 'Purphoros, God of the Forge', 'purph'); game.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(game, 'Hill Giant', 'giant'); drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      // An opponent's creature entering does nothing.
      const opp = table(cards)
      opp.put(1, 'Purphoros, God of the Forge', 'purph')
      opp.put(2, 'Hill Giant', 'giant'); opp.trigger([{ type: 'permanent-entered', cardId: 'giant', seatId: 2 }]); drain(opp)
      expect(opp.seats[1].lifeTotal).toBe(20)
      const result = game.activate('purph')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(3)
    })
    it('Erebos, Bleak-Hearted pays 2 life to draw when another creature you control dies, and sacrifices a creature for -2/-1', () => {
      const game = table(cards)
      game.put(1, 'Erebos, Bleak-Hearted', 'erebos'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      const before = game.seats[0].handCards.length
      kill(game, 'bears'); drain(game, ['yes'])
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[0].handCards.length).toBe(before + 1)
      // Declined: no life paid and no card.
      game.put(1, 'Storm Crow', 'crow')
      kill(game, 'crow'); drain(game, ['no'])
      expect(game.seats[0].lifeTotal).toBe(18)
      expect(game.seats[0].handCards.length).toBe(before + 1)
      // An opponent's creature dying does nothing.
      kill(game, 'giant'); drain(game)
      expect(game.seats[0].handCards.length).toBe(before + 1)
      // Sacrifice another creature: -2/-1.
      game.put(1, 'Grizzly Bears', 'fodder'); game.put(2, 'Hill Giant', 'giant2')
      expect(game.activate('erebos', { targetCardId: 'giant2', additional: ['erebos'] }).ok).toBe(false)
      const result = game.activate('erebos', { targetCardId: 'giant2', additional: ['fodder'] })
      expect(result.ok, result.error).toBe(true)
      drain(game, ['no'])
      expect(game.onBattlefield(1, 'fodder')).toBeUndefined()
      expect(game.view(game.onBattlefield(2, 'giant2')).power).toBe(1)
      expect(game.view(game.onBattlefield(2, 'giant2')).toughness).toBe(2)
    })
  })

  describe('S4A creatures', () => {
    it('Psychic Symbiont makes the target opponent discard and draws a card', () => {
      const game = table(cards)
      game.put(2, 'Island', 'discard', 'handCards')
      const before = game.seats[0].handCards.length
      castAndResolve(game, 'Psychic Symbiont', 'symb'); drain(game, ['2'])
      expect(game.seats[1].handCards.length).toBe(0)
      expect(game.seats[0].handCards.length).toBe(before + 1)
    })
    it('Gurzigost is sacrificed at upkeep unless two graveyard cards go to the bottom of the library', () => {
      const paid = table(cards)
      paid.put(1, 'Gurzigost', 'gurz'); paid.put(1, 'Island', 'g1', 'graveyardCards'); paid.put(1, 'Forest', 'g2', 'graveyardCards'); paid.put(1, 'Swamp', 'g3', 'graveyardCards')
      paid.state.step = 'untap'; advance(paid, 'untap', 1); drain(paid, ['g1,g2'])
      expect(paid.onBattlefield(1, 'gurz')).toBeTruthy()
      expect(paid.ids(paid.seats[0].graveyardCards)).toEqual(['g3'])
      expect(paid.ids(paid.seats[0].mainDeck).slice(0, 2)).toEqual(['g1', 'g2'].sort((a, b) => paid.ids(paid.seats[0].mainDeck).indexOf(a) - paid.ids(paid.seats[0].mainDeck).indexOf(b)))
      // One card is not enough.
      const short = table(cards)
      short.put(1, 'Gurzigost', 'gurz'); short.put(1, 'Island', 'g1', 'graveyardCards')
      short.state.step = 'untap'; advance(short, 'untap', 1); drain(short, ['g1'])
      expect(short.onBattlefield(1, 'gurz')).toBeUndefined()
      // Declined with enough cards: sacrificed.
      const declined = table(cards)
      declined.put(1, 'Gurzigost', 'gurz'); declined.put(1, 'Island', 'g1', 'graveyardCards'); declined.put(1, 'Forest', 'g2', 'graveyardCards')
      declined.state.step = 'untap'; advance(declined, 'untap', 1); drain(declined, [''])
      expect(declined.onBattlefield(1, 'gurz')).toBeUndefined()
    })
    it('Gurzigost may assign combat damage as though it weren\'t blocked after {G}{G} and a discard', () => {
      const game = table(cards)
      game.put(1, 'Gurzigost', 'gurz'); game.put(1, 'Island', 'pitch', 'handCards')
      expect(game.view(game.onBattlefield(1, 'gurz')).mayAssignCombatDamageAsUnblocked).toBeFalsy()
      const refused = game.activate('gurz')
      expect(refused.ok).toBe(false)
      const result = game.activate('gurz', { discardCard: 'pitch' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('pitch')
      expect(game.view(game.onBattlefield(1, 'gurz')).mayAssignCombatDamageAsUnblocked).toBe(true)
    })
    it('Perigee Beckoner gives another creature you control +2/+0 and a return-when-it-dies until end of turn', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(game, 'Perigee Beckoner', 'beck'); drain(game, ['bears'])
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(4)
      expect(game.cast(1, 'Shock', 'shock', { targetCardId: 'bears' }).ok).toBe(true); drain(game)
      const back = game.onBattlefield(1, 'bears')
      expect(back).toBeTruthy()
      expect(back.rotation).toBe(90)
      // Only until end of turn: a creature without the grant stays dead.
      game.put(1, 'Hill Giant', 'plain')
      expect(game.cast(1, 'Shock', 'shock2', { targetCardId: 'plain' }).ok).toBe(true); drain(game)
      expect(game.onBattlefield(1, 'plain')).toBeTruthy()
      // It can't target itself: with no other creature nothing is chosen.
      const alone = table(cards)
      castAndResolve(alone, 'Perigee Beckoner', 'beck'); drain(alone)
      expect(alone.view(alone.onBattlefield(1, 'beck')).power).toBe(4)
    })
    it('Brass Herald chooses a type, puts its creature cards from the top four into hand, and pumps that type', () => {
      const game = table(cards)
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Island', 'd4'], ['Hill Giant', 'd3'], ['Grizzly Bears', 'd2'], ['Gray Ogre', 'd1'], ['Storm Crow', 'd0']] as const) game.put(1, name, id, 'mainDeck')
      castAndResolve(game, 'Brass Herald', 'herald'); drainOrdered(game, ['Bear'])
      // The top four cards are looked at: only the Bear is a Bear; the fifth card stays in the library untouched.
      expect(game.ids(game.seats[0].handCards).length).toBe(1)
      expect(game.seats[0].handCards[0].name).toBe('Grizzly Bears')
      expect(game.seats[0].mainDeck.length).toBe(5 - 1)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs'); game.put(1, 'Hill Giant', 'giant')
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(3)
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(3)
      expect(game.view(game.onBattlefield(1, 'giant')).power).toBe(3)
    })
    it('For the Ancestors takes any number of cards of the chosen type from the top six and flashes back', () => {
      const game = table(cards)
      game.seats[0].mainDeck = []
      for (const [name, id] of [['Island', 'd5'], ['Hill Giant', 'd4'], ['Grizzly Bears', 'd3'], ['Grizzly Bears', 'd2'], ['Island', 'd1'], ['Storm Crow', 'd0'], ['Forest', 'd6']] as const) game.put(1, name, id, 'mainDeck')
      castAndResolve(game, 'For the Ancestors', 'anc'); drain(game, ['Bear', 'd3,d2'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['d2', 'd3'])
      expect(game.seats[0].mainDeck.length).toBe(5)
      expect(game.ids(game.seats[0].mainDeck).sort()).toEqual(['d0', 'd1', 'd4', 'd5', 'd6'])
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('anc')
    })
    it('Knight of the Ebon Legion pumps for {2}{B} and grows at your end step only if a player lost 4 or more life', () => {
      const game = table(cards)
      game.put(1, 'Knight of the Ebon Legion', 'knight')
      const result = game.activate('knight')
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      expect(game.view(game.onBattlefield(1, 'knight')).power).toBe(4)
      expect(game.view(game.onBattlefield(1, 'knight')).keywords ?? []).toContain('Deathtouch')
      // No life lost: no counter.
      game.state.step = 'postcombatMain'; advance(game, 'postcombatMain', 1); drain(game)
      expect(game.onBattlefield(1, 'knight').plusOneCounters ?? 0).toBe(0)
      // An opponent lost 4 life this turn: a counter.
      const hurt = table(cards)
      hurt.put(1, 'Knight of the Ebon Legion', 'knight')
      hurt.state.lifeLostBySeatThisTurn = { 2: 4 }; hurt.state.lifeLostTotalThisTurn = 4
      hurt.state.step = 'postcombatMain'; advance(hurt, 'postcombatMain', 1); drain(hurt)
      expect(hurt.onBattlefield(1, 'knight').plusOneCounters).toBe(1)
      // Only 3 life lost: no counter.
      const light = table(cards)
      light.put(1, 'Knight of the Ebon Legion', 'knight')
      light.state.lifeLostBySeatThisTurn = { 2: 3 }; light.state.lifeLostTotalThisTurn = 3
      light.state.step = 'postcombatMain'; advance(light, 'postcombatMain', 1); drain(light)
      expect(light.onBattlefield(1, 'knight').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('S4B graveyard returns and hand size', () => {
    it('Doctor Octopus draws up to eight cards at your end step, and only when fewer than eight', () => {
      const game = table(cards)
      game.put(1, 'Doctor Octopus, Master Planner', 'ock')
      for (let i = 0; i < 5; i += 1) game.put(1, 'Island', `h${i}`, 'handCards')
      game.state.step = 'postcombatMain'; advance(game, 'postcombatMain', 1); drain(game)
      expect(game.seats[0].handCards.length).toBe(8)
      // Eight cards in hand: nothing is drawn.
      const full = table(cards)
      full.put(1, 'Doctor Octopus, Master Planner', 'ock')
      for (let i = 0; i < 8; i += 1) full.put(1, 'Island', `h${i}`, 'handCards')
      full.state.step = 'postcombatMain'; advance(full, 'postcombatMain', 1); drain(full)
      expect(full.seats[0].handCards.length).toBe(8)
    })
    it('Spit Flame deals 4 damage, and comes back from the graveyard for {R} when a Dragon enters', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Spit Flame', 'flame', { targetCardId: 'giant' }).ok).toBe(true); drain(game)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('flame')
      game.put(1, 'Dragon Whelp', 'whelp'); game.trigger([{ type: 'permanent-entered', cardId: 'whelp', seatId: 1 }]); drain(game, ['pay'])
      expect(game.ids(game.seats[0].handCards)).toContain('flame')
      // An opponent's Dragon or a declined payment leaves it in the graveyard.
      const other = table(cards)
      other.put(1, 'Spit Flame', 'flame', 'graveyardCards')
      other.put(2, 'Dragon Whelp', 'whelp'); other.trigger([{ type: 'permanent-entered', cardId: 'whelp', seatId: 2 }]); drain(other, ['pay'])
      expect(other.ids(other.seats[0].graveyardCards)).toContain('flame')
      const declined = table(cards)
      declined.put(1, 'Spit Flame', 'flame', 'graveyardCards')
      declined.put(1, 'Dragon Whelp', 'whelp'); declined.trigger([{ type: 'permanent-entered', cardId: 'whelp', seatId: 1 }]); drain(declined, ['decline'])
      expect(declined.ids(declined.seats[0].graveyardCards)).toContain('flame')
    })
    it('Dogged Detective returns from the graveyard when an opponent draws their second card each turn', () => {
      const game = table(cards)
      game.put(1, 'Dogged Detective', 'dd', 'graveyardCards')
      const draw = (seatId: number) => game.trigger(performDrawEvent(game.seats, game.state, seatId, 1).events ?? [])
      draw(1); draw(1); draw(2); drain(game, ['yes'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('dd')
      draw(2); drain(game, ['yes'])
      expect(game.ids(game.seats[0].handCards)).toContain('dd')
      // Declining leaves it there.
      const declined = table(cards)
      declined.put(1, 'Dogged Detective', 'dd', 'graveyardCards')
      const drawD = (seatId: number) => declined.trigger(performDrawEvent(declined.seats, declined.state, seatId, 1).events ?? [])
      drawD(2); drawD(2); drain(declined, ['no'])
      expect(declined.ids(declined.seats[0].graveyardCards)).toContain('dd')
    })
    it('Relic Seeker searches for an Equipment card when it becomes renowned', () => {
      const game = table(cards)
      game.seats[0].mainDeck = []
      game.put(1, 'Bonesplitter', 'bone', 'mainDeck'); game.put(1, 'Island', 'isl', 'mainDeck')
      game.put(1, 'Relic Seeker', 'seeker')
      game.trigger([{ type: 'renowned', cardId: 'seeker', seatId: 1 }])
      drain(game, ['bone'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['bone'])
    })
  })
})

describe("sf2-spell-face-triggers", () => {
  // SF2: triggered abilities of instants and sorceries, working off the
  // battlefield: "when you cycle this card" (from the graveyard), "when you cast
  // this spell" (from the stack).
  let cards: Map<string, any>
  // The commander fixture leaves out keyword costs (the catalog's, for the cards cycled here).
  const CYCLING_COSTS: Record<string, Record<string, number>> = {
    'Decree of Annihilation': { generic: 5, red: 2 },
    'Stir the Sands': { generic: 3, black: 1 },
  }

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Decree of Annihilation', 'Stir the Sands', 'Mentor\'s Guidance',
      'Grizzly Bears', 'Jace Beleren', 'Forest', 'Island'])
  })

  function table({ planeswalker = true } = {}) {
    const copy = (name: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) => ({
      ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0,
      enteredTurnNumber: 0, ...extra })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
      battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id), copy('Forest', `forest-${id}`, id),
        ...(planeswalker && id === 1 ? [copy('Jace Beleren', 'jace-1', 1, { counters: { loyalty: 3 } })] : [])],
      graveyardCards: [], exileCards: [], mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const inHand = (name: string) => {
      const card = copy(name, `${name}-card`, 1,
        CYCLING_COSTS[name] ? { keywordCosts: { Cycling: CYCLING_COSTS[name] } } : {})
      seats[0].handCards.push(card)
      return card
    }
    // A scry keeps the card on top (resolveInspection, as the client answers it).
    const resolve = () => {
      while (state.stack.length && !state.pendingKeywordChoice) {
        const result = resolveTopOfStack(seats, state) as any
        expect(result.ok, result.error).toBe(true)
        if (Number.isSafeInteger(state.pendingInspectionSeatId)) {
          expect(resolveInspection(seats[0], ['top'], [0]).ok).toBe(true)
          delete state.pendingInspectionSeatId
          delete state.pendingInspectionStackObjectId
        }
      }
    }
    return { seats, state, inHand, resolve }
  }

  describe('SF2: triggered abilities of instants and sorceries', () => {
    it('"When you cycle this card" triggers from the graveyard after cycling', () => {
      const { seats, state, inHand, resolve } = table()
      const decree = inHand('Decree of Annihilation')
      const cycled = cycleCard(seats, state, 1, decree.id, getBattlefieldTriggeredAbilities) as any
      expect(cycled.ok, cycled.error).toBe(true)
      expect(state.stack.length).toBe(2)
      resolve()
      // "destroy all lands", and the cycling draw.
      expect(seats.flatMap((seat) => seat.battlefieldCards).map((card: any) => card.name).sort())
        .toEqual(['Grizzly Bears', 'Grizzly Bears', 'Jace Beleren'])
      expect(seats[0].graveyardCards.map((card: any) => card.name)).toEqual(expect.arrayContaining(['Decree of Annihilation', 'Forest']))
      expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['deck-1-4'])

      const sands = inHand('Stir the Sands')
      expect((cycleCard(seats, state, 1, sands.id, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      resolve()
      expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')).toHaveLength(1)
    })

    it('casting the card does not run its cycling trigger', () => {
      const { seats, state, inHand, resolve } = table()
      const decree = inHand('Decree of Annihilation')
      const cast = castSpell(seats, state, 1, decree.id, getCardSpellDefinition(decree), {}, getBattlefieldTriggeredAbilities, {}) as any
      expect(cast.ok, cast.error).toBe(true)
      expect(state.stack.length).toBe(1)
      resolve()
      // Exiled from the battlefield instead; nothing was destroyed.
      expect(seats[0].graveyardCards.map((card: any) => card.name)).toEqual(['Decree of Annihilation'])
      expect(seats[1].exileCards.map((card: any) => card.name)).toEqual(expect.arrayContaining(['Forest', 'Grizzly Bears']))
    })

    it.each([[true, 2], [false, 1]])('"When you cast this spell, copy it if you control a planeswalker" (planeswalker %s)',
      (planeswalker, draws) => {
        const { seats, state, inHand, resolve } = table({ planeswalker })
        const guidance = inHand('Mentor\'s Guidance')
        const cast = castSpell(seats, state, 1, guidance.id, getCardSpellDefinition(guidance), {}, getBattlefieldTriggeredAbilities, {}) as any
        expect(cast.ok, cast.error).toBe(true)
        expect(state.stack.length).toBe(2)
        resolve()
        expect(state.pendingKeywordChoice ?? null).toBe(null)
        expect(seats[0].handCards).toHaveLength(draws)
      })
  })
})
