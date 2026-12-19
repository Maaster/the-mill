import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "When this creature becomes monstrous" (M1): Monstrosity emits
// permanent-became-monstrous the first time only.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Wildfire Cerberus', 'Grizzly Bears'])
})

describe('becoming monstrous', () => {
  it('triggers once, dealing 2 damage to each opponent and their creatures (Wildfire Cerberus)', () => {
    const copy = (name: string, id: string, ownerSeatId: number) =>
      ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 9, green: 0, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const cerberus = copy('Wildfire Cerberus', 'cerberus', 1)
    seats[0].battlefieldCards.push(cerberus)
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bear', 2))
    const monstrosity = () => {
      const activated = activateLandAbility(seats, state, 1, 'cerberus', 0)
      expect(activated.ok, activated.error).toBe(true)
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = resolved.events ?? []
      return queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
    expect(monstrosity()).toBe(1)
    while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(18)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
    expect(seats[0].lifeTotal).toBe(20)
    expect(cerberus.plusOneCounters).toBe(1)
    // Already monstrous: nothing happens, and nothing triggers.
    expect(monstrosity()).toBe(0)
    expect(cerberus.plusOneCounters).toBe(1)
  })
})
