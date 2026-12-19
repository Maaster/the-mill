import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ET6: a legendary sorcery may be cast only while you control a legendary
// creature or planeswalker (205.4d).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Jaya's Immolating Inferno", 'Isamaru, Hound of Konda', 'Grizzly Bears', 'Ajani Goldmane',
    'Hill Giant'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0, x: 0, y: 0,
      enteredTurnNumber: 0, ...extra }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const cast = () => {
    const spell = { ...structuredClone(cards.get("Jaya's Immolating Inferno")), id: 'inferno', ownerSeatId: 1, rotation: 0 }
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardIds: ['giant'] },
      getBattlefieldTriggeredAbilities, { xValue: 3 }) as any
  }
  return { seats, state, put, cast }
}

describe('a legendary sorcery', () => {
  it("can't be cast without a legendary creature or planeswalker, only a nonlegendary one (Jaya's Immolating Inferno)", () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Hill Giant', 'giant')
    // An opponent's legendary creature doesn't count.
    game.put(2, 'Isamaru, Hound of Konda', 'their-isamaru')
    expect(game.cast().ok).toBe(false)
  })

  it('can be cast while you control a legendary creature', () => {
    const game = table()
    game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
    game.put(2, 'Hill Giant', 'giant')
    const result = game.cast()
    expect(result.ok, result.error).toBe(true)
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    // 3 damage to the 3/3 Giant.
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('giant')
  })

  it('can be cast while you control a legendary planeswalker', () => {
    const game = table()
    game.put(1, 'Ajani Goldmane', 'ajani', { loyalty: 4, loyaltyCounters: 4 })
    game.put(2, 'Hill Giant', 'giant')
    const result = game.cast()
    expect(result.ok, result.error).toBe(true)
  })
})
