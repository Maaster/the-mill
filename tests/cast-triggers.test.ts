import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "When you cast this spell" (CT1): the spell triggers from the stack, and
// the trigger resolves before the spell.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Desolation Twin', 'World Breaker', 'Sowing Mycospawn', 'Sol Ring', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  // As the server does: the trigger definitions are read after the spell is on the stack.
  const cast = (name: string, id: string, choices: Record<string, unknown> = {}) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, choices)
    expect(result.ok, result.error).toBe(true)
  }
  const resolveOne = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, copy, cast, resolveOne }
}

describe('when you cast this spell', () => {
  it('creates the 10/10 before the spell resolves (Desolation Twin)', () => {
    const game = table()
    game.cast('Desolation Twin', 'twin')
    expect(game.state.stack.map((item: any) => item.kind)).toEqual(['spell', 'triggeredAbility'])
    game.resolveOne()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Eldrazi'])
    game.resolveOne()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name).sort()).toEqual(['Desolation Twin', 'Eldrazi'])
  })

  it('exiles the target as it is cast (World Breaker)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'ring', 2))
    game.cast('World Breaker', 'breaker')
    // The trigger asks for its target as it is put on the stack.
    if (game.state.pendingKeywordChoice) {
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'ring' }).ok).toBe(true)
    }
    game.resolveOne()
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['ring'])
  })

  it('its kicked cast trigger triggers only when the spell is kicked (Sowing Mycospawn)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Forest', 'their-land', 2))
    game.seats[0].mainDeck.push(game.copy('Forest', 'deck-land', 1))
    game.cast('Sowing Mycospawn', 'mycospawn')
    // Only the land search triggers.
    expect(game.state.stack.filter((item: any) => item.kind === 'triggeredAbility')).toHaveLength(1)
    expect(game.state.pendingKeywordChoice).toBeFalsy()

    // Kicked: the exile trigger triggers too.
    const kicked = table()
    kicked.seats[1].battlefieldCards.push(kicked.copy('Forest', 'their-land', 2))
    kicked.cast('Sowing Mycospawn', 'mycospawn', { costs: { optional: ['kicker'] } })
    if (kicked.state.pendingKeywordChoice) {
      expect(resolvePendingKeywordChoice(kicked.seats, kicked.state, 1, { value: 'their-land' }).ok).toBe(true)
    }
    expect(kicked.state.stack.filter((item: any) => item.kind === 'triggeredAbility')).toHaveLength(2)
  })
})
