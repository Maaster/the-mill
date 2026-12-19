import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Cards from the target opponent's hand (H1): "Target opponent reveals their
// hand. You choose a nonland card from it and exile that card", "Target
// opponent puts a card from their hand on top of their library".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Castigate', 'Chittering Rats', 'Grizzly Bears', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[1].handCards.push(copy('Grizzly Bears', 'bear', 2), copy('Forest', 'forest', 2))
  seats[1].mainDeck.push(copy('Island', 'island', 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const answer = (seatId: number, cardIds: string[]) => {
    expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(seatId)
    const answered = resolvePendingKeywordChoice(seats, state, seatId, { cardIds })
    expect(answered.ok, answered.error).toBe(true)
  }
  const game = { seats, state, copy, answer, ids: (zone: any[]) => zone.map((card: any) => card.id) }
  return game
}

describe('cards from the target opponent\'s hand', () => {
  it('reveals their hand; you choose a nonland card and exile it (Castigate)', () => {
    const game = table()
    const castigate = game.copy('Castigate', 'castigate', 1)
    game.seats[0].handCards.push(castigate)
    const cast = castSpell(game.seats, game.state, 1, 'castigate', getCardSpellDefinition(castigate), { targetSeatId: 2 }, [], {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    // Only the nonland card can be chosen, so nothing is asked.
    expect(game.ids(game.seats[1].exileCards)).toEqual(['bear'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['forest'])
    expect(game.state.publicHandRevealEvents?.at(-1)).toMatchObject({ seatId: 2 })
  })

  it('the opponent puts a card of their choice on top of their library (Chittering Rats)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Chittering Rats', 'rats', 1))
    const event = { type: 'permanent-entered', cardId: 'rats', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    // Its controller chooses the target opponent as it is put on the stack.
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption' })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: '2' }).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    game.answer(2, ['forest'])
    expect(game.seats[1].mainDeck.at(-1)?.id).toBe('forest')
    expect(game.ids(game.seats[1].handCards)).toEqual(['bear'])
  })
})
