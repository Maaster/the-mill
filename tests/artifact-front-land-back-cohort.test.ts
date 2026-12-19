import { normalizeLand } from '../server/engine/card-definition.mjs'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  getCardLandRulesDefinitions,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { deriveCardCharacteristics, getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { playBasicLand, tapBasicLandForMana } from '../server/rules-mana.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'

const expectedCards = new Map([
  ["Azor's Gateway // Sanctum of the Sun", {
    printings: 3,
    manaCost: { generic: 2 },
    manaProductions: [['W']],
    manaProductionChoices: ['color'],
    manaProductionScalings: [{ kind: 'lifeTotal' }],
  }],
  ["Brass's Tunnel-Grinder // Tecutlan, the Searing Rift", {
    printings: 2,
    manaCost: { generic: 2, red: 1 },
    manaProductions: [['R']],
  }],
  ["Conqueror's Galleon // Conqueror's Foothold", {
    printings: 3,
    manaCost: { generic: 4 },
    manaProductions: [['C']],
  }],
  ['Dowsing Dagger // Lost Vale', {
    printings: 4,
    manaCost: { generic: 2 },
    manaProductions: [
      ['W', 'W', 'W'],
      ['U', 'U', 'U'],
      ['B', 'B', 'B'],
      ['R', 'R', 'R'],
      ['G', 'G', 'G'],
    ],
  }],
  ['Dowsing Device // Geode Grotto', {
    printings: 1,
    manaCost: { generic: 1, red: 1 },
    manaProductions: [['R']],
  }],
  ['Matzalantli, the Great Door // The Core', {
    printings: 2,
    manaCost: { generic: 3 },
    manaProductions: [['W']],
    manaProductionChoices: ['color'],
    manaProductionScalings: [{ kind: 'permanentCardsInGraveyard' }],
  }],
  ['Primal Amulet // Primal Wellspring', {
    printings: 3,
    manaCost: { generic: 4 },
    manaProductions: [['W'], ['U'], ['B'], ['R'], ['G']],
  }],
  ["Tarrian's Journal // The Tomb of Aclazotz", {
    printings: 2,
    manaCost: { generic: 1, black: 1 },
    manaProductions: [['B']],
  }],
  ['Thaumatic Compass // Spires of Orazca', {
    printings: 4,
    manaCost: { generic: 2 },
    manaProductions: [['C']],
  }],
  ['The Everflowing Well // The Myriad Pools', {
    printings: 2,
    manaCost: { generic: 2, blue: 1 },
    manaProductions: [['U']],
  }],
  ['Thousand Moons Smithy // Barracks of the Thousand', {
    printings: 2,
    manaCost: { generic: 2, white: 2 },
    manaProductions: [['W']],
  }],
  ['Treasure Map // Treasure Cove', {
    printings: 6,
    manaCost: { generic: 2 },
    manaProductions: [['C']],
  }],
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

function createSeat(handCards: Card[] = []): any {
  return {
    id: 1,
    resumeToken: 'artifact-land-cohort-seat',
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

describe('artifact-front/land-back Commander cohort', () => {
  it('assesses all legal local profiles and supports only the artifact front cast plus fixed back-face mana', async () => {
    const profiles = await loadCommanderProfiles()
    const observed = new Map<string, Card[]>()
    for (const profile of profiles) {
      const expected = expectedCards.get(profile.name)
      expect(expected, profile.name).toBeTruthy()
      const bucket = observed.get(profile.name) ?? []
      bucket.push(profile)
      observed.set(profile.name, bucket)

      expect(profile.legalities.commander).toBe('legal')
      expect(profile.card_faces).toHaveLength(2)
      expect(profile.card_faces[0].type_line).toMatch(/\bArtifact\b/)
      expect(profile.card_faces[1].type_line).toMatch(/\bLand\b/)

      const spell = getCardSpellDefinition(profile)
      expect(spell).toMatchObject({
        speed: 'sorcery',
        permanentType: 'artifact',
        manaCost: expected!.manaCost,
        instructions: [],
      })
      // P6.2C: Brass's Tunnel-Grinder and Primal Amulet now use effect-engine activated mana abilities (spendEffect) on their back face instead of static land manaProductions.
      const effectEngineManaBacks = new Set([
        "Brass's Tunnel-Grinder // Tecutlan, the Searing Rift",
        'Primal Amulet // Primal Wellspring',
      ])
      const [frontRules, backRules] = getCardLandRulesDefinitions(profile)
      expect(frontRules).toBeNull()
      expect(backRules?.entry).toEqual({ kind: 'untapped' })
      if (effectEngineManaBacks.has(profile.name)) {
        expect(backRules?.manaProductions).toEqual([])
      } else {
        expect(backRules?.manaProductions).toEqual(expected!.manaProductions)
        const productions = (normalizeLand(backRules) as any).productions
        const expectedProductions = (normalizeLand(expected) as any).productions
        expect(productions.map((production: any) => production.choice ?? null))
          .toEqual(expectedProductions.map((production: any) => production.choice ?? null))
        expect(productions.map((production: any) => production.scaling ?? null))
          .toEqual(expectedProductions.map((production: any) => production.scaling ?? null))
      }
      expect(backRules?.activatedAbilities ?? []).toEqual([])
    }

    expect([...observed.keys()].sort()).toEqual([...expectedCards.keys()].sort())
    for (const [name, expected] of expectedCards) {
      const legalProfiles = observed.get(name) ?? []
      expect(legalProfiles, name).toHaveLength(expected.printings)
      const faceSignatures = new Set(legalProfiles.map((profile) =>
        JSON.stringify(profile.card_faces.map((face: Card) =>
          [face.name, face.type_line, face.mana_cost, face.oracle_text]))))
      expect(faceSignatures, `${name} legal Oracle profiles`).toHaveLength(1)
    }
    expect(profiles).toHaveLength(34)
  })

  it('casts each artifact front only at sorcery timing, pays its front cost, and resolves as the front artifact', async () => {
    const profiles = await loadCommanderProfiles()
    for (const profile of profiles) {
      const definition = getCardSpellDefinition(profile)!
      const seat = createSeat([profile])
      const state = createTurnState('upkeep')

      for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 10
      expect(castSpell([seat], state, 1, profile.id, definition).ok).toBe(false)
      expect(seat.handCards).toHaveLength(1)

      state.step = 'precombatMain'
      for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
      expect(castSpell([seat], state, 1, profile.id, definition).ok).toBe(false)
      expect(seat.handCards).toHaveLength(1)

      const coloredCosts = Object.keys(definition.manaCost)
        .filter((color) => color !== 'generic')
      if (coloredCosts.length > 0) {
        for (const color of Object.keys(seat.manaCounters)) {
          seat.manaCounters[color] = coloredCosts.includes(color) ? 0 : 10
        }
        expect(castSpell([seat], state, 1, profile.id, definition).ok).toBe(false)
        expect(seat.handCards).toHaveLength(1)
      }

      for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 10
      expect(castSpell(
        [seat], state, 1, profile.id, definition, {}, [], { moreThanMeetsTheEye: true },
      ).ok).toBe(false)
      expect(seat.handCards).toHaveLength(1)

      const cast = castSpell([seat], state, 1, profile.id, definition)
      expect(cast.ok, `${profile.name} (${profile.id})`).toBe(true)
      expect(cast.stackObject).toMatchObject({
        kind: 'spell',
        permanentType: 'artifact',
        instructions: [],
      })
      expect(resolveTopOfStack([seat], state).ok).toBe(true)
      expect(seat.battlefieldCards).toHaveLength(1)
      expect(seat.battlefieldCards[0].isTransformed).not.toBe(true)
      expect(deriveCardCharacteristics(seat.battlefieldCards[0], [], [seat], state).typeLine)
        .toMatch(/\bArtifact\b/)
      expect(deriveCardCharacteristics(seat.battlefieldCards[0], [], [seat], state).typeLine)
        .not.toMatch(/\bLand\b/)
    }
  })

  it('does not allow playing the artifact front as a land or activating its back-face abilities while untransformed', async () => {
    const profiles = await loadCommanderProfiles()
    for (const profile of profiles) {
      const seat = createSeat([profile])
      const state = createTurnState()
      expect(playBasicLand([seat], state, 1, profile.id).ok).toBe(false)
      expect(getLandManaAbilityOptions(profile)).toEqual([])

      const transformed = { ...profile, isTransformed: true }
      const backRules = getCardLandRulesDefinitions(transformed)[1]
      expect(backRules?.activatedAbilities ?? []).toEqual([])
      const manaOptions = getLandManaAbilityOptions(transformed)
      if (backRules?.manaProductionChoices?.includes('color')) {
        expect(manaOptions).toHaveLength(1)
        expect(manaOptions[0].colors).toEqual(['white', 'blue', 'black', 'red', 'green'])
      } else {
        expect(manaOptions.map((option) => option.colors))
          .toEqual(backRules?.manaProductions.map((production) => production.map((symbol) => ({
          W: 'white',
          U: 'blue',
          B: 'black',
          R: 'red',
          G: 'green',
          C: 'colorless',
          }[symbol]))))
      }
    }
  })

  it('activates represented back-face mana abilities at instant speed and applies the tap cost', async () => {
    const profiles = await loadCommanderProfiles()
    const choices: Record<string, { color: string; amount: number }> = {
      ["Brass's Tunnel-Grinder // Tecutlan, the Searing Rift"]: { color: 'red', amount: 1 },
      ["Conqueror's Galleon // Conqueror's Foothold"]: { color: 'colorless', amount: 1 },
      ['Dowsing Dagger // Lost Vale']: { color: 'blue', amount: 3 },
      ['Dowsing Device // Geode Grotto']: { color: 'red', amount: 1 },
      ["Azor's Gateway // Sanctum of the Sun"]: { color: 'black', amount: 40 },
      ['Matzalantli, the Great Door // The Core']: { color: 'green', amount: 3 },
      ['Primal Amulet // Primal Wellspring']: { color: 'green', amount: 1 },
      ["Tarrian's Journal // The Tomb of Aclazotz"]: { color: 'black', amount: 1 },
      ['Thaumatic Compass // Spires of Orazca']: { color: 'colorless', amount: 1 },
      ['The Everflowing Well // The Myriad Pools']: { color: 'blue', amount: 1 },
      ['Thousand Moons Smithy // Barracks of the Thousand']: { color: 'white', amount: 1 },
      ['Treasure Map // Treasure Cove']: { color: 'colorless', amount: 1 },
    }

    for (const profile of profiles) {
      const seat = createSeat()
      const transformed = { ...profile, isTransformed: true, ownerSeatId: 1, rotation: 0 }
      seat.battlefieldCards.push(transformed)
      const state = createTurnState('upkeep')
      const expected = choices[profile.name]
      if (profile.name === 'Matzalantli, the Great Door // The Core') {
        seat.graveyardCards = [
          { id: 'graveyard-artifact', type_line: 'Artifact' },
          { id: 'graveyard-creature', type_line: 'Creature' },
          { id: 'graveyard-land', type_line: 'Land' },
          { id: 'graveyard-instant', type_line: 'Instant' },
        ]
      }

      if (!expected) {
        expect(getLandManaAbilityOptions(transformed)).toEqual([])
        expect(tapBasicLandForMana([seat], state, 1, profile.id).ok).toBe(false)
        continue
      }

      // P6.2C: Brass's Tunnel-Grinder and Primal Amulet use effect-engine activated mana abilities (tested in tests/p6-2c-multiface-transform.test.ts).
      if (profile.name === "Brass's Tunnel-Grinder // Tecutlan, the Searing Rift"
        || profile.name === 'Primal Amulet // Primal Wellspring') {
        continue
      }
      const options = getLandManaAbilityOptions(transformed)
      expect(options.some((option) => option.colors.includes(expected.color))).toBe(true)
      const activated = tapBasicLandForMana(
        [seat], state, 1, profile.id, expected.color,
      )
      expect(activated.ok, `${profile.name} (${profile.id})`).toBe(true)
      expect(seat.manaCounters[expected.color]).toBe(expected.amount)
      expect(transformed.rotation).toBe(90)
      expect(tapBasicLandForMana([seat], state, 1, profile.id, expected.color).ok).toBe(false)
    }
  })
})
