import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Putting counters (K1): "put a +1/+1 counter on this creature" written with
// no target, and "target Merfolk you control" read as a filter.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Knight of Autumn', 'Jade Bearer', 'Grizzly Bears', 'Merfolk of the Pearl Trident'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const enters = (id: string) => {
    const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  }
  const answer = (choice: Record<string, unknown>) => {
    const answered = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(answered.ok, answered.error).toBe(true)
  }
  const resolve = () => {
    while (state.stack.length) {
      const resolved = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, put, enters, answer, resolve }
}

describe('putting counters', () => {
  it('puts two +1/+1 counters on itself in the chosen mode (Knight of Autumn)', () => {
    const game = table()
    const knight = game.put(0, 'Knight of Autumn', 'knight')
    game.enters('knight')
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects' })
    game.answer({ cardIds: ['0'] })
    game.resolve()
    expect(knight.plusOneCounters).toBe(2)
  })

  it('puts a counter on another target Merfolk you control, not on itself (Jade Bearer)', () => {
    const game = table()
    const bearer = game.put(0, 'Jade Bearer', 'bearer')
    const merfolk = game.put(0, 'Merfolk of the Pearl Trident', 'merfolk')
    game.put(0, 'Grizzly Bears', 'bear')
    game.enters('bearer')
    // The only legal target is chosen as the trigger goes on the stack.
    if (game.state.pendingKeywordChoice) {
      const options = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value ?? option.id)
      expect(options).toEqual(['merfolk'])
      game.answer({ value: 'merfolk' })
    }
    game.resolve()
    expect(merfolk.plusOneCounters).toBe(1)
    expect(bearer.plusOneCounters ?? 0).toBe(0)
  })
})
