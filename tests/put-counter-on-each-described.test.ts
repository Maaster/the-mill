import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KE5: "Put a +1/+1 counter on each other creature you control" via native
// group counter placement.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Mikaeus, the Lunarch', 'Grizzly Bears'])
})

describe('a +1/+1 counter on each creature of a kind', () => {
  it("puts a counter on each other creature you control for Mikaeus's counter (Mikaeus, the Lunarch)", () => {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[0].battlefieldCards.push({ ...copy('Mikaeus, the Lunarch', 'mikaeus'), plusOneCounters: 2 },
      copy('Grizzly Bears', 'bears-1'), copy('Grizzly Bears', 'bears-2'))
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'their-bears', 2))
    const activated: any = activateLandAbility(seats, state, 1, 'mikaeus', 1)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const counters = (seat: number, id: string) => seats[seat - 1].battlefieldCards.find((card: any) => card.id === id).plusOneCounters ?? 0
    expect(counters(1, 'mikaeus')).toBe(1)
    expect(counters(1, 'bears-1')).toBe(1)
    expect(counters(1, 'bears-2')).toBe(1)
    expect(counters(2, 'their-bears')).toBe(0)
  })
})
