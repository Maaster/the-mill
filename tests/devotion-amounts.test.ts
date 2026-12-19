import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Equal to your devotion to <color>" as an imported amount (QN4).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Sanguimancy', 'Erebos, God of the Dead', 'Grizzly Bears', 'Forest'])
})

describe('devotion amounts', () => {
  it('draws and loses life equal to your devotion to black (Sanguimancy)', () => {
    const copy = (name: string, id: string, ownerSeatId: number) =>
      ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    for (let index = 0; index < 6; index += 1) seats[0].mainDeck.push(copy('Forest', `deck-${index}`, 1))
    // Erebos ({3}{B}) and a green creature: devotion to black is 1.
    seats[0].battlefieldCards.push(copy('Erebos, God of the Dead', 'erebos', 1), copy('Grizzly Bears', 'bear', 1))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const card = copy('Sanguimancy', 'sanguimancy', 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, 'sanguimancy', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].lifeTotal).toBe(19)
  })
})
