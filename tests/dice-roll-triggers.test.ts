import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TH6: "whenever you roll one or more dice" (Brazen Dwarf, Feywild Trickster),
// once for each roll you make; and a roll reported as artifact-die-rolled
// (Wizard's Spellbook) is a dice-rolled event too.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Brazen Dwarf', 'Feywild Trickster'])
})

function table(source: string) {
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].battlefieldCards.push({ ...structuredClone(cards.get(source)), id: 'source', ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const result: any = resolveTopOfStack(seats, state)
      expect(result.ok, result.error).toBe(true)
    }
  }
  return { seats, state, trigger, resolveAll }
}

const roll = (seatId: number, results: number[]) => ({ type: 'dice-rolled', seatId, sourceCardId: 'roller', dieSides: 20,
  results, result: results.reduce((sum, value) => sum + value, 0) })

describe('dice-roll triggers', () => {
  it('deals 1 damage to each opponent once for a roll of two dice (Brazen Dwarf)', () => {
    const game = table('Brazen Dwarf')
    game.trigger([roll(1, [4, 17])])
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 19, 19])
    game.trigger([roll(2, [12])])
    expect(game.state.stack).toHaveLength(0)
  })

  it("creates a Faerie Dragon for each of your rolls, including Wizard's Spellbook's (Feywild Trickster)", () => {
    const game = table('Feywild Trickster')
    game.state.stack.push({ id: 'spellbook-roll', kind: 'activatedAbility', controllerSeatId: 1, sourceCardId: 'roller',
      ownerSeatId: 1, instructions: [{ type: 'effectProgram',
        program: [{ op: 'rollDie', sides: 20, bind: 'wizardSpellbookRoll', event: 'artifact-die-rolled' }] }] })
    const resolved: any = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    const events = resolved.events ?? []
    expect(events.map((event: any) => event.type)).toEqual(expect.arrayContaining(['artifact-die-rolled', 'dice-rolled']))
    game.trigger(events.filter((event: any) => event.type === 'dice-rolled'))
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Faerie Dragon')).toHaveLength(1)
  })
})
