import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { applyReplacementEffects, changeLifeTotalForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Token-count and life-gain replacement abilities of imported permanents (RE2).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Anointed Procession', 'Parallel Lives', 'Boon Reflection', 'Heron of Hope',
    'Raise the Alarm'])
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
    seats[seatIndex].battlefieldCards.push(copy(name, id, seatIndex + 1))
    refreshBattlefieldRuleEffects(seats, state)
  }
  // Seat `seatIndex + 1` casts Raise the Alarm (two 1/1 Soldiers); returns its token count.
  const raiseTheAlarm = (seatIndex: number) => {
    const card = copy('Raise the Alarm', `alarm-${seatIndex}`, seatIndex + 1)
    seats[seatIndex].handCards.push(card)
    seats[seatIndex].manaCounters.white = 1
    seats[seatIndex].manaCounters.colorless = 1
    state.activeSeatId = seatIndex + 1
    state.prioritySeatId = seatIndex + 1
    const cast = castSpell(seats, state, seatIndex + 1, card.id, getCardSpellDefinition(card), {}, [], {})
    expect(cast.ok, cast.error).toBe(true)
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    return seats[seatIndex].battlefieldCards.filter((permanent: any) => permanent.isToken === true).length
  }
  return { seats, state, put, raiseTheAlarm }
}

describe('token-count replacements', () => {
  it('doubles tokens created under your control, not an opponent\'s (Anointed Procession)', () => {
    const game = table()
    game.put(0, 'Anointed Procession', 'procession')
    expect(game.raiseTheAlarm(0)).toBe(4)
    expect(game.raiseTheAlarm(1)).toBe(2)
  })

  it('doubles twice with two doublers, in either order (Anointed Procession and Parallel Lives)', () => {
    const game = table()
    game.put(0, 'Anointed Procession', 'procession')
    game.put(0, 'Parallel Lives', 'lives')
    const asked = applyReplacementEffects(game.seats, game.state, { type: 'token-creation', targetSeatId: 1, amount: 2 },
      { allowDecision: true })
    expect(asked.pendingReplacementOrder).toBeUndefined()
    expect(game.raiseTheAlarm(0)).toBe(8)
  })
})

describe('life-gain replacements', () => {
  it('doubles your life gain, not an opponent\'s (Boon Reflection)', () => {
    const game = table()
    game.put(0, 'Boon Reflection', 'boon')
    expect(changeLifeTotalForRules(game.seats, game.state, 1, 3, [])).toBe(6)
    expect(changeLifeTotalForRules(game.seats, game.state, 2, 3, [])).toBe(3)
    expect(changeLifeTotalForRules(game.seats, game.state, 1, -2, [])).toBe(-2)
  })

  it('adds 1, and asks the order with a doubler (Heron of Hope and Boon Reflection, 616.1)', () => {
    const game = table()
    game.put(0, 'Heron of Hope', 'heron')
    expect(changeLifeTotalForRules(game.seats, game.state, 1, 3, [])).toBe(4)
    game.put(0, 'Boon Reflection', 'boon')
    const event = { type: 'life-gain', targetSeatId: 1, amount: 3 }
    const asked = applyReplacementEffects(game.seats, game.state, event, { allowDecision: true })
    expect(asked.pendingReplacementOrder?.chooserSeatId).toBe(1)
    const ids = asked.pendingReplacementOrder.options.map((option: any) => option.id)
    const heron = ids.find((id: string) => id.includes('heron'))
    const boon = ids.find((id: string) => id.includes('boon'))
    expect(applyReplacementEffects(game.seats, game.state, event, { replacementOrder: [heron, boon] }).event.amount).toBe(8)
    expect(applyReplacementEffects(game.seats, game.state, event, { replacementOrder: [boon, heron] }).event.amount).toBe(7)
  })
})
