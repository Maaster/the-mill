import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AE1: "Create ... tokens. Exile / Sacrifice them at the beginning of the next end step."
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Feral Lightning', 'Tidal Wave', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 4, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const tokens = () => seats[0].battlefieldCards.filter((card: any) => card.isToken)
  return { seats, state, cast, tokens }
}

describe('tokens removed at the beginning of the next end step', () => {
  it('exiles the three Elementals when the end step begins (Feral Lightning)', () => {
    const game = table()
    game.cast('Feral Lightning')
    expect(game.tokens()).toHaveLength(3)
    expect(game.tokens().every((token: any) => token.exileAtNextEndStepTurnNumber === 4)).toBe(true)
    game.state.step = 'endStep'
    const event = { type: 'end-step-begins', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    while (game.state.stack.length > 0) expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.tokens()).toHaveLength(0)
  })

  it('marks the Wall to be sacrificed at the next end step (Tidal Wave)', () => {
    const game = table()
    game.cast('Tidal Wave')
    expect(game.tokens()).toHaveLength(1)
    expect(game.tokens()[0]).toMatchObject({ name: 'Wall', sacrificeAtNextEndStepTurnNumber: 4 })
    expect(game.tokens()[0].exileAtNextEndStepTurnNumber).toBeUndefined()
  })
})
