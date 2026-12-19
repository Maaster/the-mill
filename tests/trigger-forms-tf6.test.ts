import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TF6: "whenever one or more creatures attack you" (creaturesAttackYou),
// "whenever a +1/+1 counter is put on this creature" (once for each counter),
// and "when a spell or ability an opponent controls causes you to discard this card".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Orim's Prayer", 'Fathom Mage', 'Metrognome', 'Grizzly Bears', 'Hill Giant', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Queue the events' triggers; returns how many went on the stack, then resolves them.
  const fire = (events: any[], resolve = true) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    const triggered = state.stack.length
    while (resolve && state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return triggered
  }
  return { seats, state, copy, fire }
}

describe('trigger forms (TF6)', () => {
  it("gains 1 life for each attacking creature when creatures attack you, not a planeswalker or another player (Orim's Prayer)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy("Orim's Prayer", 'prayer', 1))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'a1', 2), game.copy('Hill Giant', 'a2', 2))
    game.state.attackers = [{ cardId: 'a1', defenderSeatId: 1 }, { cardId: 'a2', defenderSeatId: 1 }]
    expect(game.fire([{ type: 'attackers-declared-one-target', seatId: 2, attackerCardIds: ['a1', 'a2'], defenderSeatId: 1,
      targetSeatId: 1 }])).toBe(1)
    expect(game.seats[0].lifeTotal).toBe(22)
    // Your own attack on an opponent, and an attack on a planeswalker of yours.
    expect(game.fire([{ type: 'attackers-declared-one-target', seatId: 1, attackerCardIds: ['x'], defenderSeatId: 2, targetSeatId: 2 }])).toBe(0)
    expect(game.fire([{ type: 'attackers-declared-one-target', seatId: 2, attackerCardIds: ['a1'], defenderSeatId: 1,
      targetCardId: 'walker' }])).toBe(0)
  })

  it('triggers once for each +1/+1 counter put on it (Fathom Mage)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Fathom Mage', 'mage', 1), game.copy('Grizzly Bears', 'bears', 1))
    // "You may draw": each trigger waits for its choice as it resolves.
    expect(game.fire([{ type: 'counter-added', cardId: 'mage', seatId: 1, counterType: '+1/+1', amount: 3 }], false)).toBe(3)
    game.state.stack = []
    expect(game.fire([{ type: 'counter-added', cardId: 'bears', seatId: 1, counterType: '+1/+1', amount: 2 }], false)).toBe(0)
  })

  it("creates four Gnomes only when an opponent's spell or ability makes you discard Metrognome", () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Metrognome', 'gnome', 1))
    expect(game.fire([{ type: 'card-discarded', cardId: 'gnome', seatId: 1, causedByOpponent: false }])).toBe(0)
    expect(game.fire([{ type: 'card-discarded', cardId: 'gnome', seatId: 1, causedByOpponent: true }])).toBe(1)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Gnome')).toHaveLength(4)
  })
})
