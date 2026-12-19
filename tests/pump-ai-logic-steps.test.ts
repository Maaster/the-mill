import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AI1: activated pump abilities with auxiliary conditions
// ("Sacrifice a creature: this creature gets +2/+2", "Discard a card: switch ...").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Nantuko Husk', 'Aquamoeba', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const stats = (id: string) => deriveCardCharacteristics(seats[0].battlefieldCards.find((card: any) => card.id === id),
    state.continuousEffects, seats, state)
  return { seats, state, copy, stats }
}

describe('activated Pump abilities with an AI hint', () => {
  it('sacrifices a creature to give +2/+2 until end of turn (Nantuko Husk)', () => {
    const { seats, state, copy, stats } = table()
    seats[0].battlefieldCards.push(copy('Nantuko Husk', 'husk'), copy('Grizzly Bears', 'bears'))
    const activated: any = activateLandAbility(seats, state, 1, 'husk', 0, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, ['bears'])
    expect(activated.ok, activated.error).toBe(true)
    expect(seats[0].graveyardCards.some((card: any) => card.id === 'bears')).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(stats('husk')).toMatchObject({ power: 4, toughness: 4 })
  })

  it('discards a card to switch power and toughness (Aquamoeba)', () => {
    const { seats, state, copy, stats } = table()
    seats[0].battlefieldCards.push(copy('Aquamoeba', 'moeba'))
    seats[0].handCards.push(copy('Island', 'island'))
    const activated: any = activateLandAbility(seats, state, 1, 'moeba', 0, undefined, undefined, undefined, 'island')
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(stats('moeba')).toMatchObject({ power: 3, toughness: 1 })
  })
})
