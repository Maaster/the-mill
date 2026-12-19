import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LB3: digs through a target player's library: "look at the top N cards of
// target player's library", "target player reveals the top N cards of their
// library"; you choose and order.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Eye Spy', 'Cruel Fate', 'Bamboozle', 'Lurking Informant', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Seat 2's library, top card first.
  const library = (count: number) => {
    seats[1].mainDeck = Array.from({ length: count }, (_, index) => copy(index % 2 ? 'Island' : 'Forest', `top-${index}`, 2)).reverse()
  }
  const topFirst = (seat: any) => [...seat.mainDeck].reverse().map((card: any) => card.id)
  const decisions: any[] = []
  const answer = (choice: object) => {
    decisions.push(state.pendingKeywordChoice?.decision)
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(answered.ok, answered.error).toBe(true)
    return answered
  }
  const cast = (name: string) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    return resolved
  }
  return { seats, state, copy, library, topFirst, decisions, answer, cast }
}

describe('digging through a target player\'s library (LB3)', () => {
  it('looks at the top card of target player\'s library and may put it into their graveyard (Eye Spy)', () => {
    const mill = table()
    mill.library(3)
    mill.cast('Eye Spy')
    // You see the card as the choice; putting it into the graveyard is optional.
    expect(mill.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: 1, min: 0 })
    expect(mill.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['top-0'])
    mill.answer({ cardIds: ['top-0'] })
    expect(mill.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['top-0'])
    expect(mill.topFirst(mill.seats[1])).toEqual(['top-1', 'top-2'])

    const keep = table()
    keep.library(3)
    keep.cast('Eye Spy')
    keep.answer({ cardIds: [] })
    expect(keep.seats[1].graveyardCards).toEqual([])
    expect(keep.topFirst(keep.seats[1])).toEqual(['top-0', 'top-1', 'top-2'])
  })

  it('puts one of the top five into the opponent\'s graveyard and the rest back in your order (Cruel Fate)', () => {
    const game = table()
    game.library(6)
    game.cast('Cruel Fate')
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseObjects', min: 1, max: 1 })
    game.answer({ cardIds: ['top-2'] })
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 1 })
    // The first goes on top.
    game.answer({ values: ['top-4', 'top-0', 'top-3', 'top-1'] })
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['top-2'])
    expect(game.topFirst(game.seats[1])).toEqual(['top-4', 'top-0', 'top-3', 'top-1', 'top-5'])
    // Your library and graveyard are untouched but for the spell.
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['spell'])
  })

  it('reveals the top four, you choose two for their graveyard (Bamboozle)', () => {
    const game = table()
    game.library(5)
    const resolved = game.cast('Bamboozle')
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseObjects', min: 2, max: 2 })
    const chosen = game.answer({ cardIds: ['top-0', 'top-3'] })
    const ordered = game.answer({ values: ['top-2', 'top-1'] })
    const revealed = [resolved, chosen, ordered].flatMap((result: any) => result.events ?? [])
      .filter((event: any) => event.type === 'card-revealed')
    expect(revealed.map((event: any) => event.cardId)).toEqual(['top-0', 'top-1', 'top-2', 'top-3'])
    expect(revealed.every((event: any) => event.seatId === 2)).toBe(true)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id).sort()).toEqual(['top-0', 'top-3'])
    expect(game.topFirst(game.seats[1])).toEqual(['top-2', 'top-1', 'top-4'])
  })

  it('works as an activated ability with a player target (Lurking Informant)', () => {
    const game = table()
    game.library(2)
    game.seats[0].battlefieldCards.push(game.copy('Lurking Informant', 'informant'))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'informant', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    const resolved: any = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    game.answer({ cardIds: ['top-0'] })
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['top-0'])
    expect(game.seats[0].battlefieldCards[0].rotation).toBe(90)
  })
})
