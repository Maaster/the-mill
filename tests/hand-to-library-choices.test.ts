import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B6B: "Draw three cards, then put two cards from your hand on top of your
// library in any order" (Brainstorm) and "... both on top of your library or
// both on the bottom of your library" (Dream Cache).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Brainstorm', 'Dream Cache'])
})

function table(spellName: string) {
  const blank = (id: string) => ({ id, name: id, type_line: 'Land', ownerSeatId: 1 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: id === 1 ? ['top1', 'top2', 'top3', 'low1', 'low2'].map(blank).reverse() : [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[0].handCards.push(blank('hand1'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const spell = { ...structuredClone(cards.get(spellName)), id: 'spell', ownerSeatId: 1 }
  seats[0].handCards.push(spell)
  const response: any = castSpell(seats, state, 1, 'spell', getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
  expect(response.ok, response.error).toBe(true)
  const resolved: any = resolveTopOfStack(seats, state)
  expect(resolved.ok, resolved.error).toBe(true)
  const answer = (value: Record<string, unknown>) => {
    const reply: any = resolvePendingKeywordChoice(seats, state, 1, value)
    expect(reply.ok, reply.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, answer, ids }
}

describe('putting cards from your hand on top of or under your library', () => {
  it('Brainstorm draws three, then puts the two cards you choose on top in the order you choose', () => {
    const game = table('Brainstorm')
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    expect(game.state.pendingKeywordChoice.decision.min).toBe(2)
    expect(game.ids(game.seats[0].handCards).sort()).toEqual(['hand1', 'top1', 'top2', 'top3'])
    game.answer({ cardIds: ['hand1', 'top1'] })
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('orderObjects')
    game.answer({ values: ['top1', 'hand1'] })
    expect(game.ids(game.seats[0].handCards).sort()).toEqual(['top2', 'top3'])
    // The first card of the order is on top: the library's last entry.
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['low2', 'low1', 'hand1', 'top1'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['spell'])
  })

  it('Dream Cache puts both cards on the bottom when you choose the bottom', () => {
    const game = table('Dream Cache')
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    game.answer({ value: 'bottom' })
    game.answer({ cardIds: ['top2', 'top3'] })
    game.answer({ values: ['top2', 'top3'] })
    expect(game.ids(game.seats[0].handCards).sort()).toEqual(['hand1', 'top1'])
    // The first card of the order ends on the very bottom: the library's first entry.
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['top2', 'top3', 'low2', 'low1'])
  })
})
