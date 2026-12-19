import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LS2: "When this creature enters, you may search your library for <kind>,
// (reveal it,) put it into your hand / onto the battlefield, then shuffle",
// with varied Oracle filter phrasing.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Trinket Mage', 'Woodland Bellower', 'Ranger of Eos', 'Sol Ring', 'Mind Stone',
    'Ornithopter', 'Lightning Bolt', 'Llanowar Elves', 'Gaddock Teeg', 'Leatherback Baloth', 'Thragtusk', 'Elite Vanguard',
    'Savannah Lions', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // `name` enters under seat 1; its enters trigger resolves and "you may" is answered.
  const enter = (name: string, library: string[], answer: 'yes' | 'no' = 'yes') => {
    seats[0].mainDeck = library.map((cardName, index) => copy(cardName, `library-${index}`))
    const permanent = copy(name, 'entering')
    seats[0].battlefieldCards.push(permanent)
    const events = [{ type: 'permanent-entered', cardId: permanent.id, seatId: 1, ownerSeatId: 1, name: permanent.name,
      typeLine: permanent.type_line }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    expect(state.stack).toHaveLength(1)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value: answer })
    expect(answered.ok, answered.error).toBe(true)
  }
  const choose = (cardId: string | null) => {
    const result: any = resolveLandcycling(seats[0], cardId, Math.random, false, state, seats)
    expect(result.ok, result.error).toBe(true)
    return result
  }
  return { seats, state, enter, choose }
}

describe('optional library searches with varied Oracle wording (LS2)', () => {
  it('offers artifact cards with mana value 1 or less and reveals the one put into your hand (Trinket Mage)', () => {
    const game = table()
    game.enter('Trinket Mage', ['Sol Ring', 'Mind Stone', 'Ornithopter', 'Lightning Bolt'])
    const pending = game.seats[0].pendingLandcycling
    expect(pending).toMatchObject({ destination: 'hand', reveal: true })
    expect([...pending.candidateCardIds].sort()).toEqual(['library-0', 'library-2'])
    const result = game.choose('library-0')
    expect(result.events?.some((event: any) => event.type === 'card-revealed' && event.cardId === 'library-0')).toBe(true)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['library-0'])
    expect(game.seats[0].mainDeck).toHaveLength(3)
  })

  it('searches nothing when you decline "you may" (Trinket Mage)', () => {
    const game = table()
    game.enter('Trinket Mage', ['Sol Ring', 'Lightning Bolt'], 'no')
    expect(game.seats[0].pendingLandcycling).toBeFalsy()
    expect(game.seats[0].handCards).toEqual([])
  })

  it('puts a nonlegendary green creature card with mana value 3 or less onto the battlefield (Woodland Bellower)', () => {
    const game = table()
    // Gaddock Teeg is legendary; Thragtusk costs 5; Elite Vanguard isn't green.
    game.enter('Woodland Bellower', ['Llanowar Elves', 'Gaddock Teeg', 'Leatherback Baloth', 'Thragtusk', 'Elite Vanguard'])
    expect([...game.seats[0].pendingLandcycling.candidateCardIds].sort()).toEqual(['library-0', 'library-2'])
    game.choose('library-2')
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['entering', 'library-2'])
  })

  it('finds up to two creature cards with mana value 1 or less (Ranger of Eos)', () => {
    const game = table()
    game.enter('Ranger of Eos', ['Savannah Lions', 'Elite Vanguard', 'Grizzly Bears', 'Llanowar Elves'])
    expect([...game.seats[0].pendingLandcycling.candidateCardIds].sort()).toEqual(['library-0', 'library-1', 'library-3'])
    expect(game.choose('library-0')).toMatchObject({ moreChoices: true })
    game.choose('library-3')
    expect(game.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['library-0', 'library-3'])
  })
})
