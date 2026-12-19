import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Zone changes (ZC2): the source moving itself to its owner's library, a
// "<type> permanent card" from your library or hand onto the battlefield.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fencer Clique', 'Cerulean Sphinx', 'Moggcatcher', 'Goblin Wizard',
    'Goblin Piker', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: id === 1 ? ['a', 'b', 'c'].map((suffix) => copy('Forest', `forest-${suffix}`)) : [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const activate = (cardId: string) => {
    const response: any = activateLandAbility(seats, state, 1, cardId, 0)
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length > 0 && !state.pendingKeywordChoice && !seats[0].pendingLandcycling) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, activate }
}

describe('zone change forms', () => {
  it('puts the source on top of its owner\'s library (Fencer Clique)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Fencer Clique', 'clique'))
    game.activate('clique')
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].mainDeck.at(-1).id).toBe('clique')
  })

  it('shuffles the source into its owner\'s library (Cerulean Sphinx)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Cerulean Sphinx', 'sphinx'))
    game.activate('sphinx')
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].mainDeck.map((card: any) => card.id)).toContain('sphinx')
    expect(game.seats[0].mainDeck).toHaveLength(4)
  })

  it('searches for a Goblin permanent card only (Moggcatcher)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Moggcatcher', 'moggcatcher'))
    game.seats[0].mainDeck.push(game.copy('Goblin Piker', 'piker'), game.copy('Grizzly Bears', 'bears'))
    game.activate('moggcatcher')
    const pending = game.seats[0].pendingLandcycling
    expect(pending.candidateCardIds).toEqual(['piker'])
    expect(resolveLandcycling(game.seats[0], 'piker', Math.random, false, game.state, game.seats).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('piker')
  })

  it('puts a Goblin permanent card from your hand onto the battlefield (Goblin Wizard)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Goblin Wizard', 'wizard'))
    game.seats[0].handCards.push(game.copy('Goblin Piker', 'piker'), game.copy('Grizzly Bears', 'bears'))
    game.activate('wizard')
    const options = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.value ?? option.id)
    expect(options).toContain('piker')
    expect(options).not.toContain('bears')
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'piker' }).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('piker')
  })
})
