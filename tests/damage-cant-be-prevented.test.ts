import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { damageCantBePrevented } from '../server/rules-state/player-effects.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DP1: "Damage can't be prevented this turn" (615.12): prevention effects
// prevent nothing and prevention shields aren't used up; a shield counter is
// still removed. TS1: an untargeted first step, then a step with its own target.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Skullcrack', 'Call In a Professional', 'Flaring Pain', 'Healing Salve',
    'Thassa\'s Bounty', 'Shock', 'Grizzly Bears', 'Vampire Nighthawk', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const library = (seatId: number) => Array.from({ length: 6 }, (_, index) => copy('Forest', `forest-${seatId}-${index}`, seatId))
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: library(id),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
  let count = 0
  const cast = (name: string, targets: Record<string, unknown>, choices: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${count++}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, [], choices)
    expect(response.ok).toBe(true)
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, state, cast, copy }
}

describe("damage can't be prevented", () => {
  it('deals the damage through a prevention shield without using it up (Skullcrack, Healing Salve)', () => {
    const game = table()
    game.cast('Healing Salve', { targetSeatId: 2 }, { modeIndexes: [1] })
    game.cast('Skullcrack', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(17)
    // The shield isn't used up (615.12).
    const shield = game.state.replacementEffects.find((effect: any) => effect.operation?.type === 'preventUpToAmount')
    expect(shield.remainingAmount ?? shield.operation.amount).toBe(3)
  })

  it('stops all players gaining life this turn (Skullcrack)', () => {
    const game = table()
    game.cast('Skullcrack', { targetSeatId: 2 })
    game.cast('Healing Salve', { targetSeatId: 1 }, { modeIndexes: [0] })
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('removes a shield counter but still deals the damage (Call In a Professional)', () => {
    const game = table()
    game.seats[1].battlefieldCards[0].shieldCounters = 1
    game.cast('Call In a Professional', { targetCardId: 'bears' })
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
  })

  it('applies to every source this turn, and ends with the turn (Flaring Pain, Shock)', () => {
    const game = table()
    game.cast('Healing Salve', { targetSeatId: 2 }, { modeIndexes: [1] })
    game.cast('Flaring Pain', {})
    game.cast('Shock', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(18)
    game.state.turnNumber = 3
    expect(damageCantBePrevented(game.state)).toBe(false)
    game.cast('Healing Salve', { targetSeatId: 2 }, { modeIndexes: [1] })
    game.cast('Shock', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('removes one shield counter for the combat damage, and all of it is dealt (Flaring Pain)', () => {
    const game = table()
    game.cast('Flaring Pain', {})
    const attacker = game.copy('Grizzly Bears', 'attacker', 1)
    // One counter: the first damage event removes it, and the damage of both
    // blockers is dealt (without the effect, none would be).
    attacker.shieldCounters = 1
    game.seats[0].battlefieldCards.push(attacker)
    game.seats[1].battlefieldCards.push(game.copy('Vampire Nighthawk', 'nighthawk', 2))
    game.state.step = 'combatDamage'
    Object.assign(game.state, { attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
      blockers: [{ cardId: 'nighthawk', attackerId: 'attacker' }, { cardId: 'bears', attackerId: 'attacker' }] })
    const dealt: any = resolveCombatDamage(game.seats, game.state)
    expect(dealt.ok, dealt.error).toBe(true)
    expect(getCounterAmount(attacker, 'shield')).toBe(0)
    expect(game.seats[0].battlefieldCards).not.toContain(attacker)
    // The damage was dealt, so lifelink gains life.
    expect(game.seats[1].lifeTotal).toBe(22)
  })

  it('protection doesn\'t prevent combat damage (Flaring Pain)', () => {
    const game = table()
    const attacker = game.copy('Grizzly Bears', 'attacker', 1)
    game.seats[0].battlefieldCards.push(attacker)
    game.seats[1].battlefieldCards[0].keywords = ['Protection from green']
    game.state.step = 'combatDamage'
    Object.assign(game.state, { attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
      blockers: [{ cardId: 'bears', attackerId: 'attacker' }] })
    const probe = structuredClone({ seats: game.seats, state: game.state })
    expect((resolveCombatDamage(probe.seats, probe.state) as any).ok).toBe(true)
    expect(probe.seats[1].battlefieldCards.map((card: any) => card.id)).toContain('bears')
    game.cast('Flaring Pain', {})
    game.state.step = 'combatDamage'
    expect((resolveCombatDamage(game.seats, game.state) as any).ok).toBe(true)
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).not.toContain('bears')
  })

  it('draws, then the target player mills (Thassa\'s Bounty)', () => {
    const game = table()
    game.cast('Thassa\'s Bounty', { targetSeatId: 2 })
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(game.seats[1].graveyardCards).toHaveLength(3)
  })
})
