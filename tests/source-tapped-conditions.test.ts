import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PD1: an intervening "if this creature is tapped / untapped" (Survival).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cautious Survivor', 'Nim Abomination'])
})

function table(name: string, tapped: boolean) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].battlefieldCards.push({ ...structuredClone(cards.get(name)), id: 'source', ownerSeatId: 1, rotation: tapped ? 90 : 0,
    damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'postcombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const fire = (type: string) => {
    const event = { type, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, state, fire }
}

describe('if this creature is tapped / untapped', () => {
  it('gains 2 life at your second main phase only while tapped (Cautious Survivor)', () => {
    const tapped = table('Cautious Survivor', true)
    tapped.fire('second-main-phase-begins')
    expect(tapped.seats[0].lifeTotal).toBe(22)
    const untapped = table('Cautious Survivor', false)
    untapped.fire('second-main-phase-begins')
    expect(untapped.seats[0].lifeTotal).toBe(20)
  })

  it('loses 3 life at your end step only while untapped (Nim Abomination)', () => {
    const untapped = table('Nim Abomination', false)
    untapped.fire('turn-end-step-begins')
    expect(untapped.seats[0].lifeTotal).toBe(17)
    const tapped = table('Nim Abomination', true)
    tapped.fire('turn-end-step-begins')
    expect(tapped.seats[0].lifeTotal).toBe(20)
  })
})
