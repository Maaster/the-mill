import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CK3: "you may have it deal 2 damage to another creature you control. If you
// do, draw a card" (a chosen object read by the steps after the choice),
// via native card definitions.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Wicked Guardian', 'Hill Giant', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Forest', `library-${id}`, id)],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Wicked Guardian', 'guardian'), copy('Hill Giant', 'giant'))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'their-bears', 2))
  // The enters trigger, resolved with `cardIds` chosen.
  const enter = (cardIds: string[]) => {
    expect(queueTriggeredAbilities(seats, state, [{ type: 'permanent-entered', seatId: 1, cardId: 'guardian' }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    let result: any = resolveTopOfStack(seats, state)
    const decision = state.pendingKeywordChoice.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: 1, min: 0, max: 1 })
    // Another creature you control: not the Guardian, not the opponent's creature.
    expect(decision.options.map((option: any) => option.id)).toEqual(['giant'])
    result = resolvePendingKeywordChoice(seats, state, 1, { cardIds })
    expect(result.ok, result.error).toBe(true)
  }
  return { seats, state, enter }
}

describe('steps on a chosen object', () => {
  it('deals 2 damage to the chosen creature, then draws a card (Wicked Guardian)', () => {
    const game = table()
    game.enter(['giant'])
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'giant').damageMarked).toBe(2)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['library-1'])
  })

  it('deals no damage and draws nothing when you choose no creature', () => {
    const game = table()
    game.enter([])
    expect(game.seats[0].battlefieldCards.every((card: any) => card.damageMarked === 0)).toBe(true)
    expect(game.seats[0].handCards).toEqual([])
  })
})
