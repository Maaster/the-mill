import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CT2: "Change the target of target spell with a single target. You lose life
// equal to that spell's mana value." (Imp's Mischief): the spell's mana value
// on the stack, X included (202.3e).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Imp's Mischief", 'Lightning Bolt', 'Blaze', 'Disdainful Stroke'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (seatId: number, name: string, id: string, targets: Record<string, unknown>, choices: Record<string, unknown> = {}) => {
    const spell = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    const response: any = castSpell(seats, state, seatId, id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
    return state.stack.at(-1)
  }
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(state.pendingKeywordChoice).toBeFalsy()
    }
  }
  return { seats, state, cast, resolveAll }
}

describe("losing life equal to the target spell's mana value (CT2)", () => {
  it('redirects a Lightning Bolt to its caster and loses 1 life (Imp\'s Mischief)', () => {
    const game = table()
    const bolt = game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
    game.cast(1, "Imp's Mischief", 'mischief', { stackObjectId: bolt.id })
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(19)
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('counts X on the stack: a Blaze with X = 3 has mana value 4', () => {
    const game = table()
    const blaze = game.cast(2, 'Blaze', 'blaze', { targetSeatId: 1 }, { xValue: 3 })
    game.cast(1, "Imp's Mischief", 'mischief', { stackObjectId: blaze.id })
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(16)
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('reads X on the stack for a spell target\'s mana value too (Disdainful Stroke on Blaze)', () => {
    const small = table()
    const blaze = small.cast(2, 'Blaze', 'blaze', { targetSeatId: 1 }, { xValue: 2 })
    // Mana value 3: not a legal target.
    const spell = { ...structuredClone(cards.get('Disdainful Stroke')), id: 'stroke', ownerSeatId: 1 }
    small.seats[0].handCards.push(spell)
    small.state.prioritySeatId = 1
    expect((castSpell(small.seats, small.state, 1, 'stroke', getCardSpellDefinition(spell), { stackObjectId: blaze.id },
      getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
    const big = table()
    const bigBlaze = big.cast(2, 'Blaze', 'blaze', { targetSeatId: 1 }, { xValue: 3 })
    big.cast(1, 'Disdainful Stroke', 'stroke', { stackObjectId: bigBlaze.id })
    big.resolveAll()
    expect(big.seats[0].lifeTotal).toBe(20)
  })
})
