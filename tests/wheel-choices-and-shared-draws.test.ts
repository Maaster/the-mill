import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DX4: "each player may discard their hand and draw N cards" (Snort, Ruin
// Grinder), "you and that player each draw" (Diviner Spirit) and "each other
// player draws a card" (Words of Wisdom).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Snort', 'Ruin Grinder', 'Diviner Spirit', 'Words of Wisdom', 'Island'])
})

function table(players = 2) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = Array.from({ length: players }, (_, index) => index + 1).map((id) => ({ id, resumeToken: `seat-${id}`,
    lifeTotal: 20, occupied: true, battlefieldCards: [], graveyardCards: [], exileCards: [],
    handCards: [1, 2].map((index) => copy('Island', `hand-${id}-${index}`, id)),
    mainDeck: Array.from({ length: 10 }, (_, index) => copy('Island', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const chooser = () => state.pendingKeywordChoice?.decision?.chooserSeatId ?? state.pendingKeywordChoice?.chooserSeatId
  const answer = (seatId: number, value: string) => {
    expect(chooser()).toBe(seatId)
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, { value })
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const cast = (name: string) => {
    const spell = copy(name, `${name}-card`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
  }
  return { seats, state, copy, resolve, chooser, answer, cast }
}

describe('each player may discard their hand and draw (DX4)', () => {
  it('asks each player in turn order, and only those who do discard, draw and are dealt damage (Snort)', () => {
    const game = table(3)
    game.cast('Snort')
    game.resolve()
    game.answer(1, 'yes')
    game.answer(2, 'no')
    game.answer(3, 'yes')
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    // You discarded two Islands and drew five; seat 2 kept its hand.
    expect(game.seats[0].handCards).toHaveLength(5)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['hand-1-1', 'hand-1-2']))
    expect(game.seats[1].handCards.map((card: any) => card.id)).toEqual(['hand-2-1', 'hand-2-2'])
    expect(game.seats[2].handCards).toHaveLength(5)
    expect(game.seats[2].graveyardCards).toHaveLength(2)
    // Only the opponent who discarded is dealt 5 damage; not you.
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20, 15])
  })

  it('lets a player with an empty hand choose to and draw (Ruin Grinder)', () => {
    const game = table()
    game.seats[1].handCards = []
    const grinder = game.copy('Ruin Grinder', 'grinder')
    game.seats[0].graveyardCards.push(grinder)
    const event = { type: 'creature-died', cardId: 'grinder', name: 'Ruin Grinder', typeLine: grinder.type_line,
      seatId: 1, ownerSeatId: 1, destination: 'graveyard' }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    game.answer(1, 'no')
    game.answer(2, 'yes')
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[1].handCards).toHaveLength(7)
  })
})

describe('shared draws (DX4)', () => {
  it('has you and the damaged player each draw that many cards (Diviner Spirit)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Diviner Spirit', 'spirit'))
    const event = { type: 'damage-dealt', sourceCardId: 'spirit', seatId: 1, targetSeatId: 2, amount: 2, combatDamage: true }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    game.resolve()
    expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([4, 4])
  })

  it('has you draw two and each other player one (Words of Wisdom)', () => {
    const game = table(3)
    game.cast('Words of Wisdom')
    game.resolve()
    expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([4, 3, 3])
  })
})
