import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CX3: "Choose a color. Searing Rays deals damage to each player equal to the
// number of creatures of that color that player controls." and "Choose one. If
// you control a commander as you cast this spell, you may choose both." with
// a conditional mode count (Drown in Dreams).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Searing Rays', 'Drown in Dreams', 'Grizzly Bears', 'Llanowar Elves', 'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string, extra: any = {}) => {
    seats[seat - 1].battlefieldCards.push({ ...copy(name, id, seat), ...extra })
  }
  const cast = (name: string, targets: any, options: any = {}) => {
    const spell = copy(name, name, 1)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, options) as any
  }
  const resolveAll = (answers: any[] = []) => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const response = resolvePendingKeywordChoice(seats, state, state.pendingKeywordChoice.chooserSeatId, answers.shift())
        expect(response.ok, response.error).toBe(true)
        continue
      }
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
  }
  return { seats, state, put, cast, resolveAll }
}

describe('a chosen color counted for each player (Searing Rays)', () => {
  it('deals each player damage equal to the creatures of that color they control', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears-1')
    game.put(2, 'Grizzly Bears', 'bears-2')
    game.put(2, 'Llanowar Elves', 'elves-2')
    game.put(2, 'Hill Giant', 'giant-2')
    expect(game.cast('Searing Rays', {}).ok).toBe(true)
    game.resolveAll([{ value: 'green' }])
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([19, 18])
  })
})

describe('"you may choose both" if you control a commander (Drown in Dreams)', () => {
  it('allows one mode without a commander, both with one', () => {
    const game = table()
    const both = { modeIndexes: [0, 1], xValue: 2 }
    expect(game.cast('Drown in Dreams', { targetSeatId: 2 }, both).ok).toBe(false)
    game.seats[0].handCards = []
    game.put(1, 'Grizzly Bears', 'commander')
    game.seats[0].commanderCard = { id: 'commander', name: 'Grizzly Bears' }
    const response = game.cast('Drown in Dreams', {}, { ...both, modeTargets: { 0: { targetSeatId: 1 }, 1: { targetSeatId: 2 } } })
    expect(response.ok, response.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[1].graveyardCards).toHaveLength(4)
  })
})
