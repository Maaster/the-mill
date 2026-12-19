import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MZ7: "Creatures with power less than this creature's power can't block it",
// and X in an enters trigger of a permanent with {X} in its cost (107.3m).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Wandering Wolf', 'Exocrine', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  return { seats, state, copy, put }
}

describe('creatures with lower power can\'t block it', () => {
  it('lets only creatures with at least its power block (Wandering Wolf)', () => {
    const game = table()
    const wolf = game.put(1, 'Wandering Wolf', 'wolf')
    game.put(2, 'Llanowar Elves', 'elves')
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Hill Giant', 'giant')
    game.state.step = 'declareAttackers'
    expect((declareAttacker(game.seats, game.state, 1, 'wolf', 2) as any).ok).toBe(true)
    const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, advanced.turnState)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Wandering Wolf is a 2/1: Llanowar Elves (power 1) can't block it; 2 and 3 can.
    expect(Number(wolf.power)).toBe(2)
    expect((declareBlocker(game.seats, game.state, 2, 'elves', 'wolf') as any).ok).toBe(false)
    expect((declareBlocker(game.seats, game.state, 2, 'bears', 'wolf') as any).ok).toBe(true)
    expect((declareBlocker(game.seats, game.state, 2, 'giant', 'wolf') as any).ok).toBe(true)
  })
})

describe('X in an enters trigger', () => {
  it('deals the X it was cast for to each player and each other creature (Exocrine)', () => {
    const game = table()
    game.put(1, 'Hill Giant', 'own-giant')
    game.put(2, 'Grizzly Bears', 'bears')
    const spell = game.copy('Exocrine', 'exocrine', 1)
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, 'exocrine', getCardSpellDefinition(spell), {},
      getBattlefieldTriggeredAbilities, { xValue: 2 })
    expect(cast.ok, cast.error).toBe(true)
    for (let guard = 0; game.state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(6)
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([18, 18])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
    const exocrine = game.seats[0].battlefieldCards.find((card: any) => card.id === 'exocrine')
    expect(exocrine.damageMarked ?? 0).toBe(0)
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'own-giant').damageMarked).toBe(2)
  })

  it('reads X as 0 when it enters without being cast (Exocrine)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(1, 'Exocrine', 'exocrine')
    const event = { type: 'permanent-entered', cardId: 'exocrine', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([20, 20])
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['bears'])
  })
})
