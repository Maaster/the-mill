import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ET1: "Whenever <a permanent matching a filter> enters": the permanent as it
// is on the battlefield, seen from the trigger's controller.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Elemental Bond', 'Kor Celebrant', 'Ankh of Mishra', 'Serra Redeemer',
    'Grizzly Bears', 'Hill Giant', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 2 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // A permanent enters under a player's control, and its triggers resolve.
  const enter = (name: string, id: string, seatId = 1) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    const event = { type: 'permanent-entered', cardId: id, seatId }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    return card
  }
  return { seats, state, enter }
}

describe('filtered enter triggers', () => {
  it('draws only for a creature you control with power 3 or greater (Elemental Bond)', () => {
    const game = table()
    game.enter('Elemental Bond', 'bond')
    game.enter('Grizzly Bears', 'bears')
    expect(game.seats[0].handCards).toHaveLength(0)
    game.enter('Hill Giant', 'giant')
    expect(game.seats[0].handCards).toHaveLength(1)
    game.enter('Hill Giant', 'their-giant', 2)
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('triggers for itself and another creature you control, not an opponent\'s (Kor Celebrant)', () => {
    const game = table()
    game.enter('Kor Celebrant', 'celebrant')
    expect(game.seats[0].lifeTotal).toBe(21)
    game.enter('Grizzly Bears', 'bears')
    expect(game.seats[0].lifeTotal).toBe(22)
    game.enter('Grizzly Bears', 'their-bears', 2)
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it('deals damage to the controller of any land that enters (Ankh of Mishra)', () => {
    const game = table()
    game.enter('Ankh of Mishra', 'ankh')
    game.enter('Forest', 'their-forest', 2)
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 18])
    game.enter('Forest', 'my-forest', 1)
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([18, 18])
  })

  it('puts counters on that creature, only another one with power 2 or less (Serra Redeemer)', () => {
    const game = table()
    const redeemer = game.enter('Serra Redeemer', 'redeemer')
    expect(redeemer.plusOneCounters ?? 0).toBe(0)
    const bears = game.enter('Grizzly Bears', 'bears')
    expect(bears.plusOneCounters).toBe(2)
    const giant = game.enter('Hill Giant', 'giant')
    expect(giant.plusOneCounters ?? 0).toBe(0)
  })
})
