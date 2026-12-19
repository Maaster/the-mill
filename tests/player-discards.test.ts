import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Each player / each opponent discards N cards (at random)" in a follow-up
// step (R1): every such player discards, choosing their own cards unless the
// discard is random.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Bad Deal', 'Burning Inquiry', 'Grizzly Bears', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (const seat of seats) {
    seat.handCards.push(copy('Grizzly Bears', `bear-${seat.id}`, seat.id), copy('Forest', `forest-${seat.id}`, seat.id),
      copy('Island', `island-${seat.id}`, seat.id))
    for (let index = 0; index < 5; index += 1) seat.mainDeck.push(copy('Island', `deck-${seat.id}-${index}`, seat.id))
  }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (name: string, id: string) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    const result = castSpell(seats, state, 1, id, getCardSpellDefinition(card), {}, [], {})
    expect(result.ok, result.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, cast, ids }
}

describe('each player or opponent discards', () => {
  it('you draw two, each opponent discards two of their choice, each player loses 2 life (Bad Deal)', () => {
    const game = table()
    game.cast('Bad Deal', 'deal')
    expect(game.seats[0].handCards).toHaveLength(5)
    // Each opponent discards one card at a time, in turn order.
    for (const seatId of [2, 3]) {
      for (const cardId of [`bear-${seatId}`, `island-${seatId}`]) {
        expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(seatId)
        const answered = resolvePendingKeywordChoice(game.seats, game.state, seatId, { value: cardId })
        expect(answered.ok, answered.error).toBe(true)
      }
    }
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    for (const seatId of [2, 3]) {
      expect(game.ids(game.seats[seatId - 1].handCards)).toEqual([`forest-${seatId}`])
      expect(game.ids(game.seats[seatId - 1].graveyardCards).sort()).toEqual([`bear-${seatId}`, `island-${seatId}`])
    }
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([18, 18, 18])
  })

  it('each player draws three, then discards three at random without a choice (Burning Inquiry)', () => {
    const game = table()
    game.cast('Burning Inquiry', 'inquiry')
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    // Every player had 3 cards (the caster's after casting), drew 3 and discarded 3.
    expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([3, 3, 3])
    expect(game.seats[1].graveyardCards).toHaveLength(3)
    expect(game.seats[2].graveyardCards).toHaveLength(3)
    expect(game.seats[0].graveyardCards.filter((card: any) => card.id !== 'inquiry')).toHaveLength(3)
  })
})
