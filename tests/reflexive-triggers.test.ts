import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RF1: "you may pay {2}{R}. When you do, it deals 3 damage to any target"
// (603.12): the reflexive trigger goes on the stack after the payment, as a
// stack object of its own, and its target is chosen then.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Sparktongue Dragon', 'Cornered Crook', 'Felothar, Dawn of the Abzan', 'Grizzly Bears',
    'Sol Ring', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveOne = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const answer = (response: Record<string, unknown>) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, response)
    expect(answered.ok, answered.error).toBe(true)
  }
  const put = (name: string, id: string, ownerSeatId = 1) => {
    const card = copy(name, id, ownerSeatId)
    seats[ownerSeatId - 1].battlefieldCards.push(card)
    return card
  }
  const enters = (id: string) => {
    const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  }
  return { seats, state, resolveOne, answer, put, enters }
}

describe('reflexive triggered abilities (RF1)', () => {
  it('puts "when you do" on the stack after the payment and chooses its target then (Sparktongue Dragon)', () => {
    const game = table()
    game.put('Sparktongue Dragon', 'dragon')
    game.seats[0].manaCounters = { ...game.seats[0].manaCounters, red: 1, colorless: 2 }
    game.enters('dragon')
    // The enters trigger has no target of its own.
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.state.stack).toHaveLength(1)
    game.resolveOne()
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'payCost' })
    game.answer({ value: 'pay' })
    expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
    // The reflexive trigger is a new stack object; its target is chosen as it is put there.
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption' })
    expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value)).toEqual(['1', '2', 'dragon'])
    game.answer({ value: '2' })
    expect(game.state.stack).toHaveLength(1)
    expect(game.seats[1].lifeTotal).toBe(20)
    game.resolveOne()
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.state.stack).toHaveLength(0)
  })

  it('does nothing when the payment is declined (Sparktongue Dragon)', () => {
    const game = table()
    game.put('Sparktongue Dragon', 'dragon')
    game.seats[0].manaCounters = { ...game.seats[0].manaCounters, red: 1, colorless: 2 }
    game.enters('dragon')
    game.resolveOne()
    game.answer({ value: 'decline' })
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.state.stack).toHaveLength(0)
    expect(game.seats[1].lifeTotal).toBe(20)
    expect(game.seats[0].manaCounters).toMatchObject({ red: 1, colorless: 2 })
  })

  it('sacrifices an artifact, then deals 3 damage to the creature chosen for the reflexive trigger (Cornered Crook)', () => {
    const game = table()
    game.put('Cornered Crook', 'crook')
    game.put('Sol Ring', 'ring')
    const bears = game.put('Grizzly Bears', 'bears', 2)
    game.enters('crook')
    game.resolveOne()
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects' })
    game.answer({ cardIds: ['ring'] })
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['ring'])
    game.answer({ value: 'bears' })
    game.resolveOne()
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).not.toContain('bears')
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual([bears.id])
  })

  it('puts an untargeted reflexive trigger on the stack after the sacrifice (Felothar)', () => {
    const game = table()
    const felothar = game.put('Felothar, Dawn of the Abzan', 'felothar')
    const bears = game.put('Grizzly Bears', 'bears')
    game.put('Sol Ring', 'ring')
    game.enters('felothar')
    game.resolveOne()
    game.answer({ cardIds: ['ring'] })
    expect(game.state.stack).toHaveLength(1)
    expect(bears.plusOneCounters ?? 0).toBe(0)
    game.resolveOne()
    expect(bears.plusOneCounters).toBe(1)
    expect(felothar.plusOneCounters).toBe(1)
  })
})
