import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TV4: "whenever this creature attacks for the first time each turn" (Aurelia,
// the Warleader), and one ability with two trigger conditions that "triggers
// only once each turn" (MACH-1, Swooping Scoundrel; Moonstone Harbinger).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Aurelia, the Warleader', 'MACH-1, Swooping Scoundrel', 'Moonstone Harbinger',
    'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, card) => copy('Grizzly Bears', `deck-${id}-${card}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const result: any = resolveTopOfStack(seats, state)
      expect(result.ok, result.error).toBe(true)
    }
  }
  return { seats, state, put, trigger, resolveAll }
}

describe('attacks for the first time each turn', () => {
  it('untaps your creatures and adds a combat phase on its first attack only (Aurelia, the Warleader)', () => {
    const game = table()
    const aurelia = game.put('Aurelia, the Warleader', 'aurelia')
    const bears = game.put('Grizzly Bears', 'bears')
    aurelia.rotation = 90
    bears.rotation = 90
    const attacks = { type: 'creature-attacks', cardId: 'aurelia', seatId: 1, attackIndex: 0, attackCount: 1, defenderSeatId: 2, targetSeatId: 2 }
    game.trigger([attacks])
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    expect([aurelia.rotation, bears.rotation]).toEqual([0, 0])
    expect(game.state.additionalCombatPhasesPending).toBe(1)
    // The additional combat: its second attack this turn doesn't trigger.
    game.trigger([{ ...attacks }])
    expect(game.state.stack).toHaveLength(0)
    // Next turn it's the first again.
    game.state.turnNumber = 4
    game.trigger([{ ...attacks }])
    expect(game.state.stack).toHaveLength(1)
  })
})

describe('one ability with two trigger conditions, once each turn', () => {
  it('surveils once for entering and gaining life in the same turn (MACH-1, Swooping Scoundrel)', () => {
    const game = table()
    game.put('MACH-1, Swooping Scoundrel', 'mach')
    game.trigger([{ type: 'permanent-entered', cardId: 'mach', seatId: 1, scryfallUri: 'local:mach' }])
    expect(game.state.stack).toHaveLength(1)
    game.state.stack.length = 0
    game.trigger([{ type: 'life-changed', seatId: 1, delta: 3 }])
    expect(game.state.stack).toHaveLength(0)
    game.state.turnNumber = 4
    game.trigger([{ type: 'life-changed', seatId: 1, delta: 3 }])
    expect(game.state.stack).toHaveLength(1)
  })

  it('pumps your Bats once during your turn, for gaining or losing life (Moonstone Harbinger)', () => {
    const game = table()
    game.put('Moonstone Harbinger', 'harbinger')
    game.state.activeSeatId = 2
    game.trigger([{ type: 'life-changed', seatId: 1, delta: 2 }])
    expect(game.state.stack).toHaveLength(0)
    game.state.activeSeatId = 1
    game.trigger([{ type: 'life-changed', seatId: 1, delta: -2 }])
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    game.trigger([{ type: 'life-changed', seatId: 1, delta: 2 }])
    expect(game.state.stack).toHaveLength(0)
  })
})
