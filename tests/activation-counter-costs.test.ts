import { beforeAll, describe, expect, it } from 'vitest'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Remove N (or X) <kind> counters from this" in an imported activation cost
// (C2).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Arcbound Javelineer', 'Phyrexian Prowler', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const activate = (cardId: string, options: { targetCardId?: string, xValue?: number } = {}) => {
    const args: any[] = new Array(25).fill(undefined)
    args[0] = options.targetCardId
    args[1] = options.xValue
    return activateLandAbility(seats, state, 1, cardId, 0, ...args)
  }
  const resolve = () => {
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, put, activate, resolve }
}

describe('counter removal in an activation cost', () => {
  it('removes X +1/+1 counters and deals X damage (Arcbound Javelineer)', () => {
    const game = table()
    const javelineer = game.put(0, 'Arcbound Javelineer', 'javelineer')
    javelineer.plusOneCounters = 3
    game.put(1, 'Grizzly Bears', 'bear')
    game.state.attackers = [{ cardId: 'bear', attackerSeatId: 2, defenderSeatId: 1 }]
    game.state.step = 'declareBlockers'
    expect(game.activate('javelineer', { targetCardId: 'bear', xValue: 4 }).ok).toBe(false)
    const activated = game.activate('javelineer', { targetCardId: 'bear', xValue: 2 })
    expect(activated.ok, activated.error).toBe(true)
    expect(javelineer.plusOneCounters).toBe(1)
    game.resolve()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
  })

  it('removes a fade counter each activation, and needs one (Phyrexian Prowler)', () => {
    const game = table()
    const prowler = game.put(0, 'Phyrexian Prowler', 'prowler')
    prowler.fadeCounters = 1
    const activated = game.activate('prowler')
    expect(activated.ok, activated.error).toBe(true)
    expect(prowler.fadeCounters ?? 0).toBe(0)
    game.resolve()
    expect(game.activate('prowler').ok).toBe(false)
  })
})
