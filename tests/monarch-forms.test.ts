import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MY1: "you become the monarch" (725) as a step and an ability, and the
// monarch conditions: "if you're the monarch" on a trigger (603.4) and "as
// long as you're the monarch" on a static.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Palace Sentinels', 'Feast of Succession', 'Throne Warden', 'Garrulous Sycophant',
    'Dawnglade Regent', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const trigger = (event: any) => queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const keywords = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state).keywords.map((keyword: string) => keyword.toLowerCase())
  }
  return { seats, state, copy, put, trigger, resolve, keywords }
}

describe('the monarch', () => {
  it('makes you the monarch as it enters, taking it from another player (Palace Sentinels)', () => {
    const game = table()
    game.state.monarchSeatId = 2
    game.put('Palace Sentinels', 'sentinels')
    expect(game.trigger({ type: 'permanent-entered', cardId: 'sentinels', seatId: 1 })).toBe(1)
    game.resolve()
    expect(game.state.monarchSeatId).toBe(1)
  })

  it('gives -4/-4 to all creatures and makes you the monarch (Feast of Succession)', () => {
    const game = table()
    game.state.monarchSeatId = 2
    game.put('Hill Giant', 'giant')
    game.put('Grizzly Bears', 'bears', 2)
    const spell = game.copy('Feast of Succession', 'feast')
    game.seats[0].handCards.push(spell)
    const response: any = castSpell(game.seats, game.state, 1, 'feast', getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.state.monarchSeatId).toBe(1)
    // Both creatures get -4/-4 and die as state-based actions (704.5f).
    expect(game.seats.map((seat: any) => seat.battlefieldCards.map((card: any) => card.id))).toEqual([[], []])
    expect(game.seats.map((seat: any) => seat.graveyardCards.map((card: any) => card.id).sort())).toEqual([['feast', 'giant'], ['bears']])
  })

  it('puts a counter on it at your end step only while you\'re the monarch (Throne Warden)', () => {
    const game = table()
    const warden = game.put('Throne Warden', 'warden')
    game.state.monarchSeatId = 2
    expect(game.trigger({ type: 'turn-end-step-begins', seatId: 1 })).toBe(0)
    game.state.monarchSeatId = 1
    expect(game.trigger({ type: 'turn-end-step-begins', seatId: 1 })).toBe(1)
    game.resolve()
    expect(warden.counters?.['+1/+1'] ?? warden.plusOneCounters).toBe(1)
  })

  it('drains each opponent at your end step while you\'re the monarch, not after losing it (Garrulous Sycophant)', () => {
    const game = table()
    game.put('Garrulous Sycophant', 'sycophant')
    game.state.monarchSeatId = 1
    expect(game.trigger({ type: 'turn-end-step-begins', seatId: 1 })).toBe(1)
    game.resolve()
    expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([21, 19])
    // Rechecked as it resolves (603.4): no longer the monarch, nothing happens.
    expect(game.trigger({ type: 'turn-end-step-begins', seatId: 1 })).toBe(1)
    game.state.monarchSeatId = 2
    game.resolve()
    expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([21, 19])
  })

  it('gives your permanents hexproof as long as you\'re the monarch (Dawnglade Regent)', () => {
    const game = table()
    game.put('Dawnglade Regent', 'regent')
    const giant = game.put('Hill Giant', 'giant')
    const bears = game.put('Grizzly Bears', 'bears', 2)
    expect(game.keywords(giant)).not.toContain('hexproof')
    game.state.monarchSeatId = 1
    expect(game.keywords(giant)).toContain('hexproof')
    expect(game.keywords(bears)).not.toContain('hexproof')
    game.state.monarchSeatId = 2
    expect(game.keywords(giant)).not.toContain('hexproof')
  })
})
