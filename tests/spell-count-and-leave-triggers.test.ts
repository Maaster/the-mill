import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TF3: "a spell other than your first spell each turn", "a spell that targets
// a creature you control" (the spellCast family), and "when this leaves the
// battlefield" without a destination.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Arcbound Tracker', 'Season of Growth', 'Circuit Mender', 'Ornithopter', 'Giant Growth',
    'Unsummon', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, request: any = {}) => {
    const spell = copy(name, id, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), request, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, cast }
}

describe('spell-cast trigger counts and targets', () => {
  it('puts a counter on Arcbound Tracker for each spell after your first this turn', () => {
    const game = table()
    const tracker = game.copy('Arcbound Tracker', 'tracker', 1)
    tracker.plusOneCounters = 2
    game.seats[0].battlefieldCards.push(tracker)
    game.cast('Ornithopter', 'o1')
    expect(tracker.plusOneCounters).toBe(2)
    game.cast('Ornithopter', 'o2')
    expect(tracker.plusOneCounters).toBe(3)
    game.cast('Ornithopter', 'o3')
    expect(tracker.plusOneCounters).toBe(4)
  })

  it('draws for a spell that targets a creature you control, not an opponent\'s (Season of Growth)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Forest', 'f1', 1), game.copy('Forest', 'f2', 1))
    game.seats[0].battlefieldCards.push(game.copy('Season of Growth', 'season', 1), game.copy('Grizzly Bears', 'mine', 1))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'theirs', 2))
    game.cast('Giant Growth', 'g1', { targetCardId: 'theirs' })
    expect(game.seats[0].handCards).toHaveLength(0)
    game.cast('Giant Growth', 'g2', { targetCardId: 'mine' })
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].mainDeck).toHaveLength(1)
  })
})

describe('when this leaves the battlefield', () => {
  it('draws a card when Circuit Mender returns to its owner\'s hand', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Forest', 'f1', 1))
    game.seats[0].battlefieldCards.push(game.copy('Circuit Mender', 'mender', 1))
    game.cast('Unsummon', 'unsummon', { targetCardId: 'mender' })
    expect(game.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['f1', 'mender'])
  })
})
