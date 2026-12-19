import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CW4: "at the beginning of your upkeep, if you have N or less (more, exactly
// N) life, ..." (an intervening if, 603.4), "you win the game" (104.2a) and
// "take an extra turn after this one" as a later step.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Felidar Sovereign', 'Convalescence', 'Second Chance', 'Near-Death Experience', 'Forest'])
})

// Seat 1's turn begins: the untap step ends and upkeep triggers go on the stack.
function upkeep(name: string, life: number) {
  const copy = (cardName: string, id: string) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: id === 1 ? life : 20, occupied: true,
    handCards: [], battlefieldCards: id === 1 ? [copy(name, 'source')] : [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Forest', `deck-${id}`)],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  let state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'untap',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
  expect(advanced.ok, advanced.error).toBe(true)
  state = advanced.turnState
  expect(state.step).toBe('upkeep')
  const triggered = state.stack.length
  for (let guard = 0; state.stack.length > 0; guard += 1) {
    expect(guard).toBeLessThan(5)
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    if (resolved.turnState) state = resolved.turnState
  }
  return { seats, state, triggered }
}

describe('upkeep triggers with a life-total condition', () => {
  it('wins the game at 40 or more life, and only then (Felidar Sovereign)', () => {
    const won = upkeep('Felidar Sovereign', 40)
    expect(won.state.gameOver).toBe(true)
    expect(won.state.winnerSeatId).toBe(1)
    const not = upkeep('Felidar Sovereign', 39)
    expect(not.triggered).toBe(0)
    expect(not.state.gameOver).not.toBe(true)
  })

  it('wins the game at exactly 1 life (Near-Death Experience)', () => {
    expect(upkeep('Near-Death Experience', 1).state.winnerSeatId).toBe(1)
    expect(upkeep('Near-Death Experience', 2).state.gameOver).not.toBe(true)
  })

  it('gains 1 life at 10 or less life, not at 11 (Convalescence)', () => {
    expect(upkeep('Convalescence', 10).seats[0].lifeTotal).toBe(11)
    expect(upkeep('Convalescence', 11).seats[0].lifeTotal).toBe(11)
  })

  it('is sacrificed and gives an extra turn at 5 or less life (Second Chance)', () => {
    const game = upkeep('Second Chance', 5)
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['source'])
    expect(game.state.extraTurnSeatIds).toEqual([1])
    const safe = upkeep('Second Chance', 6)
    expect(safe.seats[0].battlefieldCards).toHaveLength(1)
  })
})
