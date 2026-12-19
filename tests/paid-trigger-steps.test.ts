import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "You may pay {1}. If you do, ..." on a triggered ability (PC1): one
// pay-or-decline decision, and the effect only when paid.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Apothecary Initiate', 'Savannah Lions'])
})

describe('paid trigger steps', () => {
  it('gains 1 life only when its controller pays {1} (Apothecary Initiate)', () => {
    const initiate = { ...structuredClone(cards.get('Apothecary Initiate')), id: 'initiate', ownerSeatId: 1, rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }))
    seats[0].battlefieldCards.push(initiate)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [] }
    const lions = cards.get('Savannah Lions')
    const cast = () => {
      const events = [{ type: 'spell-cast', seatId: 2, cardId: 'lions', cardName: lions.name, typeLine: lions.type_line,
        spellType: lions.type_line, spellColors: ['W'], cardSnapshot: { ...lions, id: 'lions' } }]
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
      expect(state.stack).toHaveLength(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      // One decision: pay or decline, no separate "may" question first.
      expect(state.pendingKeywordChoice?.decision?.type).toBe('payCost')
      expect(state.pendingKeywordChoice.chooserSeatId).toBe(1)
    }
    cast()
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(21)
    expect(seats[0].manaCounters.colorless).toBe(0)
    seats[0].manaCounters.colorless = 1
    cast()
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'decline' }).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(21)
    expect(seats[0].manaCounters.colorless).toBe(1)
  })
})
