import { getStoredCardDefinition } from '../server/card-scripts/generated/index.mjs'
import { getAuthoredCardDefinition } from '../server/card-scripts/authored/index.mjs'

// TF2A: a front is imported, or authored (`faces`).
const hasFrontDefinition = (profile: any) => getStoredCardDefinition(profile) !== null || getAuthoredCardDefinition(profile) !== null
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  getCardLandRulesDefinitions,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  getLandManaAbilityOptions,
  getLandManaOptions,
  isTransformingDoubleFacedCard,
} from '../server/rules-characteristics.mjs'
import { playBasicLand, tapBasicLandForMana } from '../server/rules-mana.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'

const expectedCards = new Map([
  ["Arguel's Blood Fast // Temple of Aclazotz", { printings: 4, transform: true, mana: ['B'] }],
  ['Glasswing Grace // Age-Graced Chapel', {
    printings: 1, transform: false, mana: ['W', 'B'], entry: 'tapped',
  }],
  ["Grasping Shadows // Shadows' Lair", { printings: 1, transform: true, mana: ['B'] }],
  ['Growing Rites of Itlimoc // Itlimoc, Cradle of the Sun', {
    printings: 6, transform: true, mana: ['G'],
  }],
  ["Hadana's Climb // Winged Temple of Orazca", {
    printings: 3, transform: true, mana: ['W'], manaChoice: true,
  }],
  ['Journey to Eternity // Atzal, Cave of Eternity', {
    printings: 3, transform: true, mana: ['W'], manaChoice: true,
  }],
  ["Legion's Landing // Adanto, the First Fort", { printings: 4, transform: true, mana: ['W'] }],
  ['Path of Mettle // Metzali, Tower of Triumph', {
    printings: 2, transform: true, mana: ['W'], manaChoice: true,
  }],
  ['Profane Procession // Tomb of the Dusk Rose', {
    printings: 2, transform: true, mana: ['W'], manaChoice: true,
  }],
  ['Search for Azcanta // Azcanta, the Sunken Ruin', { printings: 5, transform: true, mana: ['U'] }],
  ['Sidequest: Catch a Fish // Cooking Campsite', {
    printings: 1, transform: true, mana: ['W'], campsiteActivation: true,
  }],
  ['Storm the Vault // Vault of Catlacan', {
    printings: 2, transform: true, mana: ['W'], manaChoice: true,
  }],
  ['Strength of the Harvest // Haven of the Harvest', {
    printings: 1, transform: false, mana: ['G', 'W'], entry: 'tapped',
  }],
  ['Twists and Turns // Mycoid Maze', { printings: 1, transform: true, mana: ['G'] }],
  ["Vance's Blasting Cannons // Spitfire Bastion", { printings: 3, transform: true, mana: ['R'] }],
  ['Welcome to . . . // Jurassic Park', {
    printings: 1, transform: true, mana: [], scaledMana: true,
  }],
])

type Card = Record<string, any>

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
      const profile = {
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
      const landRulesDefinitions = getCardLandRulesDefinitions(profile)
      return {
        ...profile,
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
    resumeToken: 'enchantment-land-cohort-seat',
    lifeTotal: 40,
    mainDeck: [{ id: 'library-card', name: 'Library card' }],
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

describe('enchantment-front/land-back Commander cohort', () => {
  it('audits every Commander-legal profile and distinguishes modal land backs from transform backs', async () => {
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
      expect(profile.card_faces[0].type_line).toMatch(/\bEnchantment\b/)
      expect(profile.card_faces[1].type_line).toMatch(/\bLand\b/)
      expect(profile.card_faces[0].oracle_text).toBeTruthy()
      expect(profile.card_faces[1].oracle_text).toBeTruthy()
      expect(isTransformingDoubleFacedCard(profile)).toBe(expected!.transform)

      const [frontRules, backRules] = getCardLandRulesDefinitions(profile)
      expect(frontRules, `${profile.name} front is not a land`).toBeNull()
      if (expected!.entry) expect(backRules?.entry.kind, profile.name).toBe(expected!.entry)
      expect(
        [...new Set(getLandManaOptions({ ...profile, isTransformed: true })
          .map((color) =>
            ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' } as Record<string, string>)[color]))],
        profile.name,
      ).toEqual(expected!.mana)
      if (expected!.manaChoice) {
        expect(getLandManaAbilityOptions({ ...profile, isTransformed: true })).toEqual([{
          colors: ['white', 'blue', 'black', 'red', 'green'],
          manaChoice: 'color',
        }])
      }
      // MF2: the front is imported where the import converts it.
      expect(getCardSpellDefinition(profile) !== null, `${profile.name} front remains partial`).toBe(hasFrontDefinition(profile))
      if (expected!.campsiteActivation) {
        expect(backRules?.activatedAbilities).toMatchObject([{
          kind: 'ruleSequence',
          manaCost: { generic: 3 },
          tapCost: true,
          additionalPermanentCost: { action: 'sacrifice', filter: 'artifact', count: 1 },
          instructions: [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ do: 'forEach' })]) })],
        }])
      } else {
        expect(backRules?.activatedAbilities ?? [], profile.name).toEqual([])
      }
      if (expected!.scaledMana) {
        expect(getLandManaOptions({ ...profile, isTransformed: true })).toEqual([])
      }
    }

    expect([...observed.keys()].sort()).toEqual([...expectedCards.keys()].sort())
    for (const [name, expected] of expectedCards) {
      const legalProfiles = observed.get(name) ?? []
      expect(legalProfiles, name).toHaveLength(expected.printings)
      const signatures = new Set(legalProfiles.map((profile) =>
        JSON.stringify(profile.card_faces.map((face: Card) =>
          [face.name, face.type_line, face.mana_cost, face.oracle_text]))))
      expect(signatures, `${name} legal Oracle profiles`).toHaveLength(1)
    }
    expect(profiles).toHaveLength(40)
  })

  it('allows land-face play only for modal double-faced cards and enforces timing and entry choices', async () => {
    const profiles = await loadCommanderProfiles()
    for (const profile of profiles) {
      const expected = expectedCards.get(profile.name)!
      const seat = createSeat([profile])
      const state = createTurnState()
      const result = playBasicLand([seat], state, 1, profile.id, { faceIndex: 1 })

      if (expected.transform) {
        expect(result.ok, profile.name).toBe(false)
        expect(result.error).toMatch(/transforming card cannot be played/i)
        expect(seat.handCards).toHaveLength(1)
        expect(state.landPlayUsedThisTurn).toBe(false)
        expect(playBasicLand(
          [createSeat([{ ...profile, isTransformed: true }])],
          createTurnState(),
          1,
          profile.id,
        ).error).toMatch(/nonbattlefield zone uses its front face/i)
      } else {
        expect(result.ok, profile.name).toBe(true)
        expect(seat.handCards).toHaveLength(0)
        expect(seat.battlefieldCards).toHaveLength(1)
        expect(seat.battlefieldCards[0].isTransformed).toBe(true)
        expect(seat.battlefieldCards[0].rotation).toBe(90)
        expect(state.landPlayUsedThisTurn).toBe(true)
      }

      const wrongFaceSeat = createSeat([profile])
      expect(playBasicLand(
        [wrongFaceSeat],
        createTurnState(),
        1,
        profile.id,
        { faceIndex: 0 },
      ).ok, `${profile.name} enchantment face is not a land play`).toBe(false)
    }

    const modalCard = profiles.find((profile) => profile.name === 'Glasswing Grace // Age-Graced Chapel')!
    expect(playBasicLand(
      [createSeat([modalCard])],
      createTurnState('upkeep'),
      1,
      modalCard.id,
      { faceIndex: 1 },
    ).error).toMatch(/main phase/i)
  })

  it('keeps unsupported front-face effects and non-mana back abilities visibly partial', async () => {
    const profiles = await loadCommanderProfiles()
    for (const profile of profiles) {
      // MF2: the front is imported where the import converts it.
      expect(getCardSpellDefinition(profile) !== null, profile.name).toBe(hasFrontDefinition(profile))
      expect(profile.card_faces[0].oracle_text).toBeTruthy()
    }

    const welcome = profiles.find((profile) => profile.name === 'Welcome to . . . // Jurassic Park')!
    expect(welcome.card_faces[1].oracle_text).toMatch(/Add \{G\} for each Dinosaur/i)
    expect(getLandManaOptions({ ...welcome, isTransformed: true })).toEqual([])

    const landNearMiss = {
      card_faces: [
        { type_line: 'Instant', oracle_text: "Return a creature to its owner's hand." },
        { type_line: 'Land', oracle_text: '{T}: Add {U}.' },
      ],
    }
    expect(isTransformingDoubleFacedCard(landNearMiss)).toBe(false)
  })

  it('activates the supported any-color mana ability and resolves Cooking Campsite costs and counters', async () => {
    const profiles = await loadCommanderProfiles()
    const wingedTemple = profiles.find((profile) =>
      profile.name === "Hadana's Climb // Winged Temple of Orazca")!
    const manaSeat = createSeat()
    const transformedTemple = {
      ...wingedTemple,
      isTransformed: true,
      ownerSeatId: 1,
      controllerSeatId: 1,
      rotation: 0,
    }
    manaSeat.battlefieldCards.push(transformedTemple)
    expect(tapBasicLandForMana(
      [manaSeat], createTurnState('upkeep'), 1, wingedTemple.id, 'blue',
    ).ok).toBe(true)
    expect(manaSeat.manaCounters.blue).toBe(1)
    expect(transformedTemple.rotation).toBe(90)

    const campsiteProfile = profiles.find((profile) =>
      profile.name === 'Sidequest: Catch a Fish // Cooking Campsite')!
    const campsiteSeat = createSeat()
    const campsite = {
      ...campsiteProfile,
      isTransformed: true,
      ownerSeatId: 1,
      controllerSeatId: 1,
      rotation: 0,
    }
    const firstCreature = {
      id: 'creature-one',
      type_line: 'Creature',
      plusOneCounters: 0,
      ownerSeatId: 1,
      controllerSeatId: 1,
      rotation: 0,
    }
    const secondCreature = { ...firstCreature, id: 'creature-two' }
    const artifact = {
      id: 'food-artifact',
      type_line: 'Artifact',
      ownerSeatId: 1,
      controllerSeatId: 1,
      rotation: 0,
    }
    campsiteSeat.battlefieldCards.push(campsite, firstCreature, secondCreature, artifact)
    campsiteSeat.manaCounters.colorless = 3
    const campsiteState = createTurnState()
    expect(activateLandAbility(
      [campsiteSeat], campsiteState, 1, campsiteProfile.id,
    ).ok).toBe(false)
    expect(campsite.rotation).toBe(0)
    expect(campsiteSeat.manaCounters.colorless).toBe(3)

    campsiteState.step = 'upkeep'
    expect(activateLandAbility(
      [campsiteSeat],
      campsiteState,
      1,
      campsiteProfile.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [artifact.id],
    ).ok).toBe(false)
    campsiteState.step = 'precombatMain'
    const activation = activateLandAbility(
      [campsiteSeat],
      campsiteState,
      1,
      campsiteProfile.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [artifact.id],
    )
    expect(activation.ok).toBe(true)
    expect(campsite.rotation).toBe(90)
    expect(campsiteSeat.manaCounters.colorless).toBe(0)
    expect(campsiteSeat.battlefieldCards.some((card) => card.id === artifact.id)).toBe(false)
    expect(campsiteSeat.graveyardCards.some((card) => card.id === artifact.id)).toBe(true)

    expect(resolveTopOfStack([campsiteSeat], campsiteState).ok).toBe(true)
    expect(firstCreature.plusOneCounters).toBe(1)
    expect(secondCreature.plusOneCounters).toBe(1)
  })
})
