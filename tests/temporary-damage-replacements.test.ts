import { beforeAll, describe, expect, it } from 'vitest'
import { getCardActivatedAbilityDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { applyReplacementEffects, expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Spells and abilities that replace or prevent damage until end of turn (RE3):
// Temporary damage-replacement effects via addDamageReplacement.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Forfend', 'Endure', 'Harmless Assault', 'Goblin Goliath', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  const cast = (name: string) => {
    const card = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(card)
    const result = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, [], {})
    expect(result.ok, result.error).toBe(true)
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const damage = (sourceCardId: string, target: { targetCardId?: string; targetSeatId?: number }, amount: number, extra = {}) =>
    applyReplacementEffects(seats, state, { type: 'damage', sourceCardId, amount, ...target, ...extra }).event.amount
  return { seats, state, put, cast, damage }
}

describe('damage replacements until end of turn', () => {
  it('prevents damage to creatures this turn, not to players, and ends at cleanup (Forfend)', () => {
    const game = table()
    game.put(0, 'Grizzly Bears', 'bear')
    game.put(1, 'Hill Giant', 'giant')
    game.cast('Forfend')
    expect(game.damage('giant', { targetCardId: 'bear' }, 3)).toBe(0)
    expect(game.damage('bear', { targetCardId: 'giant' }, 2)).toBe(0)
    expect(game.damage('giant', { targetSeatId: 1 }, 3)).toBe(3)
    expireEndOfTurnEffects(game.state, game.seats)
    expect(game.damage('giant', { targetCardId: 'bear' }, 3)).toBe(3)
  })

  it('prevents damage to you and your permanents only (Endure)', () => {
    const game = table()
    game.put(0, 'Grizzly Bears', 'bear')
    game.put(1, 'Hill Giant', 'giant')
    game.cast('Endure')
    expect(game.damage('giant', { targetSeatId: 1 }, 3)).toBe(0)
    expect(game.damage('giant', { targetCardId: 'bear' }, 3)).toBe(0)
    expect(game.damage('bear', { targetCardId: 'giant' }, 2)).toBe(2)
    expect(game.damage('bear', { targetSeatId: 2 }, 2)).toBe(2)
  })

  it('prevents combat damage by attacking creatures only (Harmless Assault)', () => {
    const game = table()
    const giant = game.put(1, 'Hill Giant', 'giant')
    game.put(0, 'Grizzly Bears', 'bear')
    game.state.attackers = [{ cardId: 'giant', seatId: 2, defenderSeatId: 1 }]
    giant.isAttacking = true
    game.cast('Harmless Assault')
    expect(game.damage('giant', { targetSeatId: 1 }, 3, { combatDamage: true })).toBe(0)
    expect(game.damage('giant', { targetSeatId: 1 }, 3)).toBe(3)
    expect(game.damage('bear', { targetCardId: 'giant' }, 2, { combatDamage: true })).toBe(2)
  })

  it('doubles damage your sources deal to opponents this turn (Goblin Goliath)', () => {
    const game = table()
    game.put(0, 'Goblin Goliath', 'goliath')
    game.put(0, 'Grizzly Bears', 'bear')
    game.put(1, 'Hill Giant', 'giant')
    const index = (getCardActivatedAbilityDefinition(game.seats[0].battlefieldCards[0])?.activatedAbilities ?? [])
      .findIndex((ability: any) => ability.tapCost === true)
    const activated = activateLandAbility(game.seats, game.state, 1, 'goliath', index)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.damage('bear', { targetSeatId: 2 }, 2)).toBe(4)
    expect(game.damage('bear', { targetCardId: 'giant' }, 2)).toBe(2)
    expect(game.damage('giant', { targetSeatId: 1 }, 3)).toBe(3)
  })
})
