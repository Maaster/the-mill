import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  getCardLandRulesDefinitions,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics, getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'

const expectedCards = new Map([
  ['Balamb Garden, SeeD Academy // Balamb Garden, Airborne', { count: 3, entry: 'tapped', mana: ['G', 'U'] }],
  ['Hostile Hostel // Creeping Inn', { count: 4, entry: 'untapped', mana: ['C'] }],
  ['Ishgard, the Holy See // Faith & Grief', { count: 3, entry: 'tapped', mana: ['W'] }],
  ['Jidoor, Aristocratic Capital // Overture', { count: 3, entry: 'tapped', mana: ['U'] }],
  ['Lindblum, Industrial Regency // Mage Siege', { count: 3, entry: 'tapped', mana: ['R'] }],
  ['Midgar, City of Mako // Reactor Raid', { count: 3, entry: 'tapped', mana: ['B'] }],
  ['Westvale Abbey // Ormendahl, Profane Prince', { count: 6, entry: 'untapped', mana: ['C'] }],
  ['Zanarkand, Ancient Metropolis // Lasting Fayth', { count: 3, entry: 'tapped', mana: ['G'] }],
])

type Card = any

function jsonValue(value: unknown, fallback: unknown) {
  return typeof value === 'string' ? JSON.parse(value) : fallback
}

async function loadCommanderProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = [...expectedCards.keys()].map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`
    SELECT id, name, type_line, mana_cost, colors, keywords, keyword_values, keyword_costs,
      oracle_text, power, toughness, produced_mana, card_faces, legalities
    FROM cards
    WHERE name IN (${names}) AND json_extract(legalities, '$.commander') = 'legal'
    ORDER BY name, id
  `)[0]?.values ?? []
  try {
    return rows.map((row) => {
      const [
        id, name, typeLine, manaCost, colors, keywords, keywordValues, keywordCosts,
        oracleText, power, toughness, producedMana, cardFaces, legalities,
      ] = row
      const card: Card = {
        id,
        name,
        type_line: typeLine,
        mana_cost: manaCost,
        colors: jsonValue(colors, []),
        keywords: jsonValue(keywords, []),
        keywordValues: jsonValue(keywordValues, {}),
        keywordCosts: jsonValue(keywordCosts, {}),
        oracle_text: oracleText,
        power,
        toughness,
        produced_mana: jsonValue(producedMana, []),
        card_faces: jsonValue(cardFaces, []),
        legalities: jsonValue(legalities, {}),
        ownerSeatId: 1,
        rotation: 0,
      }
      const landRulesDefinitions = getCardLandRulesDefinitions(card)
      return {
        ...card,
        landRulesDefinitions,
        landRulesDefinition: landRulesDefinitions[0] ?? null,
      }
    })
  } finally {
    database.close()
  }
}

function createSeat(handCards: Card[]): any {
  return {
    id: 1,
    resumeToken: 'cohort-seat',
    lifeTotal: 40,
    mainDeck: [{ id: 'library-card', name: 'Library card' }],
    handCards,
    handCount: handCards.length,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    graveyardCards: [],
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
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    landPlayUsedThisTurn: false,
  }
}

describe('land-front/nonland-back Commander cohort', () => {
  it('assesses every legal local profile and retains the correct land-front entry and mana rules', async () => {
    const profiles = await loadCommanderProfiles()
    const observed = new Map<string, Card[]>()
    for (const profile of profiles) {
      const bucket = observed.get(profile.name) ?? []
      bucket.push(profile)
      observed.set(profile.name, bucket)

      const expected = expectedCards.get(profile.name)!
      const frontRules = profile.landRulesDefinitions[0]
      expect(frontRules, `${profile.name} (${profile.id}) land front`).toBeTruthy()
      expect(frontRules.entry.kind).toBe(expected.entry)
      expect(frontRules.manaProductions.flat()).toEqual(expected.mana)
      expect(profile.landRulesDefinitions[1], `${profile.name} (${profile.id}) nonland back`).toBeNull()
      expect(profile.card_faces).toHaveLength(2)
      expect(profile.card_faces[0].type_line).toMatch(/\bLand\b/)
      expect(profile.card_faces[1].type_line).not.toMatch(/\bLand\b/)
      expect(getCardSpellDefinition(profile)).toBeNull()
    }

    expect([...observed.keys()].sort()).toEqual([...expectedCards.keys()].sort())
    for (const [name, expected] of expectedCards) {
      expect(observed.get(name)).toHaveLength(expected.count)
      const faceSignatures = new Set(observed.get(name)!.map((profile) =>
        JSON.stringify(profile.card_faces.map((face: Card) =>
          [face.name, face.type_line, face.mana_cost, face.oracle_text]))))
      expect(faceSignatures, `${name} legal Oracle profiles`).toHaveLength(1)
    }
  })

  it('plays the land face at the correct time, applies its entry replacement, and exposes only front-face mana', async () => {
    const profiles = await loadCommanderProfiles()
    for (const profile of profiles) {
      const expected = expectedCards.get(profile.name)!
      const seat = createSeat([profile])
      const state = createTurnState()
      const colorNames: Record<string, string> = {
        W: 'white',
        U: 'blue',
        B: 'black',
        R: 'red',
        G: 'green',
        C: 'colorless',
      }

      expect(playBasicLand([seat], { ...state, step: 'upkeep' }, 1, profile.id).ok).toBe(false)
      expect(playBasicLand([seat], state, 1, profile.id, { sourceZone: 'exile' }).ok).toBe(false)
      const played = playBasicLand([seat], state, 1, profile.id)
      expect(played.ok, `${profile.name} (${profile.id})`).toBe(true)
      expect(seat.battlefieldCards[0].rotation).toBe(expected.entry === 'tapped' ? 90 : 0)
      expect(getLandManaAbilityOptions(seat.battlefieldCards[0]).flatMap((option: Card) =>
        option.colors)).toEqual(expected.mana.map((symbol) => colorNames[symbol]))
      expect(playBasicLand([seat], state, 1, profile.id).ok).toBe(false)

      const front = deriveCardCharacteristics(seat.battlefieldCards[0], [], [seat], state)
      seat.battlefieldCards[0].isTransformed = true
      const back = deriveCardCharacteristics(seat.battlefieldCards[0], [], [seat], state)
      expect(front.typeLine).toMatch(/\bLand\b/)
      expect(back.typeLine).not.toMatch(/\bLand\b/)
      expect(getLandManaAbilityOptions(seat.battlefieldCards[0])).toEqual([])
    }
  })

  // B2F (round 39) models these three (authored transforming lands): their transform activations exist and are refused only for the unpaid cost.
  it('refuses the three land-front transform activations only for their unpaid mana costs now that they are modeled', async () => {
    const profiles = await loadCommanderProfiles()
    const transformLandNames = new Set([
      'Balamb Garden, SeeD Academy // Balamb Garden, Airborne',
      'Hostile Hostel // Creeping Inn',
      'Westvale Abbey // Ormendahl, Profane Prince',
    ])
    const transformLandProfiles = profiles.filter((profile) => transformLandNames.has(profile.name))
    for (const profile of transformLandProfiles) {
      const seat = createSeat([])
      seat.battlefieldCards.push(profile)
      const response = activateLandAbility([seat], createTurnState(), 1, profile.id)
      expect(response).toMatchObject({
        ok: false,
        error: 'You do not have enough mana to pay for that land ability.',
      })
    }
    expect(transformLandProfiles).toHaveLength(13)
  })
})
