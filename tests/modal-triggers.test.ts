import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "When this creature enters, choose one —": the mode is chosen as the ability
// goes on the stack, then that mode's target.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Deceiver Exarch', 'Inquisitor Exarch', 'Cleanup Crew', 'Grizzly Bears', 'Sol Ring'])
})

function table(name: string) {
  const copy = (card: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) =>
    ({ ...structuredClone(cards.get(card)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, ...extra })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  seats[0].battlefieldCards.push(copy(name, 'source', 1))
  const enter = () => {
    const event = { type: 'permanent-entered', cardId: 'source', seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  }
  const offered = () => state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.name ?? option.label)
  const choose = (answer: Record<string, unknown>) => resolvePendingKeywordChoice(seats, state, 1, answer)
  return { seats, state, copy, enter, offered, choose }
}

describe('modal triggered abilities', () => {
  it("asks for the mode, then that mode's target (Deceiver Exarch)", () => {
    const { seats, state, copy, enter, offered, choose } = table('Deceiver Exarch')
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'theirs', 2))
    enter()
    expect(offered()).toHaveLength(2)
    expect(choose({ cardIds: ['1'] }).ok).toBe(true)
    expect(offered().join()).toContain('Grizzly Bears')
    expect(choose({ value: 'theirs' }).ok).toBe(true)
    expect(state.stack.at(-1).targets.map((target: any) => target.cardId)).toEqual(['theirs'])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards[0].rotation).toBe(90)
  })

  it('does only the chosen mode (Deceiver Exarch)', () => {
    const { seats, state, copy, enter, choose } = table('Deceiver Exarch')
    seats[0].battlefieldCards.push(copy('Grizzly Bears', 'mine', 1, { rotation: 90 }))
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'theirs', 2))
    enter()
    expect(choose({ cardIds: ['0'] }).ok).toBe(true)
    expect(choose({ value: 'mine' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card: any) => card.id === 'mine').rotation).toBe(0)
    expect(seats[1].battlefieldCards[0].rotation).toBe(0)
  })

  it('offers only the modes with a legal target (Deceiver Exarch)', () => {
    const { seats, state, enter, offered, choose } = table('Deceiver Exarch')
    enter()
    // No opponent has a permanent, so the only mode is "untap target permanent you
    // control": it needs no answer, and its target is asked next.
    expect(state.stack.at(-1).triggerModes).toBeUndefined()
    expect(offered().join()).toContain('Deceiver Exarch')
    expect(choose({ value: 'source' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
  })

  it('refuses a mode that was not offered (Deceiver Exarch)', () => {
    const { enter, choose } = table('Deceiver Exarch')
    enter()
    expect(choose({ cardIds: ['1'] }).ok).toBe(false)
  })

  it('needs no target for a mode without one, and targets a player for another (Inquisitor Exarch)', () => {
    const life = table('Inquisitor Exarch')
    life.enter()
    expect(life.choose({ cardIds: ['0'] }).ok).toBe(true)
    expect(life.state.pendingKeywordChoice).toBeNull()
    expect(resolveTopOfStack(life.seats, life.state).ok).toBe(true)
    expect(life.seats[0].lifeTotal).toBe(22)

    const loss = table('Inquisitor Exarch')
    loss.enter()
    expect(loss.choose({ cardIds: ['1'] }).ok).toBe(true)
    expect(loss.choose({ value: '2' }).ok).toBe(true)
    expect(resolveTopOfStack(loss.seats, loss.state).ok).toBe(true)
    expect(loss.seats[1].lifeTotal).toBe(18)
  })

  it('targets a card in a graveyard for that mode (Cleanup Crew)', () => {
    const { seats, state, copy, enter, choose } = table('Cleanup Crew')
    seats[1].graveyardCards.push(copy('Grizzly Bears', 'dead', 2), copy('Sol Ring', 'dead-ring', 2))
    seats[1].battlefieldCards.push(copy('Sol Ring', 'ring', 2))
    enter()
    expect(choose({ cardIds: ['2'] }).ok).toBe(true)
    expect(choose({ value: 'dead' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].exileCards.map((card: any) => card.id)).toEqual(['dead'])
    expect(seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['ring'])
  })
})
