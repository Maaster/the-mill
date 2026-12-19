import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC19: "Return <this> and target creature you control to their owner's hand"
// (Wizard Mentor) and "Exile <this> and target permanent" (Mangara of
// Corondor); with its only target gone, the ability doesn't resolve (608.2b).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Wizard Mentor', 'Mangara of Corondor', 'Grizzly Bears', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const activate = (cardId: string, targetCardId: string) => {
    const activated: any = activateLandAbility(seats, state, 1, cardId, 0, targetCardId)
    expect(activated.ok, activated.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, activate, ids }
}

describe('a permanent moving itself and its target', () => {
  it('returns Wizard Mentor and your creature to your hand', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Wizard Mentor', 'mentor'), game.copy('Grizzly Bears', 'bears'))
    game.activate('mentor', 'bears')
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.ids(game.seats[0].handCards)).toEqual(['bears', 'mentor'])
  })

  it('exiles Mangara and an opponent\'s artifact, and nothing when the target is gone', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Mangara of Corondor', 'mangara'))
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'ring', 2))
    game.activate('mangara', 'ring')
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['mangara'])
    expect(game.ids(game.seats[1].exileCards)).toEqual(['ring'])

    const fizzled = table()
    fizzled.seats[0].battlefieldCards.push(fizzled.copy('Mangara of Corondor', 'mangara'))
    fizzled.seats[1].battlefieldCards.push(fizzled.copy('Sol Ring', 'ring', 2))
    fizzled.activate('mangara', 'ring')
    // The target leaves before the ability resolves.
    fizzled.seats[1].graveyardCards.push(...fizzled.seats[1].battlefieldCards.splice(0, 1))
    expect(resolveTopOfStack(fizzled.seats, fizzled.state).ok).toBe(true)
    expect(fizzled.ids(fizzled.seats[0].battlefieldCards)).toEqual(['mangara'])
  })
})
