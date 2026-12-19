import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "This creature enters with N <kind> counters on it" (EC1), however it enters.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Spike Feeder', 'Triskelion', 'Swooping Protector', 'Necrogen Censer',
    'Zombify', 'Shock'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  // As the server does: trigger definitions (and the entry hooks) after each step.
  const cast = (name: string, id: string, targets: Record<string, unknown> = {}) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const permanent = (id: string) => seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  return { seats, state, copy, cast, permanent }
}

describe('enters with counters', () => {
  it('a cast creature enters with its +1/+1 counters (Spike Feeder)', () => {
    const game = table()
    game.cast('Spike Feeder', 'feeder')
    expect(game.permanent('feeder').plusOneCounters).toBe(2)
  })

  it('an artifact enters with its charge counters (Necrogen Censer)', () => {
    const game = table()
    game.cast('Necrogen Censer', 'censer')
    expect(getCounterAmount(game.permanent('censer'), 'charge')).toBe(2)
  })

  it('a creature returned from the graveyard enters with its counters too (Triskelion)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Triskelion', 'trisk', 1))
    game.cast('Zombify', 'zombify', { targetCardId: 'trisk' })
    expect(game.permanent('trisk').plusOneCounters).toBe(3)
  })

  it('its shield counter prevents damage once (Swooping Protector)', () => {
    const game = table()
    game.cast('Swooping Protector', 'protector')
    expect(game.permanent('protector').shieldCounters).toBe(1)
    game.cast('Shock', 'shock', { targetCardId: 'protector' })
    expect(game.permanent('protector').damageMarked ?? 0).toBe(0)
    expect(game.permanent('protector').shieldCounters ?? 0).toBe(0)
  })
})
