import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Whenever <a source> deals (combat) damage to <a recipient>" (T2): the
// damageDealt trigger with damage conditions.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Spawning Kraken', 'Psychic Frog', 'Grizzly Bears', 'Jace Beleren',
    'Professional Face-Breaker', "Chandra's Pyreling"])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'combatDamage',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, name: string, id: string, extra = {}) => {
    const card = { ...copy(name, id, seatIndex + 1), ...extra }
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  // The number of triggers queued for one batch of damage events.
  const triggersFor = (events: Record<string, unknown>[]) => {
    const before = state.stack.length + (state.pendingTriggerOrders?.length ?? 0)
    const damage = events.map((event) => ({ type: 'damage-dealt', amount: 2, ...event }))
    queueTriggeredAbilities(seats, state, damage, getBattlefieldTriggeredAbilities(seats, damage, state))
    return state.stack.length + (state.pendingTriggerOrders?.length ?? 0) - before
  }
  const triggers = (event: Record<string, unknown>) => triggersFor([event])
  return { seats, state, put, triggers, triggersFor }
}

describe('damage triggers', () => {
  it('triggers for a Kraken-type creature you control dealing combat damage to a player only (Spawning Kraken)', () => {
    const game = table()
    game.put(0, 'Spawning Kraken', 'kraken')
    game.put(0, 'Grizzly Bears', 'bear')
    game.put(1, 'Spawning Kraken', 'their-kraken')
    expect(game.triggers({ sourceCardId: 'kraken', targetSeatId: 2, combatDamage: true })).toBe(1)
    expect(game.triggers({ sourceCardId: 'kraken', targetSeatId: 2 })).toBe(0)
    expect(game.triggers({ sourceCardId: 'bear', targetSeatId: 2, combatDamage: true })).toBe(0)
    expect(game.triggers({ sourceCardId: 'their-kraken', targetSeatId: 1, combatDamage: true })).toBe(1)
  })

  it('triggers on its own combat damage to a player or planeswalker, not a creature (Psychic Frog)', () => {
    const game = table()
    game.put(0, 'Psychic Frog', 'frog')
    game.put(1, 'Jace Beleren', 'jace')
    game.put(1, 'Grizzly Bears', 'bear')
    expect(game.triggers({ sourceCardId: 'frog', targetSeatId: 2, combatDamage: true })).toBe(1)
    expect(game.triggers({ sourceCardId: 'frog', targetCardId: 'jace', combatDamage: true })).toBe(1)
    expect(game.triggers({ sourceCardId: 'frog', targetCardId: 'bear', combatDamage: true })).toBe(0)
    // A planeswalker the damage destroyed still counts.
    game.seats[1].graveyardCards.push(game.seats[1].battlefieldCards.splice(0, 1)[0])
    expect(game.triggers({ sourceCardId: 'frog', targetCardId: 'jace', combatDamage: true })).toBe(1)
  })

  it('triggers once per player for one or more creatures dealing combat damage (Professional Face-Breaker)', () => {
    const game = table()
    game.put(0, 'Professional Face-Breaker', 'breaker')
    game.put(0, 'Grizzly Bears', 'bear')
    expect(game.triggersFor([{ sourceCardId: 'breaker', targetSeatId: 2, combatDamage: true },
      { sourceCardId: 'bear', targetSeatId: 2, combatDamage: true }])).toBe(1)
    game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [] })
    expect(game.triggersFor([{ sourceCardId: 'breaker', targetSeatId: 2, combatDamage: true },
      { sourceCardId: 'bear', targetSeatId: 3, combatDamage: true }])).toBe(2)
  })

  it("triggers on noncombat damage to an opponent by a source you control only (Chandra's Pyreling)", () => {
    const game = table()
    game.put(0, "Chandra's Pyreling", 'pyreling')
    game.put(0, 'Grizzly Bears', 'bear')
    game.put(1, 'Grizzly Bears', 'their-bear')
    expect(game.triggers({ sourceCardId: 'bear', targetSeatId: 2 })).toBe(1)
    expect(game.triggers({ sourceCardId: 'bear', targetSeatId: 2, combatDamage: true })).toBe(0)
    expect(game.triggers({ sourceCardId: 'their-bear', targetSeatId: 1 })).toBe(0)
  })
})
