import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SC7: "<creatures> can't attack you [or planeswalkers you control]": the
// static's controller and, with the second form, that player's planeswalkers.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Vow of Duty', 'Blazing Archon', 'Grizzly Bears', 'Ajani Goldmane'])
})

// Seat 2 attacks with Grizzly Bears; seats 1 and 3 each control Ajani Goldmane.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
  seats[0].battlefieldCards.push({ ...copy('Ajani Goldmane', 'ajani-1', 1), loyaltyCounters: 4 })
  seats[2].battlefieldCards.push({ ...copy('Ajani Goldmane', 'ajani-3', 3), loyaltyCounters: 4 })
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const attack = (defenderSeatId: number, defenderCardId?: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    const result: any = declareAttacker(seats, state, 2, 'bears', defenderSeatId, undefined, undefined, defenderCardId)
    // Undo the declaration (it taps the attacker) for the next check.
    state.attackers = []
    seats[1].battlefieldCards[0].rotation = 0
    return result.ok
  }
  return { seats, copy, attack }
}

describe("creatures that can't attack you", () => {
  it("keeps the enchanted creature from attacking the Aura's controller or their planeswalkers (Vow of Duty)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push({ ...game.copy('Vow of Duty', 'vow', 1), attachedToCardId: 'bears' })
    expect(game.attack(1)).toBe(false)
    expect(game.attack(1, 'ajani-1')).toBe(false)
    expect(game.attack(3)).toBe(true)
    expect(game.attack(3, 'ajani-3')).toBe(true)
  })

  it('keeps every creature from attacking you, but not your planeswalkers (Blazing Archon)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Blazing Archon', 'archon', 1))
    expect(game.attack(1)).toBe(false)
    expect(game.attack(1, 'ajani-1')).toBe(true)
    expect(game.attack(3)).toBe(true)
  })
})
