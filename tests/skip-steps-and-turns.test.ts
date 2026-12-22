import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MZ5: "target player skips their next draw step", "you skip your next untap
// step", "target opponent skips their next combat phase", "you skip your next
// turn".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fatigue', 'Avizoa', 'Stonehorn Dignitary', 'Meditate', 'Forest', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 8 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  let state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const game: any = { seats, copy }
  game.state = () => state
  game.cast = (name: string, id: string, options = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), options, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  game.resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  game.activate = (cardId: string) => {
    const activated: any = activateLandAbility(seats, state, 1, cardId, 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
  }
  game.advance = () => {
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    state = advanced.turnState
    return state.step
  }
  game.nextTurn = () => {
    state = advanceTurnWithCombat(seats, { ...state, step: 'cleanup', stack: [] })
    return state
  }
  return game
}

describe('skipping steps, phases and turns', () => {
  it('skips the target player\'s next draw step, once (Fatigue)', () => {
    const game = table()
    game.cast('Fatigue', 'fatigue', { targetSeatId: 2 })
    game.nextTurn()
    expect(game.state().activeSeatId).toBe(2)
    while (game.state().step !== 'upkeep') game.advance()
    expect(game.advance()).toBe('precombatMain')
    expect(game.seats[1].handCards).toHaveLength(0)
    // The following draw step happens.
    game.nextTurn(); game.nextTurn()
    while (game.state().step !== 'upkeep') game.advance()
    expect(game.advance()).toBe('draw')
    expect(game.seats[1].handCards).toHaveLength(1)
  })

  it('skips your next untap step (Avizoa)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Avizoa', 'avizoa'))
    const forest = game.copy('Forest', 'tapped-forest')
    forest.rotation = 90
    game.seats[0].battlefieldCards.push(forest)
    game.activate('avizoa')
    game.nextTurn()
    game.nextTurn()
    expect(game.state().activeSeatId).toBe(1)
    expect(forest.rotation).toBe(90)
    game.nextTurn()
    game.nextTurn()
    expect(forest.rotation).toBe(0)
  })

  it('skips the target opponent\'s next combat phase (Stonehorn Dignitary)', () => {
    const game = table()
    game.cast('Stonehorn Dignitary', 'dignitary')
    // The enters trigger targets the opponent.
    expect(game.state().pendingKeywordChoice?.decision?.options).toEqual([{ value: '2', label: 'Player 2' }])
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state(), 1, { value: '2' })
    expect(answered.ok, answered.error).toBe(true)
    expect(game.state().stack).toHaveLength(1)
    game.resolve()
    game.nextTurn()
    expect(game.state().activeSeatId).toBe(2)
    while (game.state().step !== 'precombatMain') game.advance()
    expect(game.advance()).toBe('postcombatMain')
    // Your own combat isn't skipped.
    game.nextTurn()
    while (game.state().step !== 'precombatMain') game.advance()
    expect(game.advance()).toBe('beginningOfCombat')
  })

  it('skips your next turn (Meditate)', () => {
    const game = table()
    game.cast('Meditate', 'meditate')
    expect(game.seats[0].handCards).toHaveLength(4)
    expect(game.nextTurn().activeSeatId).toBe(2)
    expect(game.nextTurn().activeSeatId).toBe(2)
    expect(game.nextTurn().activeSeatId).toBe(1)
  })
})
