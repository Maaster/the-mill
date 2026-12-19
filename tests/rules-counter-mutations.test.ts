import { describe, expect, it } from 'vitest'
import { adjustPermanentCounterForRules } from '../server/rules-state.mjs'

describe('canonical rules counter changes', () => {
  it('updates a permanent and emits the effective added and removed amounts', () => {
    const seat = { id: 1 }
    const card = { id: 'bear' }
    const events: unknown[] = []

    expect(adjustPermanentCounterForRules(seat, card, '+1/+1', 2, events)).toBe(2)
    expect(card).toMatchObject({ plusOneCounters: 2, showPlusOneCounters: true })
    expect(adjustPermanentCounterForRules(seat, card, '+1/+1', -1, events)).toBe(-1)
    expect(card).toMatchObject({ plusOneCounters: 1, showPlusOneCounters: true })
    expect(events).toEqual([
      { type: 'counter-added', cardId: 'bear', seatId: 1, counterType: '+1/+1', amount: 2 },
      { type: 'counter-removed', cardId: 'bear', seatId: 1, counterType: '+1/+1', amount: 1 },
    ])
  })

  it('does not emit an event when the counter operation cannot change the card', () => {
    const events: unknown[] = []

    expect(adjustPermanentCounterForRules(undefined, { id: 'bear' }, 'charge', 1, events)).toBe(0)
    expect(adjustPermanentCounterForRules({ id: 1 }, { id: 'bear' }, '???', 1, events)).toBe(0)
    expect(events).toEqual([])
  })
})
