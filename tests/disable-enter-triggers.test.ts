import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TF4: "Creatures (artifacts and creatures) entering don't cause abilities to
// trigger" and Elesh Norn's "permanents entering don't cause abilities of
// permanents your opponents control to trigger" (603.2g).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hushwing Gryff', 'Doorkeeper Thrull', 'Elesh Norn, Mother of Machines', 'Soul Warden',
    'Elvish Visionary', 'Ornithopter', 'Forest', 'Mind Stone'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // A permanent enters under a seat's control; its triggers go on the stack and resolve.
  const enter = (name: string, id: string, seatId: number) => {
    const card = copy(name, id, seatId)
    card.enteredTurnNumber = state.turnNumber
    seats[seatId - 1].battlefieldCards.push(card)
    const events = [{ type: 'permanent-entered', cardId: id, seatId }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    const triggered = state.stack.length
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return triggered
  }
  for (const seat of seats) seat.mainDeck.push(copy('Forest', `deck-${seat.id}-1`, seat.id), copy('Forest', `deck-${seat.id}-2`, seat.id))
  return { seats, state, copy, enter }
}

describe('entering does not cause abilities to trigger', () => {
  it('stops creature enter triggers, its own and others\' (Hushwing Gryff)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Soul Warden', 'warden', 1))
    expect(game.enter('Elvish Visionary', 'v1', 1)).toBe(2)
    expect(game.seats[0].lifeTotal).toBe(21)
    expect(game.seats[0].handCards).toHaveLength(1)
    game.seats[1].battlefieldCards.push(game.copy('Hushwing Gryff', 'gryff', 2))
    expect(game.enter('Elvish Visionary', 'v2', 1)).toBe(0)
    expect(game.seats[0].lifeTotal).toBe(21)
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('stops artifacts entering too (Doorkeeper Thrull)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Doorkeeper Thrull', 'thrull', 1), game.copy('Soul Warden', 'warden', 1))
    expect(game.enter('Mind Stone', 'stone', 1)).toBe(0)
    expect(game.enter('Ornithopter', 'thopter', 1)).toBe(0)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it("stops only the abilities of opponents' permanents, and doubles yours (Elesh Norn, Mother of Machines)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Elesh Norn, Mother of Machines', 'norn', 1), game.copy('Soul Warden', 'mine', 1))
    game.seats[1].battlefieldCards.push(game.copy('Soul Warden', 'theirs', 2))
    // Your creature: your Soul Warden twice, the opponent's not at all.
    expect(game.enter('Ornithopter', 'thopter', 1)).toBe(2)
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.seats[1].lifeTotal).toBe(20)
    // An opponent's creature: its own enter trigger doesn't trigger either.
    expect(game.enter('Elvish Visionary', 'their-visionary', 2)).toBe(2)
    expect(game.seats[1].handCards).toHaveLength(0)
    expect(game.seats[1].lifeTotal).toBe(20)
    expect(game.seats[0].lifeTotal).toBe(24)
  })
})
