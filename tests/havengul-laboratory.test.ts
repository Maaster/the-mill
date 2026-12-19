import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  activateKeywordAbility,
  activateLandAbility,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getCardKeywordAbilitySummary,
  getCardLandRulesDefinitions,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { isTransformingDoubleFacedCard } from '../server/rules-characteristics.mjs'
import { playBasicLand, tapBasicLandForMana } from '../server/rules-mana.mjs'

type Card = Record<string, any>

async function loadLegalProfiles(): Promise<Card[]> {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  try {
    const rows = database.exec(`
      SELECT id, name, type_line, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name = 'Havengul Laboratory // Havengul Mystery'
      ORDER BY id
    `)[0]?.values ?? []
    return rows.flatMap((row) => {
      const [
        id, name, typeLine, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces, legalities,
      ] = row
      const parsedLegalities = JSON.parse(legalities || '{}')
      if (parsedLegalities.commander !== 'legal') return []
      const card: Card = {
        id,
        name,
        type_line: typeLine,
        mana_cost: manaCost,
        colors: JSON.parse(colors || '[]'),
        keywords: JSON.parse(keywords || '[]'),
        keywordValues: JSON.parse(keywordValues || '{}'),
        keywordCosts: JSON.parse(keywordCosts || '{}'),
        oracle_text: oracleText,
        produced_mana: JSON.parse(producedMana || '[]'),
        card_faces: JSON.parse(cardFaces || '[]'),
        legalities: parsedLegalities,
        ownerSeatId: 1,
        rotation: 0,
      }
      const landRulesDefinitions = getCardLandRulesDefinitions(card)
      return [{
        ...card,
        landRulesDefinitions,
        landRulesDefinition: landRulesDefinitions[0] ?? null,
      }]
    })
  } finally {
    database.close()
  }
}

function createSeat(handCards: Card[] = [], lifeTotal = 40): any {
  return {
    id: 1,
    resumeToken: 'havengul-seat',
    lifeTotal,
    mainDeck: [{ id: 'library-card', name: 'Library card', type_line: 'Instant' }],
    handCards,
    handCount: handCards.length,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [] as Card[],
    graveyardCards: [] as Card[],
    graveyardCount: 0,
  }
}

function createTurnState(step = 'precombatMain'): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Card[],
    continuousEffects: [] as Card[],
    replacementEffects: [] as Card[],
    landPlayUsedThisTurn: false,
  }
}

describe('Havengul Laboratory // Havengul Mystery', () => {
  it('assesses every Commander-legal profile and its transforming land faces', async () => {
    const profiles = await loadLegalProfiles()

    expect(profiles).toHaveLength(2)
    for (const profile of profiles) {
      expect(profile.legalities.commander).toBe('legal')
      expect(profile.card_faces.map((face: Card) => face.type_line)).toEqual([
        'Legendary Land',
        'Legendary Land',
      ])
      expect(isTransformingDoubleFacedCard(profile)).toBe(true)
      expect(getCardSpellDefinition(profile)).toBeNull()

      const [front, back] = profile.landRulesDefinitions
      expect(front).toMatchObject({
        entry: { kind: 'untapped' },
        manaProductions: [['C']],
      })
      expect(back).toMatchObject({
        entry: { kind: 'untapped' },
        manaProductions: [['B']],
        manaProductionLifeCosts: [1],
        manaProductionTapCosts: [true],
      })
      expect(new Set([
        profile.card_faces[0].oracle_text,
        profile.card_faces[1].oracle_text,
      ]).size).toBe(2)
    }
    expect(new Set(profiles.map((profile) => profile.card_faces[0].oracle_text)).size).toBe(1)
  })

  it('plays only the front land face at legal timing and enters untapped', async () => {
    const [profile] = await loadLegalProfiles()
    const card = structuredClone(profile)
    const seat = createSeat([card])
    const state = createTurnState()

    expect(playBasicLand([seat], createTurnState('upkeep'), 1, card.id).ok).toBe(false)
    expect(playBasicLand([seat], state, 1, card.id, { faceIndex: 1 }).ok).toBe(false)
    expect(playBasicLand([seat], state, 1, card.id)).toMatchObject({ ok: true })
    expect(seat.battlefieldCards[0]).toMatchObject({
      id: card.id,
      rotation: 0,
    })
    expect(playBasicLand([seat], state, 1, card.id).ok).toBe(false)
  })

  it('produces colorless mana from the front face', async () => {
    const [profile] = await loadLegalProfiles()
    const card = structuredClone(profile)
    const seat = createSeat([card])
    expect(playBasicLand([seat], createTurnState(), 1, card.id).ok).toBe(true)
    const land = seat.battlefieldCards[0]

    expect(tapBasicLandForMana([seat], createTurnState(), 1, card.id, 'colorless', 0))
      .toMatchObject({ ok: true })
    expect(land.rotation).toBe(90)
    expect(seat.manaCounters.colorless).toBe(1)
  })

  it('allows Investigate at instant speed during another player’s turn', async () => {
    const [profile] = await loadLegalProfiles()
    const card = structuredClone(profile)
    const seat = createSeat([card])
    expect(playBasicLand([seat], createTurnState(), 1, card.id).ok).toBe(true)
    seat.manaCounters.colorless = 4
    const state = createTurnState('endStep')
    state.activeSeatId = 2

    expect(activateLandAbility([seat], state, 1, card.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards.some((permanent) => permanent.name === 'Clue')).toBe(true)
  })

  it('pays for Investigate, resolves a Clue, and enforces its draw cost', async () => {
    const [profile] = await loadLegalProfiles()
    const card = structuredClone(profile)
    const seat = createSeat([card])
    const state = createTurnState()
    expect(playBasicLand([seat], state, 1, card.id).ok).toBe(true)
    const land = seat.battlefieldCards[0]
    seat.manaCounters.colorless = 3

    expect(activateLandAbility([seat], state, 1, card.id, 0).ok).toBe(false)
    expect(land.rotation).toBe(0)
    seat.manaCounters.colorless = 4
    const activation = activateLandAbility([seat], state, 1, card.id, 0)
    expect(activation).toMatchObject({ ok: true })
    expect(land.rotation).toBe(90)
    expect(activateLandAbility([seat], state, 1, card.id, 0).ok).toBe(false)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)

    const clue = seat.battlefieldCards.find((permanent) => permanent.name === 'Clue')
    expect(clue?.isToken).toBe(true)
    expect(getCardKeywordAbilitySummary(clue, [seat])?.clue).toMatchObject({
      manaCost: { generic: 2 },
      sacrificeSource: true,
    })
    expect(activateKeywordAbility([seat], state, 1, clue.id, 'clue').ok).toBe(false)
    seat.manaCounters.colorless = 2
    expect(activateKeywordAbility([seat], state, 1, clue.id, 'clue').ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.handCards.some((candidate) => candidate.id === 'library-card')).toBe(true)
  })

  it('uses the transformed face mana ability with its tap and life costs', async () => {
    const [profile] = await loadLegalProfiles()
    const card = structuredClone(profile)
    card.isTransformed = true
    const seat = createSeat()
    seat.battlefieldCards.push(card)
    const state = createTurnState()

    expect(tapBasicLandForMana([seat], state, 1, card.id, 'black', 0)).toMatchObject({
      ok: true,
    })
    expect(seat.lifeTotal).toBe(39)
    expect(card.rotation).toBe(90)
    expect(seat.manaCounters.black).toBe(1)
    expect(tapBasicLandForMana([seat], state, 1, card.id, 'black', 0).ok).toBe(false)
  })
})
