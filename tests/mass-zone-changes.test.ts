import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Exile all creatures", "return all green permanents", "exile all graveyards",
// "target player exiles all land cards from their graveyard" (ZA1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Final Judgment', 'Hibernation', 'Morningtide', 'Mudhole', 'Grizzly Bears',
    'Llanowar Elves', 'Sol Ring', 'Forest', 'Hypnotic Specter'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, zone: string, name: string, id: string) => seats[seatIndex][zone].push(copy(name, id, seatIndex + 1))
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const card = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(card)
    const result = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, [], {})
    expect(result.ok, result.error).toBe(true)
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, put, cast, ids }
}

describe('mass zone changes', () => {
  it('exiles all creatures, and nothing else (Final Judgment)', () => {
    const game = table()
    game.put(0, 'battlefieldCards', 'Grizzly Bears', 'bear')
    game.put(1, 'battlefieldCards', 'Hypnotic Specter', 'specter')
    game.put(1, 'battlefieldCards', 'Sol Ring', 'ring')
    game.cast('Final Judgment')
    expect(game.ids(game.seats[0].exileCards)).toEqual(['bear'])
    expect(game.ids(game.seats[1].exileCards)).toEqual(['specter'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['ring'])
  })

  it('returns all green permanents to their owners\' hands (Hibernation)', () => {
    const game = table()
    game.put(0, 'battlefieldCards', 'Grizzly Bears', 'bear')
    game.put(1, 'battlefieldCards', 'Llanowar Elves', 'elves')
    game.put(1, 'battlefieldCards', 'Hypnotic Specter', 'specter')
    game.cast('Hibernation')
    expect(game.ids(game.seats[0].handCards)).toEqual(['bear'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['elves'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['specter'])
  })

  it('exiles all graveyards (Morningtide)', () => {
    const game = table()
    game.put(0, 'graveyardCards', 'Forest', 'own-forest')
    game.put(1, 'graveyardCards', 'Grizzly Bears', 'their-bear')
    game.cast('Morningtide')
    expect(game.seats[0].graveyardCards.filter((card: any) => card.id !== 'spell-Morningtide')).toHaveLength(0)
    expect(game.ids(game.seats[1].exileCards)).toEqual(['their-bear'])
  })

  it('exiles only land cards from the target player\'s graveyard (Mudhole)', () => {
    const game = table()
    game.put(1, 'graveyardCards', 'Forest', 'their-forest')
    game.put(1, 'graveyardCards', 'Grizzly Bears', 'their-bear')
    game.put(0, 'graveyardCards', 'Forest', 'own-forest')
    game.cast('Mudhole', { targetSeatId: 2 })
    expect(game.ids(game.seats[1].exileCards)).toEqual(['their-forest'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-bear'])
    expect(game.ids(game.seats[0].graveyardCards)).toContain('own-forest')
  })
})
