import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// BR1: a Branch — one of two programs, by a comparison read on resolution.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Kirtar's Wrath", 'Grizzly Bears', 'Island'])
})

function castWrath(graveyardSize: number) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id)],
    graveyardCards: id === 1 ? Array.from({ length: graveyardSize }, (_, index) => copy('Island', `yard-${index}`)) : [],
    exileCards: [], mainDeck: [], manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const wrath = copy("Kirtar's Wrath", 'wrath')
  seats[0].handCards.push(wrath)
  const response: any = castSpell(seats, state, 1, wrath.id, getCardSpellDefinition(wrath), {}, getBattlefieldTriggeredAbilities, {})
  expect(response.ok, response.error).toBe(true)
  const resolved: any = resolveTopOfStack(seats, state)
  expect(resolved.ok, resolved.error).toBe(true)
  return seats
}

describe('Branch (BR1)', () => {
  it("Kirtar's Wrath: destroys all creatures; with threshold, also creates two 1/1 Spirits", () => {
    const without = castWrath(6)
    expect(without.flatMap((seat) => seat.battlefieldCards)).toEqual([])
    const withThreshold = castWrath(7)
    const tokens = withThreshold[0].battlefieldCards
    expect(tokens).toHaveLength(2)
    expect(tokens.every((token: any) => token.name === 'Spirit' && /Flying/.test(JSON.stringify(token)))).toBe(true)
    expect(withThreshold[1].battlefieldCards).toEqual([])
    expect(withThreshold[1].graveyardCards.map((card: any) => card.id)).toEqual(['bears-2'])
  })
})
