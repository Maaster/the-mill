import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AZ1: statics that explicitly target the battlefield zone (what a
// permanent's static affects anyway): "Other Goblins you control get +1/+1",
// "this creature gets +1/+0 for each oil counter on it".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Goblin Trashmaster', 'Exuberant Fuseling', 'Goblin Piker'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const stats = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    const derived: any = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [derived.power, derived.toughness]
  }
  return { seats, state, copy, stats }
}

describe('statics on the battlefield', () => {
  it('gives other Goblins you control +1/+1 (Goblin Trashmaster)', () => {
    const game = table()
    const trashmaster = game.copy('Goblin Trashmaster', 'trashmaster', 1)
    const mine = game.copy('Goblin Piker', 'mine', 1)
    const theirs = game.copy('Goblin Piker', 'theirs', 2)
    game.seats[0].battlefieldCards.push(trashmaster, mine)
    game.seats[1].battlefieldCards.push(theirs)
    expect(game.stats(mine)).toEqual([3, 2])
    expect(game.stats(theirs)).toEqual([2, 1])
    expect(game.stats(trashmaster)).toEqual([3, 3])
  })

  it('gets +1/+0 for each oil counter on it (Exuberant Fuseling)', () => {
    const game = table()
    const fuseling = { ...game.copy('Exuberant Fuseling', 'fuseling', 1), counters: { oil: 3 } }
    game.seats[0].battlefieldCards.push(fuseling)
    expect(game.stats(fuseling)).toEqual([3, 1])
  })
})
