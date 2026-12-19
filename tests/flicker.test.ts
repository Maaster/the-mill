import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Flicker (Z3): "exile target creature you control, then return it to the
// battlefield under its owner's control" and "... at the beginning of the next
// end step".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Distinguished Conjurer', 'Liberate', 'Grizzly Bears', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, name: string, id: string, ownerSeatId = seatIndex + 1) => {
    const card = copy(name, id, ownerSeatId)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, put, ids }
}

describe('flicker', () => {
  it('exiles your creature and returns it under its owner\'s control at once (Distinguished Conjurer)', () => {
    const game = table()
    game.put(0, 'Distinguished Conjurer', 'conjurer')
    const own = game.put(0, 'Grizzly Bears', 'own-bear')
    own.rotation = 90
    game.put(0, 'Grizzly Bears', 'borrowed-bear', 2)
    const activated = activateLandAbility(game.seats, game.state, 1, 'conjurer', 0, 'own-bear')
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    // It returned as a new, untapped object.
    const back = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Grizzly Bears' && card.id !== 'borrowed-bear')
    expect(back?.rotation ?? 0).toBe(0)
    expect(game.ids(game.seats[0].exileCards)).toEqual([])
    const conjurer = game.seats[0].battlefieldCards.find((card: any) => card.id === 'conjurer')
    conjurer.rotation = 0
    const second = activateLandAbility(game.seats, game.state, 1, 'conjurer', 0, 'borrowed-bear')
    expect(second.ok, second.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].battlefieldCards.some((card: any) => card.name === 'Grizzly Bears')).toBe(true)
  })

  it('exiles your creature until the next end step (Liberate)', () => {
    const game = table()
    game.put(0, 'Grizzly Bears', 'bear')
    const liberate = { ...structuredClone(cards.get('Liberate')), id: 'liberate', ownerSeatId: 1 }
    game.seats[0].handCards.push(liberate)
    const cast = castSpell(game.seats, game.state, 1, 'liberate', getCardSpellDefinition(liberate), { targetCardId: 'bear' }, [], {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const exiled = game.seats[0].exileCards.find((card: any) => card.id === 'bear')
    expect(exiled?.returnFromExileAtNextEndStep).toBe(true)
    expect(exiled?.returnFromExileControllerSeatId).toBe(1)
  })
})
