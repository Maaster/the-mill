import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// CF1: "Flip a coin. If you win the flip, ..." on a real catalog card. The
// coin (node:crypto randomInt) is fixed per test.
import { defaultRandomInt, setRandomIntForTests } from '../server/engine/random.mjs'
const coin = { next: 1 }
setRandomIntForTests((...args: any[]) => (args.length === 1 && args[0] === 2 ? coin.next : (defaultRandomInt as any)(...args)))

const { getBattlefieldTriggeredAbilities, getCardSpellDefinition } = await import('../server/card-rules.mjs')
const { castSpell } = await import('../server/rules-casting.mjs')
const { createRulesRuntimeState } = await import('../server/rules-engine.mjs')
const { resolveTopOfStack } = await import('../server/rules-resolution.mjs')
const { loadCommanderCardMap } = await import('./support/game-fixtures')
await import('../server/engine/index.mjs')

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Molten Birth'])
})
beforeEach(() => { coin.next = 1 })

function castMoltenBirth() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const spell = { ...structuredClone(cards.get('Molten Birth')), id: 'birth', ownerSeatId: 1 }
  seats[0].handCards.push(spell)
  const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {})
  expect(response.ok, response.error).toBe(true)
  const resolved: any = resolveTopOfStack(seats, state)
  expect(resolved.ok, resolved.error).toBe(true)
  return seats[0]
}

describe('FlipCoin (CF1)', () => {
  it('Molten Birth: two Elementals, and the spell returns to its owner\'s hand only when the flip is won', () => {
    coin.next = 1
    const won = castMoltenBirth()
    expect(won.battlefieldCards.map((card: any) => card.name)).toEqual(['Elemental', 'Elemental'])
    expect(won.handCards.map((card: any) => card.id)).toEqual(['birth'])
    coin.next = 0
    const lost = castMoltenBirth()
    expect(lost.battlefieldCards).toHaveLength(2)
    expect(lost.handCards).toEqual([])
    expect(lost.graveyardCards.map((card: any) => card.id)).toEqual(['birth'])
  })
})
