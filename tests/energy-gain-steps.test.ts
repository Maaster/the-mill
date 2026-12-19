import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EN1: "you get {E}{E}": energy counters given to you by an imported spell or trigger.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Live Fast', "Sage of Shaila's Claim", 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      // The server queues the triggers of the events a resolution reports.
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
  }
  return { seats, state, cast, resolveAll }
}

describe('energy counters as an effect', () => {
  it('draws two cards, loses 2 life and gets two energy (Live Fast)', () => {
    const game = table()
    game.seats[0].energyCounters = 1
    game.cast('Live Fast', 'live-fast')
    game.resolveAll()
    expect(game.seats[0]).toMatchObject({ energyCounters: 3, lifeTotal: 18 })
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[1].energyCounters ?? 0).toBe(0)
  })

  it('gets three energy when the creature enters (Sage of Shaila\'s Claim)', () => {
    const game = table()
    game.cast("Sage of Shaila's Claim", 'sage')
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('sage')
    expect(game.seats[0].energyCounters).toBe(3)
  })
})
