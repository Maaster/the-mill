import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// World Queller, converted once CK3 (a chosen card type) and DP4 ("each
// player sacrifices") were merged: "At the beginning of your upkeep, you may
// choose a card type. If you do, each player sacrifices a permanent of that type."
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['World Queller', 'Grizzly Bears', 'Sol Ring'])
})

describe('World Queller', () => {
  it('has each player sacrifice a permanent of the chosen type', () => {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id), copy('Sol Ring', `ring-${id}`, id)],
      graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(copy('World Queller', 'queller', 1))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'upkeep',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const event = { type: 'upkeep-begins', cardId: 'queller', seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const answer = (seatId: number, choice: object) => {
      const answered: any = resolvePendingKeywordChoice(seats, state, seatId, choice)
      expect(answered.ok, answered.error).toBe(true)
    }
    answer(1, { value: 'yes' })
    answer(1, { value: 'Artifact' })
    // Each player chooses their own artifact (each has one Sol Ring).
    while (state.pendingKeywordChoice) {
      const decision = state.pendingKeywordChoice.decision
      answer(decision.chooserSeatId, { cardIds: [decision.options[0].id] })
    }
    expect(seats.map((seat) => seat.battlefieldCards.map((card: any) => card.id))).toEqual([
      ['bears-1', 'queller'], ['bears-2']])
    expect(seats.map((seat) => seat.graveyardCards.map((card: any) => card.id))).toEqual([['ring-1'], ['ring-2']])
  })
})
