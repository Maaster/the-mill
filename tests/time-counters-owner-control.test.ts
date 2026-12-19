import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TA5: time counters on the source permanent (Soultether Golem, Lavacore Elemental;
// the counters Vanishing removes, 702.63a), and "each player gains control of
// all creatures (nontoken permanents) they own" (Trostani Discordant,
// Brooding Saurian).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Soultether Golem', 'Lavacore Elemental', 'Trostani Discordant', 'Brooding Saurian',
    'Grizzly Bears', 'Hill Giant', 'Forest', 'Mind Stone'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // `owner`: whose card it is; `controller`: whose battlefield it is on.
  const put = (controller: number, name: string, id: string, owner = controller) => {
    const permanent = copy(name, id, owner)
    seats[controller - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolve = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(8)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const trigger = (event: any) => {
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    resolve()
  }
  const ids = (seat: number) => seats[seat - 1].battlefieldCards.map((card: any) => card.id)
  return { seats, state, put, resolve, trigger, ids }
}

describe('time counters on the source', () => {
  it('puts a time counter on it whenever another creature you control enters (Soultether Golem)', () => {
    const game = table()
    const golem = game.put(1, 'Soultether Golem', 'golem')
    golem.timeCounters = 1
    game.put(1, 'Grizzly Bears', 'bears')
    game.trigger({ type: 'permanent-entered', cardId: 'bears', seatId: 1, cardName: 'Grizzly Bears' })
    expect(golem.timeCounters).toBe(2)
    // An opponent's creature doesn't.
    game.put(2, 'Grizzly Bears', 'their-bears')
    game.trigger({ type: 'permanent-entered', cardId: 'their-bears', seatId: 2, cardName: 'Grizzly Bears' })
    expect(golem.timeCounters).toBe(2)
  })

  it('puts a time counter on it whenever a creature you control deals combat damage to a player (Lavacore Elemental)', () => {
    const game = table()
    const lavacore = game.put(1, 'Lavacore Elemental', 'lavacore')
    lavacore.timeCounters = 1
    game.put(1, 'Grizzly Bears', 'bears')
    const damage = (sourceCardId: string, sourceControllerSeatId: number, combatDamage: boolean) => ({ type: 'damage-dealt',
      sourceCardId, sourceControllerSeatId, sourceIsCreature: true, targetSeatId: sourceControllerSeatId === 1 ? 2 : 1,
      amount: 2, combatDamage })
    game.trigger(damage('bears', 1, true))
    expect(lavacore.timeCounters).toBe(2)
    // Noncombat damage and an opponent's creature don't.
    game.trigger(damage('bears', 1, false))
    game.put(2, 'Grizzly Bears', 'their-bears')
    game.trigger(damage('their-bears', 2, true))
    expect(lavacore.timeCounters).toBe(2)
  })
})

describe('each player gaining control of what they own', () => {
  it('returns creatures to their owners at your end step, not other permanents (Trostani Discordant)', () => {
    const game = table()
    game.put(1, 'Trostani Discordant', 'trostani')
    game.put(1, 'Hill Giant', 'stolen-giant', 2)
    game.put(1, 'Mind Stone', 'stolen-stone', 2)
    game.put(2, 'Grizzly Bears', 'borrowed-bears', 1)
    game.state.step = 'end'
    game.trigger({ type: 'turn-end-step-begins', seatId: 1 })
    expect(game.ids(1)).toEqual(['trostani', 'stolen-stone', 'borrowed-bears'])
    expect(game.ids(2)).toEqual(['stolen-giant'])
  })

  it('returns nontoken permanents to their owners at each end step (Brooding Saurian)', () => {
    const game = table()
    game.put(2, 'Brooding Saurian', 'saurian')
    game.put(1, 'Mind Stone', 'stolen-stone', 2)
    const token = game.put(1, 'Grizzly Bears', 'token-bears', 2)
    token.isToken = true
    game.state.step = 'end'
    game.trigger({ type: 'turn-end-step-begins', seatId: 1 })
    expect(game.ids(2)).toEqual(['saurian', 'stolen-stone'])
    expect(game.ids(1)).toEqual(['token-bears'])
  })
})
