import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DL1: delirium, "four or more card types among cards in your graveyard"
// (205.2a): a card with two card types counts both.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gnarlwood Dryad', 'Forest', 'Shock', 'Grizzly Bears', 'Divination', 'Ornithopter'])
})

function dryadWith(graveyard: string[], opponentGraveyard: string[] = []) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], exileCards: [], mainDeck: [],
    graveyardCards: (id === 1 ? graveyard : opponentGraveyard).map((name, index) => copy(name, `grave-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const dryad = copy('Gnarlwood Dryad', 'dryad', 1)
  seats[0].battlefieldCards.push(dryad)
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  refreshBattlefieldRuleEffects(seats, state)
  const result = deriveCardCharacteristics(dryad, state.continuousEffects, seats, state)
  return [result.power, result.toughness]
}

describe('delirium', () => {
  it('gets +2/+2 with four card types in your graveyard, not three (Gnarlwood Dryad)', () => {
    expect(dryadWith(['Forest', 'Shock', 'Grizzly Bears'])).toEqual([1, 1])
    expect(dryadWith(['Forest', 'Shock', 'Grizzly Bears', 'Divination'])).toEqual([3, 3])
  })

  it('counts both types of an artifact creature, and only your own graveyard', () => {
    expect(dryadWith(['Forest', 'Shock', 'Ornithopter'])).toEqual([3, 3])
    expect(dryadWith(['Forest', 'Shock'], ['Ornithopter', 'Divination'])).toEqual([1, 1])
  })
})
