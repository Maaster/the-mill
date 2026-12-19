import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC5: "whenever a player (an opponent) casts their second spell each turn"
// (spell-cast family, `cast.second`), and "whenever you gain life / surveil
// for the first time each turn" (requires.firstThisTurn: the player's first
// such event this turn, counting those before the permanent arrived).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Monologue Tax', 'Lotho, Corrupt Shirriff', "Cleric of Life's Bond",
    'Cat Collector', 'Whispering Snitch', 'Lightning Bolt', 'Forest'])
})

function table(active = 1) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 9, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: active, prioritySeatId: active, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const add = (name: string, id: string, seatIndex = 0) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  // The triggers of `sourceId` the events put on the stack; then everything resolves.
  const queue = (events: any[], sourceId: string) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    const triggered = state.stack.filter((item: any) => item.kind === 'triggeredAbility' && item.sourceCardId === sourceId).length
    resolveAll()
    return triggered
  }
  // Seat `seatId` gains `amount` life through the engine's gainLife op.
  const gainLife = (seatId: number, amount: number, sourceId: string) => {
    const events: any[] = []
    const result: any = executeRuleInstruction(seats, state, { id: `gain-${Math.random()}`, kind: 'ability',
      sourceCardId: 'nobody', controllerSeatId: seatId }, { type: 'effectProgram',
      program: [{ op: 'gainLife', players: 'you', amount }] }, events)
    expect(result?.error, result?.error).toBeUndefined()
    return queue(events, sourceId)
  }
  let bolts = 0
  // Seat `seatId` casts a Lightning Bolt at the other seat.
  const cast = (seatId: number, sourceId: string) => {
    const seat = seats[seatId - 1]
    const bolt = copy('Lightning Bolt', `bolt-${bolts += 1}`, seatId)
    seat.handCards.push(bolt)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, bolt.id, getCardSpellDefinition(bolt),
      { targetSeatId: seatId === 1 ? 2 : 1 }, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    const triggered = state.stack.filter((item: any) => item.kind === 'triggeredAbility' && item.sourceCardId === sourceId).length
    resolveAll()
    return triggered
  }
  // The next turn: the turn's records start over.
  const nextTurn = () => {
    state.turnNumber += 1
    state.lifeGainedBySeatThisTurn = {}
    state.spellCastCountsBySeatThisTurn = {}
  }
  return { seats, state, add, gainLife, cast, queue, nextTurn }
}

const treasures = (seat: any) => seat.battlefieldCards.filter((card: any) => card.name === 'Treasure').length

describe('second spell each turn', () => {
  it("creates a Treasure on an opponent's second spell only (Monologue Tax)", () => {
    const game = table(2)
    game.add('Monologue Tax', 'tax')
    expect(game.cast(2, 'tax')).toBe(0)
    expect(game.cast(2, 'tax')).toBe(1)
    expect(treasures(game.seats[0])).toBe(1)
    expect(game.cast(2, 'tax')).toBe(0)
    // Your own second spell isn't an opponent's.
    expect(game.cast(1, 'tax')).toBe(0)
    expect(game.cast(1, 'tax')).toBe(0)
    expect(treasures(game.seats[0])).toBe(1)
  })

  it("triggers on each player's own second spell (Lotho, Corrupt Shirriff)", () => {
    const game = table(1)
    game.add('Lotho, Corrupt Shirriff', 'lotho')
    expect(game.cast(1, 'lotho')).toBe(0)
    expect(game.cast(2, 'lotho')).toBe(0)
    expect(game.cast(2, 'lotho')).toBe(1)
    expect(game.cast(1, 'lotho')).toBe(1)
    // Two Lightning Bolts from seat 2 and one lost life each trigger.
    expect(game.seats[0].lifeTotal).toBe(20 - 6 - 2)
    expect(treasures(game.seats[0])).toBe(2)
  })
})

describe('the first time each turn', () => {
  it("puts one counter for the first life gain each turn (Cleric of Life's Bond)", () => {
    const game = table(1)
    const cleric = game.add("Cleric of Life's Bond", 'cleric')
    expect(game.gainLife(1, 2, 'cleric')).toBe(1)
    expect(game.gainLife(1, 2, 'cleric')).toBe(0)
    expect(cleric.plusOneCounters).toBe(1)
    // An opponent's life gain isn't yours.
    expect(game.gainLife(2, 2, 'cleric')).toBe(0)
    game.nextTurn()
    expect(game.gainLife(1, 1, 'cleric')).toBe(1)
    expect(cleric.plusOneCounters).toBe(2)
  })

  it('counts life gained this turn before the permanent arrived', () => {
    const game = table(1)
    game.gainLife(1, 2, 'cleric')
    game.add("Cleric of Life's Bond", 'cleric')
    expect(game.gainLife(1, 2, 'cleric')).toBe(0)
  })

  it('triggers only during your turns (Cat Collector)', () => {
    const theirs = table(2)
    theirs.add('Cat Collector', 'collector')
    expect(theirs.gainLife(1, 3, 'collector')).toBe(0)
    const yours = table(1)
    yours.add('Cat Collector', 'collector')
    expect(yours.gainLife(1, 3, 'collector')).toBe(1)
    expect(yours.gainLife(1, 3, 'collector')).toBe(0)
    expect(yours.seats[0].battlefieldCards.filter((card: any) => card.name === 'Cat')).toHaveLength(1)
  })

  it('pings each opponent on the first surveil each turn (Whispering Snitch)', () => {
    const game = table(1)
    game.add('Whispering Snitch', 'snitch')
    expect(game.queue([{ type: 'surveil-completed', seatId: 1 }], 'snitch')).toBe(1)
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(21)
    expect(game.queue([{ type: 'surveil-completed', seatId: 1 }], 'snitch')).toBe(0)
    expect(game.queue([{ type: 'surveil-completed', seatId: 2 }], 'snitch')).toBe(0)
    game.nextTurn()
    expect(game.queue([{ type: 'surveil-completed', seatId: 1 }], 'snitch')).toBe(1)
  })
})
