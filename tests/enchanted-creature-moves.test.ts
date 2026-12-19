import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZS4: an Aura's ability exiles the creature it enchants, or shuffles it into
// its owner's library.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cooped Up', 'Dramatic Accusation', 'Grizzly Bears', 'Forest'])
})

function table(auraName: string) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'other-bears', 2))
  seats[0].battlefieldCards.push({ ...copy(auraName, 'aura', 1), attachedToCardId: 'bears' })
  const activate = () => {
    const activated: any = activateLandAbility(seats, state, 1, 'aura', 0)
    expect(activated.ok, activated.error).toBe(true)
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, activate }
}

describe('moving the enchanted creature', () => {
  it('exiles the enchanted creature, not another one (Cooped Up)', () => {
    const game = table('Cooped Up')
    game.activate()
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['other-bears'])
  })

  it('shuffles the enchanted creature into its owner\'s library (Dramatic Accusation)', () => {
    const game = table('Dramatic Accusation')
    game.activate()
    expect(game.seats[1].mainDeck.map((card: any) => card.id)).toContain('bears')
    expect(game.seats[1].mainDeck).toHaveLength(4)
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['other-bears'])
  })
})
