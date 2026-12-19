import { describe, expect, it } from 'vitest'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { tapBasicLandForMana } from '../server/rules-engine.mjs'

const colorlessMana = () => ({
  white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0,
})

const filterLands = [
  ['Cascade Bluffs', 'U', 'R'],
  ['Fetid Heath', 'W', 'B'],
  ['Fire-Lit Thicket', 'R', 'G'],
  ['Flooded Grove', 'G', 'U'],
  ['Graven Cairns', 'B', 'R'],
  ['Mystic Gate', 'W', 'U'],
  ['Rugged Prairie', 'R', 'W'],
  ['Sunken Ruins', 'U', 'B'],
  ['Twilight Mire', 'B', 'G'],
  ['Wooded Bastion', 'G', 'W'],
] as const
const symbolColors: Record<string, string> = {
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
}

function createLand(name: string, symbols: string[]): any {
  const card = {
    id: name,
    name,
    type_line: 'Land',
    mana_cost: '',
    keywords: [],
    produced_mana: symbols,
    oracle_text: '',
    card_faces: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    manaCounters: colorlessMana(),
    snowManaCounters: colorlessMana(),
    battlefieldCards: [] as Array<ReturnType<typeof createLand>>,
    graveyardCards: [],
  }))
}

function createTurnState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
  }
}

describe('hybrid filter lands', () => {
  it.each(filterLands)('%s offers colorless and all three filter bundles', (name, first, second) => {
    const symbols = [...new Set(['C', first, second])]
    const land = createLand(name, symbols)
    const seat = createSeats()[0]
    seat.battlefieldCards.push(land)

    expect(getLandManaAbilityOptions(land, [seat]).map((option) => option.colors)).toEqual([
      ['colorless'],
      [symbolColors[first], symbolColors[first]],
      [symbolColors[first], symbolColors[second]],
      [symbolColors[second], symbolColors[second]],
    ])
    expect(getLandManaAbilityOptions(land, [seat])[1].manaCostAlternatives).toHaveLength(2)
  })

  it('pays either hybrid color and produces the selected two-mana bundle', () => {
    const seats = createSeats()
    const state = createTurnState()
    const cascadeBluffs = createLand('Cascade Bluffs', ['C', 'U', 'R'])
    cascadeBluffs.ownerSeatId = 1
    seats[0].battlefieldCards.push(cascadeBluffs)
    seats[0].manaCounters.red = 1

    expect(tapBasicLandForMana(seats, state, 1, cascadeBluffs.id, undefined, 2)).toMatchObject({
      ok: true,
      manaColors: ['blue', 'red'],
    })
    expect(seats[0].manaCounters).toMatchObject({ blue: 1, red: 1 })
    expect(seats[0].manaCounters.red).toBe(1)
    expect(cascadeBluffs.rotation).toBe(90)
  })

  it('does not tap a filter land when neither hybrid payment is affordable', () => {
    const seats = createSeats()
    const state = createTurnState()
    const cascadeBluffs = createLand('Cascade Bluffs', ['C', 'U', 'R'])
    cascadeBluffs.ownerSeatId = 1
    seats[0].battlefieldCards.push(cascadeBluffs)

    expect(tapBasicLandForMana(seats, state, 1, cascadeBluffs.id, undefined, 1)).toMatchObject({
      ok: false,
      error: 'You do not have enough mana to pay for that land ability.',
    })
    expect(cascadeBluffs.rotation).toBe(0)
  })
})
