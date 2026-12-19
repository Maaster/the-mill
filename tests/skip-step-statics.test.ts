import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { advanceCombatStep, beginTurn } from '../server/combat-rules.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RL3: imported "Skip your draw step" (Dragon Appeasement) and "Players skip
// their untap steps" (Stasis), player statics read as the turn moves on.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dragon Appeasement', 'Stasis', 'Grizzly Bears', 'Island'])
})

function table(seat1: [string, string, number][], seat2: [string, string, number][] = []) {
  const copy = (name: string, id: string, ownerSeatId: number, rotation: number) => ({ ...structuredClone(cards.get(name)),
    id, ownerSeatId, rotation, damageMarked: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], manaCounters: {},
    mainDeck: [1, 2, 3].map((index) => ({ ...structuredClone(cards.get('Island')), id: `library-${id}-${index}`, ownerSeatId: id })) }))
  seats[0].battlefieldCards.push(...seat1.map(([name, id, rotation]) => copy(name, id, 1, rotation)))
  seats[1].battlefieldCards.push(...seat2.map(([name, id, rotation]) => copy(name, id, 2, rotation)))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'upkeep',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  refreshBattlefieldRuleEffects(seats, state)
  return { seats, state }
}

describe('skipped steps', () => {
  it('goes from upkeep straight to the main phase without drawing (Dragon Appeasement)', () => {
    const game = table([['Dragon Appeasement', 'appeasement', 0]])
    const result: any = advanceCombatStep(game.seats, game.state, [])
    expect(result.ok, result.error).toBe(true)
    expect(result.turnState.step).toBe('precombatMain')
    expect(game.seats[0].handCards).toHaveLength(0)
    expect(game.seats[0].mainDeck).toHaveLength(3)
  })

  it("doesn't skip an opponent's draw step (Dragon Appeasement)", () => {
    const game = table([], [['Dragon Appeasement', 'appeasement', 0]])
    const result: any = advanceCombatStep(game.seats, game.state, [])
    expect(result.ok, result.error).toBe(true)
    expect(result.turnState.step).toBe('draw')
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('leaves every player\'s permanents tapped in their untap step (Stasis)', () => {
    for (const stasisSeat of [1, 2]) {
      const stasis: [string, string, number] = ['Stasis', 'stasis', 0]
      const game = table([['Grizzly Bears', 'bear', 90], ...(stasisSeat === 1 ? [stasis] : [])],
        stasisSeat === 2 ? [stasis] : [])
      game.state.step = 'untap'
      beginTurn(game.seats, game.state, 1)
      expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'bear').rotation).toBe(90)
    }
    const without = table([['Grizzly Bears', 'bear', 90]])
    without.state.step = 'untap'
    beginTurn(without.seats, without.state, 1)
    expect(without.seats[0].battlefieldCards[0].rotation).toBe(0)
  })
})
