import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KE6: "At the beginning of each player's first main phase, that player adds
// {G}{G}" (mana added for the active/triggered player).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Eladamri's Vineyard", 'Shizuko, Caller of Autumn'])
})

function table(activeSeatId: number) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId, prioritySeatId: activeSeatId, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  }
  return { seats, state, copy, resolveAll }
}

describe('that player adds mana', () => {
  it("gives the active player {G}{G} on an opponent's turn too (Eladamri's Vineyard)", () => {
    const game = table(2)
    game.seats[0].battlefieldCards.push(game.copy("Eladamri's Vineyard", 'vineyard'))
    expect(queueTriggeredAbilities(game.seats, game.state, [{ type: 'first-main-phase-begins', seatId: 2 }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    game.resolveAll()
    expect(game.seats[1].manaCounters.green).toBe(2)
    expect(game.seats[0].manaCounters.green).toBe(0)
  })

  it("gives the upkeep's player {G}{G}{G} (Shizuko, Caller of Autumn)", () => {
    const game = table(2)
    game.state.step = 'upkeep'
    game.seats[0].battlefieldCards.push(game.copy('Shizuko, Caller of Autumn', 'shizuko'))
    expect(queueTriggeredAbilities(game.seats, game.state, [{ type: 'turn-upkeep-begins', seatId: 2 }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    game.resolveAll()
    expect(game.seats[1].manaCounters.green).toBe(3)
    expect(game.seats[0].manaCounters.green).toBe(0)
  })
})
