import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyPermanentForRules, sacrificePermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SA1: "Whenever you (a player) sacrifice <a permanent matching a filter>":
// the permanent as it last existed, left by a sacrifice.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Bloodbriar', 'Smothering Abomination', 'Mortician Beetle', 'Grizzly Bears',
    'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // A permanent leaves (sacrificed or destroyed); the triggers resolve.
  const leave = (cardId: string, how: 'sacrifice' | 'destroy' = 'sacrifice') => {
    const moved: any = how === 'sacrifice' ? sacrificePermanentForRules(seats, state, cardId)
      : destroyPermanentForRules(seats, state, cardId)
    expect(moved?.event).toBeTruthy()
    const events = [moved.event]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, state, copy, leave }
}

describe('sacrifice triggers', () => {
  it('counts another permanent you sacrifice, not a destroyed one or an opponent\'s (Bloodbriar)', () => {
    const game = table()
    const briar = game.copy('Bloodbriar', 'briar')
    game.seats[0].battlefieldCards.push(briar, game.copy('Forest', 'forest'), game.copy('Grizzly Bears', 'bears'))
    game.seats[1].battlefieldCards.push(game.copy('Forest', 'their-forest', 2))
    game.leave('forest')
    expect(briar.plusOneCounters).toBe(1)
    game.leave('bears', 'destroy')
    expect(briar.plusOneCounters).toBe(1)
    game.leave('their-forest')
    expect(briar.plusOneCounters).toBe(1)
  })

  it('triggers when it sacrifices itself, looking back (Smothering Abomination)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Smothering Abomination', 'abomination'), game.copy('Grizzly Bears', 'bears'))
    game.leave('bears')
    expect(game.seats[0].handCards).toHaveLength(1)
    game.leave('abomination')
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('counts creatures any player sacrifices (Mortician Beetle)', () => {
    const game = table()
    const beetle = game.copy('Mortician Beetle', 'beetle')
    game.seats[0].battlefieldCards.push(beetle)
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bears', 2), game.copy('Forest', 'their-forest', 2))
    // A land isn't a creature: nothing triggers.
    game.leave('their-forest')
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    // An opponent's creature: the "you may" choice is asked.
    const event = sacrificePermanentForRules(game.seats, game.state, 'their-bears') as any
    queueTriggeredAbilities(game.seats, game.state, [event.event], getBattlefieldTriggeredAbilities(game.seats, [event.event], game.state))
    expect(game.state.stack).toHaveLength(1)
    expect(game.state.stack[0].sourceCardId).toBe('beetle')
  })
})
