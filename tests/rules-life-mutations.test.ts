import { describe, expect, it } from 'vitest'
import { changeLifeTotalForRules, createRulesRuntimeState } from '../server/rules-state.mjs'

describe('canonical rules life changes', () => {
  it('applies life-gain replacements and emits the effective delta', () => {
    const seat = {
      id: 1,
      lifeTotal: 5,
      battlefieldCards: [{
        oracle_text: 'If you would gain life while you have 5 or less life, you gain twice that much life instead.',
      }],
    }
    const events: unknown[] = []
    const actualDelta = changeLifeTotalForRules(
      [seat],
      createRulesRuntimeState(),
      seat.id,
      2,
      events,
    )

    expect(actualDelta).toBe(4)
    expect(seat.lifeTotal).toBe(9)
    expect(events).toEqual([{ type: 'life-changed', seatId: seat.id, delta: 4 }])
  })

  it('records life loss and emits one canonical event', () => {
    const seat = { id: 1, lifeTotal: 10 }
    const lifeChangedBySeatThisTurn: Record<number, number> = {}
    const turnState = {
      ...createRulesRuntimeState(),
      activeSeatId: seat.id,
      lifeLostTotalThisTurn: 0,
      lifeChangedBySeatThisTurn,
    }
    const events: unknown[] = []

    const actualDelta = changeLifeTotalForRules(
      [seat],
      turnState,
      seat.id,
      -3,
      events,
    )

    expect(actualDelta).toBe(-3)
    expect(seat.lifeTotal).toBe(7)
    expect(turnState.lifeLostTotalThisTurn).toBe(3)
    expect(lifeChangedBySeatThisTurn[seat.id]).toBe(-3)
    expect(events).toEqual([{ type: 'life-changed', seatId: seat.id, delta: -3 }])
  })

  it('does not mutate state for invalid deltas', () => {
    const seat = { id: 1, lifeTotal: 10 }
    const events: unknown[] = []

    expect(changeLifeTotalForRules(
      [seat],
      createRulesRuntimeState(),
      seat.id,
      Number.NaN,
      events,
    )).toBeNull()
    expect(seat.lifeTotal).toBe(10)
    expect(events).toEqual([])
  })
})
