import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SC6: "This creature can't attack unless defending player controls an Island."
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Sea Monster', 'Island', 'Forest', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].battlefieldCards.push(copy('Sea Monster', 'monster', 1), copy('Grizzly Bears', 'bears', 1), copy('Island', 'my-island', 1))
  seats[1].battlefieldCards.push(copy('Forest', 'forest', 2))
  seats[2].battlefieldCards.push(copy('Island', 'island', 3))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  refreshBattlefieldRuleEffects(seats, state)
  return { seats, state }
}

describe("can't attack unless defending player controls an Island", () => {
  it('attacks only a player who controls an Island (Sea Monster)', () => {
    const game = table()
    const refused: any = declareAttacker(game.seats, game.state, 1, 'monster', 2)
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/cannot attack that player/)
    // Its controller's own Island doesn't count; other creatures attack freely.
    expect((declareAttacker(game.seats, game.state, 1, 'bears', 2) as any).ok).toBe(true)
    const allowed: any = declareAttacker(game.seats, game.state, 1, 'monster', 3)
    expect(allowed.ok, allowed.error).toBe(true)
  })
})
