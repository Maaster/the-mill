import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardSpellDefinition, getCardSpellSummary }
  from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateKeywordAbility, createRulesRuntimeState, resolveTopOfStack } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PZ2: keywords a permanent grants to cards in your graveyard: unearth,
// flashback at the card's mana cost, retrace and escape.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Sedris, the Traitor King', 'Lier, Disciple of the Drowned', 'Return the Past',
    'Deeproot Historian', 'Underworld Breach', 'Grizzly Bears', 'Lightning Bolt', 'Merfolk Looter', 'Island', 'Mountain'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const pool = (seatId: number, mana: Record<string, number>) => {
    seats[seatId - 1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }
  const castFromGraveyard = (seatId: number, id: string, sourceZone: string, targets: any = {}, choices: any = {}) => {
    const card = seats[seatId - 1].graveyardCards.find((entry: any) => entry.id === id)
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities,
      { sourceZone, ...choices }) as any
  }
  const resolve = () => {
    while (state.stack.length) {
      const result: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      if (!result.ok) throw new Error(result.error)
    }
  }
  return { seats, state, copy, pool, castFromGraveyard, resolve }
}

describe('keywords granted to cards in your graveyard', () => {
  it('gives creature cards in your graveyard unearth {2}{B} (Sedris, the Traitor King)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sedris, the Traitor King', 'sedris'))
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Lightning Bolt', 'bolt'))
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    const summary = (id: string) => getCardKeywordAbilitySummary(
      game.seats.flatMap((seat) => seat.graveyardCards).find((card: any) => card.id === id), game.seats)
    expect(summary('bears')?.unearth).toMatchObject({ keyword: 'Unearth', manaCost: { generic: 2, black: 1 } })
    expect(summary('bolt')?.unearth).toBeUndefined()
    expect(summary('their-bears')?.unearth).toBeUndefined()
    game.pool(1, { black: 3 })
    const response: any = activateKeywordAbility(game.seats, game.state, 1, 'bears', 'unearth')
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    const bears = game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears')
    expect(bears).toBeTruthy()
    expect(game.seats[0].manaCounters.black).toBe(0)
    // Without Sedris there is no unearth.
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'sedris')
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears-2'))
    expect(summary('bears-2')?.unearth).toBeUndefined()
  })

  it('gives instants and sorceries in your graveyard flashback at their mana cost (Lier, Disciple of the Drowned)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Lier, Disciple of the Drowned', 'lier'))
    game.seats[0].graveyardCards.push(game.copy('Lightning Bolt', 'bolt'))
    game.seats[1].graveyardCards.push(game.copy('Lightning Bolt', 'their-bolt', 2))
    const bolt = game.seats[0].graveyardCards[0]
    expect(getCardSpellSummary(bolt, game.seats, game.state, 1)?.flashback).toBe(true)
    expect(getCardSpellSummary(game.seats[1].graveyardCards[0], game.seats, game.state, 2)?.flashback).toBeFalsy()
    game.pool(1, { red: 1 })
    const response = game.castFromGraveyard(1, 'bolt', 'graveyard', { targetSeatId: 2 })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(37)
    // Flashback exiles it.
    expect(game.seats[0].exileCards.some((card: any) => card.id === 'bolt')).toBe(true)
    expect(game.castFromGraveyard(2, 'their-bolt', 'graveyard', { targetSeatId: 1 }).ok).toBe(false)
  })

  it('gives flashback only during your turn (Return the Past)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Return the Past', 'past'))
    game.seats[0].graveyardCards.push(game.copy('Lightning Bolt', 'bolt'))
    game.pool(1, { red: 1 })
    game.state.activeSeatId = 2
    expect(game.castFromGraveyard(1, 'bolt', 'graveyard', { targetSeatId: 2 }).ok).toBe(false)
    game.state.activeSeatId = 1
    const response = game.castFromGraveyard(1, 'bolt', 'graveyard', { targetSeatId: 2 })
    expect(response.ok, response.error).toBe(true)
  })

  it('gives Merfolk cards in your graveyard retrace (Deeproot Historian)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Deeproot Historian', 'historian'))
    game.seats[0].graveyardCards.push(game.copy('Merfolk Looter', 'looter'), game.copy('Grizzly Bears', 'bears'))
    game.seats[0].handCards.push(game.copy('Mountain', 'mountain'))
    expect(getCardSpellSummary(game.seats[0].graveyardCards[0], game.seats, game.state, 1)?.retrace).toBe(true)
    expect(getCardSpellSummary(game.seats[0].graveyardCards[1], game.seats, game.state, 1)?.retrace).toBeFalsy()
    game.pool(1, { blue: 1, green: 2 })
    expect(game.castFromGraveyard(1, 'bears', 'retrace', {}, { discardCardId: 'mountain' }).ok).toBe(false)
    const response = game.castFromGraveyard(1, 'looter', 'retrace', {}, { discardCardId: 'mountain' })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'looter')).toBe(true)
    expect(game.seats[0].graveyardCards.some((card: any) => card.id === 'mountain')).toBe(true)
  })

  it('gives nonland cards in your graveyard escape for their mana cost and three other cards (Underworld Breach)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Underworld Breach', 'breach'))
    game.seats[0].graveyardCards.push(game.copy('Lightning Bolt', 'bolt'), game.copy('Island', 'g-1'),
      game.copy('Island', 'g-2'), game.copy('Island', 'g-3'))
    expect(getCardSpellSummary(game.seats[0].graveyardCards[0], game.seats, game.state, 1))
      .toMatchObject({ escapeCost: { red: 1 }, escapeExileCount: 3 })
    expect(getCardSpellSummary(game.seats[0].graveyardCards[1], game.seats, game.state, 1)?.escapeCost).toBeUndefined()
    game.pool(1, { red: 1 })
    expect(game.castFromGraveyard(1, 'bolt', 'escape', { targetSeatId: 2 }, { escapeCardIds: ['g-1', 'g-2'] }).ok).toBe(false)
    const response = game.castFromGraveyard(1, 'bolt', 'escape', { targetSeatId: 2 }, { escapeCardIds: ['g-1', 'g-2', 'g-3'] })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(37)
    expect(game.seats[0].exileCards.map((card: any) => card.id).sort()).toEqual(['g-1', 'g-2', 'g-3'])
    // An escaped spell goes back to the graveyard (702.138).
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['bolt'])
  })
})
