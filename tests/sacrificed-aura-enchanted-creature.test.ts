import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC24: "{cost}, Sacrifice this Aura: Exile enchanted creature": the creature
// the Aura was attached to as the ability was activated (608.2h).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Choking Restraints', 'Path to Redemption', 'Grizzly Bears'])
})

function table(aura: string) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2), copy('Grizzly Bears', 'other', 2))
  seats[0].battlefieldCards.push({ ...copy(aura, 'aura'), attachedToCardId: 'bears' })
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

describe('a sacrificed Aura exiles the creature it enchanted', () => {
  it('exiles the enchanted creature after the Aura is sacrificed (Choking Restraints)', () => {
    const game = table('Choking Restraints')
    game.activate()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['aura'])
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['other'])
  })

  it('exiles it and creates an Ally only during your turn (Path to Redemption)', () => {
    const game = table('Path to Redemption')
    game.state.activeSeatId = 2
    expect((activateLandAbility(game.seats, game.state, 1, 'aura', 0) as any).ok).toBe(false)
    game.state.activeSeatId = 1
    game.activate()
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Ally')).toHaveLength(1)
  })
})
