import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC4: "Target player searches their library for a basic land card, puts it
// onto the battlefield tapped, then shuffles" (Fertilid).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fertilid', 'Forest', 'Island', 'Grizzly Bears'])
})

describe('target player searches their library', () => {
  it('opens the search for the targeted player, among their own basic lands (Fertilid)', () => {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: [copy('Forest', `forest-${id}`, id), copy('Grizzly Bears', `bears-${id}`, id)],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const fertilid = { ...copy('Fertilid', 'fertilid', 1), plusOneCounters: 2 }
    seats[0].battlefieldCards.push(fertilid)
    const activation: any = activateLandAbility(seats, state, 1, 'fertilid', 0, undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    expect(fertilid.plusOneCounters).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].pendingLandcycling?.candidateCardIds).toEqual(['forest-2'])
    expect(seats[0].pendingLandcycling).toBeFalsy()
  })
})
