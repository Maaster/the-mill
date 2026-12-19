import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AF1: "you may cast <spells> this turn as though they had flash", "the next
// sorcery spell you cast this turn can be cast as though it had flash", and
// "when you next cast an instant or sorcery spell this turn, copy that spell
// twice", on real catalog cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Quicken', 'Borne Upon a Wind', 'Complete the Circuit', 'Divination', 'Grizzly Bears',
    'Lightning Bolt'])
})

const FULL = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
const total = (counters: Record<string, number>) => Object.values(counters).reduce((sum, amount) => sum + amount, 0)

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, index) => copy('Grizzly Bears', `deck-${id}-${index}`, id)), manaCounters: {} }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [], replacementEffects: [] }
  const resolve = () => {
    for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        const answered: any = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          { value: choice.decision?.options?.[0]?.value })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = resolved.events ?? []
      if (events.length) queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  // Seat `seatId` casts the card with full mana and it resolves; returns the mana it spent.
  const cast = (name: string, seatId: number, target: Record<string, unknown> = {}) => {
    const card = copy(name, `${name}-${Math.random()}`, seatId)
    const seat = seats[seatId - 1]
    seat.handCards.push(card)
    seat.manaCounters = { ...FULL }
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), target, getBattlefieldTriggeredAbilities, {})
    if (!result.ok) {
      seat.handCards = seat.handCards.filter((item: any) => item.id !== card.id)
      return result
    }
    const events = result.events ?? []
    if (events.length) queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
    return result
  }
  const put = (name: string, id: string, seatId: number) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const mainPhaseOf = (seatId: number) => Object.assign(state, { activeSeatId: seatId, prioritySeatId: seatId, step: 'precombatMain' })
  const nextTurn = () => {
    const next = advanceTurnWithCombat(seats, state)
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, next)
    mainPhaseOf(state.activeSeatId)
  }
  return { seats, state, cast, put, resolve, mainPhaseOf, nextTurn }
}

describe('AF1: casting as though spells had flash', () => {
  it('Quicken: the next sorcery spell can be cast at instant speed; the one after cannot', () => {
    const game = table()
    expect(game.cast('Quicken', 1).ok).toBe(true)
    game.mainPhaseOf(2)
    expect(game.cast('Grizzly Bears', 1).ok).toBe(false)
    expect(game.cast('Divination', 1).ok).toBe(true)
    expect(game.cast('Divination', 1).ok).toBe(false)
  })

  it('Borne Upon a Wind: spells of any kind at instant speed this turn, not the next turn', () => {
    const game = table()
    expect(game.cast('Borne Upon a Wind', 1).ok).toBe(true)
    game.mainPhaseOf(2)
    expect(game.cast('Grizzly Bears', 1).ok).toBe(true)
    expect(game.cast('Divination', 1).ok).toBe(true)
    game.nextTurn()
    game.mainPhaseOf(2)
    expect(game.cast('Grizzly Bears', 1).ok).toBe(false)
  })

  it('Complete the Circuit: the next instant is copied twice', () => {
    const game = table()
    game.mainPhaseOf(2)
    expect(game.cast('Complete the Circuit', 1).ok).toBe(true)
    expect(game.cast('Lightning Bolt', 1, { targetSeatId: 2 }).ok).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(11)
    expect(game.cast('Lightning Bolt', 1, { targetSeatId: 2 }).ok).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(8)
  })
})
