import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B1C: grants to card types (613.1f): "Lands you control have ...", "All
// artifacts have ...", "Other Zombies have ...". The permanent that has the
// ability is "this artifact / land"; its controller is "you".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Kataki, War's Wage", 'Joiner Adept', 'Zombie Master', 'Gravedigger',
    'Mind Stone', 'Wastes', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'upkeep',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const put = (seatId: number, name: string, id: string) => {
    const card: any = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  const answer = (seatId: number, value: string) => {
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, { value })
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  return { seats, state, put, resolve, trigger, answer }
}

describe('grants to card types (B1C)', () => {
  it("Kataki, War's Wage: an opponent's artifact asks its controller to pay {1} at their upkeep or sacrifice it", () => {
    const game = table()
    game.put(1, "Kataki, War's Wage", 'kataki')
    game.put(2, 'Mind Stone', 'stone')
    game.put(2, 'Grizzly Bears', 'their-bears')
    game.state.activeSeatId = 2
    game.trigger([{ type: 'upkeep-begins', cardId: 'their-bears', seatId: 2 }])
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    game.seats[1].manaCounters.colorless = 1
    game.trigger([{ type: 'upkeep-begins', cardId: 'stone', seatId: 2 }])
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'payCost', chooserSeatId: 2 })
    game.answer(2, 'pay')
    expect(game.seats[1].manaCounters.colorless).toBe(0)
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toContain('stone')
    game.trigger([{ type: 'upkeep-begins', cardId: 'stone', seatId: 2 }])
    game.answer(2, 'decline')
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).not.toContain('stone')
    expect(game.seats[1].graveyardCards.map((card: any) => card.name)).toContain('Mind Stone')
  })

  it("Joiner Adept: your lands tap for any color; an opponent's land does not get the ability", () => {
    const game = table()
    game.state.step = 'precombatMain'
    game.put(1, 'Joiner Adept', 'adept')
    const wastes = game.put(1, 'Wastes', 'wastes')
    const theirs = game.put(2, 'Wastes', 'their-wastes')
    expect(getCardActivatedAbilities(wastes, game.seats).length).toBe(getCardActivatedAbilities(theirs, game.seats).length + 1)
    const index = getCardActivatedAbilities(wastes, game.seats).findIndex((ability: any) => ability.grantedByStaticCardId === 'adept')
    expect(index).toBeGreaterThanOrEqual(0)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'wastes', index, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'red')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(wastes.rotation).toBe(90)
    expect(game.seats[0].manaCounters.red).toBe(1)
  })

  it('Zombie Master: other Zombies have "{B}: Regenerate this permanent"; Zombie Master and a non-Zombie do not', () => {
    const game = table()
    const master = game.put(1, 'Zombie Master', 'master')
    const digger = game.put(2, 'Gravedigger', 'digger')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    expect(getCardActivatedAbilities(master, game.seats)).toHaveLength(0)
    expect(getCardActivatedAbilities(bears, game.seats)).toHaveLength(0)
    expect(getCardActivatedAbilities(digger, game.seats)).toHaveLength(1)
  })
})
