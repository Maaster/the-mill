import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { beginTurn } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "If an opponent lost life this turn" and "the life you've lost this turn"
// (LL1): the life each player lost this turn, reset as a turn begins.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Bloodtithe Collector', 'Children of Korlis', 'Shock', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: Record<string, unknown> = {}, seatId = 1) => {
    const spell = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(spell)
    const response = castSpell(seats, state, seatId, id, getCardSpellDefinition(spell), targets)
    expect(response.ok, response.error).toBe(true)
  }
  // Resolve everything on the stack, queueing the triggers each resolution causes.
  const resolveAll = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = resolved.events ?? []
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  return { seats, state, copy, cast, resolveAll }
}

describe('life lost this turn', () => {
  it('makes each opponent discard only once an opponent lost life this turn (Bloodtithe Collector)', () => {
    const quiet = table()
    quiet.seats[1].handCards.push(quiet.copy('Grizzly Bears', 'their-card', 2))
    quiet.cast('Bloodtithe Collector', 'collector')
    quiet.resolveAll()
    expect(quiet.seats[1].handCards).toHaveLength(1)

    const game = table()
    game.seats[1].handCards.push(game.copy('Grizzly Bears', 'their-card', 2))
    game.cast('Shock', 'shock', { targetSeatId: 2 })
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(18)
    game.cast('Bloodtithe Collector', 'collector')
    game.resolveAll()
    // The opponent chooses the card to discard.
    expect(game.state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 2 })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'their-card' }).ok).toBe(true)
    expect(game.seats[1].handCards).toHaveLength(0)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('their-card')
  })

  it("gains the life you've lost this turn, and nothing after a new turn begins (Children of Korlis)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Children of Korlis', 'children', 1))
    game.cast('Shock', 'shock-1', { targetSeatId: 1 }, 1)
    game.resolveAll()
    // An opponent's life loss isn't counted.
    game.cast('Shock', 'shock-2', { targetSeatId: 2 }, 1)
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(18)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'children', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(20)

    const next = table()
    next.seats[0].battlefieldCards.push(next.copy('Children of Korlis', 'children', 1))
    next.cast('Shock', 'shock', { targetSeatId: 1 }, 1)
    next.resolveAll()
    const turn: any = beginTurn(next.seats, next.state, 1)
    Object.assign(next.state, turn, { step: 'precombatMain', prioritySeatId: 1 })
    expect(next.state.lifeLostBySeatThisTurn).toEqual({})
  })
})
