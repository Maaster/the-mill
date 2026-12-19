import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { isCreateTokensInstruction } from '../shared/program-inspect.ts'
import {
  activateKeywordAbility,
  activateLandAbility,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getCardKeywordAbilitySummary,
  getCardLandRulesDefinition,
} from '../server/card-rules.mjs'

const clueLandNames = [
  'Ballroom',
  'Billiard Room',
  'Conservatory',
  'Dining Room',
  'Hall',
  'Kitchen',
  'Library',
  'Lounge',
  'Secret Passage',
  'Study',
]

const cohortNames = [...clueLandNames, 'Voldaren Estate']

function createSeats(): any[] {
  return [{
    id: 1,
    resumeToken: 'one',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
  }]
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

function createLand(name: string, oracleText: string, producedMana: string[]) {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(' ', '-'),
    name,
    type_line: 'Land',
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

function createCard(id: string, name: string, typeLine: string) {
  return {
    id,
    name,
    type_line: typeLine,
    cmc: 1,
    mana_cost: '{1}',
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    oracle_text: '',
    card_faces: [],
    rotation: 0,
  }
}

describe('Clue and Blood token land abilities', () => {
  it('compiles every Commander-legal Oracle profile in the 11-name cohort', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = cohortNames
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
        const ability = getCardLandRulesDefinition(card)?.activatedAbilities
          ?.find((candidate) => candidate.kind === 'ruleSequence')
        const isClue = (instruction: any) => JSON.stringify(instruction).includes('"name":"Clue"')
        if (!ability?.instructions?.some((instruction) => name === 'Voldaren Estate'
          ? isCreateTokensInstruction(instruction) : isClue(instruction))) {
          failures.push(`${name}: ${oracleText}`)
        }
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...cohortNames].sort())
    expect(profileCount).toBeGreaterThan(cohortNames.length)
    expect(failures).toEqual([])
  })

  it('investigates from a land, then activates the resulting Clue to draw', () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].manaCounters.colorless = 6
    const land = createLand(
      'Ballroom',
      `This land enters tapped.
{T}: Add {W} or {B}.
{4}, {T}: Investigate. (Create a Clue token. It's an artifact with "{2}, Sacrifice this token: Draw a card.")`,
      ['W', 'B'],
    )
    const drawnCard = createCard('clue-draw', 'Clue Draw', 'Instant')
    seats[0].battlefieldCards.push(land)
    seats[0].mainDeck.push(drawnCard)

    expect(activateLandAbility(seats, state, 1, land.id, 0).ok).toBe(true)
    expect(land.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const clue = seats[0].battlefieldCards.find((card) => /\bClue\b/i.test(card.type_line ?? ''))
    expect(clue?.isToken).toBe(true)
    expect(getCardKeywordAbilitySummary(clue, seats)?.clue).toMatchObject({
      manaCost: { generic: 2 },
    })

    seats[0].manaCounters.colorless = 2
    expect(activateKeywordAbility(seats, state, 1, clue.id, 'clue').ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(clue)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(drawnCard)
  })

  it('reduces Voldaren Estate’s Blood activation by Vampires and pays its discard cost', () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].manaCounters.colorless = 3
    const estate = createLand(
      'Voldaren Estate',
      `{T}: Add {C}.
{T}, Pay 1 life: Add one mana of any color. Spend this mana only to cast a Vampire spell.
{5}, {T}: Create a Blood token. This ability costs {1} less to activate for each Vampire you control. (It's an artifact with "{1}, {T}, Discard a card, Sacrifice this token: Draw a card.")`,
      ['B', 'C', 'G', 'R', 'U', 'W'],
    )
    const firstVampire = createCard('vampire-one', 'Vampire One', 'Creature — Vampire')
    const secondVampire = createCard('vampire-two', 'Vampire Two', 'Creature — Vampire')
    const discardedCard = createCard('blood-discard', 'Discarded Card', 'Sorcery')
    const drawnCard = createCard('blood-draw', 'Blood Draw', 'Instant')
    expect(estate.landRulesDefinition?.manaProductionSpellRestrictions).toEqual([
      null,
      ...Array(5).fill('creature-spell-type:vampire'),
    ])
    seats[0].battlefieldCards.push(estate, firstVampire, secondVampire)
    seats[0].handCards.push(discardedCard)
    seats[0].handCount = 1
    seats[0].mainDeck.push(drawnCard)

    expect(activateLandAbility(seats, state, 1, estate.id, 0).ok).toBe(true)
    expect(estate.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const blood = seats[0].battlefieldCards.find((card) => /\bBlood\b/i.test(card.type_line ?? ''))
    expect(blood?.isToken).toBe(true)
    expect(getCardKeywordAbilitySummary(blood, seats)?.blood).toMatchObject({
      manaCost: { generic: 1 },
      tapSource: true,
      sacrificeSource: true,
      discardCardCount: 1,
    })
    expect(activateKeywordAbility(seats, state, 1, blood.id, 'blood').ok).toBe(false)

    seats[0].manaCounters.colorless = 1
    expect(activateKeywordAbility(
      seats,
      state,
      1,
      blood.id,
      'blood',
      undefined,
      [],
      undefined,
      undefined,
      undefined,
      discardedCard.id,
    ).ok).toBe(true)
    expect(seats[0].handCards).not.toContain(discardedCard)
    expect(seats[0].graveyardCards).toContainEqual(discardedCard)
    expect(seats[0].battlefieldCards).not.toContain(blood)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(drawnCard)
  })
})
