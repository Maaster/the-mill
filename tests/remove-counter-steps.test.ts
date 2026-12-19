import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Remove a <kind> counter from this creature" as an imported step (RC1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Magmaroth', 'Shock'])
})

describe('removing counters', () => {
  it('removes a -1/-1 counter from itself whenever you cast a noncreature spell (Magmaroth)', () => {
    const magmaroth = { ...structuredClone(cards.get('Magmaroth')), id: 'magmaroth', ownerSeatId: 1, rotation: 0,
      minusOneCounters: 2 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: {} }))
    seats[0].battlefieldCards.push(magmaroth)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const shock = cards.get('Shock')
    const events = [{ type: 'spell-cast', seatId: 1, cardId: 'shock', cardName: 'Shock', typeLine: shock.type_line,
      cardSnapshot: { ...shock, id: 'shock' } }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    expect(state.stack).toHaveLength(1)
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(getCounterAmount(magmaroth, '-1/-1')).toBe(1)
  })
})
