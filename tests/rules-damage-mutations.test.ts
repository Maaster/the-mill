import { describe, expect, it } from 'vitest'
import {
  applyRulesDamageToTarget,
  createRulesRuntimeState,
} from '../server/rules-state.mjs'

describe('canonical rules damage application', () => {
  it('marks creature damage and carries source damage effects', () => {
    const targetCard: any = { card: { id: 'target', damageMarked: 1 }, seat: { id: 2 } }
    const turnState = { ...createRulesRuntimeState(), turnNumber: 4 }
    const events: unknown[] = []

    const result = applyRulesDamageToTarget([], turnState, {
      amount: 2,
      sourceCard: { runeswordEffectTurnNumber: 4 },
      sourceCharacteristics: { keywords: ['Deathtouch'] },
      targetCard,
      targetCharacteristics: { typeLine: 'Creature', power: 2, toughness: 3 },
      events,
    })

    expect(result).toEqual({ targetIsCreature: true })
    expect(targetCard.card).toMatchObject({
      damageMarked: 3,
      deathtouchDamageMarked: true,
      runeswordPreventRegenerationUntilTurnNumber: 4,
      runeswordExileIfDiesUntilTurnNumber: 4,
    })
    expect(events).toEqual([])
  })

  it('places minus-one counters on creatures damaged by wither', () => {
    const targetCard: any = { card: { id: 'target' }, seat: { id: 2 } }
    const events: unknown[] = []

    applyRulesDamageToTarget([], createRulesRuntimeState(), {
      amount: 3,
      sourceCharacteristics: { keywords: ['Wither'] },
      targetCard,
      targetCharacteristics: { typeLine: 'Creature', power: 2, toughness: 3 },
      events,
    })

    expect(targetCard.card.minusOneCounters).toBe(3)
    expect(targetCard.card.showMinusOneCounters).toBe(true)
    expect(targetCard.card.damageMarked).toBeUndefined()
    expect(events).toEqual([{
      type: 'counter-added',
      cardId: 'target',
      seatId: 2,
      counterType: '-1/-1',
      amount: 3,
    }])
  })

  it('records player life loss and damage events through shared mutations', () => {
    const seat = { id: 2, lifeTotal: 20 }
    const turnState = {
      ...createRulesRuntimeState(),
      activeSeatId: 1,
      lifeLostTotalThisTurn: 0,
    }
    const events: unknown[] = []

    const result = applyRulesDamageToTarget([seat], turnState, {
      amount: 3,
      sourceCharacteristics: { keywords: [] },
      targetSeat: seat,
      events,
    })

    expect(result).toEqual({ targetIsCreature: false })
    expect(seat.lifeTotal).toBe(17)
    expect(turnState.lifeLostTotalThisTurn).toBe(3)
    expect(turnState.damageDealtToSeatsThisTurn?.[seat.id]).toBe(3)
    expect(events).toEqual([{ type: 'life-changed', seatId: seat.id, delta: -3 }])
  })

  it('adds poison counters instead of reducing life for infect damage', () => {
    const seat = { id: 2, lifeTotal: 20 }
    const turnState = { ...createRulesRuntimeState(), lifeLostTotalThisTurn: 0 }
    const events: unknown[] = []

    applyRulesDamageToTarget([seat], turnState, {
      amount: 2,
      sourceCharacteristics: { keywords: ['Infect'] },
      targetSeat: seat,
      events,
    })

    expect(seat).toMatchObject({ lifeTotal: 20, poisonCounters: 2 })
    expect(turnState.lifeLostTotalThisTurn).toBe(0)
    expect(turnState.damageDealtToSeatsThisTurn?.[seat.id]).toBe(2)
    expect(events).toEqual([{ type: 'poison-changed', seatId: seat.id, delta: 2 }])
  })
})
