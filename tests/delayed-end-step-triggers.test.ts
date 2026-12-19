import { describe, expect, it } from 'vitest'
import { queueTriggeredAbilities, resolveTopOfStack } from '../server/rules-engine.mjs'
import { createCreatureFixture, createSeatFixtures, createTurnStateFixture } from './support/game-fixtures'

// #332: "exile it / return it / destroy it at the beginning of the next end
// step" don't target (rules 115.1, 603.7): shroud, hexproof and protection
// don't stop them. Once the permanent is gone they do nothing.

const PROTECTIONS = [[], ['Shroud'], ['Protection from red']]

function board(keywords: string[], flags: Record<string, unknown>) {
  const seats = createSeatFixtures() as any[]
  const source = createCreatureFixture('red-source', { ownerSeatId: 2, colors: ['R'] })
  const creature = createCreatureFixture('creature', { ownerSeatId: 1, colors: ['R'], keywords, ...flags })
  seats[0].battlefieldCards.push(creature)
  seats[1].battlefieldCards.push(source)
  const state = createTurnStateFixture({ step: 'endStep' }) as any
  return { seats, state, creature }
}

function queueAndResolve(seats: any[], state: any, events: any[], beforeResolving = () => {}) {
  expect(queueTriggeredAbilities(seats, state, events, [])).toBe(1)
  beforeResolving()
  const resolved = resolveTopOfStack(seats, state)
  expect(resolved.ok, resolved.error).toBe(true)
  expect(state.stack).toEqual([])
}

describe('delayed end-step triggers act on their permanent without targeting it', () => {
  it.each(PROTECTIONS)('exiles the permanent at the next end step (%s)', (...keywords) => {
    const { seats, state, creature } = board(keywords, { exileAtNextEndStepTurnNumber: 1 })
    queueAndResolve(seats, state, [{ type: 'end-step-begins', seatId: 1 }])
    expect(seats[0].battlefieldCards).not.toContain(creature)
    expect(seats[0].exileCards.map((card: any) => card.id)).toEqual(['creature'])
  })

  it.each([...PROTECTIONS, ['Hexproof']])('returns the permanent to its owner’s hand at the next end step (%s)', (...keywords) => {
    // The return is controlled by the source's controller, an opponent.
    const { seats, state } = board(keywords, { returnToOwnerAtNextEndStep: true,
      returnToOwnerAtNextEndStepControllerSeatId: 2, returnToOwnerAtNextEndStepSourceCardId: 'red-source' })
    queueAndResolve(seats, state, [{ type: 'end-step-begins', seatId: 1, cardId: 'creature' }])
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toEqual([])
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['creature'])
  })

  it.each([...PROTECTIONS, ['Hexproof']])('destroys the permanent at the next end step (%s)', (...keywords) => {
    const { seats, state } = board(keywords, {})
    queueAndResolve(seats, state, [{ type: 'permanent-next-end-step-destroy', cardId: 'creature', seatId: 1,
      controllerSeatId: 2, sourceCardId: 'red-source', cantBeRegenerated: false }])
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toEqual([])
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['creature'])
  })

  it('does nothing once the permanent has left the battlefield', () => {
    const exile = board([], { exileAtNextEndStepTurnNumber: 1 })
    queueAndResolve(exile.seats, exile.state, [{ type: 'end-step-begins', seatId: 1 }], () => {
      exile.seats[0].battlefieldCards = []
      exile.seats[0].graveyardCards = [exile.creature]
    })
    expect(exile.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['creature'])
    expect(exile.seats[0].exileCards).toEqual([])

    const returned = board([], { returnToOwnerAtNextEndStep: true, returnToOwnerAtNextEndStepControllerSeatId: 2 })
    queueAndResolve(returned.seats, returned.state, [{ type: 'end-step-begins', seatId: 1, cardId: 'creature' }], () => {
      returned.seats[0].battlefieldCards = []
      returned.seats[0].graveyardCards = [returned.creature]
    })
    expect(returned.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['creature'])
    expect(returned.seats[0].handCards).toEqual([])

    const destroyed = board([], {})
    queueAndResolve(destroyed.seats, destroyed.state, [{ type: 'permanent-next-end-step-destroy', cardId: 'creature',
      seatId: 1, controllerSeatId: 2, sourceCardId: 'red-source', cantBeRegenerated: false }], () => {
      destroyed.seats[0].battlefieldCards = []
      destroyed.seats[0].exileCards = [destroyed.creature]
    })
    expect(destroyed.seats[0].exileCards.map((card: any) => card.id)).toEqual(['creature'])
    expect(destroyed.seats[0].graveyardCards).toEqual([])
  })
})
