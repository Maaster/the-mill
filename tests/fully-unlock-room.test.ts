import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TX6: Eerie, "whenever you fully unlock a Room" (trigger youFullyUnlockRoom):
// the unlock that leaves a Room with both doors unlocked (709.5f).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Entity Tracker', 'Walk-In Closet // Forgotten Cellar', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Entity Tracker', 'tracker', 1))
  // Unlock one door of a Room its controller controls, through the engine's unlock step.
  const unlock = (seatIndex: number, roomId: string, door: number) => {
    const events: any[] = []
    const room = seats[seatIndex].battlefieldCards.find((card: any) => card.id === roomId)
    const result: any = executeRuleInstruction(seats, state, { id: 'unlock', kind: 'ability', sourceCardId: roomId,
      controllerSeatId: seats[seatIndex].id }, { type: 'effectProgram', program: [{ op: 'unlockDoor', objects: { card: room.id }, door }] }, events)
    expect(result?.error, result?.error).toBeUndefined()
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const addRoom = (seatIndex: number, id: string, unlocked: number[]) => {
    const room = { ...copy('Walk-In Closet // Forgotten Cellar', id, seatIndex + 1), unlockedRoomDoors: unlocked }
    seats[seatIndex].battlefieldCards.push(room)
  }
  return { seats, state, unlock, addRoom, hand: () => seats[0].handCards.length }
}

describe('whenever you fully unlock a Room', () => {
  it('draws when your Room\'s second door unlocks, not its first (Entity Tracker)', () => {
    const game = table()
    game.addRoom(0, 'room', [])
    game.unlock(0, 'room', 0)
    expect(game.hand()).toBe(0)
    game.unlock(0, 'room', 1)
    expect(game.hand()).toBe(1)
  })

  it('does not draw when an opponent fully unlocks their Room', () => {
    const game = table()
    game.addRoom(1, 'room', [0])
    game.unlock(1, 'room', 1)
    expect(game.hand()).toBe(0)
  })
})
