import { beforeAll, describe, expect, it } from 'vitest'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Return this card from your graveyard to the battlefield" (G1): an
// activated ability of a creature card in your graveyard, returning untapped.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Scrapheap Scrounger', 'Despoiler of Souls', 'Grizzly Bears', 'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 9, red: 0, green: 0, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const bury = (name: string, id: string) => seats[0].graveyardCards.push(copy(name, id))
  const activate = (cardId: string, cardIds: string[]) => activateLandAbility(seats, state, 1, cardId, 0,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, [{ cardIds }])
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, bury, activate, ids }
}

describe('returning a creature card from your graveyard', () => {
  it('exiles another creature card and returns untapped (Scrapheap Scrounger)', () => {
    const game = table()
    game.bury('Scrapheap Scrounger', 'scrounger')
    game.bury('Grizzly Bears', 'bear')
    game.bury('Lightning Bolt', 'bolt')
    // Neither itself nor a noncreature card pays the cost.
    expect(game.activate('scrounger', ['scrounger']).ok).toBe(false)
    expect(game.activate('scrounger', ['bolt']).ok).toBe(false)
    const activated = game.activate('scrounger', ['bear'])
    expect(activated.ok, activated.error).toBe(true)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['bear'])
    const resolved = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    const returned = game.seats[0].battlefieldCards.find((card: any) => card.id === 'scrounger')
    expect(returned?.rotation).toBe(0)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bolt'])
  })

  it('needs two other creature cards, and does nothing once the card left the graveyard (Despoiler of Souls)', () => {
    const game = table()
    game.bury('Despoiler of Souls', 'despoiler')
    game.bury('Grizzly Bears', 'bear-1')
    expect(game.activate('despoiler', ['bear-1']).ok).toBe(false)
    game.bury('Grizzly Bears', 'bear-2')
    const activated = game.activate('despoiler', ['bear-1', 'bear-2'])
    expect(activated.ok, activated.error).toBe(true)
    // In response, the card leaves the graveyard.
    game.seats[0].exileCards.push(...game.seats[0].graveyardCards.splice(0))
    const resolved = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(game.seats[0].battlefieldCards).toEqual([])
  })
})
