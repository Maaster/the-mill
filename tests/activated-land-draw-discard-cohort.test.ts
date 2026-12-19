import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'

const cohortNames = [
  "Agna Qel'a",
  'Bazaar of Baghdad',
  'Desolate Lighthouse',
  "Fogwell's Gym",
]

function createSeats(): any {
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

function createLand(name: string, oracleText: string, producedMana: string[]): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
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

function createCard(id: string, name: string): any {
  return {
    id,
    name,
    type_line: 'Sorcery',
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

function addCardToHand(seat, card) {
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
}

describe('draw, discard, and filtering land abilities', () => {
  it('compiles every Commander-legal Oracle profile in the four-name cohort', async () => {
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
        const definition = getCardLandRulesDefinition(card)
        const ability = definition?.activatedAbilities?.[0]
        const expected = name === 'Bazaar of Baghdad'
          ? {
            kind: 'ruleSequence',
            instructions: [expect.objectContaining({
              type: 'effectProgram',
              program: expect.arrayContaining([
                expect.objectContaining({ op: 'draw', amount: 2 }),
                expect.objectContaining({ op: 'discard', count: 3 }),
              ]),
            })],
          }
          : name === "Fogwell's Gym"
            ? {
              kind: 'ruleSequence',
              manaCost: { generic: 2, red: 1 },
              discardCostCount: 1,
              instructions: [expect.objectContaining({
                type: 'effectProgram',
                program: expect.arrayContaining([expect.objectContaining({ op: 'draw', amount: 1 })]),
              })],
            }
            : {
              kind: 'ruleSequence',
              instructions: [expect.objectContaining({
                type: 'effectProgram',
                program: expect.arrayContaining([
                  expect.objectContaining({ op: 'draw', amount: 1 }),
                  expect.objectContaining({ op: 'discard', count: 1 }),
                ]),
              })],
            }
        expect(definition, `${name} should compile`).not.toBeNull()
        expect(ability).toMatchObject(expected)
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...cohortNames].sort())
    expect(profileCount).toBeGreaterThan(cohortNames.length)
  })

  it.each([
    {
      name: "Agna Qel'a",
      oracleText: 'This land enters tapped unless you control a basic land.\n{T}: Add {U}.\n{2}{U}, {T}: Draw a card, then discard a card.',
      producedMana: ['U'],
      payment: { blue: 1, colorless: 2 },
    },
    {
      name: 'Desolate Lighthouse',
      oracleText: '{T}: Add {C}.\n{1}{U}{R}, {T}: Draw a card, then discard a card.',
      producedMana: ['C'],
      payment: { blue: 1, red: 1, colorless: 1 },
    },
  ])('$name draws, then lets its controller discard', ({ name, oracleText, producedMana, payment }) => {
    const seats = createSeats()
    const state = createTurnState()
    const seat = seats[0]
    Object.assign(seat.manaCounters, payment)
    const land = createLand(name, oracleText, producedMana)
    const discarded = createCard('discarded', 'Discarded')
    const drawn = createCard('drawn', 'Drawn')
    addCardToHand(seat, discarded)
    seat.mainDeck.push(drawn)
    seat.battlefieldCards.push(land)

    expect(activateLandAbility(seats, state, seat.id, land.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision',
      decision: { type: 'chooseOption', prompt: 'Choose a card to discard (1 left).' } })
    expect(resolvePendingKeywordChoice(seats, state, seat.id, { value: discarded.id }).ok).toBe(true)
    expect(seat.handCards).toContainEqual(drawn)
    expect(seat.graveyardCards).toContainEqual(discarded)
  })

  it('Bazaar of Baghdad draws two before discarding three, including sequential choices', () => {
    const seats = createSeats()
    const state = createTurnState()
    const seat = seats[0]
    const land = createLand(
      'Bazaar of Baghdad',
      '{T}: Draw two cards, then discard three cards.',
      [],
    )
    const discarded = Array.from({ length: 3 }, (_, index) =>
      createCard(`discard-${index}`, `Discard ${index}`))
    const drawn = Array.from({ length: 2 }, (_, index) =>
      createCard(`draw-${index}`, `Draw ${index}`))
    discarded.forEach((card) => addCardToHand(seat, card))
    seat.mainDeck.push(...drawn)
    seat.battlefieldCards.push(land)

    expect(activateLandAbility(seats, state, seat.id, land.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision',
      decision: { type: 'chooseOption', prompt: 'Choose a card to discard (3 left).' } })
    for (const card of discarded) {
      expect(resolvePendingKeywordChoice(seats, state, seat.id, { value: card.id }).ok).toBe(true)
    }
    expect(state.pendingKeywordChoice).toBeNull()
    expect(seat.handCards).toHaveLength(drawn.length)
    expect(seat.handCards).toEqual(expect.arrayContaining(drawn))
    expect(seat.graveyardCards).toEqual(discarded)
  })

  it("Fogwell's Gym pays its discard as an activation cost, then draws", () => {
    const seats = createSeats()
    const state = createTurnState()
    const seat = seats[0]
    seat.manaCounters.red = 1
    seat.manaCounters.colorless = 2
    const land = createLand(
      "Fogwell's Gym",
      '{T}: Add {R}. This land deals 1 damage to you.\n{2}{R}, {T}, Discard a card: Draw a card.',
      ['R'],
    )
    const discarded = createCard('discarded', 'Discarded')
    const drawn = createCard('drawn', 'Drawn')
    addCardToHand(seat, discarded)
    seat.mainDeck.push(drawn)
    seat.battlefieldCards.push(land)

    expect(activateLandAbility(
      seats, state, seat.id, land.id, 0, undefined, undefined, undefined, discarded.id,
    ).ok).toBe(true)
    expect(seat.handCards).toHaveLength(0)
    expect(seat.graveyardCards).toContainEqual(discarded)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.handCards).toContainEqual(drawn)
  })

  it("Fogwell's Gym deals damage to its controller when tapped for red mana", () => {
    const seats = createSeats()
    const state = createTurnState()
    const seat = seats[0]
    const land = createLand(
      "Fogwell's Gym",
      '{T}: Add {R}. This land deals 1 damage to you.\n{2}{R}, {T}, Discard a card: Draw a card.',
      ['R'],
    )
    seat.battlefieldCards.push(land)

    expect(tapBasicLandForMana(seats, state, seat.id, land.id, 'red').ok).toBe(true)
    expect(seat.manaCounters.red).toBe(1)
    expect(seat.lifeTotal).toBe(39)
  })
})
