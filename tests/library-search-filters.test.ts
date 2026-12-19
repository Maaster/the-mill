import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { matchesCyclingSearch, resolveLandcycling } from '../server/table/library-actions.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Library searches whose card filter is an engine object filter (LS1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Merchant Scroll', 'Natural Order', 'Counterspell', 'Lightning Bolt',
    'Grizzly Bears', 'Llanowar Elves', 'Hill Giant', 'Plains', 'Island', 'Pilgrim of the Ages'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, choices: Record<string, unknown> = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), {}, [], choices)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, state, copy, cast }
}

describe('library searches with an object filter', () => {
  it('offers only blue instant cards and puts the chosen one into your hand (Merchant Scroll)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Counterspell', 'counter'), game.copy('Lightning Bolt', 'bolt'),
      game.copy('Island', 'island'))
    game.cast('Merchant Scroll', 'scroll')
    const pending = game.seats[0].pendingLandcycling
    expect(pending).toMatchObject({ searchKind: 'filter', landType: 'blue instant' })
    expect(pending.candidateCardIds).toEqual(['counter'])
    expect(resolveLandcycling(game.seats[0], 'counter', Math.random, false, game.state, game.seats).ok).toBe(true)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toContain('counter')
    expect(game.seats[0].mainDeck.map((card: any) => card.id)).not.toContain('counter')
  })

  it('puts a green creature card onto the battlefield (Natural Order)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Llanowar Elves', 'fodder'))
    game.seats[0].mainDeck.push(game.copy('Grizzly Bears', 'bears'), game.copy('Hill Giant', 'giant'))
    game.cast('Natural Order', 'order', { costs: { payments: [{ cardIds: ['fodder'] }] } })
    const pending = game.seats[0].pendingLandcycling
    expect(pending.candidateCardIds).toEqual(['bears'])
    expect(resolveLandcycling(game.seats[0], 'bears', Math.random, false, game.state, game.seats).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('bears')
  })

  it('matches basic Plains, not other basics, for a filter search (Pilgrim of the Ages)', () => {
    const game = table()
    const where = JSON.stringify({ subtype: 'Plains', supertypes: ['Basic'] })
    expect(matchesCyclingSearch(game.copy('Plains', 'p'), 'filter', where, game.seats)).toBe(true)
    expect(matchesCyclingSearch(game.copy('Island', 'i'), 'filter', where, game.seats)).toBe(false)
    expect(matchesCyclingSearch(game.copy('Plains', 'p'), 'filter', '{not json', game.seats)).toBe(false)
  })
})
