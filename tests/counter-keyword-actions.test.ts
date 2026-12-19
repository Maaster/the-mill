import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Counter keyword actions (K2): Bolster, Support, Adapt, Monstrosity.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dromoka\'s Gift', 'Lead by Example', 'Skitter Eel', 'Ill-Tempered Cyclops',
    'Grizzly Bears', 'Llanowar Elves', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, choices: Record<string, unknown> = {}) => {
    const card = copy(name, 'spell', 1)
    seats[0].handCards.push(card)
    const casted = castSpell(seats, state, 1, 'spell', getCardSpellDefinition(card), choices, [], {})
    expect(casted.ok, casted.error).toBe(true)
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const activate = (cardId: string) => {
    const activated = activateLandAbility(seats, state, 1, cardId, 0)
    expect(activated.ok, activated.error).toBe(true)
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, put, cast, activate }
}

describe('counter keyword actions', () => {
  it('bolsters the creature with the least toughness, asking only between ties (Dromoka\'s Gift)', () => {
    const game = table()
    const elf = game.put(0, 'Llanowar Elves', 'elf')
    const bear = game.put(0, 'Grizzly Bears', 'bear')
    game.put(1, 'Llanowar Elves', 'their-elf')
    game.cast('Dromoka\'s Gift')
    expect(elf.plusOneCounters).toBe(4)
    expect(bear.plusOneCounters ?? 0).toBe(0)
    // Two creatures tied at toughness 2: you choose.
    const tied = table()
    tied.put(0, 'Grizzly Bears', 'bear-1')
    const second = tied.put(0, 'Grizzly Bears', 'bear-2')
    tied.cast('Dromoka\'s Gift')
    expect(tied.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', min: 1, max: 1 })
    expect(resolvePendingKeywordChoice(tied.seats, tied.state, 1, { cardIds: ['bear-2'] }).ok).toBe(true)
    expect(second.plusOneCounters).toBe(4)
  })

  it('supports up to two target creatures (Lead by Example)', () => {
    const game = table()
    const bear = game.put(0, 'Grizzly Bears', 'bear')
    const giant = game.put(1, 'Hill Giant', 'giant')
    game.cast('Lead by Example', { targetCardIds: ['bear', 'giant'] })
    expect(bear.plusOneCounters).toBe(1)
    expect(giant.plusOneCounters).toBe(1)
  })

  it('adapts only without +1/+1 counters (Skitter Eel)', () => {
    const game = table()
    const eel = game.put(0, 'Skitter Eel', 'eel')
    game.activate('eel')
    expect(eel.plusOneCounters).toBe(2)
    game.activate('eel')
    expect(eel.plusOneCounters).toBe(2)
  })

  it('becomes monstrous once (Ill-Tempered Cyclops)', () => {
    const game = table()
    const cyclops = game.put(0, 'Ill-Tempered Cyclops', 'cyclops')
    game.activate('cyclops')
    expect(cyclops.plusOneCounters).toBe(3)
    game.activate('cyclops')
    expect(cyclops.plusOneCounters).toBe(3)
  })
})
