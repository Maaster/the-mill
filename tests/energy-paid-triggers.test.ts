import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EN3: "you may pay {E}{E}. If you do, ..." and "... unless you pay {E}{E}" in
// imported triggers: offered only with enough energy, paid by your choice.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Thriving Grubs', 'Lathnu Hellion', 'Glint-Sleeve Siphoner', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].battlefieldCards.push(card)
    return card
  }
  const trigger = (event: object) => {
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities)
    expect(state.stack).toHaveLength(1)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const answer = (value: string) => {
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value })
    expect(answered.ok, answered.error).toBe(true)
  }
  return { seats, state, put, trigger, answer }
}

const attack = (cardId: string) => ({ type: 'creature-attacks', cardId, seatId: 1, attackIndex: 0, attackCount: 1,
  defenderSeatId: 2, targetSeatId: 2 })

describe('paying energy in a trigger', () => {
  it('pays two energy to put a +1/+1 counter on it when it attacks (Thriving Grubs)', () => {
    const game = table()
    const grubs = game.put('Thriving Grubs', 'grubs')
    game.seats[0].energyCounters = 3
    game.trigger(attack('grubs'))
    game.answer('yes')
    expect(game.seats[0].energyCounters).toBe(1)
    expect(grubs.plusOneCounters).toBe(1)
  })

  it('keeps the energy when you decline, and offers nothing without enough (Thriving Grubs)', () => {
    const game = table()
    const grubs = game.put('Thriving Grubs', 'grubs')
    game.seats[0].energyCounters = 2
    game.trigger(attack('grubs'))
    game.answer('no')
    expect(game.seats[0].energyCounters).toBe(2)
    expect(grubs.plusOneCounters ?? 0).toBe(0)
    game.seats[0].energyCounters = 1
    game.trigger(attack('grubs'))
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.seats[0].energyCounters).toBe(1)
    expect(grubs.plusOneCounters ?? 0).toBe(0)
  })

  it('draws and loses 1 life only when you pay (Glint-Sleeve Siphoner)', () => {
    const game = table()
    game.put('Glint-Sleeve Siphoner', 'siphoner')
    game.seats[0].energyCounters = 2
    game.state.step = 'upkeep'
    game.trigger({ type: 'upkeep-begins', cardId: 'siphoner', seatId: 1 })
    game.answer('yes')
    expect(game.seats[0]).toMatchObject({ energyCounters: 0, lifeTotal: 19 })
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('sacrifices it at your end step unless you pay two energy (Lathnu Hellion)', () => {
    const game = table()
    game.put('Lathnu Hellion', 'hellion')
    game.state.step = 'end'
    game.seats[0].energyCounters = 2
    game.trigger({ type: 'turn-end-step-begins', seatId: 1 })
    game.answer('yes')
    expect(game.seats[0].energyCounters).toBe(0)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['hellion'])
    // No energy left: it is sacrificed without a choice.
    game.trigger({ type: 'turn-end-step-begins', seatId: 1 })
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['hellion'])
  })
})
