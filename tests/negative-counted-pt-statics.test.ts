import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SX7: statics that subtract a counted amount ("gets -X/-X, where X is your
// life total", "-1/-1 for each card in your hand", "-1/-1 for each Swamp you
// control"), evaluated whenever characteristics are worked out.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Death's Shadow", 'Grim Strider', 'Quag Sickness', "Kagemaro's Clutch", 'Mogg Squad',
    'Grizzly Bears', 'Swamp'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain', activeSeatId: 1,
    prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1, extra: any = {}) => {
    const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0,
      x: 0, y: 0, enteredTurnNumber: 0, ...extra }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const hand = (seatId: number, count: number) => {
    seats[seatId - 1].handCards = Array.from({ length: count }, (_, index) => ({ ...structuredClone(cards.get('Swamp')),
      id: `hand-${seatId}-${index}`, ownerSeatId: seatId }))
  }
  const pt = (permanent: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    const derived: any = deriveCardCharacteristics(permanent, state.continuousEffects, seats, state)
    return [derived.power, derived.toughness]
  }
  return { seats, state, put, hand, pt }
}

describe('negative counted power/toughness statics', () => {
  it("gets -X/-X where X is its controller's life total (Death's Shadow)", () => {
    const game = table()
    const shadow = game.put("Death's Shadow", 'shadow')
    game.seats[0].lifeTotal = 5
    expect(game.pt(shadow)).toEqual([8, 8])
    game.seats[0].lifeTotal = 20
    expect(game.pt(shadow)).toEqual([-7, -7])
    performStateBasedActions(game.seats, game.state)
    expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'shadow')).toBe(false)
  })

  it('gets -1/-1 for each card in your hand (Grim Strider)', () => {
    const game = table()
    const strider = game.put('Grim Strider', 'strider')
    game.hand(1, 0)
    expect(game.pt(strider)).toEqual([6, 6])
    game.hand(1, 3)
    game.hand(2, 5)
    expect(game.pt(strider)).toEqual([3, 3])
  })

  it("counts its controller's Swamps and hand, not the enchanted creature's controller's (Quag Sickness, Kagemaro's Clutch)", () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears', 2)
    const other = game.put('Grizzly Bears', 'other-bears', 2)
    game.put('Swamp', 'swamp-1')
    game.put('Swamp', 'swamp-theirs', 2)
    game.put('Quag Sickness', 'sickness', 1, { attachedToCardId: 'bears' })
    expect(game.pt(bears)).toEqual([1, 1])
    game.put("Kagemaro's Clutch", 'clutch', 1, { attachedToCardId: 'other-bears' })
    game.hand(1, 1)
    game.hand(2, 4)
    expect(game.pt(other)).toEqual([1, 1])
  })

  it('gets -1/-1 for each other creature on the battlefield (Mogg Squad)', () => {
    const game = table()
    const squad = game.put('Mogg Squad', 'squad')
    game.put('Grizzly Bears', 'bears')
    game.put('Grizzly Bears', 'their-bears', 2)
    expect(game.pt(squad)).toEqual([1, 1])
  })
})
