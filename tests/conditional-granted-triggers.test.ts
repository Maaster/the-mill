import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "As long as <condition>, this has '<trigger>'" (GS1): the trigger triggers
// only while the condition holds.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cephalid Sage', 'Relic Vial', 'Grizzly Bears', 'Cleric of the Forward Order', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const queue = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  return { seats, state, copy, queue }
}

describe('conditionally granted triggers', () => {
  it('has its enters trigger only with threshold (Cephalid Sage)', () => {
    const without = table()
    without.seats[0].battlefieldCards.push(without.copy('Cephalid Sage', 'sage', 1))
    expect(without.queue([{ type: 'permanent-entered', cardId: 'sage', seatId: 1 }])).toBe(0)

    const withThreshold = table()
    for (let index = 0; index < 7; index += 1) withThreshold.seats[0].graveyardCards.push(withThreshold.copy('Forest', `yard-${index}`, 1))
    withThreshold.seats[0].battlefieldCards.push(withThreshold.copy('Cephalid Sage', 'sage', 1))
    expect(withThreshold.queue([{ type: 'permanent-entered', cardId: 'sage', seatId: 1 }])).toBe(1)
  })

  it('drains on a creature dying only while you control a Cleric (Relic Vial)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Relic Vial', 'vial', 1))
    const death = [{ type: 'creature-died', cardId: 'bear', seatId: 1, typeLine: 'Creature — Bear' }]
    expect(game.queue(death)).toBe(0)
    game.seats[0].battlefieldCards.push(game.copy('Cleric of the Forward Order', 'cleric', 1))
    expect(game.queue(death)).toBe(1)
  })
})
