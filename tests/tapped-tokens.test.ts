import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TT1: "create a tapped <token>" / "create N tapped <tokens>": the tokens
// enter the battlefield tapped.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Army of the Damned', 'Argothian Opportunist', 'Excavation Explosion'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: object = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
  }
  const tokens = () => seats[0].battlefieldCards.filter((card: any) => card.isToken)
  return { seats, state, cast, tokens }
}

describe('tokens created tapped', () => {
  it('creates thirteen tapped Zombies (Army of the Damned)', () => {
    const game = table()
    game.cast('Army of the Damned')
    expect(game.tokens()).toHaveLength(13)
    expect(game.tokens().every((token: any) => token.name === 'Zombie' && token.rotation === 90)).toBe(true)
  })

  it('creates a tapped Powerstone when it enters (Argothian Opportunist)', () => {
    const game = table()
    game.cast('Argothian Opportunist')
    expect(game.tokens().map((token: any) => [token.name, token.rotation])).toEqual([['Powerstone', 90]])
  })

  it('creates a tapped Powerstone after the damage (Excavation Explosion)', () => {
    const game = table()
    game.cast('Excavation Explosion', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.tokens().map((token: any) => [token.name, token.rotation])).toEqual([['Powerstone', 90]])
  })
})
