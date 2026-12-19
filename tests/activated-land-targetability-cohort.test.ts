import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  castSpell,
  deriveCardCharacteristics,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { getCardLandRulesDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'

const cohortCards = [
  {
    name: 'Arcane Lighthouse',
    oracleText: '{T}: Add {C}.\n{1}, {T}: Until end of turn, creatures your opponents control lose hexproof and shroud and can\'t have hexproof or shroud.',
  },
  {
    name: 'Detection Tower',
    oracleText: '{T}: Add {C}.\n{1}, {T}: Until end of turn, your opponents and creatures your opponents control with hexproof can be the targets of spells and abilities you control as though they didn\'t have hexproof.',
  },
]

function createSeat(id: number) {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [] as Array<Record<string, any>>,
    handCards: [] as Array<Record<string, any>>,
    handCount: 0,
    battlefieldCards: [] as Array<Record<string, any>>,
    battlefieldCount: 0,
    graveyardCards: [] as Array<Record<string, any>>,
    graveyardCount: 0,
    exileCards: [] as Array<Record<string, any>>,
    exileCount: 0,
  }
}

function createSeats() {
  return [createSeat(1), createSeat(2), createSeat(3)]
}

function createTurnState() {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Array<Record<string, any>>,
    attackers: [] as Array<Record<string, any>>,
    blockers: [] as Array<Record<string, any>>,
    continuousEffects: [] as Array<Record<string, any>>,
    replacementEffects: [] as Array<Record<string, any>>,
  }
}

function createLand(name: string, oracleText: string) {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: 'Land',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: ['C'],
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createCreature(id: string, keywords: string[] = []) {
  return {
    id,
    name: id,
    ownerSeatId: 1,
    type_line: 'Creature — Human',
    mana_cost: '',
    cmc: 1,
    colors: [],
    keywords,
    keywordValues: {},
    keywordCosts: {},
    power: '2',
    toughness: '2',
    plusOneCounters: 0,
    rotation: 0,
  }
}

describe('targetability and hexproof land cohort', () => {
  it('compiles every Commander-legal Oracle profile for both lands', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const names = cohortCards.map(({ name }) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${names})
    `)
    const supportedNames = new Set<string>()
    let profileCount = 0
    try {
      for (const row of result[0]?.values ?? []) {
        const [
          name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities,
        ] = row as [
          string, string, number, string, string, string, string, string, string, string, string, string,
        ]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        supportedNames.add(name)
        const definition = getCardLandRulesDefinition({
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
        })
        expect(definition?.activatedAbilities, name).toHaveLength(1)
        profileCount += 1
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual(cohortCards.map(({ name }) => name).sort())
    expect(profileCount).toBeGreaterThan(cohortCards.length)
  })

  it('removes hexproof and shroud from opponents’ creatures and prevents them being regained', () => {
    const seats = createSeats()
    const state = createTurnState()
    const lighthouse = createLand('Arcane Lighthouse', cohortCards[0].oracleText)
    const opponentCreature = createCreature('opponent-creature', ['Hexproof', 'Shroud'])
    const ownCreature = createCreature('own-creature', ['Hexproof', 'Shroud'])
    seats[0].battlefieldCards.push(lighthouse, ownCreature)
    seats[0].manaCounters.colorless = 1
    seats[1].battlefieldCards.push(opponentCreature)

    expect(activateLandAbility(seats, state, 1, lighthouse.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const opponentKeywords = deriveCardCharacteristics(
      opponentCreature, state.continuousEffects, seats, state,
    ).keywords
    expect(opponentKeywords).not.toContain('Hexproof')
    expect(opponentKeywords).not.toContain('Shroud')
    expect(deriveCardCharacteristics(ownCreature, state.continuousEffects, seats, state).keywords)
      .toEqual(expect.arrayContaining(['Hexproof', 'Shroud']))

    state.continuousEffects.push({
      id: 'later-keyword-grant',
      targetCardId: opponentCreature.id,
      duration: 'untilEndOfTurn',
      layer: 'ability',
      timestamp: 100,
      operation: { type: 'addKeywords', keywords: ['Hexproof', 'Shroud'] },
    })
    const laterGrantedKeywords = deriveCardCharacteristics(
      opponentCreature, state.continuousEffects, seats, state,
    ).keywords
    expect(laterGrantedKeywords).not.toContain('Hexproof')
    expect(laterGrantedKeywords).not.toContain('Shroud')

    expireEndOfTurnEffects(state, seats)
    expect(deriveCardCharacteristics(opponentCreature, state.continuousEffects, seats, state).keywords)
      .toEqual(expect.arrayContaining(['Hexproof', 'Shroud']))
  })

  it('lets the controller target an opponent creature with hexproof but not one with shroud', () => {
    const seats = createSeats()
    const state = createTurnState()
    const tower = createLand('Detection Tower', cohortCards[1].oracleText)
    const hexproofCreature = createCreature('hexproof-creature', ['Hexproof'])
    const shroudCreature = createCreature('shroud-creature', ['Shroud'])
    seats[0].battlefieldCards.push(tower)
    seats[0].manaCounters.colorless = 1
    const shock = {
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
    }
    seats[0].handCards.push({ ...shock, id: 'shock-one' }, { ...shock, id: 'shock-two' })
    seats[0].handCount = 2
    seats[0].manaCounters.red = 2
    seats[1].battlefieldCards.push(hexproofCreature, shroudCreature)

    expect(activateLandAbility(seats, state, 1, tower.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(hexproofCreature.keywords).toContain('Hexproof')
    state.prioritySeatId = 1
    const firstShock = seats[0].handCards[0]
    const definition = getCardSpellDefinition(firstShock)
    expect(castSpell(seats, state, 1, firstShock.id, definition, {
      targetCardId: hexproofCreature.id,
    }).ok).toBe(true)

    state.prioritySeatId = 1
    const secondShock = seats[0].handCards[0]
    expect(castSpell(seats, state, 1, secondShock.id, definition, {
      targetCardId: shroudCreature.id,
    })).toMatchObject({
      ok: false,
      error: "You can't target a creature with shroud.",
    })
  })

  it('limits Detection Tower’s hexproof targeting permission to its controller and until end of turn', () => {
    const seats = createSeats()
    const state = createTurnState()
    const tower = createLand('Detection Tower', cohortCards[1].oracleText)
    const target = createCreature('hexproof-creature', ['Hexproof'])
    const shock = {
      id: 'shock',
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
    }
    seats[0].battlefieldCards.push(tower)
    seats[0].manaCounters.colorless = 1
    seats[1].battlefieldCards.push(target)

    expect(activateLandAbility(seats, state, 1, tower.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(isLegalTarget(seats, state, { cardId: target.id, requireCreature: true }, 1, shock))
      .toBe(true)
    expect(isLegalTarget(seats, state, { cardId: target.id, requireCreature: true }, 3, shock))
      .toBe(false)

    expireEndOfTurnEffects(state, seats)
    expect(isLegalTarget(seats, state, { cardId: target.id, requireCreature: true }, 1, shock))
      .toBe(false)
  })
})
