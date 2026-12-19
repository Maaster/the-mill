import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { applyReplacementEffects } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CX3: prevention from a source of your choice to a target: "The next time a
// source of your choice would deal damage to any target (target creature)
// this turn, prevent that damage" (Sanctum Guardian, Martyr's Cause, Circle of
// Despair, Charm Peddler), "Prevent the next 3 damage that would be dealt to
// any target this turn by a source of your choice. You gain 3 life." (Healing
// Grace), and Righteous Aura's "to you".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Sanctum Guardian', "Martyr's Cause", 'Circle of Despair', 'Charm Peddler',
    'Healing Grace', 'Righteous Aura', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [copy('Island', `hand-${id}`, id)], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
  const permanent = (name: string, id: string, seat: number) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  // Seat 2 casts Lightning Bolt; it stays on the stack as a source to choose.
  const bolt = (id: string, target: { targetSeatId?: number, targetCardId?: string }) => {
    const spell = copy('Lightning Bolt', id, 2)
    seats[1].handCards.push(spell)
    state.prioritySeatId = 2
    const response: any = castSpell(seats, state, 2, spell.id, getCardSpellDefinition(spell), target, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    state.prioritySeatId = 1
  }
  // Resolve the top object, choosing `source` as the source of damage.
  const resolve = (source?: string) => {
    let result: any = resolveTopOfStack(seats, state)
    while (state.pendingKeywordChoice) {
      const decision = state.pendingKeywordChoice.decision ?? state.pendingKeywordChoice
      result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { value: source ?? decision.options[0].value })
      expect(result.ok, result.error).toBe(true)
    }
    expect(result.ok, result.error).toBe(true)
  }
  const damage = (sourceCardId: string, target: { targetSeatId?: number, targetCardId?: string }, amount = 3) =>
    applyReplacementEffects(seats, state, { type: 'damage', sourceCardId, amount, ...target }).event.amount
  return { seats, state, copy, permanent, bolt, resolve, damage }
}

describe('preventing damage from a source of your choice to a target', () => {
  it('prevents the next damage the chosen source would deal to the target player only (Sanctum Guardian)', () => {
    const game = table()
    game.permanent('Sanctum Guardian', 'guardian', 1)
    game.bolt('bolt', { targetSeatId: 1 })
    const response: any = activateLandAbility(game.seats, game.state, 1, 'guardian', 0, undefined, undefined, 1)
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('guardian')
    game.resolve('bolt')
    // Damage to another player isn't prevented; the next damage to you is, once.
    expect(game.damage('bolt', { targetSeatId: 2 })).toBe(3)
    expect(game.damage('bolt', { targetSeatId: 1 })).toBe(0)
    expect(game.damage('bolt', { targetSeatId: 1 })).toBe(3)
  })

  it('protects the target creature from the chosen source only (Martyr\'s Cause, Circle of Despair)', () => {
    for (const name of ["Martyr's Cause", 'Circle of Despair']) {
      const game = table()
      game.permanent(name, 'shield', 1)
      game.permanent('Grizzly Bears', 'fodder', 1)
      game.permanent('Hill Giant', 'giant', 1)
      game.bolt('bolt', { targetCardId: 'giant' })
      const response: any = activateLandAbility(game.seats, game.state, 1, 'shield', 0, 'giant', undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, ['fodder'])
      expect(response.ok, `${name}: ${response.error}`).toBe(true)
      game.resolve('bolt')
      expect(game.damage('other', { targetCardId: 'giant' })).toBe(3)
      expect(game.damage('bolt', { targetCardId: 'giant' })).toBe(0)
    }
  })

  it('protects the target creature (Charm Peddler)', () => {
    const game = table()
    game.permanent('Charm Peddler', 'peddler', 1)
    game.permanent('Hill Giant', 'giant', 1)
    game.bolt('bolt', { targetCardId: 'giant' })
    const response: any = activateLandAbility(game.seats, game.state, 1, 'peddler', 0, 'giant', undefined, undefined, 'hand-1')
    expect(response.ok, response.error).toBe(true)
    game.resolve('bolt')
    expect(game.damage('bolt', { targetCardId: 'giant' })).toBe(0)
  })

  it('prevents the next 3 damage to the target, over several events, and gains 3 life (Healing Grace)', () => {
    const game = table()
    game.permanent('Hill Giant', 'giant', 1)
    game.bolt('bolt', { targetCardId: 'giant' })
    const grace = game.copy('Healing Grace', 'grace', 1)
    game.seats[0].handCards.push(grace)
    const response: any = castSpell(game.seats, game.state, 1, 'grace', getCardSpellDefinition(grace), { targetCardId: 'giant' },
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    game.resolve('bolt')
    expect(game.seats[0].lifeTotal).toBe(23)
    expect(game.damage('bolt', { targetCardId: 'giant' }, 2)).toBe(0)
    expect(game.damage('bolt', { targetCardId: 'giant' }, 2)).toBe(1)
  })

  it('prevents the next damage to you, paying 2 life (Righteous Aura)', () => {
    const game = table()
    game.permanent('Righteous Aura', 'aura', 1)
    game.bolt('bolt', { targetSeatId: 1 })
    const response: any = activateLandAbility(game.seats, game.state, 1, 'aura', 0)
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(18)
    game.resolve('bolt')
    expect(game.damage('bolt', { targetSeatId: 1 })).toBe(0)
  })
})
