import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Prevent all combat damage that would be dealt this turn" (FG1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fog', 'Shock', 'Grizzly Bears', 'Hill Giant'])
})

describe('Fog', () => {
  it('prevents all combat damage this turn, to players and creatures, but not other damage', () => {
    const copy = (name: string, id: string, ownerSeatId: number) =>
      ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const attacker = copy('Hill Giant', 'attacker', 1)
    const unblocked = copy('Grizzly Bears', 'unblocked', 1)
    const blocker = copy('Grizzly Bears', 'blocker', 2)
    seats[0].battlefieldCards.push(attacker, unblocked)
    seats[1].battlefieldCards.push(blocker)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareBlockers',
      activeSeatId: 1, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [],
      attackers: [{ cardId: 'attacker', defenderSeatId: 2 }, { cardId: 'unblocked', defenderSeatId: 2 }],
      blockers: [{ cardId: 'blocker', attackerId: 'attacker' }] }
    const cast = (name: string, seatId: number, choices: object = {}) => {
      const card = copy(name, `spell-${name}`, seatId)
      seats[seatId - 1].handCards.push(card)
      state.prioritySeatId = seatId
      const result: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), choices,
        getBattlefieldTriggeredAbilities, {})
      expect(result.ok, result.error).toBe(true)
      while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    cast('Fog', 2)
    state.step = 'combatDamage'
    const dealt: any = resolveCombatDamage(seats, state)
    expect(dealt.ok, dealt.error).toBe(true)
    expect(seats[1].lifeTotal).toBe(20)
    expect(seats[1].battlefieldCards).toContain(blocker)
    expect(attacker.damageMarked ?? 0).toBe(0)
    // Noncombat damage is not prevented.
    state.step = 'postcombatMain'
    cast('Shock', 1, { targetSeatId: 2 })
    expect(seats[1].lifeTotal).toBe(18)
  })
})
