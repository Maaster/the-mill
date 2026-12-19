import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DM1: "deals N damage to <target> and M damage to <you / that creature's
// controller / itself>" (batched damage map): each part
// is dealt as the ability resolves.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Char', "Chandra's Outrage", 'Reckless Embermage', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: object) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(state.pendingKeywordChoice).toBeFalsy()
  }
  return { seats, state, copy, cast }
}

describe('damage to a target and to another recipient (DM1)', () => {
  it('deals 4 damage to any target and 2 damage to you (Char)', () => {
    const game = table()
    game.cast('Char', { targetSeatId: 2 })
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([18, 16])
    const creature = table()
    creature.seats[1].battlefieldCards.push(creature.copy('Hill Giant', 'giant', 2))
    creature.cast('Char', { targetCardId: 'giant' })
    expect(creature.seats[0].lifeTotal).toBe(18)
    expect(creature.seats[1].lifeTotal).toBe(20)
    // Hill Giant (3/3) is destroyed by the 4 damage.
    expect(creature.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
  })

  it('deals 4 damage to target creature and 2 damage to that creature\'s controller (Chandra\'s Outrage)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.cast("Chandra's Outrage", { targetCardId: 'giant' })
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 18])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
  })

  it('deals 1 damage to any target and 1 damage to itself (Reckless Embermage)', () => {
    const game = table()
    const embermage = game.copy('Reckless Embermage', 'embermage')
    game.seats[0].battlefieldCards.push(embermage)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'embermage', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    const resolved: any = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(20)
    expect(embermage.damageMarked).toBe(1)
  })
})
