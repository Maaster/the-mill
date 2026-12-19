import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LB4: mana abilities that add an amount given by a count: devotion to the
// color, or the +1/+1 counters on the creature.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Karametra's Acolyte", 'Gyre Sage', 'Llanowar Elves', 'Leatherback Baloth',
    'Kalonian Tusker'])
})

function table() {
  const copy = (name: string, id: string, extra: Record<string, unknown> = {}) => ({ ...structuredClone(cards.get(name)), id,
    ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const tap = (cardId: string) => {
    const activated: any = activateLandAbility(seats, state, 1, cardId, 0)
    expect(activated.ok, activated.error).toBe(true)
    // A mana ability resolves at once, without the stack (605.3b).
    expect(activated.manaAbilityResolved).toBe(true)
    expect(state.stack).toEqual([])
    return seats[0].manaCounters
  }
  return { seats, state, copy, tap }
}

describe('mana abilities with a counted amount (LB4)', () => {
  it('adds {G} equal to your devotion to green (Karametra\'s Acolyte)', () => {
    const game = table()
    // {3}{G} (1), {G} (1), {G}{G}{G} (3); the opponent's permanents don't count.
    game.seats[0].battlefieldCards.push(game.copy("Karametra's Acolyte", 'acolyte'), game.copy('Llanowar Elves', 'elves'),
      game.copy('Leatherback Baloth', 'baloth'))
    game.seats[1].battlefieldCards.push({ ...game.copy('Kalonian Tusker', 'tusker'), ownerSeatId: 2 })
    expect(game.tap('acolyte')).toMatchObject({ green: 5, colorless: 0 })
    expect(game.seats[0].battlefieldCards[0].rotation).toBe(90)
  })

  it('adds {G} for each +1/+1 counter on it, none without counters (Gyre Sage)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Gyre Sage', 'sage', { plusOneCounters: 3 }))
    expect(game.tap('sage')).toMatchObject({ green: 3 })
    const empty = table()
    empty.seats[0].battlefieldCards.push(empty.copy('Gyre Sage', 'sage'))
    expect(empty.tap('sage')).toMatchObject({ green: 0 })
  })
})
