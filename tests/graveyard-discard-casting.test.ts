import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KW2: Retrace (702.81) and Jump-start (702.133) on imported instants and
// sorceries: cast from the graveyard by discarding a land card / a card in
// addition to the other costs; a jump-started card is exiled as it leaves the stack.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Flame Jab', 'Worm Harvest', 'Direct Current', 'Radical Idea', 'Cancel',
    'Grizzly Bears', 'Mountain', 'Island'])
})

const emptyPool = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table(pool: Record<string, number>) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { ...emptyPool } }))
  seats[0].manaCounters = { ...emptyPool, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const inGraveyard = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].graveyardCards.push(card)
    return card
  }
  const inHand = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].handCards.push(card)
    return card
  }
  const castFromGraveyard = (card: any, sourceZone: string, discardCardId: string | undefined, targets: any = {},
    choices: any = {}) =>
    castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities,
      { sourceZone, ...(discardCardId ? { discardCardId } : {}), ...choices }) as any
  const ids = (zone: any[]) => zone.map((entry: any) => entry.id)
  return { seats, state, inGraveyard, inHand, castFromGraveyard, ids }
}

describe('casting from the graveyard by discarding a card', () => {
  it('casts a retrace spell from the graveyard by discarding a land, and it returns there (Flame Jab)', () => {
    const game = table({ red: 1 })
    const jab = game.inGraveyard('Flame Jab', 'jab')
    game.inHand('Mountain', 'land')
    expect(getCardSpellSummary(jab, game.seats)).toMatchObject({ retrace: true })
    const response = game.castFromGraveyard(jab, 'retrace', 'land', { targetSeatId: 2 })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].handCards).toEqual([])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['land'])
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['land', 'jab'])
  })

  it('needs a land card to discard for retrace', () => {
    const game = table({ red: 1 })
    const jab = game.inGraveyard('Flame Jab', 'jab')
    game.inHand('Grizzly Bears', 'bears')
    const refused = game.castFromGraveyard(jab, 'retrace', 'bears', { targetSeatId: 2 })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/land card/)
    expect(game.castFromGraveyard(jab, 'retrace', undefined, { targetSeatId: 2 }).ok).toBe(false)
    expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['jab'])
  })

  it('counts the discarded land as the retrace spell resolves (Worm Harvest)', () => {
    const game = table({ black: 3, colorless: 2 })
    const harvest = game.inGraveyard('Worm Harvest', 'harvest')
    game.inGraveyard('Mountain', 'old-land')
    game.inHand('Mountain', 'land')
    // {2}{B/G}{B/G}{B/G}, the hybrid symbols paid with black.
    const response = game.castFromGraveyard(harvest, 'retrace', 'land', {},
      { hybridManaPayments: ['black', 'black', 'black'] })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.filter((entry: any) => entry.name === 'Worm')).toHaveLength(2)
    expect(game.ids(game.seats[0].graveyardCards)).toContain('harvest')
  })

  it('jump-starts a spell from the graveyard by discarding any card, then exiles it (Direct Current)', () => {
    const game = table({ red: 3 })
    const current = game.inGraveyard('Direct Current', 'current')
    game.inHand('Grizzly Bears', 'bears')
    expect(getCardSpellSummary(current, game.seats)).toMatchObject({ jumpStart: true })
    // Without a card to discard, it can't be jump-started.
    expect(game.castFromGraveyard(current, 'jumpStart', undefined, { targetSeatId: 2 }).ok).toBe(false)
    const response = game.castFromGraveyard(current, 'jumpStart', 'bears', { targetSeatId: 2 })
    expect(response.ok, response.error).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bears'])
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['current'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bears'])
  })

  it('exiles a jump-started spell that is countered (Radical Idea)', () => {
    const game = table({ blue: 2, colorless: 1 })
    const idea = game.inGraveyard('Radical Idea', 'idea')
    game.inHand('Island', 'discard')
    const response = game.castFromGraveyard(idea, 'jumpStart', 'discard')
    expect(response.ok, response.error).toBe(true)
    const stackObjectId = game.state.stack.at(-1).id
    game.seats[1].manaCounters = { ...emptyPool, blue: 2, colorless: 1 }
    const cancel = { ...structuredClone(cards.get('Cancel')), id: 'cancel', ownerSeatId: 2 }
    game.seats[1].handCards.push(cancel)
    game.state.prioritySeatId = 2
    const counter: any = castSpell(game.seats, game.state, 2, cancel.id, getCardSpellDefinition(cancel),
      { stackObjectId }, getBattlefieldTriggeredAbilities)
    expect(counter.ok, counter.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['idea'])
    expect(game.seats[0].graveyardCards.map((entry: any) => entry.id)).toEqual(['discard'])
  })
})
