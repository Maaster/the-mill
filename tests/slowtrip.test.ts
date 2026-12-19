import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Slowtrip (S1): "Draw a card at the beginning of the next turn's upkeep".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blessed Wine', 'Forest'])
})

describe('slowtrip', () => {
  it('draws a card at the beginning of the next turn\'s upkeep, once (Blessed Wine)', () => {
    const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 0, black: 0, red: 0, green: 0, colorless: 9 } }))
    seats[0].mainDeck.push(copy('Forest', 'library-1'), copy('Forest', 'library-2'))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const wine = copy('Blessed Wine', 'wine')
    seats[0].handCards.push(wine)
    expect(castSpell(seats, state, 1, 'wine', getCardSpellDefinition(wine), {}, [], {}).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(21)
    expect(seats[0].handCards).toHaveLength(0)
    const upkeep = (seatId: number) => {
      const event = { type: 'turn-upkeep-begins', seatId }
      state.activeSeatId = seatId
      state.prioritySeatId = seatId
      queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
      while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    }
    // The next turn is the opponent's: its upkeep is the next turn's upkeep.
    upkeep(2)
    expect(seats[0].handCards).toHaveLength(1)
    upkeep(1)
    expect(seats[0].handCards).toHaveLength(1)
  })
})
