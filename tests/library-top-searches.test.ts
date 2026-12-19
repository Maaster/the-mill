import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LB1: "you may search your library for a <kind> card, reveal it, then
// shuffle and put that card on top" as a triggered ability's step.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Boggart Harbinger', 'Old Thrush', 'Silver Deputy', 'Raging Goblin', 'Hill Giant',
    'Desert', 'Forest', 'Island', 'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // `name` enters the battlefield under seat 1; its enters trigger goes on the stack and starts resolving.
  const enter = (name: string, library: string[]) => {
    seats[0].mainDeck = library.map((cardName, index) => copy(cardName, `library-${index}`))
    const permanent = copy(name, 'entering')
    seats[0].battlefieldCards.push(permanent)
    const events = [{ type: 'permanent-entered', cardId: permanent.id, seatId: 1, ownerSeatId: 1, name: permanent.name,
      typeLine: permanent.type_line }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    expect(state.stack).toHaveLength(1)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    // "You may" (the trigger's optional decider), answered yes.
    if (state.pendingKeywordChoice?.decision?.type === 'yesNo') {
      const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' })
      expect(answered.ok, answered.error).toBe(true)
    }
  }
  const choose = (cardId: string | null) => {
    const result: any = resolveLandcycling(seats[0], cardId, Math.random, false, state, seats)
    expect(result.ok, result.error).toBe(true)
    return result
  }
  return { seats, state, enter, choose }
}

describe('searching for a card and putting it on top of your library (LB1)', () => {
  it('offers only Goblin cards, reveals the chosen one and puts it on top after shuffling (Boggart Harbinger)', () => {
    const game = table()
    game.enter('Boggart Harbinger', ['Raging Goblin', 'Hill Giant', 'Forest', 'Lightning Bolt'])
    const pending = game.seats[0].pendingLandcycling
    expect(pending).toMatchObject({ destination: 'libraryTop', reveal: true })
    expect(pending.candidateCardIds).toEqual(['library-0'])
    const result = game.choose('library-0')
    expect(result.events?.some((event: any) => event.type === 'card-revealed' && event.cardId === 'library-0')).toBe(true)
    // The card is on top (the last entry), the library keeps all four cards, and nothing went to the hand.
    expect(game.seats[0].mainDeck.at(-1).id).toBe('library-0')
    expect(game.seats[0].mainDeck).toHaveLength(4)
    expect(game.seats[0].handCards).toEqual([])
  })

  it('gains 2 life, then may search for a basic land card for the top of the library (Old Thrush)', () => {
    const game = table()
    game.enter('Old Thrush', ['Lightning Bolt', 'Forest', 'Desert', 'Hill Giant'])
    expect(game.seats[0].lifeTotal).toBe(22)
    // A Desert isn't basic.
    expect(game.seats[0].pendingLandcycling.candidateCardIds).toEqual(['library-1'])
    game.choose('library-1')
    expect(game.seats[0].mainDeck.at(-1).id).toBe('library-1')
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['entering'])
  })

  it('finds a basic land card or a Desert card, and may fail to find (Silver Deputy)', () => {
    const game = table()
    game.enter('Silver Deputy', ['Desert', 'Island', 'Hill Giant'])
    expect([...game.seats[0].pendingLandcycling.candidateCardIds].sort()).toEqual(['library-0', 'library-1'])
    game.choose('library-0')
    expect(game.seats[0].mainDeck.at(-1).id).toBe('library-0')

    const declined = table()
    declined.enter('Silver Deputy', ['Desert', 'Island', 'Hill Giant'])
    declined.choose(null)
    expect(declined.seats[0].pendingLandcycling).toBeFalsy()
    expect(declined.seats[0].mainDeck).toHaveLength(3)
  })
})
