import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { changeLifeTotalForRules } from '../server/rules-state.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TH3: life-loss triggers ("whenever you lose life [during your turn / for the
// first time each turn]", "whenever an opponent loses life") and "that much
// life" on life gain and loss triggers.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Vengeful Warchief', 'Vampire Scrivener', 'Exquisite Blood', 'Vilis, Broker of Blood',
    'Ageless Entity', 'Defiant Bloodlord', 'Grizzly Bears'])
})

function table(source: string, activeSeatId = 1) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => ({ ...structuredClone(cards.get('Grizzly Bears')), id: `deck-${id}-${index}`, ownerSeatId: id })),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].battlefieldCards.push({ ...structuredClone(cards.get(source)), id: 'source', ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId, prioritySeatId: activeSeatId, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // A life change, and the triggers it causes.
  const life = (seatId: number, delta: number) => {
    const events: any[] = []
    changeLifeTotalForRules(seats, state, seatId, delta, events)
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  }
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const result: any = resolveTopOfStack(seats, state)
      expect(result.ok, result.error).toBe(true)
    }
  }
  const counters = () => getCounterAmount(seats[0].battlefieldCards.find((card: any) => card.id === 'source'), '+1/+1')
  return { seats, state, life, resolveAll, counters }
}

describe('life-loss triggers', () => {
  it('triggers only for the first life loss each turn (Vengeful Warchief)', () => {
    const game = table('Vengeful Warchief')
    game.life(2, -3)
    expect(game.state.stack).toHaveLength(0)
    game.life(1, -2)
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    game.life(1, -1)
    expect(game.state.stack).toHaveLength(0)
    expect(game.counters()).toBe(1)
  })

  it('triggers once for two losses at the same time (Vengeful Warchief)', () => {
    const game = table('Vengeful Warchief')
    const events: any[] = []
    changeLifeTotalForRules(game.seats, game.state, 1, -2, events)
    changeLifeTotalForRules(game.seats, game.state, 1, -3, events)
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    expect(game.state.stack).toHaveLength(1)
  })

  it('triggers on your life gain or loss during your turn only (Vampire Scrivener)', () => {
    const game = table('Vampire Scrivener')
    game.life(1, -2)
    game.life(1, 3)
    game.resolveAll()
    expect(game.counters()).toBe(2)
    const theirs = table('Vampire Scrivener', 2)
    theirs.life(1, -2)
    theirs.life(1, 3)
    expect(theirs.state.stack).toHaveLength(0)
  })

  it('gains as much life as an opponent loses, not for your own loss (Exquisite Blood)', () => {
    const game = table('Exquisite Blood')
    game.life(2, -3)
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([23, 17])
    game.life(1, -2)
    expect(game.state.stack).toHaveLength(0)
  })

  it('draws as many cards as you lose life (Vilis, Broker of Blood)', () => {
    const game = table('Vilis, Broker of Blood')
    game.life(1, -2)
    game.resolveAll()
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('makes the target opponent lose as much life as you gain (Defiant Bloodlord)', () => {
    const game = table('Defiant Bloodlord')
    game.life(1, 4)
    expect(triggerTargetView(game.state)?.candidateSeatIds).toEqual([2])
    const option = game.state.pendingKeywordChoice.decision.options.find((entry: any) => entry.seatId === 2 || entry.value === '2' || /(?:Seat|Player) 2/.test(entry.label ?? ''))
    const response: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: option.value })
    expect(response.ok, response.error).toBe(true)
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([24, 16])
  })

  it('puts as many +1/+1 counters as life you gain (Ageless Entity)', () => {
    const game = table('Ageless Entity')
    game.life(1, 4)
    game.life(1, -1)
    game.resolveAll()
    expect(game.counters()).toBe(4)
  })
})
