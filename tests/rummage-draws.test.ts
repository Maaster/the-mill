import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "You may discard a card. If you do, draw a card / two cards" (DC1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Keldon Raider', 'Bitter Reunion', 'Forest'])
})

function table(name: string) {
  const copy = (cardName: string, id: string) =>
    ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  for (let index = 0; index < 4; index += 1) seats[0].mainDeck.push(copy('Forest', `deck-${index}`))
  seats[0].handCards.push(copy('Forest', 'in-hand'))
  seats[0].battlefieldCards.push(copy(name, 'source'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const events = [{ type: 'permanent-entered', cardId: 'source', seatId: 1 }]
  queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  expect(resolveTopOfStack(seats, state).ok).toBe(true)
  const answer = (value: string) => {
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(1)
    const answered = resolvePendingKeywordChoice(seats, state, 1, { value })
    expect(answered.ok, answered.error).toBe(true)
  }
  return { seats, state, answer }
}

describe('rummage: discard a card to draw', () => {
  it('discards a card, then draws one (Keldon Raider)', () => {
    const game = table('Keldon Raider')
    game.answer('in-hand')
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['in-hand'])
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['deck-3'])
  })

  it('draws nothing when you decline to discard (Keldon Raider)', () => {
    const game = table('Keldon Raider')
    game.answer('decline')
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['in-hand'])
  })

  it('draws two cards after discarding (Bitter Reunion)', () => {
    const game = table('Bitter Reunion')
    game.answer('in-hand')
    expect(game.seats[0].handCards).toHaveLength(2)
  })
})
