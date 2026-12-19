import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// BL1: "whenever this creature blocks a <creature>", "whenever this creature
// becomes blocked by a <creature>" (once per blocker, 509.3d), "whenever a
// <creature> becomes blocked".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ezuri\'s Archers', 'Rabid Wolverines', 'Sylvan Basilisk', 'Somberwald Alpha',
    'Grizzly Bears', 'Wind Drake', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareBlockers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Seat 2 blocks seat 1's attacker with these blockers: the block events, then the triggers.
  const block = (attackerId: string, blockerIds: string[]) => {
    const events: any[] = blockerIds.map((cardId) => ({ type: 'creature-blocks-creature', cardId, targetCardId: attackerId, seatId: 2 }))
    events.push({ type: 'creature-becomes-blocked', cardId: attackerId, seatId: 1, defenderSeatId: 2, targetSeatId: 2,
      blockerCount: blockerIds.length, blockerCardIds: blockerIds })
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const stats = (card: any) => {
    const characteristics = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [characteristics.power, characteristics.toughness]
  }
  return { seats, state, copy, block, stats }
}

describe('block triggers', () => {
  it('gets +3/+0 only when it blocks a creature with flying (Ezuri\'s Archers)', () => {
    const game = table()
    const archers = game.copy('Ezuri\'s Archers', 'archers', 2)
    game.seats[1].battlefieldCards.push(archers)
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Wind Drake', 'drake'))
    const [power] = game.stats(archers)
    game.block('bears', ['archers'])
    expect(game.stats(archers)[0]).toBe(power)
    game.block('drake', ['archers'])
    expect(game.stats(archers)[0]).toBe(power + 3)
  })

  it('triggers once for each creature blocking it (Rabid Wolverines)', () => {
    const game = table()
    const wolverines = game.copy('Rabid Wolverines', 'wolverines')
    game.seats[0].battlefieldCards.push(wolverines)
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'b1', 2), game.copy('Grizzly Bears', 'b2', 2))
    const [power, toughness] = game.stats(wolverines)
    game.block('wolverines', ['b1', 'b2'])
    expect(game.stats(wolverines)).toEqual([power + 2, toughness + 2])
  })

  it('destroys the creature blocking it (Sylvan Basilisk)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sylvan Basilisk', 'basilisk'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'blocker', 2))
    game.block('basilisk', ['blocker'])
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['basilisk'])
  })

  it('gives a blocked creature you control +1/+1, once (Somberwald Alpha)', () => {
    const game = table()
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.push(game.copy('Somberwald Alpha', 'alpha'), bears)
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'b1', 2), game.copy('Grizzly Bears', 'b2', 2))
    game.block('bears', ['b1', 'b2'])
    expect(game.stats(bears)).toEqual([3, 3])
  })
})
