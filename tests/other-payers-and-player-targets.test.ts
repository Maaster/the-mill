import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

// PM3: sacrifices paid by other players ("each opponent sacrifices a permanent
// unless they pay {2}", "any opponent may have it deal 4 damage to them. If a
// player does, sacrifice this creature") and targets "that player controls".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Rishadan Footpad', 'Vexing Devil', 'Soltari Visionary', 'Icy Prison', 'Grizzly Bears',
    'Pacifism', 'Island'])
})

// You are seat 1, the active player; seats 2 and 3 are opponents.
function table(players = 3) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = Array.from({ length: players }, (_, index) => index + 1).map((id) => ({ id, resumeToken: `seat-${id}`,
    lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const fire = (event: Record<string, unknown>) => {
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    resolve()
  }
  const answer = (seatId: number, type: string, response: Record<string, unknown>) => {
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type, chooserSeatId: seatId })
    const answered: any = resolvePendingKeywordChoice(seats, state, seatId, response)
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const put = (name: string, id: string, seatId = 1) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const ids = (seatId: number, zone = 'battlefieldCards') => seats[seatId - 1][zone].map((card: any) => card.id)
  return { seats, state, fire, answer, put, ids }
}

describe('other payers and player-controlled targets (PM3)', () => {
  it('has each opponent pay {2} or sacrifice a permanent (Rishadan Footpad)', () => {
    const game = table()
    game.put('Grizzly Bears', 'bears-2', 2)
    game.put('Grizzly Bears', 'bears-3', 3)
    game.fire({ type: 'permanent-entered', cardId: game.put('Rishadan Footpad', 'footpad').id, seatId: 1 })
    game.answer(2, 'payCost', { value: 'pay' })
    game.answer(3, 'payCost', { value: 'decline' })
    // Seat 3's only permanent is chosen without asking.
    expect(game.ids(2)).toEqual(['bears-2'])
    expect(game.seats[1].manaCounters.colorless).toBe(1)
    expect(game.ids(3)).toEqual([])
    expect(game.ids(1)).toEqual(['footpad'])
  })

  it('sacrifices Vexing Devil once an opponent takes 4 damage; keeps it when no one does', () => {
    const game = table()
    game.fire({ type: 'permanent-entered', cardId: game.put('Vexing Devil', 'devil').id, seatId: 1 })
    game.answer(2, 'yesNo', { value: 'yes' })
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 16, 20])
    expect(game.ids(1)).toEqual([])
    const kept = table()
    kept.fire({ type: 'permanent-entered', cardId: kept.put('Vexing Devil', 'devil').id, seatId: 1 })
    kept.answer(2, 'yesNo', { value: 'no' })
    kept.answer(3, 'yesNo', { value: 'no' })
    expect(kept.ids(1)).toEqual(['devil'])
  })

  it("offers only the damaged player's enchantments (Soltari Visionary)", () => {
    const game = table()
    game.put('Soltari Visionary', 'visionary')
    game.put('Pacifism', 'pacifism-2', 2)
    game.put('Pacifism', 'pacifism-3', 3)
    const event = { type: 'damage-dealt', sourceCardId: 'visionary', targetSeatId: 2, amount: 2, combatDamage: true }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(targetCardIds(game.state)).toEqual(['pacifism-2'])
  })

  it('keeps Icy Prison when any player pays {3}', () => {
    const game = table()
    game.put('Icy Prison', 'prison')
    game.fire({ type: 'upkeep-begins', cardId: 'prison', seatId: 1 })
    game.answer(1, 'payCost', { value: 'decline' })
    game.answer(2, 'payCost', { value: 'pay' })
    expect(game.ids(1)).toEqual(['prison'])
    expect(game.state.pendingKeywordChoice).toBeFalsy()
  })
})
