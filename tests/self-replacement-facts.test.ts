import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { beginTurn } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Replacement lines about the card itself: "can't be countered", "enters
// tapped", "doesn't untap during your untap step".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Void Rend', 'Terra Stomper', 'Counterspell', 'Carrion Crow', 'Clay Revenant',
    'Nettle Sentinel', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, ...extra })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (card: any, targets: Record<string, unknown> = {}) => {
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets)
  }
  return { seats, state, copy, cast }
}

describe('facts from replacement lines about the card itself', () => {
  it('cannot counter a spell that says so (Void Rend)', () => {
    const { seats, state, copy, cast } = table()
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bear', 2))
    expect(cast(copy('Void Rend', 'rend', 1), { targetCardId: 'bear' }).ok).toBe(true)
    const spell = state.stack[0]
    expect(cast(copy('Counterspell', 'counter', 1), { stackObjectId: spell.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack.map((item: any) => item.id)).toEqual([spell.id])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards).toEqual([])
  })

  it('cannot counter a permanent spell that says so (Terra Stomper)', () => {
    const { seats, state, copy, cast } = table()
    expect(cast(copy('Terra Stomper', 'stomper', 1)).ok).toBe(true)
    const spell = state.stack[0]
    expect(cast(copy('Counterspell', 'counter', 1), { stackObjectId: spell.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['stomper'])
  })

  it('enters tapped when cast (Carrion Crow)', () => {
    const { seats, state, copy, cast } = table()
    expect(cast(copy('Carrion Crow', 'crow', 1)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards[0].rotation).toBe(90)
  })

  it('enters tapped however it enters (Clay Revenant)', () => {
    const { seats, state, copy } = table()
    const revenant = copy('Clay Revenant', 'revenant', 1)
    seats[0].battlefieldCards.push(revenant, copy('Grizzly Bears', 'bear', 1))
    const event = { type: 'permanent-entered', cardId: 'revenant', seatId: 1 }
    getBattlefieldTriggeredAbilities(seats, [event], state)
    expect(revenant.rotation).toBe(90)
    expect(seats[0].battlefieldCards[1].rotation).toBe(0)
  })

  it('does not apply to a face-down permanent (Clay Revenant)', () => {
    const { seats, state, copy } = table()
    const revenant = copy('Clay Revenant', 'revenant', 1, { isMorphedFaceDown: true })
    seats[0].battlefieldCards.push(revenant)
    getBattlefieldTriggeredAbilities(seats, [{ type: 'permanent-entered', cardId: 'revenant', seatId: 1 }], state)
    expect(revenant.rotation).toBe(0)
  })

  it("does not untap during its controller's untap step (Nettle Sentinel)", () => {
    const { seats, state, copy } = table()
    seats[0].battlefieldCards.push(copy('Nettle Sentinel', 'sentinel', 1, { rotation: 90 }),
      copy('Grizzly Bears', 'bear', 1, { rotation: 90 }))
    beginTurn(seats, state, 1)
    expect(seats[0].battlefieldCards.map((card: any) => card.rotation)).toEqual([90, 0])
  })
})
