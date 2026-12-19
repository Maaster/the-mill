import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Every matching card in graveyards and/or hands (ZA2): "Each player shuffles
// their hand and graveyard into their library", "Each player returns all
// creature cards from their graveyard to their hand", "Return all basic land
// cards from all graveyards to the battlefield tapped under their owners'
// control", "Put all creature cards from all graveyards onto the battlefield
// under your control".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Timetwister', 'Empty the Catacombs', 'Planar Birth', 'Rise of the Dark Realms',
    'Primal Command', 'Grizzly Bears', 'Forest', 'Lightning Bolt', 'Gaea\'s Cradle'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (const seat of seats) {
    const owner = seat.id
    seat.graveyardCards.push(copy('Grizzly Bears', `bear-${owner}`, owner), copy('Forest', `forest-${owner}`, owner),
      copy('Lightning Bolt', `bolt-${owner}`, owner), copy('Gaea\'s Cradle', `cradle-${owner}`, owner))
    for (let index = 0; index < 8; index += 1) seat.mainDeck.push(copy('Forest', `library-${owner}-${index}`, owner))
  }
  seats[1].handCards.push(copy('Lightning Bolt', 'hand-bolt-2', 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (name: string, targets: Record<string, unknown> = {}, choices: Record<string, unknown> = {}) => {
    const card = copy(name, 'spell', 1)
    seats[0].handCards.push(card)
    const casted = castSpell(seats, state, 1, 'spell', getCardSpellDefinition(card), targets, [], choices)
    expect(casted.ok, casted.error).toBe(true)
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, cast, ids }
}

describe('moving every matching card out of graveyards and hands', () => {
  it('shuffles each player\'s hand and graveyard into their library, then each draws seven (Timetwister)', () => {
    const game = table()
    game.cast('Timetwister')
    for (const seat of game.seats) {
      expect(seat.handCards).toHaveLength(7)
      expect(seat.mainDeck.length + seat.handCards.length).toBe(seat.id === 2 ? 13 : 12)
      // Only the spell itself is in a graveyard afterwards.
      expect(game.ids(seat.graveyardCards)).toEqual(seat.id === 1 ? ['spell'] : [])
    }
  })

  it('returns each player\'s creature cards to their own hand (Empty the Catacombs)', () => {
    const game = table()
    game.cast('Empty the Catacombs')
    expect(game.ids(game.seats[0].handCards)).toEqual(['bear-1'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['bear-2', 'hand-bolt-2'])
  })

  it('returns basic lands from all graveyards tapped under their owners\' control, not other lands (Planar Birth)', () => {
    const game = table()
    game.cast('Planar Birth')
    for (const seat of game.seats) {
      expect(seat.battlefieldCards.map((card: any) => [card.id, card.rotation])).toEqual([[`forest-${seat.id}`, 90]])
      expect(seat.graveyardCards.some((card: any) => card.id === `cradle-${seat.id}`)).toBe(true)
    }
  })

  it('puts all creature cards from all graveyards onto the battlefield under your control (Rise of the Dark Realms)', () => {
    const game = table()
    game.cast('Rise of the Dark Realms')
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bear-1', 'bear-2'])
    expect(game.seats[1].battlefieldCards).toEqual([])
  })

  it('gives each chosen mode its own target player (Primal Command)', () => {
    const game = table()
    game.cast('Primal Command', {}, { modeIndexes: [0, 2], modeTargets: { 0: { targetSeatId: 1 }, 2: { targetSeatId: 2 } } })
    expect(game.seats[0].lifeTotal).toBe(27)
    expect(game.seats[1].graveyardCards).toEqual([])
    expect(game.seats[1].mainDeck).toHaveLength(12)
    expect(game.ids(game.seats[0].graveyardCards)).toContain('bear-1')
  })
})
