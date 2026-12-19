import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CQ3: "target player shuffles their library" (Boggart Forager) and "one into
// your hand, one on top, one on the bottom" (Telling Time, Moment of Truth).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Boggart Forager', 'Telling Time', 'Moment of Truth', 'Forest', 'Island', 'Plains',
    'Mountain', 'Swamp'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const names = ['Forest', 'Island', 'Plains', 'Mountain', 'Swamp']
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    // library-N-1 is the bottom card, library-N-5 the top.
    mainDeck: names.map((name, index) => copy(name, `library-${id}-${index + 1}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const cast = (name: string) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    const result: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const choose = (cardIds: string[]) => {
    const pending = state.pendingKeywordChoice
    expect(pending?.decision?.type).toBe('chooseObjects')
    const response: any = resolvePendingKeywordChoice(seats, state, 1, { cardIds })
    expect(response.ok, response.error).toBe(true)
    return pending.decision
  }
  const ids = (list: any[]) => list.map((card) => card.id)
  return { seats, state, copy, resolve, cast, choose, ids }
}

describe('shuffling a library', () => {
  it("shuffles the target player's library (Boggart Forager)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Boggart Forager', 'forager'))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'forager', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    // The cost sacrificed it.
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('forager')
    const before = game.ids(game.seats[1].mainDeck)
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(resolved.events?.some((event: any) => event.type === 'library-shuffled' && event.seatId === 2)).toBe(true)
    expect([...game.ids(game.seats[1].mainDeck)].sort()).toEqual([...before].sort())
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['library-1-1', 'library-1-2', 'library-1-3', 'library-1-4', 'library-1-5'])
  })
})

describe('one card to each place, without reordering in between', () => {
  it('puts one card into your hand, one on top and one on the bottom (Telling Time)', () => {
    const game = table()
    game.cast('Telling Time')
    // The top three: Swamp (5), Mountain (4), Plains (3).
    expect(game.choose(['library-1-4']).options.map((option: any) => option.id).sort())
      .toEqual(['library-1-3', 'library-1-4', 'library-1-5'])
    // The other two are offered again, unreordered: choose the one for the top.
    expect(game.choose(['library-1-3']).options.map((option: any) => option.id).sort()).toEqual(['library-1-3', 'library-1-5'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['library-1-4'])
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['library-1-5', 'library-1-1', 'library-1-2', 'library-1-3'])
  })

  it('puts one into your hand, one into your graveyard and one on the bottom (Moment of Truth)', () => {
    const game = table()
    game.cast('Moment of Truth')
    game.choose(['library-1-5'])
    game.choose(['library-1-3'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['library-1-5'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(expect.arrayContaining(['library-1-3', 'spell']))
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['library-1-4', 'library-1-1', 'library-1-2'])
  })
})
