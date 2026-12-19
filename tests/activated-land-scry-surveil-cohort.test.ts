import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  activateLandAbility,
  playBasicLand,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'

const scrySurveilLandNames = [
  'Castle Vantress',
  'Lilypad Village',
  'Lorehold Campus',
  'Prismari Campus',
  'Quandrix Campus',
  'Rivendell',
  'Silverquill Campus',
  'Soldevi Excavations',
  'Surtland Frostpyre',
  'Witherbloom Campus',
]

function createSeat(): any {
  return {
    id: 1,
    resumeToken: 'one',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
  }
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
    replacementEffects: [],
  }
}

function createCard(id: string, name: string, typeLine: string, oracleText = '', producedMana: string[] = []): any {
  const card = {
    id,
    name,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: producedMana,
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

describe('activated Scry and Surveil lands', () => {
  it('compiles every Commander-legal Oracle profile in the 10-name cohort', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = scrySurveilLandNames
      .map((name) => `'${name.replaceAll("'", "''")}'`)
      .join(', ')
    const result = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${escapedNames})
    `)
    const supportedNames = new Set<string>()
    const failures: string[] = []
    let profileCount = 0
    try {
      for (const row of result[0]?.values ?? []) {
        const [
          name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities,
        ] = row as [string, string, number, string, string, string, string, string, string, string, string, string]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        supportedNames.add(name)
        const card = {
          name,
          type_line: typeLine,
          cmc,
          mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'),
          keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'),
          keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText,
          produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'),
        }
        profileCount += 1
        if (!getCardLandRulesDefinition(card)?.activatedAbilities?.length) {
          failures.push(`${name}: ${oracleText}`)
        }
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...scrySurveilLandNames].sort())
    expect(profileCount).toBeGreaterThan(scrySurveilLandNames.length)
    expect(failures).toEqual([])
  })

  it('requires a legendary creature to activate Rivendell and assigns the Scry choice to its controller', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    const rivendell = createCard(
      'rivendell',
      'Rivendell',
      'Legendary Land',
      'Rivendell enters tapped unless you control a legendary creature.\n{T}: Add {U}.\n{1}{U}, {T}: Scry 2. Activate only if you control a legendary creature.',
      ['U'],
    )
    seats[0].battlefieldCards.push(rivendell)

    expect(activateLandAbility(seats, state, 1, rivendell.id, 0)).toMatchObject({
      ok: false,
      error: 'That ability requires you to control a legendary creature.',
    })
    seats[0].battlefieldCards.push(createCard(
      'legendary-creature',
      'Legendary Creature',
      'Legendary Creature',
    ))

    expect(activateLandAbility(seats, state, 1, rivendell.id, 0)).toMatchObject({ ok: true })
    expect(state.stack.at(-1)?.instructions).toEqual([
      legacy({ type: 'scry', count: 2, seatId: 1 }),
    ])
  })

  it('activates Lilypad Village only after a qualifying creature entered this turn', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    seats[0].manaCounters.blue = 1
    const village = createCard(
      'lilypad',
      'Lilypad Village',
      'Land',
      '{T}: Add {U}. Spend this mana only to cast a creature spell.\n{U}, {T}: Surveil 2. Activate only if a Bird, Frog, Otter, or Rat entered the battlefield under your control this turn.',
      ['U'],
    )
    seats[0].battlefieldCards.push(village)

    expect(activateLandAbility(seats, state, 1, village.id, 0)).toMatchObject({
      ok: false,
      error: 'That ability requires a Bird, Frog, Otter, or Rat to have entered under your control this turn.',
    })
    const bird = createCard('bird', 'Bird', 'Creature — Bird')
    state.stack.push({
      id: 'bird-spell',
      kind: 'spell',
      permanentType: 'creature',
      controllerSeatId: 1,
      ownerSeatId: 1,
      cardSnapshot: bird,
      instructions: [],
    })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.creatureSubtypeEntriesThisTurn).toContainEqual({
      seatId: 1,
      subtypes: ['Bird'],
    })
    seats[0].battlefieldCards = seats[0].battlefieldCards.filter((card) => card.id !== bird.id)

    expect(activateLandAbility(seats, state, 1, village.id, 0)).toMatchObject({ ok: true })
    expect(state.stack.at(-1)?.instructions).toEqual([
      legacy({ type: 'surveil', count: 2, seatId: 1 }),
    ])
  })

  it('requires an untapped Island for Soldevi Excavations to enter', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    const excavations = createCard(
      'excavations',
      'Soldevi Excavations',
      'Land',
      "If Soldevi Excavations would enter, sacrifice an untapped Island instead. If you do, put Soldevi Excavations onto the battlefield. If you don't, put it into its owner's graveyard.\n{T}: Add {C}{U}.\n{1}, {T}: Scry 1.",
      ['C', 'U'],
    )
    seats[0].handCards.push(excavations)
    seats[0].handCount = 1

    expect(playBasicLand(seats, state, 1, excavations.id)).toMatchObject({
      ok: true,
      destination: 'graveyard',
    })
    expect(seats[0].graveyardCards).toContainEqual(excavations)

    const islandSeats = [createSeat()]
    const islandState = createTurnState()
    const islandExcavations = createCard(
      'island-excavations',
      'Soldevi Excavations',
      'Land',
      "If Soldevi Excavations would enter, sacrifice an untapped Island instead. If you do, put Soldevi Excavations onto the battlefield. If you don't, put it into its owner's graveyard.\n{T}: Add {C}{U}.\n{1}, {T}: Scry 1.",
      ['C', 'U'],
    )
    const island = createCard('island', 'Island', 'Basic Land — Island', '{T}: Add {U}.', ['U'])
    islandSeats[0].handCards.push(islandExcavations)
    islandSeats[0].handCount = 1
    islandSeats[0].battlefieldCards.push(island)

    expect(playBasicLand(islandSeats, islandState, 1, islandExcavations.id)).toMatchObject({
      ok: false,
      error: 'Choose an untapped Island to sacrifice for Soldevi Excavations.',
    })
    expect(playBasicLand(islandSeats, islandState, 1, islandExcavations.id, {
      sacrificeLandCardIds: [island.id],
    })).toMatchObject({ ok: true })
    expect(islandSeats[0].battlefieldCards.map((card) => card.name)).toEqual(['Soldevi Excavations'])
  })

  it('scry-then-damages each creature with Surtland Frostpyre at sorcery speed', () => {
    const seats = [createSeat()]
    const state = createTurnState()
    seats[0].manaCounters.colorless = 2
    seats[0].manaCounters.blue = 2
    seats[0].manaCounters.red = 1
    const frostpyre = createCard(
      'frostpyre',
      'Surtland Frostpyre',
      'Land',
      'This land enters tapped.\n{T}: Add {R}.\n{2}{U}{U}{R}, {T}, Sacrifice this land: Scry 2. This land deals 2 damage to each creature. Activate only as a sorcery.',
      ['R'],
    )
    const creature = createCard('creature', 'Creature', 'Creature — Bear')
    seats[0].battlefieldCards.push(frostpyre, creature)

    state.step = 'combat'
    expect(activateLandAbility(seats, state, 1, frostpyre.id, 0)).toMatchObject({
      ok: false,
      error: 'That land ability can only be activated as a sorcery.',
    })
    state.step = 'precombatMain'
    expect(activateLandAbility(seats, state, 1, frostpyre.id, 0)).toMatchObject({ ok: true })
    expect(state.stack.at(-1)?.instructions).toEqual([
      legacy({ type: 'scry', count: 2, seatId: 1 }),
      legacy({ type: 'dealDamageToAllCreatures', amount: 2 }),
    ])
  })
})
