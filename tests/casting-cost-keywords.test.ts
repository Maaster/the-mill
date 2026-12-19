import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KW1: Delve (702.66), Improvise (702.126) and Undaunted (702.125) on imported
// instants and sorceries, read from the card's catalog keywords as it's cast.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Treasure Cruise', 'Murderous Cut', 'Universal Surveillance', 'Sublime Exhalation',
    'Grizzly Bears', 'Sol Ring', 'Island', 'Forest'])
})

const emptyPool = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table(pool: Record<string, number>, seatCount = 2) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = Array.from({ length: seatCount }, (_, index) => index + 1).map((id) => ({ id,
    resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { ...emptyPool } }))
  seats[0].manaCounters = { ...emptyPool, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}, choices: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      choices) as any
  }
  const graveyard = (count: number) => {
    for (let index = 0; index < count; index += 1) seats[0].graveyardCards.push(copy('Forest', `dead-${index}`))
    return seats[0].graveyardCards.map((entry: any) => entry.id)
  }
  return { seats, state, copy, cast, graveyard }
}

describe('casting cost keywords on imported spells', () => {
  it('exiles graveyard cards to pay for generic mana with delve (Treasure Cruise)', () => {
    const game = table({ blue: 1 })
    const exiled = game.graveyard(7)
    expect(getCardSpellSummary(game.copy('Treasure Cruise', 'summary'), game.seats)).toMatchObject({ delve: true })
    const response = game.cast('Treasure Cruise', 'cruise', {}, { delveCardIds: exiled })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].graveyardCards).toEqual([])
    expect(game.seats[0].exileCards.map((entry: any) => entry.id)).toEqual(expect.arrayContaining(exiled))
    expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(3)
  })

  it('pays the rest with mana, and never more generic than the cost (Murderous Cut)', () => {
    const short = table({ black: 1, colorless: 1 })
    short.seats[1].battlefieldCards.push(short.copy('Grizzly Bears', 'bears', 2))
    const partial = short.graveyard(2)
    // {4}{B}: two cards and {1}{B} leave {1} unpaid.
    const refused = short.cast('Murderous Cut', 'cut', { targetCardId: 'bears' }, { delveCardIds: partial })
    expect(refused.ok).toBe(false)
    expect(short.seats[0].graveyardCards).toHaveLength(2)

    const tooMany = table({ black: 1 })
    tooMany.seats[1].battlefieldCards.push(tooMany.copy('Grizzly Bears', 'bears', 2))
    expect(tooMany.cast('Murderous Cut', 'cut', { targetCardId: 'bears' }, { delveCardIds: tooMany.graveyard(5) }).ok)
      .toBe(false)

    const game = table({ black: 1, colorless: 1 })
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    const response = game.cast('Murderous Cut', 'cut', { targetCardId: 'bears' }, { delveCardIds: game.graveyard(3) })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].exileCards).toHaveLength(3)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].graveyardCards.map((entry: any) => entry.id)).toContain('bears')
  })

  it('taps untapped artifacts to pay for generic mana with improvise, X included (Universal Surveillance)', () => {
    const game = table({ blue: 3 })
    for (const id of ['ring-1', 'ring-2']) game.seats[0].battlefieldCards.push(game.copy('Sol Ring', id))
    expect(getCardSpellSummary(game.copy('Universal Surveillance', 'summary'), game.seats)).toMatchObject({ improvise: true })
    // {X}{U}{U}{U} with X = 2: both Sol Rings pay for X.
    const response = game.cast('Universal Surveillance', 'surveillance', {},
      { xValue: 2, improviseCardIds: ['ring-1', 'ring-2'] })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].battlefieldCards.every((entry: any) => entry.rotation === 90)).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(2)

    // A tapped artifact can't pay.
    const tapped = table({ blue: 3 })
    tapped.seats[0].battlefieldCards.push({ ...tapped.copy('Sol Ring', 'ring'), rotation: 90 })
    expect(tapped.cast('Universal Surveillance', 'surveillance', {}, { xValue: 1, improviseCardIds: ['ring'] }).ok)
      .toBe(false)
  })

  it('costs {1} less for each opponent with undaunted (Sublime Exhalation)', () => {
    // {6}{W} with one opponent: {5}{W}.
    const duel = table({ white: 1, colorless: 4 })
    expect(duel.cast('Sublime Exhalation', 'exhalation').ok).toBe(false)
    const paid = table({ white: 1, colorless: 5 })
    const response = paid.cast('Sublime Exhalation', 'exhalation')
    expect(response.ok, response.error).toBe(true)
    expect(Object.values(paid.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)

    // Four players, one of them out of the game: two opponents, {4}{W}.
    const multiplayer = table({ white: 1, colorless: 4 }, 4)
    multiplayer.seats[3].isEliminated = true
    multiplayer.seats[1].battlefieldCards.push(multiplayer.copy('Grizzly Bears', 'bears', 2))
    const cast = multiplayer.cast('Sublime Exhalation', 'exhalation')
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(multiplayer.seats, multiplayer.state).ok).toBe(true)
    expect(multiplayer.seats[1].graveyardCards.map((entry: any) => entry.id)).toContain('bears')
  })
})
