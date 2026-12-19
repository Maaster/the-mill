import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PH1: the upkeep of enchanted creature's controller, and your second main phase.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Soul Bleed', 'Michelangelo, the Heart', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'upkeep',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => { while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  const upkeep = (seatId: number) => {
    const event = { type: 'turn-upkeep-begins', seatId }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    resolveAll()
  }
  return { seats, state, copy, upkeep, resolveAll }
}

describe('phase triggers', () => {
  it('makes enchanted creature\'s controller lose life in their upkeep only (Soul Bleed)', () => {
    const game = table()
    // Your Aura on an opponent's creature.
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.seats[0].battlefieldCards.push({ ...game.copy('Soul Bleed', 'bleed'), attachedToCardId: 'bears' })
    game.upkeep(1)
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 20])
    game.upkeep(2)
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 19])
  })

  it('triggers at the beginning of your second main phase, if you attacked (Michelangelo, the Heart)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Michelangelo, the Heart', 'mikey'), game.copy('Grizzly Bears', 'bears'))
    const advance = () => {
      const state = structuredClone({ ...game.state, step: 'endOfCombat' })
      const result: any = advanceCombatStep(game.seats, state, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      expect(result.turnState.step).toBe('postcombatMain')
      return result.turnState
    }
    // No attack this turn: the condition is false, nothing triggers.
    expect(advance().stack).toHaveLength(0)
    // After attacking with a creature, it triggers.
    game.state.attackedCreatureEntriesThisTurn = [{ seatId: 1, cardId: 'bears' }]
    const state = advance()
    expect(state.stack).toHaveLength(1)
    expect(state.stack[0].sourceCardId).toBe('mikey')
  })
})
