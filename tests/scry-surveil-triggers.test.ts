import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CQ6: "whenever you scry" (Flamespeaker Adept, Arwen Undómiel's own scry) and
// "whenever you surveil" (Dimir Spybug), after the scry or surveil is done.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Flamespeaker Adept', 'Arwen Undómiel', 'Dimir Spybug', 'Island', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((n) => copy(n % 2 ? 'Island' : 'Forest', `library-${id}-${n}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // A player finishes a scry or surveil (as the table does for a player's own
  // library action): its events go to the battlefield triggers.
  const finish = (seat: any, mode: 'scry' | 'surveil', placements: string[]) => {
    seat.pendingInspection = mode
    seat.pendingInspectionCount = placements.length
    const response: any = resolveInspection(seat, placements, placements.map((_, index) => index))
    expect(response.ok, response.error).toBe(true)
    return queueTriggeredAbilities(seats, state, response.ruleEvents,
      getBattlefieldTriggeredAbilities(seats, response.ruleEvents, state))
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, copy, finish, resolve }
}

describe('whenever you scry', () => {
  it('pumps the creature after you scry, not after an opponent does (Flamespeaker Adept)', () => {
    const game = table()
    const adept = game.copy('Flamespeaker Adept', 'adept')
    game.seats[0].battlefieldCards.push(adept)
    expect(game.finish(game.seats[1], 'scry', ['top'])).toBe(0)
    expect(game.finish(game.seats[0], 'scry', ['bottom', 'top'])).toBe(1)
    game.resolve()
    const derived: any = deriveCardCharacteristics(adept, game.state.continuousEffects, game.seats, game.state)
    expect(derived.power).toBe(4)
    expect(derived.keywords).toContain('First Strike')
  })

  it("triggers from the creature's own scry ability (Arwen Undómiel)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Arwen Undómiel', 'arwen'))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'arwen', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].pendingInspection).toBe('scry')
    delete game.state.pendingInspectionSeatId
    delete game.state.pendingInspectionStackObjectId
    expect(game.finish(game.seats[0], 'scry', ['top', 'top'])).toBe(1)
  })
})

describe('whenever you surveil', () => {
  it('puts a +1/+1 counter on it after each surveil (Dimir Spybug)', () => {
    const game = table()
    const spybug = game.copy('Dimir Spybug', 'spybug')
    game.seats[0].battlefieldCards.push(spybug)
    expect(game.finish(game.seats[0], 'surveil', ['graveyard'])).toBe(1)
    game.resolve()
    expect(spybug.plusOneCounters).toBe(1)
    expect(game.seats[0].graveyardCards).toHaveLength(1)
    // Scrying doesn't count as surveilling.
    expect(game.finish(game.seats[0], 'scry', ['top'])).toBe(0)
  })
})
