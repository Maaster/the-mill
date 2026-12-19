import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TX6: "Whenever a creature dealt damage by this creature this turn dies"
// (trigger victimOfSourceDies): the damage is recorded per permanent this turn.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blood Cultist', 'Abattoir Ghoul', 'Savannah Lions', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Blood Cultist', 'cultist', 1))
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Blood Cultist: {T}: 1 damage to target creature.
  const ping = (targetCardId: string) => {
    const cultist = seats[0].battlefieldCards.find((card: any) => card.id === 'cultist')
    cultist.rotation = 0
    const activated: any = activateLandAbility(seats, state, 1, 'cultist', 0, targetCardId)
    expect(activated.ok, activated.error).toBe(true)
    resolve()
  }
  // A creature dies another way: lethal damage marked by no source, then state-based actions.
  const kill = (cardId: string) => {
    seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === cardId).damageMarked = 99
    const { events } = performStateBasedActions(seats, state) as any
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  const counters = () => seats[0].battlefieldCards.find((card: any) => card.id === 'cultist').plusOneCounters ?? 0
  return { seats, state, copy, ping, kill, counters }
}

describe('a creature dealt damage by this creature this turn dies', () => {
  it('puts a +1/+1 counter on Blood Cultist when the creature it pinged dies', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Savannah Lions', 'lions', 2))
    game.ping('lions')
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['lions'])
    expect(game.counters()).toBe(1)
  })

  it('counts a creature it damaged earlier this turn that dies another way, not one it never damaged', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Savannah Lions', 'lions', 2))
    game.ping('giant')
    expect(game.counters()).toBe(0)
    game.kill('lions')
    expect(game.counters()).toBe(0)
    game.kill('giant')
    expect(game.counters()).toBe(1)
  })

  it('does not count damage dealt on an earlier turn', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.ping('giant')
    game.state.turnNumber += 1
    game.kill('giant')
    expect(game.counters()).toBe(0)
  })

  it('gains life equal to the dead creature\'s toughness (Abattoir Ghoul)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Abattoir Ghoul', 'ghoul', 1))
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    // The Ghoul dealt the Giant damage this turn (as in combat).
    game.state.damageTrackingTurnNumber = game.state.turnNumber
    game.state.damageSourceCardIdsByCardThisTurn = { giant: ['ghoul'] }
    game.state.damageSourceCardIdsBySeatThisTurn = {}
    game.kill('giant')
    expect(game.seats[0].lifeTotal).toBe(23)
  })
})
