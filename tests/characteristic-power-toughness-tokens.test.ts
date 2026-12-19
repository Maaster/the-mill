import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ED7: tokens with a characteristic-defining power and toughness (604.3,
// 613.4a, layer 7a), which follow the game as it changes. Vernal Sovereign's
// Elemental (creatures you control), and the same ability tracking a life total.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Vernal Sovereign', 'Grizzly Bears'])
})

describe('characteristic-defining power and toughness on tokens (ED7)', () => {
  it("sizes Vernal Sovereign's Elemental by the creatures you control, as that number changes", () => {
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[0].battlefieldCards.push({ ...structuredClone(cards.get('Vernal Sovereign')), id: 'sovereign', ownerSeatId: 1, rotation: 0 })
    const events = [{ type: 'permanent-entered', cardId: 'sovereign', seatId: 1 }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const elemental = seats[0].battlefieldCards.find((card: any) => card.isToken && card.name === 'Elemental')
    const size = () => deriveCardCharacteristics(elemental, state.continuousEffects, seats, state)
    // Vernal Sovereign and the Elemental.
    expect(size()).toMatchObject({ power: 2, toughness: 2 })
    seats[0].battlefieldCards.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'bears', ownerSeatId: 1, rotation: 0 })
    expect(size()).toMatchObject({ power: 3, toughness: 3 })
    // An opponent's creature doesn't count.
    seats[1].battlefieldCards.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'their-bears', ownerSeatId: 2, rotation: 0 })
    expect(size()).toMatchObject({ power: 3, toughness: 3 })
    // +1/+1 counters apply after the defining ability (layer 7c over 7a).
    elemental.plusOneCounters = 2
    expect(size()).toMatchObject({ power: 5, toughness: 5 })
  })
})
