import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MK1: "Target creature blocks this creature this turn if able" and "target
// creature defending player controls blocks it this combat if able" (509.1c):
// while the source attacks the blocker's controller, the blocker must block
// it if it can, and can't block another attacker instead.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Rampant Elephant', 'Burning-Tree Bloodscale', 'Avalanche Tusker',
    'Grizzly Bears', 'Hill Giant', 'Wind Drake'])
})

// Seat 1 is active; seats 2 and 3 are its opponents.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    seats[seat - 1].battlefieldCards.push(copy(name, id, seat))
  }
  // The next step's state replaces this one in place.
  const advance = () => {
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    if (advanced.ok) {
      for (const key of Object.keys(state)) delete state[key]
      Object.assign(state, advanced.turnState)
    }
    return advanced
  }
  const advanceTo = (step: string) => {
    for (let guard = 0; state.step !== step; guard += 1) {
      expect(guard, `reaching ${step} from ${state.step}`).toBeLessThan(12)
      const advanced = advance()
      expect(advanced.ok, advanced.error).toBe(true)
    }
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const activate = (cardId: string, abilityIndex: number, targetCardId: string) => {
    const activated: any = activateLandAbility(seats, state, 1, cardId, abilityIndex, targetCardId)
    expect(activated.ok, activated.error).toBe(true)
    resolveAll()
  }
  const attack = (cardId: string, defenderSeatId: number) => {
    const declared: any = declareAttacker(seats, state, 1, cardId, defenderSeatId)
    expect(declared.ok, declared.error).toBe(true)
  }
  const block = (seat: number, blockerId: string, attackerId: string) =>
    declareBlocker(seats, state, seat, blockerId, attackerId) as any
  return { seats, state, put, advance, advanceTo, activate, attack, block, resolveAll }
}

describe('a creature that must block this creature', () => {
  it('must block the source in combat later that turn (Rampant Elephant)', () => {
    const game = table()
    game.put(1, 'Rampant Elephant', 'elephant')
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    // Activated in the first main phase: the requirement lasts the turn.
    game.activate('elephant', 0, 'bears')
    game.advanceTo('declareAttackers')
    game.attack('elephant', 2)
    game.attack('giant', 2)
    game.advanceTo('declareBlockers')
    // Blocking the other attacker instead breaks the requirement.
    expect(game.block(2, 'bears', 'giant').ok).toBe(false)
    // Not blocking at all too.
    const unblocked = game.advance()
    expect(unblocked.ok).toBe(false)
    expect(unblocked.error).toMatch(/must block Rampant Elephant/)
    const blocked = game.block(2, 'bears', 'elephant')
    expect(blocked.ok, blocked.error).toBe(true)
    const advanced = game.advance()
    expect(advanced.ok, advanced.error).toBe(true)
  })

  it('asks nothing when the source attacks another player (Rampant Elephant)', () => {
    const game = table()
    game.put(1, 'Rampant Elephant', 'elephant')
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    game.activate('elephant', 0, 'bears')
    game.advanceTo('declareAttackers')
    game.attack('elephant', 3)
    game.attack('giant', 2)
    game.advanceTo('declareBlockers')
    // Free to block the other attacker, or nothing.
    const blocked = game.block(2, 'bears', 'giant')
    expect(blocked.ok, blocked.error).toBe(true)
    const advanced = game.advance()
    expect(advanced.ok, advanced.error).toBe(true)
  })

  it('lets "can\'t block it" win over "blocks it if able" (Burning-Tree Bloodscale)', () => {
    const game = table()
    game.put(1, 'Burning-Tree Bloodscale', 'bloodscale')
    game.put(2, 'Grizzly Bears', 'bears')
    game.activate('bloodscale', 1, 'bears')
    game.activate('bloodscale', 0, 'bears')
    game.advanceTo('declareAttackers')
    game.attack('bloodscale', 2)
    game.advanceTo('declareBlockers')
    expect(game.block(2, 'bears', 'bloodscale').ok).toBe(false)
    const advanced = game.advance()
    expect(advanced.ok, advanced.error).toBe(true)
  })

  it('targets a creature of the defending player as it attacks (Avalanche Tusker)', () => {
    const game = table()
    game.put(1, 'Avalanche Tusker', 'tusker')
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Wind Drake', 'drake')
    game.put(3, 'Grizzly Bears', 'other-bears')
    game.advanceTo('declareAttackers')
    game.attack('tusker', 2)
    game.attack('giant', 2)
    const event = { type: 'creature-attacks', cardId: 'tusker', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    // Only creatures the defending player controls are offered.
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision?.options?.map((option: any) => option.value)).toEqual(['bears', 'drake'])
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'drake' }, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    game.resolveAll()
    game.advanceTo('declareBlockers')
    // The Bears are free; the Drake must block the Tusker.
    expect(game.block(2, 'bears', 'giant').ok).toBe(true)
    expect(game.block(2, 'drake', 'giant').ok).toBe(false)
    expect(game.advance().ok).toBe(false)
    expect(game.block(2, 'drake', 'tusker').ok).toBe(true)
    const advanced = game.advance()
    expect(advanced.ok, advanced.error).toBe(true)
  })
})
