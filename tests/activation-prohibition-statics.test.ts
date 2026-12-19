import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SX3: "its activated abilities can't be activated" (Arrest, Stony Silence,
// Linvala, Keeper of Silence) and "during your turn, your opponents can't ...
// activate abilities of artifacts, creatures, or enchantments" (Grand
// Abolisher), checked on mana abilities, which these statics stop too.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Arrest', 'Stony Silence', 'Linvala, Keeper of Silence', 'Grand Abolisher',
    'Llanowar Elves', 'Sol Ring'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain', activeSeatId: 1,
    prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1, extra: any = {}) => {
    const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0,
      x: 0, y: 0, enteredTurnNumber: 0, ...extra }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // Tap a permanent for mana as its controller (who then has priority).
  const tap = (seatId: number, cardId: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    state.prioritySeatId = seatId
    return activateLandAbility(seats, state, seatId, cardId, 0) as any
  }
  return { seats, state, put, tap }
}

describe('statics that stop activated abilities', () => {
  it("stops the enchanted creature's mana ability (Arrest)", () => {
    const game = table()
    game.put('Llanowar Elves', 'elves', 2)
    game.put('Llanowar Elves', 'free-elves', 2)
    game.put('Arrest', 'arrest', 1, { attachedToCardId: 'elves' })
    expect(game.tap(2, 'elves').ok).toBe(false)
    expect(game.tap(2, 'free-elves').ok).toBe(true)
  })

  it('stops activated abilities of artifacts, not creatures (Stony Silence)', () => {
    const game = table()
    game.put('Stony Silence', 'silence')
    game.put('Sol Ring', 'sol-ring')
    game.put('Llanowar Elves', 'elves')
    expect(game.tap(1, 'sol-ring').ok).toBe(false)
    expect(game.tap(1, 'elves').ok).toBe(true)
  })

  it("stops only opponents' creatures (Linvala, Keeper of Silence)", () => {
    const game = table()
    game.put('Linvala, Keeper of Silence', 'linvala')
    game.put('Llanowar Elves', 'own-elves')
    game.put('Llanowar Elves', 'their-elves', 2)
    expect(game.tap(1, 'own-elves').ok).toBe(true)
    expect(game.tap(2, 'their-elves').ok).toBe(false)
  })

  it("stops opponents only during its controller's turn (Grand Abolisher)", () => {
    const game = table()
    game.put('Grand Abolisher', 'abolisher')
    game.put('Llanowar Elves', 'own-elves')
    game.put('Llanowar Elves', 'their-elves', 2)
    game.put('Sol Ring', 'their-ring', 2)
    expect(game.tap(2, 'their-elves').ok).toBe(false)
    expect(game.tap(2, 'their-ring').ok).toBe(false)
    expect(game.tap(1, 'own-elves').ok).toBe(true)
    game.state.activeSeatId = 2
    expect(game.tap(2, 'their-elves').ok).toBe(true)
  })

  it('stops nothing once the Aura is gone (Arrest)', () => {
    const game = table()
    game.put('Llanowar Elves', 'elves', 2)
    game.put('Arrest', 'arrest', 1, { attachedToCardId: 'elves' })
    expect(game.tap(2, 'elves').ok).toBe(false)
    game.seats[0].battlefieldCards = []
    expect(game.tap(2, 'elves').ok).toBe(true)
  })
})
