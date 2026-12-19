import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Merge check (round 12): Gearbane Orangutan converts only with both the
// engine-blockers package (an "up to one" target in a mode, EB1) and the
// choices-repeats-2 package (the sacrificed permanents bound, CR4):
// "When this creature enters, choose one — • Destroy up to one target
// artifact. • Sacrifice an artifact. If you do, put two +1/+1 counters on this creature."
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gearbane Orangutan', 'Sol Ring', 'Grizzly Bears'])
})

function table() {
  const copy = (card: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(card)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  seats[0].battlefieldCards.push(copy('Gearbane Orangutan', 'source', 1))
  const enter = () => {
    const event = { type: 'permanent-entered', cardId: 'source', seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  }
  const choose = (answer: Record<string, unknown>) => resolvePendingKeywordChoice(seats, state, 1, answer)
  return { seats, state, copy, enter, choose }
}

describe('Gearbane Orangutan (merged packages)', () => {
  it('destroys the chosen target artifact', () => {
    const { seats, state, copy, enter, choose } = table()
    seats[1].battlefieldCards.push(copy('Sol Ring', 'their-ring', 2))
    enter()
    expect(choose({ cardIds: ['0'] }).ok).toBe(true)
    expect(choose({ value: 'their-ring' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['their-ring'])
  })

  it('sacrifices an artifact for two +1/+1 counters', () => {
    const { seats, state, copy, enter, choose } = table()
    seats[0].battlefieldCards.push(copy('Sol Ring', 'my-ring', 1))
    enter()
    expect(choose({ cardIds: ['1'] }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    if (state.pendingKeywordChoice) expect(choose({ cardIds: ['my-ring'] }).ok).toBe(true)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['my-ring'])
    expect(seats[0].battlefieldCards.find((card: any) => card.id === 'source').plusOneCounters).toBe(2)
  })
})
