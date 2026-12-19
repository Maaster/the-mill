import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SV7: "you and target opponent each draw N cards" (Secret Rendezvous, Sky
// Crier) and targeted discards whose scripts carry a target prompt (Kaito's
// Pursuit, Abyssal Horror).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Secret Rendezvous', 'Sky Crier', "Kaito's Pursuit", 'Abyssal Horror', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (const seat of seats) seat.mainDeck.push(...[1, 2, 3, 4].map((index) => copy('Island', `deck-${seat.id}-${index}`, seat.id)))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `${name}-card`, 1)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  // Answers a trigger's target choice with seat 2, other decisions with their first option.
  const resolveAll = () => {
    for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => String(option.value))
        const answered = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          { value: options.includes('2') ? '2' : options[0] })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
  }
  const handSize = (seatId: number) => seats[seatId - 1].handCards.filter((card: any) => card.id.startsWith('deck-')).length
  return { seats, state, copy, cast, resolveAll, handSize }
}

describe('you and target opponent each draw (SV7)', () => {
  it('draws three for you and three for the target opponent only (Secret Rendezvous)', () => {
    const game = table()
    expect(game.cast('Secret Rendezvous', { targetSeatId: 1 }).ok).toBe(false)
    expect(game.cast('Secret Rendezvous', { targetSeatId: 3 }).ok).toBe(true)
    game.resolveAll()
    expect([1, 2, 3].map(game.handSize)).toEqual([3, 0, 3])
  })

  it('draws a card each when activated (Sky Crier)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sky Crier', 'crier', 1))
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'crier', 0, undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    game.resolveAll()
    expect([1, 2, 3].map(game.handSize)).toEqual([1, 1, 0])
  })
})

describe('targeted discards with a target prompt (SV7)', () => {
  it('makes the target player discard two cards; your Ninjas and Rogues gain menace (Kaito\'s Pursuit)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Island', 'their-1', 2), game.copy('Island', 'their-2', 2))
    expect(game.cast("Kaito's Pursuit", { targetSeatId: 2 }).ok).toBe(true)
    game.resolveAll()
    expect(game.seats[1].handCards).toHaveLength(0)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id).sort()).toEqual(['their-1', 'their-2'])
  })

  it('makes the target player discard two cards as it enters (Abyssal Horror)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Island', 'their-1', 2), game.copy('Island', 'their-2', 2), game.copy('Island', 'their-3', 2))
    expect(game.cast('Abyssal Horror').ok).toBe(true)
    game.resolveAll()
    expect(game.seats[1].handCards).toHaveLength(1)
  })
})
