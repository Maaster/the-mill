import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Target creature that was dealt damage this turn" (DT1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fatal Blow', 'Shock', 'Hill Giant', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const giant = copy('Hill Giant', 'giant', 2)
  seats[1].battlefieldCards.push(giant)
  const cast = (name: string, id: string) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card), { targetCardId: 'giant' },
      getBattlefieldTriggeredAbilities, {})
    if (result.ok) {
      while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    } else {
      seats[0].handCards = seats[0].handCards.filter((item: any) => item.id !== id)
    }
    return result
  }
  return { seats, state, giant, copy, cast }
}

describe('targets that were dealt damage this turn', () => {
  it('cannot target an undamaged creature; can after Shock (Fatal Blow)', () => {
    const game = table()
    expect(game.cast('Fatal Blow', 'blow-1').ok).toBe(false)
    expect(game.cast('Shock', 'shock').ok).toBe(true)
    expect(game.seats[1].battlefieldCards).toContain(game.giant)
    expect(game.cast('Fatal Blow', 'blow-2').ok).toBe(true)
    expect(game.seats[1].battlefieldCards).not.toContain(game.giant)
  })

  it('counts combat damage, and only this turn', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bear', 1))
    Object.assign(game.state, { step: 'combatDamage', attackers: [{ cardId: 'bear', defenderSeatId: 2 }],
      blockers: [{ cardId: 'giant', attackerId: 'bear' }] })
    expect(resolveCombatDamage(game.seats, game.state).ok).toBe(true)
    expect(game.giant.damagedTurnNumber).toBe(2)
    Object.assign(game.state, { step: 'postcombatMain', attackers: [], blockers: [], prioritySeatId: 1 })
    game.state.turnNumber = 3
    expect(game.cast('Fatal Blow', 'blow-late').ok).toBe(false)
    game.state.turnNumber = 2
    expect(game.cast('Fatal Blow', 'blow').ok).toBe(true)
    expect(game.seats[1].battlefieldCards).not.toContain(game.giant)
  })

  it('forgets the damage when the permanent leaves the battlefield', () => {
    const game = table()
    expect(game.cast('Shock', 'shock').ok).toBe(true)
    expect(game.giant.damagedTurnNumber).toBe(2)
    expect(sacrificePermanentForRules(game.seats, game.state, 'giant')).toBeTruthy()
    expect(game.seats[1].graveyardCards).toContain(game.giant)
    expect(game.giant.damagedTurnNumber).toBeUndefined()
  })
})
