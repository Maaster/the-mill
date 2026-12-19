import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// A "choose one" charm (CM1) whose mode digs through a target player's
// library (LB3): Dimir Charm, converted once both packages were merged.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dimir Charm', 'Island', 'Forest'])
})

describe("a charm mode that digs through target player's library", () => {
  it('puts one of the top three back and the rest into their graveyard (Dimir Charm)', () => {
    const copy = (name: string, id: string, ownerSeatId: number) =>
      ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    // Seat 2's library, top card last: top-0 is on top.
    seats[1].mainDeck = [3, 2, 1, 0].map((index) => copy(index % 2 ? 'Island' : 'Forest', `top-${index}`, 2))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const spell = copy('Dimir Charm', 'spell', 1)
    seats[0].handCards.push(spell)
    const cast: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, [],
      { modeIndexes: [2], modeTargets: { 2: { targetSeatId: 2 } } })
    expect(cast.ok, cast.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    // You choose the one card of their top three to put back.
    const decision = state.pendingKeywordChoice.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: 1, min: 1, max: 1 })
    expect(decision.options.map((option: any) => option.id).sort()).toEqual(['top-0', 'top-1', 'top-2'])
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { cardIds: ['top-1'] })
    expect(answered.ok, answered.error).toBe(true)
    expect(seats[1].mainDeck.map((card: any) => card.id)).toEqual(['top-3', 'top-1'])
    expect(seats[1].graveyardCards.map((card: any) => card.id).sort()).toEqual(['top-0', 'top-2'])
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['spell'])
  })
})
