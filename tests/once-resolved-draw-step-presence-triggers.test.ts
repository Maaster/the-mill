import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TV6: "you may ... Do this only once each turn" (Nykthos Paragon), "whenever
// an opponent draws a card except the first one they draw in each of their
// draw steps" (Xyris, the Writhing Storm) and "if you control an artifact and
// an enchantment" (Kami of Terrible Secrets).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Nykthos Paragon', 'Xyris, the Writhing Storm', 'Kami of Terrible Secrets',
    'Grizzly Bears', 'Ornithopter', 'Pacifism'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 6 }, (_, card) => copy('Grizzly Bears', `deck-${id}-${card}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'main1',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const resolve = () => {
    const result: any = resolveTopOfStack(seats, state)
    expect(result.ok, result.error).toBe(true)
  }
  const draw = (seatId: number) => {
    const card = seats[seatId - 1].mainDeck.pop()
    seats[seatId - 1].handCards.push(card)
    return { type: 'card-drawn', seatId, cardId: card.id, cardName: card.name }
  }
  return { seats, state, put, trigger, resolve, draw }
}

describe('do this only once each turn', () => {
  it('offers its counters once each turn, after a decline as well (Nykthos Paragon)', () => {
    const game = table()
    game.put('Nykthos Paragon', 'paragon')
    const bears = game.put('Grizzly Bears', 'bears')
    const gain = { type: 'life-changed', seatId: 1, delta: 2 }
    game.trigger([gain])
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'no' }).ok).toBe(true)
    game.trigger([gain])
    game.resolve()
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' }).ok).toBe(true)
    expect(bears.plusOneCounters).toBe(2)
    // Done this turn: it triggers, but isn't offered again.
    game.trigger([gain])
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(bears.plusOneCounters).toBe(2)
    // Next turn it is.
    game.state.turnNumber = 4
    game.trigger([gain])
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo' })
  })
})

describe('draws other than the first in a draw step', () => {
  it("creates a Snake for an opponent's second draw in their draw step and draws outside it (Xyris, the Writhing Storm)", () => {
    const game = table()
    game.put('Xyris, the Writhing Storm', 'xyris')
    const snakes = () => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Snake')
    game.state.activeSeatId = 2
    game.state.step = 'draw'
    game.trigger([game.draw(2)])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.draw(2)])
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    game.state.step = 'main1'
    game.trigger([game.draw(2)])
    game.resolve()
    // Your own draws don't trigger it.
    game.trigger([game.draw(1)])
    expect(game.state.stack).toHaveLength(0)
    expect(snakes()).toHaveLength(2)
  })
  it("doesn't trigger on the turn's draw as the draw step begins (Xyris, the Writhing Storm)", () => {
    const game = table()
    game.put('Xyris, the Writhing Storm', 'xyris')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.state.step = 'upkeep'
    const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    const next = advanced.turnState ?? game.state
    expect(next.step).toBe('draw')
    expect(game.seats[1].handCards).toHaveLength(1)
    expect(next.stack ?? []).toHaveLength(0)
  })
})

describe('if you control an artifact and an enchantment', () => {
  it('draws and gains 1 life only with both (Kami of Terrible Secrets)', () => {
    const game = table()
    game.put('Ornithopter', 'thopter')
    game.put('Kami of Terrible Secrets', 'kami')
    const enters = { type: 'permanent-entered', cardId: 'kami', seatId: 1, scryfallUri: 'local:kami' }
    game.trigger([enters])
    expect(game.state.stack).toHaveLength(0)
    game.put('Pacifism', 'pacifism')
    game.trigger([enters])
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    expect([game.seats[0].handCards.length, game.seats[0].lifeTotal]).toEqual([1, 21])
  })
})
