import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EK7: the Chain cards: "Then that player or that permanent's controller may
// pay {R}{R}. If the player does, they may copy this spell and may choose a new
// target for that copy." The copy is theirs (707.10) and has the same text.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Chain Lightning', 'Chain of Smog', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 9, red: 9, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: Record<string, unknown>) => {
    const card = copy(name, 'spell')
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities) as any
  }
  // Resolve until the stack is empty, answering each decision in turn:
  // [seat, answer]; the decision must be that seat's.
  const resolveAll = (answers: [number, Record<string, unknown>][] = []) => {
    for (let guard = 0; state.stack.length > 0 || state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(30)
      if (state.pendingKeywordChoice) {
        const next = answers.shift()
        expect(next, `an answer for ${JSON.stringify(state.pendingKeywordChoice.decision?.prompt)}`).toBeDefined()
        const [seatId, answer] = next!
        expect(state.pendingKeywordChoice.decision.chooserSeatId).toBe(seatId)
        const answered: any = resolvePendingKeywordChoice(seats, state, seatId, answer)
        expect(answered.ok, `${answered.error} ${String(JSON.stringify(state.pendingKeywordChoice?.decision)).slice(0, 400)}`).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    expect(answers).toEqual([])
  }
  return { seats, state, copy, cast, resolveAll }
}

describe('Chain Lightning', () => {
  it('lets the damaged player pay {R}{R} and copy it at a new target', () => {
    const game = table()
    expect(game.cast('Chain Lightning', { targetSeatId: 2 }).ok).toBe(true)
    // Seat 2 pays {R}{R}, copies it, and changes the copy's target to seat 3; seat 3 declines to pay.
    game.resolveAll([[2, { value: 'pay' }], [2, { value: 'yes' }], [2, { value: '3' }], [3, { value: 'decline' }]])
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 17, 17])
    expect(game.seats[1].manaCounters.red).toBe(7)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['spell'])
  })

  it("asks the destroyed creature's controller, as it last existed", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    expect(game.cast('Chain Lightning', { targetCardId: 'bears' }).ok).toBe(true)
    game.resolveAll([[2, { value: 'decline' }]])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
  })
})

describe('Chain of Smog', () => {
  it('lets the target player copy it without paying, at a new target', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Island', 'h2-a', 2), game.copy('Island', 'h2-b', 2))
    game.seats[0].handCards.push(game.copy('Island', 'h1-a'), game.copy('Island', 'h1-b'))
    expect(game.cast('Chain of Smog', { targetSeatId: 2 }).ok).toBe(true)
    // Seat 2 discards both cards, copies it at seat 1; seat 1 discards both and declines to copy.
    game.resolveAll([[2, { value: 'h2-a' }], [2, { value: 'h2-b' }], [2, { value: 'yes' }], [2, { value: '1' }],
      [1, { value: 'h1-a' }], [1, { value: 'h1-b' }], [1, { value: 'no' }]])
    expect(game.seats[1].handCards).toHaveLength(0)
    expect(game.seats[0].handCards).toHaveLength(0)
  })
})
