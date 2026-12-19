import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "When this creature dies, exile it / put it on top of its owner's library /
// shuffle it into its owner's library", and "Exile this creature. Return it at
// the beginning of the next end step" (G2).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dark Revenant', 'Cyclopean Mummy', 'Alabaster Dragon', 'Aetherling', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[0].mainDeck.push(copy('Forest', 'library-1'), copy('Forest', 'library-2'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].battlefieldCards.push(card)
    return card
  }
  // The creature dies; its dies trigger resolves.
  const dies = (id: string) => {
    const left = sacrificePermanentForRules(seats, state, id)
    expect(left).not.toBeNull()
    const events = [left!.event]
    expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))).toBe(1)
    while (state.stack.length) {
      const resolved = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, put, dies, ids }
}

describe('dies triggers moving the card itself', () => {
  it('puts it on top of its owner\'s library (Dark Revenant)', () => {
    const game = table()
    game.put('Dark Revenant', 'revenant')
    game.dies('revenant')
    expect(game.seats[0].graveyardCards).toEqual([])
    expect(game.seats[0].mainDeck.at(-1)?.id).toBe('revenant')
  })

  it('exiles it (Cyclopean Mummy)', () => {
    const game = table()
    game.put('Cyclopean Mummy', 'mummy')
    game.dies('mummy')
    expect(game.ids(game.seats[0].exileCards)).toEqual(['mummy'])
    expect(game.seats[0].graveyardCards).toEqual([])
  })

  it('shuffles it into its owner\'s library (Alabaster Dragon)', () => {
    const game = table()
    game.put('Alabaster Dragon', 'dragon')
    game.dies('dragon')
    expect(game.ids(game.seats[0].mainDeck).sort()).toEqual(['dragon', 'library-1', 'library-2'])
    expect(game.seats[0].graveyardCards).toEqual([])
  })
})

describe('exiling itself until the next end step', () => {
  it('exiles itself, marked to return under its owner\'s control (Aetherling)', () => {
    const game = table()
    game.put('Aetherling', 'aetherling')
    const activated = activateLandAbility(game.seats, game.state, 1, 'aetherling', 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const exiled = game.seats[0].exileCards.find((card: any) => card.id === 'aetherling')
    expect(exiled?.returnFromExileAtNextEndStep).toBe(true)
    expect(exiled?.returnFromExileControllerSeatId).toBe(1)
    expect(game.seats[0].battlefieldCards).toEqual([])
  })
})
