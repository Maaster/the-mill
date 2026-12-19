import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// OD1: an optional draw step decided by a player: "you may draw two cards",
// "defending player may draw a card".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Consecrated Sphinx', 'Harbor Guardian', 'Island'])
})

function table(name: string) {
  const copy = (cardName: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const source = copy(name, 'source')
  seats[0].battlefieldCards.push(source)
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (event: any) => {
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, state, trigger }
}

describe('a may-draw step', () => {
  it('lets you draw two cards when an opponent draws (Consecrated Sphinx)', () => {
    const game = table('Consecrated Sphinx')
    game.trigger({ type: 'card-drawn', seatId: 2, cardId: 'deck-2-4' })
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' }).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('draws nothing when you decline (Consecrated Sphinx)', () => {
    const game = table('Consecrated Sphinx')
    game.trigger({ type: 'card-drawn', seatId: 2, cardId: 'deck-2-4' })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'no' }).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(0)
  })

  it('asks the defending player, who draws (Harbor Guardian)', () => {
    const game = table('Harbor Guardian')
    game.state.step = 'declareAttackers'
    game.trigger({ type: 'creature-attacks', cardId: 'source', seatId: 1, defenderSeatId: 2 })
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 2 })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'yes' }).ok).toBe(true)
    expect(game.seats[1].handCards).toHaveLength(1)
    expect(game.seats[0].handCards).toHaveLength(0)
  })
})
