import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SX4: combat statics via native definitions: "creatures with forestwalk can be
// blocked as though they didn't have forestwalk" (Deadfall), "enchanted
// creature can block creatures with landwalk abilities ..." (Street Savvy),
// "each creature assigns combat damage equal to its toughness rather than its
// power" (Doran, the Siege Tower) and "enchanted creature ... is goaded"
// (Psychic Impetus).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Deadfall', 'Street Savvy', 'Doran, the Siege Tower', 'Psychic Impetus', 'Shiny Impetus',
    'Shanodin Dryads', 'Grizzly Bears', 'Horned Turtle', 'Forest'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (name: string, id: string, seatId = 1, extra: any = {}) => {
    const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0,
      x: 0, y: 0, enteredTurnNumber: 0, ...extra }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // Declare the attackers, then move to declare blockers.
  const attack = (...ids: string[]) => {
    refreshBattlefieldRuleEffects(seats, state)
    for (const id of ids) {
      const declared: any = declareAttacker(seats, state, 1, id, 2)
      expect(declared.ok, declared.error).toBe(true)
    }
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, advanced.turnState)
    expect(state.step).toBe('declareBlockers')
    refreshBattlefieldRuleEffects(seats, state)
  }
  return { seats, state, put, attack }
}

describe('combat statics', () => {
  it('lets forestwalkers be blocked (Deadfall), and only with it', () => {
    const without = table()
    without.put('Shanodin Dryads', 'dryads')
    without.put('Forest', 'forest', 2)
    without.put('Grizzly Bears', 'bears', 2)
    without.attack('dryads')
    expect((declareBlocker(without.seats, without.state, 2, 'bears', 'dryads') as any).ok).toBe(false)

    const game = table()
    game.put('Shanodin Dryads', 'dryads')
    game.put('Forest', 'forest', 2)
    game.put('Grizzly Bears', 'bears', 2)
    game.put('Deadfall', 'deadfall', 2)
    game.attack('dryads')
    const blocked: any = declareBlocker(game.seats, game.state, 2, 'bears', 'dryads')
    expect(blocked.ok, blocked.error).toBe(true)
  })

  it('lets only the enchanted creature block a landwalker (Street Savvy)', () => {
    const game = table()
    game.put('Shanodin Dryads', 'dryads')
    game.put('Forest', 'forest', 2)
    game.put('Grizzly Bears', 'bears', 2)
    game.put('Grizzly Bears', 'savvy-bears', 2)
    game.put('Street Savvy', 'savvy', 2, { attachedToCardId: 'savvy-bears' })
    game.attack('dryads')
    expect((declareBlocker(game.seats, game.state, 2, 'bears', 'dryads') as any).ok).toBe(false)
    const blocked: any = declareBlocker(game.seats, game.state, 2, 'savvy-bears', 'dryads')
    expect(blocked.ok, blocked.error).toBe(true)
  })

  it('has each creature assign combat damage equal to its toughness (Doran, the Siege Tower)', () => {
    const game = table()
    game.put('Doran, the Siege Tower', 'doran', 2)
    const turtle = game.put('Horned Turtle', 'turtle')
    game.attack('turtle')
    game.state.step = 'combatDamage'
    const resolved: any = resolveCombatDamage(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    // Horned Turtle is 1/4: 4 damage to the defending player.
    expect(game.seats[1].lifeTotal).toBe(16)
    expect(turtle.damageMarked).toBe(0)
  })

  it('makes the enchanted creature attack each combat (Psychic Impetus)', () => {
    const game = table()
    game.put('Grizzly Bears', 'bears')
    game.put('Psychic Impetus', 'impetus', 2, { attachedToCardId: 'bears' })
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Leaving declare attackers without the goaded creature attacking is refused.
    expect((advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
    game.attack('bears')
  })

  it("gives the Aura's controller a Treasure when the goaded creature attacks (Shiny Impetus)", () => {
    const game = table()
    game.put('Grizzly Bears', 'bears')
    game.put('Shiny Impetus', 'impetus', 2, { attachedToCardId: 'bears' })
    game.attack('bears')
    const event = { type: 'creature-attacks', cardId: 'bears', seatId: 1, attackIndex: 0, attackCount: 1, defenderSeatId: 2,
      targetSeatId: 2 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(game.state.stack.length).toBe(1)
    for (let guard = 0; game.state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(5)
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(1)
    expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Treasure')).toBe(false)
  })
})
