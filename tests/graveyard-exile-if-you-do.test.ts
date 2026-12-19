import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC17: "exile a creature card from your graveyard. If you do, put a +1/+1
// counter on this creature. Otherwise, sacrifice it" (Charnel Troll) and "you
// may exile a creature card from a graveyard. If you do, put a +1/+1 counter
// on this creature. If you don't, tap this creature" (Entrails Feaster).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Charnel Troll', 'Entrails Feaster', 'Grizzly Bears', 'Lightning Bolt'])
})

function table(sourceName: string) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'upkeep',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy(sourceName, 'source'))
  const upkeep = () => {
    const event = { type: 'upkeep-begins', cardId: 'source', seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const answer = (value: any) => {
    if (!state.pendingKeywordChoice) return
    const response: any = resolvePendingKeywordChoice(seats, state, 1, value)
    expect(response.ok, response.error).toBe(true)
  }
  const source = () => seats[0].battlefieldCards.find((card: any) => card.id === 'source')
  return { seats, state, copy, upkeep, answer, source }
}

describe('exiling a card from a graveyard, then "if you do"', () => {
  it('grows Charnel Troll for a creature card exiled from your graveyard, and sacrifices it without one', () => {
    const fed = table('Charnel Troll')
    fed.seats[0].graveyardCards.push(fed.copy('Grizzly Bears', 'bears'), fed.copy('Lightning Bolt', 'bolt'))
    fed.upkeep()
    fed.answer({ cardIds: ['bears'] })
    expect(fed.seats[0].exileCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(fed.source()?.plusOneCounters).toBe(1)

    const starved = table('Charnel Troll')
    starved.seats[0].graveyardCards.push(starved.copy('Lightning Bolt', 'bolt'))
    starved.upkeep()
    starved.answer({ cardIds: [] })
    expect(starved.source()).toBeUndefined()
    expect(starved.seats[0].graveyardCards.map((card: any) => card.id).sort()).toEqual(['bolt', 'source'])
  })

  it('lets Entrails Feaster exile an opponent\'s creature card for a counter, or tap when it declines', () => {
    const fed = table('Entrails Feaster')
    fed.seats[1].graveyardCards.push(fed.copy('Grizzly Bears', 'their-bears', 2))
    fed.upkeep()
    fed.answer({ cardIds: ['their-bears'] })
    expect(fed.seats[1].exileCards.map((card: any) => card.id)).toEqual(['their-bears'])
    expect(fed.source()?.plusOneCounters).toBe(1)
    expect(fed.source()?.rotation ?? 0).toBe(0)

    const declined = table('Entrails Feaster')
    declined.seats[1].graveyardCards.push(declined.copy('Grizzly Bears', 'their-bears', 2))
    declined.upkeep()
    declined.answer({ cardIds: [] })
    expect(declined.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['their-bears'])
    expect(declined.source()?.rotation).toBe(90)
  })
})
