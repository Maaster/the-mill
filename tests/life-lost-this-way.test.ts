import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TX2: "Each opponent loses N life. You gain life equal to the life lost this
// way": the life each opponent actually lost (rule 119.3).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Exsanguinate', 'Gray Merchant of Asphodel'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const exsanguinate = (x: number) => {
    const card = copy('Exsanguinate', 'spell', 1)
    seats[0].handCards.push(card)
    const cast: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities,
      { xValue: x })
    expect(cast.ok, cast.error).toBe(true)
    resolve()
  }
  return { seats, state, copy, resolve, exsanguinate, life: () => seats.map((seat) => seat.lifeTotal) }
}

describe('you gain life equal to the life lost this way', () => {
  it('gains the life every opponent lost (Exsanguinate, X = 3)', () => {
    const game = table()
    game.exsanguinate(3)
    expect(game.life()).toEqual([26, 17, 17])
  })

  it('counts only life actually lost: a player who left the game loses none', () => {
    const game = table()
    game.seats[2].isEliminated = true
    game.exsanguinate(4)
    expect(game.life()).toEqual([24, 16, 20])
  })

  it('drains for your devotion to black when it enters (Gray Merchant of Asphodel)', () => {
    const game = table()
    // Gray Merchant's own {B}{B} counts: devotion 2.
    game.seats[0].battlefieldCards.push(game.copy('Gray Merchant of Asphodel', 'merchant', 1))
    const events = [{ type: 'permanent-entered', cardId: 'merchant', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolve()
    expect(game.life()).toEqual([24, 18, 18])
  })
})
