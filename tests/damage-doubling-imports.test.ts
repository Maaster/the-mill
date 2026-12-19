import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC15: imported damage doublers ("it deals double that damage instead",
// 701.10f) promoted with the catalog keyword Double: Furnace of Rath doubles
// any source's damage; Fiendish Duo only damage to an opponent.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Furnace of Rath', 'Fiendish Duo', 'Lightning Bolt'])
})

function table(doubler: string) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy(doubler, 'doubler'))
  refreshBattlefieldRuleEffects(seats, state)
  const bolt = (id: string, targetSeatId: number) => {
    const spell = copy('Lightning Bolt', id)
    seats[0].handCards.push(spell)
    const cast: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), { targetSeatId }, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, bolt }
}

describe('imported damage doublers', () => {
  it('doubles damage from any source (Furnace of Rath)', () => {
    const game = table('Furnace of Rath')
    game.bolt('bolt-1', 2)
    game.bolt('bolt-2', 1)
    expect(game.seats[1].lifeTotal).toBe(14)
    expect(game.seats[0].lifeTotal).toBe(14)
  })

  it('doubles damage only to an opponent (Fiendish Duo)', () => {
    const game = table('Fiendish Duo')
    game.bolt('bolt-1', 2)
    game.bolt('bolt-2', 1)
    expect(game.seats[1].lifeTotal).toBe(14)
    expect(game.seats[0].lifeTotal).toBe(17)
  })
})
