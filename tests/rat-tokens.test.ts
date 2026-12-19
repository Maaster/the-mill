import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RT1: 'create a 1/1 black Rat creature token with "This token can't block."'
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Voracious Vermin', 'Grizzly Bears'])
})

describe('Rat tokens that can\'t block', () => {
  it('creates a 1/1 black Rat that can\'t block (Voracious Vermin)', () => {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(copy('Voracious Vermin', 'vermin', 1))
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const event = { type: 'permanent-entered', cardId: 'vermin', seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const rat = seats[0].battlefieldCards.find((card: any) => card.isToken)
    expect(rat).toMatchObject({ name: 'Rat', power: 1, toughness: 1 })
    // On the opponent's turn the Rat can't block their attacker; the Vermin can.
    Object.assign(state, { step: 'declareBlockers', activeSeatId: 2, prioritySeatId: 1,
      attackers: [{ cardId: 'bears', defenderSeatId: 1 }] })
    expect(declareBlocker(seats, state, 1, rat.id, 'bears').ok).toBe(false)
    const vermin: any = declareBlocker(seats, state, 1, 'vermin', 'bears')
    expect(vermin.ok, vermin.error).toBe(true)
  })
})
