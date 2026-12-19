import { describe, expect, it } from 'vitest'
import {
  getCardLandRulesDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import {
  deriveCardCharacteristics,
  getLandManaAbilityOptions,
} from '../server/rules-characteristics.mjs'
import { playBasicLand, tapBasicLandForMana } from '../server/rules-engine.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'

function createCard(name: string, type_line = 'Land', produced_mana: string[] = []): any {
  const card = {
    id: name,
    name,
    type_line,
    mana_cost: '',
    keywords: [] as string[],
    keywordCosts: {},
    produced_mana,
    oracle_text: '',
    card_faces: [] as Array<{
      name?: string
      type_line?: string
      produced_mana?: string[]
      colors?: string[]
    }>,
    isTransformed: false,
    ownerSeatId: 1,
    rotation: 0,
    x: 50,
    y: 50,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    speed: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    handCards: [] as ReturnType<typeof createCard>[],
    handCount: 0,
    mainDeck: [] as ReturnType<typeof createCard>[],
    deckCount: 0,
    battlefieldCards: [] as ReturnType<typeof createCard>[],
    battlefieldCount: 0,
    graveyardCards: [] as ReturnType<typeof createCard>[],
    graveyardCount: 0,
    exileCards: [] as ReturnType<typeof createCard>[],
    exileCount: 0,
  }))
}

function createTurnState(overrides: Record<string, unknown> = {}): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    landPlayUsedThisTurn: false,
    landPlayedSeatIdsThisTurn: [] as number[],
    stack: [],
    continuousEffects: [],
    ...overrides,
  }
}

describe('static, keyword, and special-action lands', () => {
  it('allows static lands without a mana ability to be played', () => {
    const seats = createSeats()
    const state = createTurnState()
    const land = createCard("Adventurers' Guildhouse")
    seats[0].handCards.push(land)
    seats[0].handCount = 1

    expect(getLandManaAbilityOptions(land, seats, state)).toEqual([])
    expect(playBasicLand(seats, state, 1, land.id).ok).toBe(true)
  })

  it('grants bands with other legendary creatures only to legendary creatures of the matching color', () => {
    const grants = [
      // Card colors are color letters, as in the catalog.
      ["Adventurers' Guildhouse", 'G'],
      ['Cathedral of Serra', 'W'],
      ['Mountain Stronghold', 'R'],
      ["Seafarer's Quay", 'U'],
      ['Unholy Citadel', 'B'],
    ]
    for (const [landName, color] of grants) {
      const seats = createSeats()
      const state = createTurnState()
      seats[0].battlefieldCards.push(createCard(landName))
      const matchingLegend = {
        id: `${landName}-matching`,
        name: 'Matching legend',
        type_line: 'Legendary Creature — Human',
        colors: [color],
        power: '2',
        toughness: '2',
        keywords: [],
      }
      const nonmatchingLegend = {
        ...matchingLegend,
        id: `${landName}-nonmatching`,
        colors: [color === 'W' ? 'U' : 'W'],
      }
      const nonlegend = {
        ...matchingLegend,
        id: `${landName}-nonlegend`,
        type_line: 'Creature — Human',
      }
      seats[0].battlefieldCards.push(matchingLegend, nonmatchingLegend, nonlegend)
      refreshBattlefieldRuleEffects(seats, state)

      expect(deriveCardCharacteristics(
        matchingLegend,
        state.continuousEffects,
        seats,
        state,
      ).keywords).toContain('Bands with other legendary creatures')
      expect(deriveCardCharacteristics(
        nonmatchingLegend,
        state.continuousEffects,
        seats,
        state,
      ).keywords).not.toContain('Bands with other legendary creatures')
      expect(deriveCardCharacteristics(
        nonlegend,
        state.continuousEffects,
        seats,
        state,
      ).keywords).not.toContain('Bands with other legendary creatures')
    }
  })

  it('pumps creatures of a required color by their color letter (Gauntlet of Might)', () => {
    const seats = createSeats()
    const state = createTurnState()
    const gauntlet = {
      ...createCard('Gauntlet of Might', 'Artifact'),
      oracle_text: 'Red creatures get +1/+1.\nWhenever a Mountain is tapped for mana, its controller adds an additional {R}.',
    }
    const creature = (id: string, colors: string[]) => ({ id, name: 'Test Creature', type_line: 'Creature — Human',
      colors, power: '2', toughness: '2', keywords: [], ownerSeatId: 2, rotation: 0 })
    const red = creature('red', ['R'])
    const green = creature('green', ['G'])
    // A color set by an effect can be a word.
    const recolored = creature('recolored', ['red'])
    seats[0].battlefieldCards.push(gauntlet as any)
    seats[1].battlefieldCards.push(red as any, green as any, recolored as any)
    refreshBattlefieldRuleEffects(seats, state)
    expect(deriveCardCharacteristics(red, state.continuousEffects, seats, state)).toMatchObject({ power: 3, toughness: 3 })
    expect(deriveCardCharacteristics(green, state.continuousEffects, seats, state)).toMatchObject({ power: 2, toughness: 2 })
    expect(deriveCardCharacteristics(recolored, state.continuousEffects, seats, state)).toMatchObject({ power: 3, toughness: 3 })
  })

  it('allows the granted banding ability to join only legendary creatures to a band', () => {
    const seats = createSeats()
    const state = createTurnState({
      step: 'declareAttackers',
      attackers: [],
      blockers: [],
    })
    seats[0].battlefieldCards.push(createCard("Adventurers' Guildhouse"))
    const greenLegend = {
      id: 'green-legend',
      name: 'Green legend',
      type_line: 'Legendary Creature — Human',
      colors: ['G'],
      power: '2',
      toughness: '2',
      keywords: [],
      rotation: 0,
    }
    const otherLegend = {
      ...greenLegend,
      id: 'other-legend',
      name: 'Other legend',
      colors: ['R'],
    }
    const nonlegend = {
      ...otherLegend,
      id: 'nonlegend',
      name: 'Nonlegend',
      type_line: 'Creature — Human',
    }
    seats[0].battlefieldCards.push(greenLegend, otherLegend, nonlegend)
    refreshBattlefieldRuleEffects(seats, state)

    expect(declareAttacker(seats, state, 1, greenLegend.id, 2).ok).toBe(true)
    expect(declareAttacker(seats, state, 1, otherLegend.id, 2, undefined, greenLegend.id).ok).toBe(true)
    expect(declareAttacker(seats, state, 1, nonlegend.id, 2, undefined, greenLegend.id)).toMatchObject({
      ok: false,
      error: 'A band with Bands with other legendary creatures can include only legendary creatures.',
    })
  })

  it('adds Urborg and Yavimaya types and their intrinsic mana to lands on both battlefields', () => {
    const seats = createSeats()
    const state = createTurnState()
    const urborg = createCard('Urborg, Tomb of Yawgmoth')
    const yavimaya = createCard('Yavimaya, Cradle of Growth')
    const playerLand = createCard('Player land', 'Land — Mountain', ['R'])
    const opponentLand = createCard('Opponent land', 'Land', [])
    seats[0].battlefieldCards.push(urborg, yavimaya, playerLand)
    seats[1].battlefieldCards.push(opponentLand)
    refreshBattlefieldRuleEffects(seats, state)

    expect(deriveCardCharacteristics(
      playerLand,
      state.continuousEffects,
      seats,
      state,
    ).typeLine).toBe('Land — Mountain Swamp Forest')
    expect(deriveCardCharacteristics(
      opponentLand,
      state.continuousEffects,
      seats,
      state,
    ).typeLine).toBe('Land — Swamp Forest')
    expect(getLandManaAbilityOptions(playerLand, seats, state).map((option) => option.colors)).toEqual([
      ['red'],
      ['black'],
      ['green'],
    ])
    expect(getLandManaAbilityOptions(opponentLand, seats, state).map((option) => option.colors)).toEqual([
      ['black'],
      ['green'],
    ])

    const handLand = createCard('Hand land', 'Land')
    seats[0].handCards.push(handLand)
    expect(deriveCardCharacteristics(
      handLand,
      state.continuousEffects,
      seats,
      state,
    ).typeLine).toBe('Land')

    seats[0].battlefieldCards.splice(0, 2)
    refreshBattlefieldRuleEffects(seats, state)
    expect(deriveCardCharacteristics(
      opponentLand,
      state.continuousEffects,
      seats,
      state,
    ).typeLine).toBe('Land')
  })

  it('uses gained Swamp types for subtype-scaled mana abilities', () => {
    const seats = createSeats()
    const state = createTurnState()
    const urborg = createCard('Urborg, Tomb of Yawgmoth')
    const coffers = createCard('Subtype-scaled land')
    coffers.landRulesDefinition = {
      entry: { kind: 'untapped' },
      manaProductions: [['B']],
      manaProductionScalings: [{ kind: 'subtype', subtype: 'Swamp' }],
    }
    const otherLand = createCard('Other land')
    seats[0].battlefieldCards.push(urborg, coffers, otherLand)
    refreshBattlefieldRuleEffects(seats, state)

    expect(tapBasicLandForMana(seats, state, 1, coffers.id, undefined, 0).ok).toBe(true)
    expect(seats[0].manaCounters.black).toBe(3)
  })

  it('copies a battlefield land tapped without copying counters, added subtypes, or the tapped state', () => {
    const seats = createSeats()
    const state = createTurnState()
    const urborg = createCard('Urborg, Tomb of Yawgmoth')
    const vesuva = createCard('Vesuva')
    const target = createCard('Target front // Target land', 'Creature — Fox')
    target.card_faces = [
      { name: 'Target front', type_line: 'Creature — Fox' },
      {
        name: 'Target land',
        type_line: 'Land — Island',
        produced_mana: ['U'],
        colors: ['blue'],
      },
    ]
    target.isTransformed = true
    target.rotation = 0
    target.chargeCounters = 3
    seats[0].battlefieldCards.push(urborg, target)
    seats[0].handCards.push(vesuva)
    seats[0].handCount = 1
    refreshBattlefieldRuleEffects(seats, state)

    expect(deriveCardCharacteristics(
      target,
      state.continuousEffects,
      seats,
      state,
    ).typeLine).toBe('Land — Island Swamp')
    expect(playBasicLand(seats, state, 1, vesuva.id, { copyLandCardId: target.id }).ok).toBe(true)
    const copied = seats[0].battlefieldCards.find((card) => card.id === vesuva.id)!
    expect(copied).toMatchObject({
      name: 'Target land',
      type_line: 'Land — Island',
      produced_mana: ['U'],
      rotation: 90,
    })
    expect(copied.type_line).not.toContain('Cave')
    expect(copied.chargeCounters).toBeUndefined()
    expect(target.chargeCounters).toBe(3)
    expect(getLandManaAbilityOptions(copied, seats, state).map((option) => option.colors)).toEqual([
      ['blue'],
      ['black'],
    ])

    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(urborg), 1)
    refreshBattlefieldRuleEffects(seats, state)
    expect(deriveCardCharacteristics(
      copied,
      state.continuousEffects,
      seats,
      state,
    ).typeLine).toBe('Land — Island')
    expect(getLandManaAbilityOptions(copied, seats, state).map((option) => option.colors)).toEqual([
      ['blue'],
    ])
    expect(sacrificePermanentForRules(seats, state, copied.id)).not.toBeNull()
    expect(copied).toMatchObject({
      name: 'Vesuva',
      type_line: 'Land',
      landRulesDefinition: { entry: { kind: 'copyLandFromBattlefield' } },
    })
  })

  it('lets Vesuva decline its copy choice and enter untapped', () => {
    const seats = createSeats()
    const state = createTurnState()
    const vesuva = createCard('Vesuva')
    seats[0].handCards.push(vesuva)
    seats[0].handCount = 1
    seats[1].graveyardCards.push(createCard('Graveyard land'))

    expect(playBasicLand(seats, state, 1, vesuva.id, {
      copyLandCardId: 'Graveyard land',
    }).ok).toBe(false)
    expect(seats[0].handCards).toContain(vesuva)

    expect(playBasicLand(seats, state, 1, vesuva.id, { copyLandCardId: null })).toMatchObject({
      ok: true,
      entersTapped: false,
    })
    expect(seats[0].battlefieldCards[0]).toMatchObject({
      name: 'Vesuva',
      type_line: 'Land',
      rotation: 0,
    })
  })
})
