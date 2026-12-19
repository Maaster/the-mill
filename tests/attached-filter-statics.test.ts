import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AE2: "As long as enchanted creature is white, it gets +1/+2": a static on
// the enchanted creature while it matches.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Edge of the Divinity', 'Shield of the Oversoul', 'Savannah Lions', 'Grizzly Bears'])
})

function enchant(auraName: string, creatureName: string) {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const creature = copy(creatureName, 'creature')
  seats[0].battlefieldCards.push(creature, { ...copy(auraName, 'aura'), attachedToCardId: 'creature' })
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  refreshBattlefieldRuleEffects(seats, state)
  return deriveCardCharacteristics(creature, state.continuousEffects, seats, state) as any
}

describe('an Aura bonus that depends on the enchanted creature', () => {
  it('gives a white creature +1/+2 and a green one nothing (Edge of the Divinity)', () => {
    const lions = enchant('Edge of the Divinity', 'Savannah Lions')
    expect([lions.power, lions.toughness]).toEqual([3, 3])
    const bears = enchant('Edge of the Divinity', 'Grizzly Bears')
    expect([bears.power, bears.toughness]).toEqual([2, 2])
  })

  it('gives a green creature +1/+1 and indestructible, not flying (Shield of the Oversoul)', () => {
    const bears = enchant('Shield of the Oversoul', 'Grizzly Bears')
    expect([bears.power, bears.toughness]).toEqual([3, 3])
    expect(bears.keywords).toContain('Indestructible')
    expect(bears.keywords).not.toContain('Flying')
  })
})
