import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TD1: "When this creature dies, return another target creature card from
// your graveyard to your hand" (controller-bound graveyard target):
// only another card, only in your graveyard.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dutiful Attendant', 'Grizzly Bears', 'Hill Giant'])
})

describe("a dies trigger that returns a card from your graveyard", () => {
  it('offers only your other creature cards (Dutiful Attendant)', () => {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    // The Attendant has died: it and a Grizzly Bears are in your graveyard, a Hill Giant in the opponent's.
    const attendant = copy('Dutiful Attendant', 'attendant', 1)
    seats[0].graveyardCards.push(attendant, copy('Grizzly Bears', 'bears', 1))
    seats[1].graveyardCards.push(copy('Hill Giant', 'giant', 2))
    const event = { type: 'creature-died', cardId: 'attendant', seatId: 1, card: attendant }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    const decision = state.pendingKeywordChoice?.decision
    expect(decision).toBeTruthy()
    expect(decision.options.map((option: any) => option.value)).toEqual(['bears'])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'bears' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
  })
})
