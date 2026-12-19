import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "This creature enters with X +1/+1 counters on it" on an imported permanent
// with {X} in its cost (EX1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Endless One', 'Pterafractyl'])
})

function cast(name: string, xValue: number, mana: Record<string, number>) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const card = { ...structuredClone(cards.get(name)), id: 'cast', ownerSeatId: 1, rotation: 0, damageMarked: 0 }
  seats[0].handCards.push(card)
  const result: any = castSpell(seats, state, 1, 'cast', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities,
    { xValue })
  expect(result.ok, result.error).toBe(true)
  while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  return { seats, permanent: seats[0].battlefieldCards.find((entry: any) => entry.id === 'cast') }
}

describe('enters with X +1/+1 counters', () => {
  it('pays {X} and enters with that many counters (Endless One)', () => {
    const { seats, permanent } = cast('Endless One', 3, { colorless: 3 })
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(getCounterAmount(permanent, '+1/+1')).toBe(3)
  })

  it('pays {X}{G}{U} and enters with X counters, then its enter trigger (Pterafractyl)', () => {
    const { seats, permanent } = cast('Pterafractyl', 2, { colorless: 2, green: 1, blue: 1 })
    expect(seats[0].manaCounters.colorless + seats[0].manaCounters.green + seats[0].manaCounters.blue).toBe(0)
    expect(getCounterAmount(permanent, '+1/+1')).toBe(2)
    expect(seats[0].lifeTotal).toBe(22)
  })
})
