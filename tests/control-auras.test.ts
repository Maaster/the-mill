import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { performStateBasedActions, sacrificePermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SC2: "You control enchanted creature" (layer 2): the Aura's controller
// controls the creature it enchants while it stays attached; the newest
// control effect wins, and the creature returns when none applies.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Control Magic', 'Mind Control', 'Spirit Away', 'Grafted Identity', 'Grizzly Bears', 'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const castAura = (seatId: number, name: string, id: string, choices: any = {}) => {
    state.activeSeatId = seatId
    state.prioritySeatId = seatId
    const aura = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(aura)
    const cast: any = castSpell(seats, state, seatId, aura.id, getCardSpellDefinition(aura), { targetCardId: 'bears' },
      getBattlefieldTriggeredAbilities, choices)
    expect(cast.ok, cast.error).toBe(true)
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const controllerOf = (cardId: string) => seats.find((seat) => seat.battlefieldCards.some((card: any) => card.id === cardId))?.id
  return { seats, state, copy, castAura, controllerOf }
}

describe('control Auras', () => {
  it("gains control of the enchanted creature while Control Magic stays on it (Control Magic)", () => {
    const game = table()
    game.castAura(1, 'Control Magic', 'magic')
    expect(game.controllerOf('magic')).toBe(1)
    expect(game.controllerOf('bears')).toBe(1)
    // It can't attack the turn its new controller gained control of it.
    game.state.step = 'declareAttackers'
    const attack: any = declareAttacker(game.seats, game.state, 1, 'bears', 2)
    expect(attack.ok).toBe(false)
    expect(attack.error).toMatch(/gained control/i)
    // Next turn it can.
    game.state.turnNumber = 5
    expect((declareAttacker(game.seats, game.state, 1, 'bears', 2) as any).ok).toBe(true)
    game.state.attackers = []

    // The Aura leaves: the creature returns to its controller.
    expect(sacrificePermanentForRules(game.seats, game.state, 'magic')).toBeTruthy()
    performStateBasedActions(game.seats, game.state)
    expect(game.controllerOf('bears')).toBe(2)
    expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'bears').staticControlEffects).toBeUndefined()
  })

  it('lets the newest control Aura decide, and falls back to the older one (Mind Control, Spirit Away)', () => {
    const game = table()
    game.castAura(1, 'Mind Control', 'mind')
    expect(game.controllerOf('bears')).toBe(1)
    // Its owner takes it back with a newer Aura.
    game.castAura(2, 'Spirit Away', 'spirit')
    expect(game.controllerOf('bears')).toBe(2)
    expect(game.controllerOf('spirit')).toBe(2)
    // The newer one leaves: the older one applies again.
    expect(sacrificePermanentForRules(game.seats, game.state, 'spirit')).toBeTruthy()
    performStateBasedActions(game.seats, game.state)
    expect(game.controllerOf('bears')).toBe(1)
    expect(sacrificePermanentForRules(game.seats, game.state, 'mind')).toBeTruthy()
    performStateBasedActions(game.seats, game.state)
    expect(game.controllerOf('bears')).toBe(2)
  })

  it('sacrifices a creature as it is cast and gains control (Grafted Identity)', () => {
    const game = table()
    game.state.activeSeatId = 1
    const aura = game.copy('Grafted Identity', 'grafted', 1)
    game.seats[0].handCards.push(aura)
    // The additional cost must be paid.
    expect((castSpell(game.seats, game.state, 1, aura.id, getCardSpellDefinition(aura), { targetCardId: 'bears' },
      getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
    game.seats[0].handCards = []
    game.seats[0].battlefieldCards.push(game.copy('Hill Giant', 'giant', 1))
    game.castAura(1, 'Grafted Identity', 'grafted', { costs: { payments: [{ cardIds: ['giant'] }] } })
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
    expect(game.controllerOf('bears')).toBe(1)
  })
})
