import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CX4: Monomania ("Target player chooses a card in their hand and discards
// the rest."), Mandate of Abaddon (power less than the target's), Celestial
// Judgment (one creature kept per different power) and Lim-Dûl's Hex (each
// player pays {B} or {3}, or is dealt 1 damage).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Monomania', 'Mandate of Abaddon', 'Celestial Judgment', "Lim-Dûl's Hex", 'Grizzly Bears',
    'Hill Giant', 'Llanowar Elves', 'Craw Wurm', 'Island', 'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    seats[seat - 1].battlefieldCards.push(copy(name, id, seat))
  }
  const hand = (seat: number, name: string, id: string) => {
    seats[seat - 1].handCards.push(copy(name, id, seat))
  }
  const cast = (name: string, targets: any = {}) => {
    hand(1, name, name)
    const spell = seats[0].handCards.find((card: any) => card.id === name)
    const response: any = castSpell(seats, state, 1, name, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  // Resolve, answering each decision in turn; returns the decisions.
  const resolveAll = (answers: any[] = []) => {
    const decisions: any[] = []
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        decisions.push(choice.decision)
        const response = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, answers.shift())
        expect(response.ok, response.error).toBe(true)
        continue
      }
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    expect(answers).toEqual([])
    return decisions
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, put, hand, cast, resolveAll, ids }
}

describe('a target\'s choice', () => {
  it('has the target player keep the card they choose and discard the rest (Monomania)', () => {
    const game = table()
    game.hand(2, 'Island', 'island-2')
    game.hand(2, 'Lightning Bolt', 'bolt-2')
    game.hand(2, 'Grizzly Bears', 'bears-2')
    game.cast('Monomania', { targetSeatId: 2 })
    const decisions = game.resolveAll([{ cardIds: ['bolt-2'] }])
    expect(decisions[0]).toMatchObject({ type: 'chooseObjects', chooserSeatId: 2, min: 1, max: 1 })
    expect(game.ids(game.seats[1].handCards)).toEqual(['bolt-2'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bears-2', 'island-2'])
  })

  it('destroys every creature with less power than the target, not the target (Mandate of Abaddon)', () => {
    const game = table()
    game.put(1, 'Hill Giant', 'giant-1')
    game.put(1, 'Llanowar Elves', 'elves-1')
    game.put(2, 'Grizzly Bears', 'bears-2')
    game.put(2, 'Craw Wurm', 'wurm-2')
    game.put(2, 'Hill Giant', 'giant-2')
    game.cast('Mandate of Abaddon', { targetCardId: 'giant-1' })
    game.resolveAll()
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['giant-1'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['giant-2', 'wurm-2'])
  })
})

describe('one creature kept for each different power (Celestial Judgment)', () => {
  it('asks only where several creatures share a power, and destroys the rest', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears-1')
    game.put(2, 'Grizzly Bears', 'bears-2')
    game.put(2, 'Llanowar Elves', 'elves-2')
    game.put(2, 'Craw Wurm', 'wurm-2')
    game.cast('Celestial Judgment')
    const decisions = game.resolveAll([{ cardIds: ['bears-2'] }])
    expect(decisions).toHaveLength(1)
    expect(decisions[0].options.map((option: any) => option.id).sort()).toEqual(['bears-1', 'bears-2'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual([])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears-2', 'elves-2', 'wurm-2'])
  })
})

describe('payments chosen by each player (Lim-Dûl\'s Hex)', () => {
  it('deals 1 damage to each player who pays neither {B} nor {3}', () => {
    const game = table()
    game.put(1, "Lim-Dûl's Hex", 'hex')
    game.state.step = 'upkeep'
    const event = { type: 'upkeep-begins', cardId: 'hex', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    // You decline {B} and pay {3}; the opponent declines both.
    const decisions = game.resolveAll([{ value: 'decline' }, { value: 'pay' }, { value: 'decline' }, { value: 'decline' }])
    expect(decisions.map((decision: any) => [decision.type, decision.chooserSeatId])).toEqual([['payCost', 1], ['payCost', 1],
      ['payCost', 2], ['payCost', 2]])
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 19])
    expect(game.seats[0].manaCounters.colorless + game.seats[0].manaCounters.white + game.seats[0].manaCounters.blue
      + game.seats[0].manaCounters.black + game.seats[0].manaCounters.red + game.seats[0].manaCounters.green).toBe(51)
  })
})
