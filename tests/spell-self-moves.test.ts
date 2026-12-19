import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// A spell moving its own card as it resolves (S2): "Shuffle Beacon of
// Destruction into its owner's library", "Exile Restock", "Return Hanabi
// Blast to its owner's hand, then discard a card at random".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Beacon of Destruction', 'Restock', 'Hanabi Blast', 'View from Above',
    'Grizzly Bears', 'Forest', 'Savannah Lions'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (zone: string, name: string, id: string, seatIndex = 0) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex][zone].push(card)
    return card
  }
  const cast = (id: string, choices: Record<string, unknown>) => {
    const card = seats[0].handCards.find((item: any) => item.id === id)
    const casted = castSpell(seats, state, 1, id, getCardSpellDefinition(card), choices, [], {})
    expect(casted.ok, casted.error).toBe(true)
    while (state.stack.length) {
      const resolved = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, put, cast, ids }
}

describe('spells moving themselves as they resolve', () => {
  it('shuffles itself into its owner\'s library (Beacon of Destruction)', () => {
    const game = table()
    game.put('mainDeck', 'Forest', 'library-1')
    game.put('handCards', 'Beacon of Destruction', 'beacon')
    game.cast('beacon', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(15)
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['beacon', 'library-1'])
    expect(game.seats[0].graveyardCards).toEqual([])
  })

  it('exiles itself after returning two cards (Restock)', () => {
    const game = table()
    game.put('graveyardCards', 'Grizzly Bears', 'bear')
    game.put('graveyardCards', 'Forest', 'forest')
    game.put('handCards', 'Restock', 'restock')
    game.cast('restock', { targetCardIds: ['bear', 'forest'] })
    expect(game.ids(game.seats[0].handCards)).toEqual(['bear', 'forest'])
    expect(game.ids(game.seats[0].exileCards)).toEqual(['restock'])
    expect(game.seats[0].graveyardCards).toEqual([])
  })

  it('returns to hand before the random discard, which may discard it (Hanabi Blast)', () => {
    const game = table()
    game.put('battlefieldCards', 'Grizzly Bears', 'bear', 1)
    game.put('handCards', 'Hanabi Blast', 'blast')
    game.cast('blast', { targetCardId: 'bear' })
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bear'])
    // Its hand held only Hanabi Blast when the discard happened.
    expect(game.seats[0].handCards).toEqual([])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['blast'])
  })

  it('returns to hand only if you control a white permanent (View from Above)', () => {
    const game = table()
    game.put('battlefieldCards', 'Grizzly Bears', 'bear')
    game.put('handCards', 'View from Above', 'view')
    game.cast('view', { targetCardId: 'bear' })
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['view'])
    game.seats[0].graveyardCards = []
    game.put('battlefieldCards', 'Savannah Lions', 'lions')
    game.put('handCards', 'View from Above', 'view-2')
    game.cast('view-2', { targetCardId: 'bear' })
    expect(game.ids(game.seats[0].handCards)).toEqual(['view-2'])
    expect(game.seats[0].graveyardCards).toEqual([])
  })
})
