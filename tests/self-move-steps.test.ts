import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC3: a later step moves the source itself ("its owner shuffles it into
// their library"); "at the beginning of the end step" is every end step.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blitz Hellion', 'Forest'])
})

describe('the source moving itself as a later step', () => {
  it('shuffles itself into its owner\'s library at any player\'s end step (Blitz Hellion)', () => {
    const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0,
      damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: id === 1 ? [copy('Forest', 'forest')] : [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'endStep',
      activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[0].battlefieldCards.push(copy('Blitz Hellion', 'hellion'))
    // The opponent's end step.
    const event = { type: 'turn-end-step-begins', seatId: 2 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].mainDeck.map((card: any) => card.id).sort()).toEqual(['forest', 'hellion'])
  })
})
