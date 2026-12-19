import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "That much" on damage triggers (T3): the triggering damage amount, filled
// into the trigger's amount slot as it is queued.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Wall of Hope', 'Lathril, Blade of the Elves', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'combatDamage',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, name: string, id: string) => seats[seatIndex].battlefieldCards.push(copy(name, id, seatIndex + 1))
  // Queue the triggers of one damage event and resolve them.
  const damage = (event: Record<string, unknown>) => {
    const dealt = { type: 'damage-dealt', ...event }
    queueTriggeredAbilities(seats, state, [dealt], getBattlefieldTriggeredAbilities(seats, [dealt], state))
    while (state.stack.length) {
      const resolved = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, put, damage }
}

describe('damage triggers reading the damage amount', () => {
  it('gains as much life as the damage it was dealt (Wall of Hope)', () => {
    const game = table()
    game.put(0, 'Wall of Hope', 'wall')
    game.put(1, 'Grizzly Bears', 'bear')
    game.damage({ sourceCardId: 'bear', targetCardId: 'wall', amount: 2, combatDamage: true })
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it('creates as many tokens as the combat damage it dealt to a player (Lathril, Blade of the Elves)', () => {
    const game = table()
    game.put(0, 'Lathril, Blade of the Elves', 'lathril')
    game.damage({ sourceCardId: 'lathril', targetSeatId: 2, amount: 2, combatDamage: true })
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken === true)).toHaveLength(2)
  })
})
