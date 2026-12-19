import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZN3: "exile target ..., then return it to the battlefield": Planar Incision
// (under its owner's control with a +1/+1 counter), Wispweaver Angel (a
// creature you control but don't own returns under its owner's control).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Planar Incision', 'Wispweaver Angel', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const where = (id: string) => {
    const seat = seats.find((item) => item.battlefieldCards.some((card: any) => card.id === id))
    const permanent = seat?.battlefieldCards.find((card: any) => card.id === id)
    return permanent ? { seatId: seat.id, rotation: permanent.rotation,
      ...deriveCardCharacteristics(permanent, state.continuousEffects, seats, state) } : null
  }
  return { seats, state, copy, resolveAll, where }
}

describe('flicker forms (ZN3)', () => {
  it('Planar Incision returns an opponent\'s tapped creature untapped, under its owner\'s control, with a +1/+1 counter', () => {
    const { seats, state, copy, resolveAll, where } = table()
    seats[1].battlefieldCards.push({ ...copy('Hill Giant', 'giant', 2), rotation: 90 })
    const spell = copy('Planar Incision', 'incision')
    seats[0].handCards.push(spell)
    const cast: any = castSpell(seats, state, 1, 'incision', getCardSpellDefinition(spell), { targetCardId: 'giant' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    resolveAll()
    expect(where('giant')).toMatchObject({ seatId: 2, rotation: 0, power: 4, toughness: 4 })
  })

  it('Wispweaver Angel returns a creature you control to its owner', () => {
    const { seats, state, copy, resolveAll, where } = table()
    // You control the opponent's Grizzly Bears (as if you had gained control of it).
    seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2), copy('Wispweaver Angel', 'angel'))
    const event = { type: 'permanent-entered', cardId: 'angel', seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities)
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption', options: [{ value: 'bears' }] })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'bears' }).ok).toBe(true)
    resolveAll()
    if (state.pendingKeywordChoice) {
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
      resolveAll()
    }
    expect(where('bears')).toMatchObject({ seatId: 2 })
    expect(where('angel')).toMatchObject({ seatId: 1 })
  })
})
