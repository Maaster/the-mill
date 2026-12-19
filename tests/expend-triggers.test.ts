import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EK3: "Whenever you expend 4" (Bloomburrow): you expend 4 as you spend your
// fourth total mana to cast spells during a turn.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Teapot Slinger', 'Wandertale Mentor', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  let count = 0
  // Seat `seatId` casts a creature spell; returns the labels of the triggers it caused.
  const cast = (name: string, seatId = 1) => {
    count += 1
    const card = copy(name, `spell-${count}`, seatId)
    seats[seatId - 1].handCards.push(card)
    state.activeSeatId = seatId
    state.prioritySeatId = seatId
    const before = state.stack.length
    const response: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    return state.stack.slice(before).filter((item: any) => item.kind === 'triggeredAbility').map((item: any) => item.label)
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(20)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, cast, resolveAll }
}

describe('expend 4', () => {
  it('triggers as the fourth total mana is spent on spells this turn, once (Teapot Slinger)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Teapot Slinger', 'slinger'))
    expect(game.cast('Grizzly Bears')).toEqual([])
    game.resolveAll()
    expect(game.cast('Grizzly Bears')).toHaveLength(1)
    game.resolveAll()
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 18, 18])
    // The fifth and sixth mana don't expend 4 again.
    expect(game.cast('Grizzly Bears')).toEqual([])
    game.resolveAll()
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 18, 18])
  })

  it('counts each player\'s own mana, and starts again next turn (Wandertale Mentor)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Wandertale Mentor', 'mentor'))
    // An opponent's spells don't count for you.
    game.cast('Hill Giant', 2)
    game.resolveAll()
    game.cast('Grizzly Bears', 2)
    game.resolveAll()
    const mentor = () => game.seats[0].battlefieldCards.find((card: any) => card.id === 'mentor')
    expect(mentor().plusOneCounters ?? 0).toBe(0)
    // Hill Giant costs four: one spell reaches 4.
    expect(game.cast('Hill Giant')).toHaveLength(1)
    game.resolveAll()
    expect(mentor().plusOneCounters).toBe(1)
    game.state.turnNumber = 3
    game.cast('Grizzly Bears')
    game.resolveAll()
    expect(mentor().plusOneCounters).toBe(1)
    game.cast('Grizzly Bears')
    game.resolveAll()
    expect(mentor().plusOneCounters).toBe(2)
  })
})
