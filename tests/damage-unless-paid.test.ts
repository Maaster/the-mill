import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC10: "<this> deals N damage to you unless you pay {cost}": you may pay the
// mana; if you don't, the damage is dealt.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hasran Ogress', 'Island'])
})

function attack(answer: 'pay' | 'decline', colorless = 9) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless } }))
  seats[0].battlefieldCards.push(copy('Hasran Ogress', 'ogress'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const events = [{ type: 'creature-attacks', cardId: 'ogress', seatId: 1, defenderSeatId: 2 }]
  queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  expect((resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
  const decision = state.pendingKeywordChoice?.decision
  if (decision) {
    expect(decision).toMatchObject({ type: 'payCost', chooserSeatId: 1, mana: { generic: 2 } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: answer }).ok).toBe(true)
  }
  return { seats, state, decision }
}

describe('damage unless you pay', () => {
  it('deals 3 damage to you unless you pay {2} (Hasran Ogress)', () => {
    expect(attack('decline').seats[0].lifeTotal).toBe(17)
    const paid = attack('pay')
    expect(paid.seats[0].lifeTotal).toBe(20)
    expect(paid.seats[0].manaCounters.colorless).toBe(7)
  })
})
