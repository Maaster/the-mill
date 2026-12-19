import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B1F: static grants with auxiliary metadata: the
// granted trigger works on the enchanted creature, for its controller.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Commander's Authority", 'Bear Umbra', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'upkeep',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string, attachedToCardId?: string) => {
    const card: any = copy(name, id, seatId)
    if (attachedToCardId) card.attachedToCardId = attachedToCardId
    seats[seatId - 1].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  }
  return { seats, state, put, trigger }
}
const humans = (seat: any) => seat.battlefieldCards.filter((card: any) => card.isToken && card.name === 'Human')

describe('static ability grants with auxiliary metadata (B1F)', () => {
  it("Commander's Authority on an opponent's creature: its controller gets the Human at their upkeep", () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'their-bears')
    game.put(1, "Commander's Authority", 'aura', 'their-bears')
    game.put(1, 'Grizzly Bears', 'bears')
    game.trigger([{ type: 'upkeep-begins', cardId: 'bears', seatId: 1 }])
    expect(humans(game.seats[0])).toHaveLength(0)
    game.state.activeSeatId = 2
    game.trigger([{ type: 'upkeep-begins', cardId: 'their-bears', seatId: 2 }])
    expect(humans(game.seats[1])).toHaveLength(1)
    expect(humans(game.seats[0])).toHaveLength(0)
  })

  it('Bear Umbra: the enchanted creature attacking untaps your lands; another attacker does not', () => {
    const game = table()
    game.state.step = 'declareAttackers'
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Grizzly Bears', 'other')
    game.put(1, 'Bear Umbra', 'umbra', 'bears')
    const forest = game.put(1, 'Forest', 'forest')
    forest.rotation = 90
    game.trigger([{ type: 'creature-attacks', cardId: 'other', seatId: 1, defenderSeatId: 2 }])
    expect(forest.rotation).toBe(90)
    game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1, defenderSeatId: 2 }])
    expect(forest.rotation).toBe(0)
  })
})
