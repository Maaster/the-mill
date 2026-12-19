import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RE1: "each player / each opponent ... equal to the number of <permanents>
// that player controls" and similar: the step once per player, reading that
// player's permanents, hand, life total or life lost.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Acidic Soil', 'Stronghold Discipline', 'Typhoon', 'Heartless Hidetsugu',
    'Wound Reflection', 'Grizzly Bears', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // You: 1 Forest; seat 2: 2 Islands and 1 creature; seat 3: 3 Forests and 2 creatures.
  seats[0].battlefieldCards.push(copy('Forest', 'f1'))
  seats[1].battlefieldCards.push(copy('Island', 'i1', 2), copy('Island', 'i2', 2), copy('Grizzly Bears', 'b1', 2))
  seats[2].battlefieldCards.push(copy('Forest', 'f2', 3), copy('Forest', 'f3', 3), copy('Forest', 'f4', 3),
    copy('Grizzly Bears', 'b2', 3), copy('Grizzly Bears', 'b3', 3))
  const cast = (name: string) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {})
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const life = () => seats.map((seat) => seat.lifeTotal)
  return { seats, state, cast, copy, life }
}

describe('repeating a step for each player', () => {
  it('deals damage to each player equal to the lands that player controls (Acidic Soil)', () => {
    const game = table()
    game.cast('Acidic Soil')
    expect(game.life()).toEqual([19, 18, 17])
  })

  it('each player loses 1 life for each creature they control (Stronghold Discipline)', () => {
    const game = table()
    game.cast('Stronghold Discipline')
    expect(game.life()).toEqual([20, 19, 18])
  })

  it('counts only that opponent\'s Islands (Typhoon)', () => {
    const game = table()
    game.cast('Typhoon')
    expect(game.life()).toEqual([20, 18, 20])
  })

  it('deals half of each player\'s life total, rounded down (Heartless Hidetsugu)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Heartless Hidetsugu', 'hidetsugu'))
    game.seats[1].lifeTotal = 7
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'hidetsugu', 0)
    expect(activation.ok, activation.error).toBe(true)
    while (game.state.stack.length > 0) expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.life()).toEqual([10, 4, 10])
  })

  it('each opponent loses the life they lost this turn again (Wound Reflection)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Wound Reflection', 'reflection'))
    game.cast('Typhoon')
    const event = { type: 'turn-end-step-begins', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    while (game.state.stack.length > 0) expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.life()).toEqual([20, 16, 20])
  })
})
