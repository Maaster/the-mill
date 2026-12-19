import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EN2: "Pay {E}{E}" in an imported activation cost: activating needs that much
// energy and removes it (118.3).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Longtusk Cub', 'Minister of Inquiries', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string) => {
    const card = copy(name, id, 1)
    seats[0].battlefieldCards.push(card)
    return card
  }
  const activate = (cardId: string, options: { targetSeatId?: number } = {}) => {
    const args: any[] = new Array(25).fill(undefined)
    args[2] = options.targetSeatId
    return activateLandAbility(seats, state, 1, cardId, 0, ...args)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, put, activate, resolve }
}

describe('energy in an activation cost', () => {
  it('pays two energy to put a +1/+1 counter on itself, and needs the energy (Longtusk Cub)', () => {
    const game = table()
    const cub = game.put('Longtusk Cub', 'cub')
    game.seats[0].energyCounters = 3
    const activated: any = game.activate('cub')
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].energyCounters).toBe(1)
    game.resolve()
    expect(cub.plusOneCounters).toBe(1)
    // One energy left: not enough for {E}{E}.
    expect(game.activate('cub').ok).toBe(false)
    expect(game.seats[0].energyCounters).toBe(1)
  })

  it('taps and pays one energy to have the target player mill three cards (Minister of Inquiries)', () => {
    const game = table()
    const minister = game.put('Minister of Inquiries', 'minister')
    expect(game.activate('minister', { targetSeatId: 2 }).ok).toBe(false)
    game.seats[0].energyCounters = 1
    const activated: any = game.activate('minister', { targetSeatId: 2 })
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].energyCounters).toBe(0)
    expect(minister.rotation).toBe(90)
    game.resolve()
    expect(game.seats[1].graveyardCards).toHaveLength(3)
  })
})
