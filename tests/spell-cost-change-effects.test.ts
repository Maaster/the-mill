import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DC1: "the next instant or sorcery spell you cast this turn costs {X} less"
// and "until your next turn, spells your opponents cast cost {1} more", on
// real catalog cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Kaza, Roil Chaser', 'Tax Collector', 'Divination', 'Grizzly Bears', 'Lightning Bolt', 'Prodigal Sorcerer'])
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
    expect(result.ok, result.error).toBe(true)
    const spent = total(FULL) - total(seat.manaCounters)
    resolve()
    return spent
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

describe('DC1: spell cost changes from resolved effects', () => {
  it('Kaza: the next instant or sorcery spell costs {X} less, X fixed as the ability resolves; then it is used up', () => {
    const game = table()
    game.put('Kaza, Roil Chaser', 'kaza', 1)
    game.put('Prodigal Sorcerer', 'wizard', 1)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'kaza', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    // Two Wizards as it resolved; one leaving later doesn't change X.
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'wizard')
    expect(game.cast('Grizzly Bears', 1)).toBe(2)
    expect(game.cast('Divination', 1)).toBe(1)
    expect(game.cast('Divination', 1)).toBe(3)
  })

  it('Tax Collector: until your next turn, spells your opponents cast cost {1} more', () => {
    const game = table()
    expect(game.cast('Tax Collector', 1)).toBe(2)
    expect(game.cast('Divination', 1)).toBe(3)
    game.nextTurn()
    expect(game.state.activeSeatId).toBe(2)
    expect(game.cast('Divination', 2)).toBe(4)
    expect(game.cast('Grizzly Bears', 2)).toBe(3)
    game.nextTurn()
    game.mainPhaseOf(2)
    expect(game.cast('Divination', 2)).toBe(3)
  })
})
