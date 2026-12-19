import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { addPlayerEffect, expirePlayerEffects, hasPlayerEffect } from '../server/rules-state/player-effects.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// NC1: "<players> can't cast <spells> this turn / until the end of your next
// turn", on real catalog cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cease-Fire', 'Single Combat', 'Render Silent', 'Grizzly Bears', 'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: {} }))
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
  // Seat `seatId` tries to cast the card; returns the cast result (resolved unless `hold`).
  const tryCast = (name: string, seatId: number, target: Record<string, unknown> = {}, hold = false) => {
    const card = copy(name, `${name}-${Math.random()}`, seatId)
    const seat = seats[seatId - 1]
    seat.handCards.push(card)
    seat.manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), target, getBattlefieldTriggeredAbilities, {})
    if (!result.ok) seat.handCards = seat.handCards.filter((item: any) => item.id !== card.id)
    else if (!hold) resolve()
    return result
  }
  const cast = (name: string, seatId: number, target: Record<string, unknown> = {}, hold = false) => {
    const result = tryCast(name, seatId, target, hold)
    expect(result.ok, result.error).toBe(true)
  }
  // Seat `seatId`'s own main phase in the current turn.
  const mainPhaseOf = (seatId: number) => Object.assign(state, { activeSeatId: seatId, prioritySeatId: seatId, step: 'precombatMain' })
  const nextTurn = () => {
    const next = advanceTurnWithCombat(seats, state)
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, next)
    mainPhaseOf(state.activeSeatId)
  }
  return { seats, state, cast, tryCast, mainPhaseOf, nextTurn }
}

describe('NC1: casting restrictions from resolved effects', () => {
  it('Cease-Fire: the target player can\'t cast creature spells this turn, other spells and players are unaffected', () => {
    const game = table()
    game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'drawn', ownerSeatId: 1 })
    game.cast('Cease-Fire', 1, { targetSeatId: 2 })
    expect(game.seats[0].handCards).toHaveLength(1)
    game.mainPhaseOf(2)
    expect(game.tryCast('Grizzly Bears', 2).ok).toBe(false)
    game.cast('Lightning Bolt', 2, { targetSeatId: 1 })
    expect(game.seats[0].lifeTotal).toBe(17)
    game.mainPhaseOf(1)
    game.cast('Grizzly Bears', 1)
  })

  it('Render Silent: the countered spell\'s controller can\'t cast spells this turn', () => {
    const game = table()
    game.mainPhaseOf(2)
    game.cast('Lightning Bolt', 2, { targetSeatId: 1 }, true)
    game.cast('Render Silent', 1, { stackObjectId: game.state.stack.at(-1).id })
    expect(game.seats[0].lifeTotal).toBe(20)
    game.mainPhaseOf(2)
    expect(game.tryCast('Lightning Bolt', 2, { targetSeatId: 1 }).ok).toBe(false)
    game.mainPhaseOf(1)
    game.cast('Lightning Bolt', 1, { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('Single Combat: cast in your own turn, it lasts through the end of your next turn', () => {
    const game = table()
    game.cast('Single Combat', 1)
    expect(game.tryCast('Grizzly Bears', 1).ok).toBe(false)
    game.cast('Lightning Bolt', 1, { targetSeatId: 2 })
    game.nextTurn()
    expect(game.state.activeSeatId).toBe(2)
    expect(game.tryCast('Grizzly Bears', 2).ok).toBe(false)
    game.nextTurn()
    expect(game.state.activeSeatId).toBe(1)
    expect(game.tryCast('Grizzly Bears', 1).ok).toBe(false)
    game.nextTurn()
    expect(game.state.activeSeatId).toBe(2)
    game.cast('Grizzly Bears', 2)
  })

  it('"until your next turn" ends as the controller\'s next turn begins, or when the controller has left', () => {
    const state: any = { turnNumber: 2 }
    addPlayerEffect(state, { kind: 'cantCastSpells', seatId: 2, expires: 'untilControllerNextTurn', controllerSeatId: 1,
      spells: { not: { types: ['Creature'] } } })
    expirePlayerEffects(state, 1, 2, [1, 2])
    state.turnNumber = 3
    expect(hasPlayerEffect(state, 'cantCastSpells', 2)).toBe(true)
    expirePlayerEffects(state, 2, 1, [1, 2])
    expect(hasPlayerEffect(state, 'cantCastSpells', 2)).toBe(false)
    addPlayerEffect(state, { kind: 'cantCastSpells', seatId: 2, expires: 'untilControllerNextTurn', controllerSeatId: 1 })
    expirePlayerEffects(state, 2, 2, [2])
    expect(hasPlayerEffect(state, 'cantCastSpells', 2)).toBe(false)
  })
})
