import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Its controller" after the target left (R2): the permanent's or spell's
// controller is recorded before the main step destroys, exiles, returns or
// counters it, and the follow-up step uses that player.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hideous End', 'Countersquall', 'Fateful Absence', 'Unleash Shell', 'Vapor Snag',
    'Grizzly Bears', 'Opt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (seatId: number, name: string, id: string, targets: Record<string, unknown>) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result = castSpell(seats, state, seatId, id, getCardSpellDefinition(card), targets, [], {})
    expect(result.ok, result.error).toBe(true)
  }
  const resolve = () => expect(resolveTopOfStack(seats, state).ok).toBe(true)
  return { seats, state, copy, cast, resolve }
}

describe("the target's controller in a follow-up step", () => {
  it('destroys the creature, then its last controller loses 2 life (Hideous End)', () => {
    const game = table()
    game.seats[2].battlefieldCards.push(game.copy('Grizzly Bears', 'bear', 3))
    game.cast(1, 'Hideous End', 'end', { targetCardId: 'bear' })
    game.resolve()
    expect(game.seats[2].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20, 18])
  })

  it('uses the controller, not the owner, of a stolen creature it returns (Vapor Snag)', () => {
    const game = table()
    // Seat 2 controls a creature seat 3 owns.
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bear', 3))
    game.cast(1, 'Vapor Snag', 'snag', { targetCardId: 'bear' })
    game.resolve()
    expect(game.seats[2].handCards.map((card: any) => card.id)).toEqual(['bear'])
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 19, 20])
  })

  it("counters the spell; that spell's controller loses 2 life (Countersquall)", () => {
    const game = table()
    game.cast(2, 'Opt', 'opt', {})
    game.cast(1, 'Countersquall', 'squall', { stackObjectId: game.state.stack.at(-1).id })
    game.resolve()
    expect(game.state.stack).toHaveLength(0)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['opt'])
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 18, 20])
  })

  it("the destroyed creature's controller creates the Clue (Fateful Absence)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bear', 2))
    game.cast(1, 'Fateful Absence', 'absence', { targetCardId: 'bear' })
    game.resolve()
    expect(game.seats[1].battlefieldCards.map((card: any) => card.name)).toEqual(['Clue'])
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
  })

  it('deals damage to the controller of a permanent that is still there (Unleash Shell)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bear', 2))
    game.cast(1, 'Unleash Shell', 'shell', { targetCardId: 'bear' })
    game.resolve()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 18, 20])
  })
})
