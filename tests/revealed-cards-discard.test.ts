import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DX2: "target player reveals N cards from their hand and you choose one of
// them. That player discards that card" (Blackmail; Mire's Toll with a count).
// The target player chooses which cards to reveal.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blackmail', "Mire's Toll", 'Swamp', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[1].handCards.push(...['a', 'b', 'c', 'd'].map((letter) => copy('Island', `hand-${letter}`, 2)))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string) => {
    const spell = copy(name, `${name}-card`, 1)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, {}) as any
  }
  const pending = () => state.pendingKeywordChoice
  const answer = (seatId: number, cardIds: string[]) => {
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, { cardIds })
    expect(response.ok, response.error).toBe(true)
  }
  const options = () => (pending()?.decision?.options ?? []).map((option: any) => option.id ?? option.value).sort()
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, cast, pending, answer, options, resolve, ids }
}

describe('a discard chosen from revealed cards (DX2)', () => {
  it('has the target player reveal three cards, and discards the one you choose (Blackmail)', () => {
    const game = table()
    const cast = game.cast('Blackmail')
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    // The target player chooses which three cards to reveal.
    expect(game.pending()?.decision?.chooserSeatId ?? game.pending()?.chooserSeatId).toBe(2)
    game.answer(2, ['hand-a', 'hand-b', 'hand-c'])
    // You choose one of the revealed cards only.
    expect(game.options()).toEqual(['hand-a', 'hand-b', 'hand-c'])
    game.answer(1, ['hand-b'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['hand-b'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['hand-a', 'hand-c', 'hand-d'])
  })

  it('reveals as many cards as you control Swamps (Mire\'s Toll)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Swamp', 'swamp-1', 1), game.copy('Swamp', 'swamp-2', 1))
    expect(game.cast("Mire's Toll").ok).toBe(true)
    game.resolve()
    expect(game.pending()?.decision?.min ?? game.pending()?.min).toBe(2)
    game.answer(2, ['hand-c', 'hand-d'])
    expect(game.options()).toEqual(['hand-c', 'hand-d'])
    game.answer(1, ['hand-d'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['hand-d'])
  })

  it('reveals nothing and discards nothing without Swamps (Mire\'s Toll)', () => {
    const game = table()
    expect(game.cast("Mire's Toll").ok).toBe(true)
    game.resolve()
    expect(game.pending()).toBeFalsy()
    expect(game.seats[1].handCards).toHaveLength(4)
  })
})
