import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC6: "counter that spell" in a spell-cast trigger (Hesitation), "counter
// that spell or ability unless its controller pays {N}" when a permanent
// becomes the target (Frost Titan), and graveyard destination on a plain
// counterspell (Countermand: the countered card goes to its owner's graveyard).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hesitation', 'Frost Titan', 'Countermand', 'Lightning Bolt', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 6 }, (_, index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 9, black: 0, red: 9, green: 0, colorless: 9 } }))
  // Seat 2 is the active player.
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const add = (name: string, id: string, seatId = 1) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  // Seat `seatId` casts `name` from hand with `targets`.
  const cast = (name: string, id: string, seatId: number, targets: any) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets,
      getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    return result
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, add, cast, resolve }
}

describe('triggered counterspells', () => {
  it('sacrifices itself and counters the spell that was cast (Hesitation)', () => {
    const game = table()
    game.add('Hesitation', 'hesitation')
    game.cast('Lightning Bolt', 'bolt', 2, { targetSeatId: 1 })
    expect(game.state.stack.map((item: any) => item.kind)).toEqual(['spell', 'triggeredAbility'])
    game.resolve()
    expect(game.state.stack).toHaveLength(0)
    expect(game.seats[0].lifeTotal).toBe(20)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bolt'])
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
  })

  it("counters an opponent's spell targeting it unless they pay {2} (Frost Titan)", () => {
    const declined = table()
    declined.add('Frost Titan', 'titan')
    declined.cast('Lightning Bolt', 'bolt', 2, { targetCardId: 'titan' })
    expect(declined.state.stack.map((item: any) => item.kind)).toEqual(['spell', 'triggeredAbility'])
    declined.resolve()
    const decision = declined.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'payCost', chooserSeatId: 2, mana: { generic: 2 } })
    expect(resolvePendingKeywordChoice(declined.seats, declined.state, 2, { value: 'decline' }).ok).toBe(true)
    expect(declined.state.stack).toHaveLength(0)
    expect(declined.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bolt'])

    const paid = table()
    paid.add('Frost Titan', 'titan')
    paid.cast('Lightning Bolt', 'bolt', 2, { targetCardId: 'titan' })
    paid.resolve()
    expect(resolvePendingKeywordChoice(paid.seats, paid.state, 2, { value: 'pay' }).ok).toBe(true)
    expect(paid.state.stack.map((item: any) => item.id)).toHaveLength(1)
    paid.resolve()
    expect(paid.seats[0].battlefieldCards.find((card: any) => card.id === 'titan').damageMarked).toBe(3)
  })

  it("doesn't trigger for your own spell (Frost Titan)", () => {
    const game = table()
    game.add('Frost Titan', 'titan')
    game.state.activeSeatId = 1
    game.cast('Lightning Bolt', 'bolt', 1, { targetCardId: 'titan' })
    expect(game.state.stack.map((item: any) => item.kind)).toEqual(['spell'])
  })
})

describe('countering into the graveyard', () => {
  it('counters target spell and its controller mills four (Countermand)', () => {
    const game = table()
    const bolt = game.cast('Lightning Bolt', 'bolt', 2, { targetSeatId: 1 })
    game.cast('Countermand', 'countermand', 1, { stackObjectId: bolt.stackObject.id })
    game.resolve()
    expect(game.state.stack).toHaveLength(0)
    expect(game.seats[0].lifeTotal).toBe(20)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('bolt')
    expect(game.seats[1].graveyardCards).toHaveLength(5)
    expect(game.seats[1].mainDeck).toHaveLength(2)
  })
})
