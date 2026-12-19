import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// FL2: "Exile target creature. At the beginning of the next end step, return
// that card to the battlefield under its owner's control with a +1/+1 counter
// on it."
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Long Road Home', 'Grizzly Bears'])
})

describe('end-step returns', () => {
  it('returns the exiled creature with a +1/+1 counter at the next end step (Long Road Home)', () => {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 90, damageMarked: 1, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
    const spell = copy('Long Road Home', 'road', 1)
    seats[0].handCards.push(spell)
    expect((castSpell(seats, state, 1, 'road', getCardSpellDefinition(spell), { targetCardId: 'bears' }) as any).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].exileCards.map((card: any) => card.id)).toEqual(['bears'])
    // The end step begins.
    const events = [{ type: 'end-step-begins', cardId: 'bears', seatId: 2 }]
    Object.assign(state, { step: 'endStep' })
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const bears = seats[1].battlefieldCards.find((card: any) => card.id === 'bears')
    expect(bears).toMatchObject({ rotation: 0, damageMarked: 0, plusOneCounters: 1 })
    expect(bears.returnFromExilePlusOneCounters).toBeUndefined()
  })
})
