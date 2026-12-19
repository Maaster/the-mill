import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MZ1: "Then discard two cards unless you discard an artifact card": the
// discarding player discards one card of that kind, or two cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Thirst for Knowledge', 'Compulsive Research', 'Steamcore Scholar', 'Wrench Mind',
    'Sol Ring', 'Forest', 'Grizzly Bears', 'Lightning Bolt', 'Wind Drake'])
})

function table(library: [string, string][], hand: [string, string][], seatId = 1) {
  const copy = (name: string, id: string, owner = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: owner,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const seat = seats[seatId - 1]
  seat.mainDeck = library.map(([name, id]) => copy(name, id, seatId))
  seat.handCards = hand.map(([name, id]) => copy(name, id, seatId))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, options = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), options, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, cast, resolve, ids }
}

const library: [string, string][] = [['Forest', 'f1'], ['Grizzly Bears', 'bears'], ['Lightning Bolt', 'bolt']]

describe('discard two cards unless you discard a card of a kind', () => {
  it('discards only the artifact card when one is chosen (Thirst for Knowledge)', () => {
    const game = table(library, [['Sol Ring', 'ring']])
    game.cast('Thirst for Knowledge', 'thirst')
    game.resolve()
    expect(game.seats[0].handCards).toHaveLength(4)
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: 1 })
    expect(decision.options.map((option: any) => option.id)).toEqual(['ring'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['ring'] }).ok).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['ring', 'thirst'])
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(game.state.pendingKeywordChoice).toBeFalsy()
  })

  it('discards two cards when no artifact card is chosen (Thirst for Knowledge)', () => {
    const game = table(library, [['Sol Ring', 'ring']])
    game.cast('Thirst for Knowledge', 'thirst')
    game.resolve()
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: [] }).ok).toBe(true)
    for (const id of ['bears', 'ring']) {
      const decision = game.state.pendingKeywordChoice?.decision
      expect(decision).toMatchObject({ type: 'chooseOption', chooserSeatId: 1 })
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: id }).ok).toBe(true)
    }
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bears', 'ring', 'thirst'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['bolt', 'f1'])
  })

  it('lets the targeted player discard a land card (Compulsive Research)', () => {
    const game = table(library, [], 2)
    game.cast('Compulsive Research', 'research', { targetSeatId: 2 })
    game.resolve()
    expect(game.seats[1].handCards).toHaveLength(3)
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: 2 })
    expect(decision.options.map((option: any) => option.id)).toEqual(['f1'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { cardIds: ['f1'] }).ok).toBe(true)
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['f1'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['bears', 'bolt'])
  })

  it('makes the targeted player discard two cards unless they discard an artifact (Wrench Mind)', () => {
    const game = table([], [['Grizzly Bears', 'bears'], ['Lightning Bolt', 'bolt'], ['Forest', 'f1']], 2)
    game.cast('Wrench Mind', 'wrench', { targetSeatId: 2 })
    game.resolve()
    // No artifact card in hand: nothing to choose, two cards are discarded.
    const first = game.state.pendingKeywordChoice?.decision
    if (first?.type === 'chooseObjects') {
      expect(first.options).toHaveLength(0)
      expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { cardIds: [] }).ok).toBe(true)
    }
    for (const id of ['bears', 'bolt']) {
      expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption', chooserSeatId: 2 })
      expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { value: id }).ok).toBe(true)
    }
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bears', 'bolt'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['f1'])
  })

  it('counts a creature card with flying in hand (Steamcore Scholar)', () => {
    const game = table(library, [['Wind Drake', 'drake'], ['Grizzly Bears', 'bears2']])
    game.cast('Steamcore Scholar', 'scholar')
    game.resolve()
    game.resolve()
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: 1 })
    // The drawn Lightning Bolt is an instant; Grizzly Bears has no flying.
    expect(game.ids(game.seats[0].handCards)).toContain('bears2')
    expect(decision.options.map((option: any) => option.id).sort()).toEqual(['bolt', 'drake'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['drake'] }).ok).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['drake'])
  })
})
