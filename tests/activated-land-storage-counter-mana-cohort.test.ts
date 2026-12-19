import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { isOp } from './support/compiled'
import {
  activateLandAbility,
  castSpell,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'

const cohortNames = [
  'Calciform Pools',
  'Crucible of the Spirit Dragon',
  'Dreadship Reef',
  'Fountain of Cho',
  'Fungal Reaches',
  'Mage-Ring Network',
  'Mercadian Bazaar',
  "Mirrodin's Core",
  'Molten Slagheap',
  'Rushwood Grove',
  'Saltcrusted Steppe',
  'Saprazzan Cove',
  'Subterranean Hangar',
  'Throne of Makindi',
]

type CatalogCard = {
  name: string
  type_line: string
  cmc: number
  mana_cost: string
  colors: string[]
  keywords: string[]
  keywordValues: Record<string, number>
  keywordCosts: Record<string, unknown>
  oracle_text: string
  produced_mana: string[]
  card_faces: Array<Record<string, unknown>>
}

type TestLand = CatalogCard & {
  id: string
  ownerSeatId: number
  rotation: number
  landRulesDefinition: ReturnType<typeof getCardLandRulesDefinition>
  storageCounters?: number
  chargeCounters?: number
}

let legalProfiles: CatalogCard[] = []

function loadLegalProfiles(SQL: Awaited<ReturnType<typeof initSqlJs>>): CatalogCard[] {
  const database = new SQL.Database()
  const escapedNames = cohortNames
    .map((name) => `'${name.replaceAll("'", "''")}'`)
    .join(', ')
  const rows = database.exec(`
    SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces
    FROM cards
    WHERE name IN (${escapedNames})
      AND json_extract(legalities, '$.commander') = 'legal'
  `)[0]?.values ?? []
  try {
    return rows.map((row) => {
      const [
        name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces,
      ] = row as [string, string, number, string, string, string, string, string, string, string, string]
      return {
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
    })
  } finally {
    database.close()
  }
}

beforeAll(async () => {
  legalProfiles = loadLegalProfiles(await initSqlJs())
})

function getProfile(name: string): CatalogCard {
  const profile = legalProfiles.find((card) => card.name === name)
  if (!profile) throw new Error(`No Commander-legal local catalog profile was found for ${name}.`)
  return profile
}

function createLand(profile: CatalogCard, id = profile.name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-')): TestLand {
  const card = {
    ...profile,
    id,
    ownerSeatId: 1,
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [] as Array<Record<string, unknown>>,
    handCards: [] as Array<Record<string, unknown>>,
    handCount: 0,
    battlefieldCards: [] as Array<TestLand>,
    battlefieldCount: 0,
    graveyardCards: [] as Array<Record<string, unknown>>,
    graveyardCount: 0,
    exileCards: [] as Array<Record<string, unknown>>,
    exileCount: 0,
  }
}

function createSeats(): any {
  return [createSeat(1), createSeat(2), createSeat(3)]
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
    attackers: [],
    blockers: [],
    continuousEffects: [],
    replacementEffects: [],
  }
}

describe('storage-counter mana land cohort', () => {
  it('compiles every Commander-legal Oracle profile for all 14 names', () => {
    const supportedNames = new Set<string>()
    const failures: string[] = []
    for (const card of legalProfiles) {
      supportedNames.add(card.name)
      const definition = getCardLandRulesDefinition(card)
      if (!definition || (!definition.activatedAbilities?.length && !definition.manaProductions?.length)) {
        failures.push(`${card.name}: ${card.oracle_text}`)
      }
    }
    expect([...supportedNames].sort()).toEqual([...cohortNames].sort())
    expect(legalProfiles.length).toBeGreaterThan(cohortNames.length)
    expect(failures).toEqual([])
  })

  it('pays each storage- or charge-counter placement cost and resolves the counter', () => {
    for (const name of cohortNames) {
      const land = createLand(getProfile(name))
      const counterAbilityIndex = land.landRulesDefinition?.activatedAbilities?.findIndex((ability) =>
        ability.instructions?.some((instruction) =>
          isOp(instruction, 'addCounters') && /"counterType":"(?:storage|charge)"/.test(JSON.stringify(instruction)))) ?? -1
      expect(counterAbilityIndex).toBeGreaterThanOrEqual(0)
      const ability = land.landRulesDefinition?.activatedAbilities?.[counterAbilityIndex]
      expect(ability).toBeDefined()

      const seats = createSeats()
      const state = createTurnState()
      seats[0].battlefieldCards.push(land)
      const genericCost = ability?.manaCost?.generic ?? 0
      if (genericCost > 0) {
        expect(activateLandAbility(seats, state, 1, land.id, counterAbilityIndex).ok).toBe(false)
        seats[0].manaCounters.colorless = genericCost
      }
      expect(activateLandAbility(seats, state, 1, land.id, counterAbilityIndex).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      if (JSON.stringify(ability?.instructions?.[0] ?? {}).includes('"counterType":"storage"')) {
        expect(land.storageCounters).toBe(1)
      } else {
        expect(land.chargeCounters).toBe(1)
      }
    }
  })

  it('removes only available storage or charge counters and produces the correct mana choices', () => {
    const counterManaOutputs: Record<string, string> = {
      'Calciform Pools': 'colorBundle',
      'Crucible of the Spirit Dragon': 'colorBundle',
      'Dreadship Reef': 'colorBundle',
      'Fountain of Cho': 'fixed',
      'Fungal Reaches': 'colorBundle',
      'Mage-Ring Network': 'fixed',
      'Mercadian Bazaar': 'fixed',
      "Mirrodin's Core": 'chosenColor',
      'Molten Slagheap': 'colorBundle',
      'Rushwood Grove': 'fixed',
      'Saltcrusted Steppe': 'colorBundle',
      'Saprazzan Cove': 'fixed',
      'Subterranean Hangar': 'fixed',
      'Throne of Makindi': 'kicked',
    }

    for (const name of cohortNames) {
      const land = createLand(getProfile(name))
      land.storageCounters = 2
      land.chargeCounters = 1
      const seats = createSeats()
      const state = createTurnState()
      seats[0].battlefieldCards.push(land)
      const options = getLandManaAbilityOptions(land, seats, state)
      const optionIndex = options.findIndex((option) =>
        option.removeStorageCountersX || option.removeChargeCounter)
      expect(optionIndex).toBeGreaterThanOrEqual(0)
      const option = options[optionIndex]
      expect(option).toBeDefined()
      const expectedMode = counterManaOutputs[name]
      if (expectedMode === 'colorBundle') {
        expect(option?.manaChoice).toBe('colorBundle')
      } else if (expectedMode === 'chosenColor') {
        expect([...new Set(options
          .filter((manaOption) => manaOption.removeChargeCounter)
          .map((manaOption) => manaOption.colors[0]))].sort())
          .toEqual(['black', 'blue', 'green', 'red', 'white'])
      } else if (expectedMode === 'kicked') {
        expect(option?.spellRestriction).toBe('kicked')
        expect(option?.colors).toHaveLength(2)
      }
      if (name === 'Crucible of the Spirit Dragon') {
        expect(option?.spellRestriction).toBe('dragon-spell-or-ability')
      }

      const manaCost = option?.manaCost ?? {}
      for (const [color, amount] of Object.entries(manaCost)) {
        if (color !== 'generic') {
          seats[0].manaCounters[color as keyof typeof seats[0]['manaCounters']] = amount
        }
      }
      seats[0].manaCounters.colorless = manaCost.generic ?? 0
      const removesStorage = option?.removeStorageCountersX === true
      const amount = removesStorage ? 2 : undefined
      const chosenColors = option?.manaChoice === 'colorBundle'
        ? Array.from({ length: amount ?? 0 }, (_, index) => option.colors[index % option.colors.length])
        : undefined

      if (removesStorage) {
        const tooManyColors = option?.manaChoice === 'colorBundle'
          ? Array.from({ length: 3 }, (_, index) => option.colors[index % option.colors.length])
          : undefined
        expect(tapBasicLandForMana(
          seats, state, 1, land.id, undefined, optionIndex, 3,
          undefined, undefined, undefined, tooManyColors,
        ).ok).toBe(false)
      }
      const result = tapBasicLandForMana(
        seats, state, 1, land.id, undefined, optionIndex, amount,
        undefined, undefined, undefined, chosenColors,
      )
      expect(result.ok).toBe(true)
      if (removesStorage) expect(land.storageCounters).toBeUndefined()
      if (option?.removeChargeCounter) expect(land.chargeCounters).toBe(0)
      if (expectedMode === 'kicked') {
        expect(seats[0].restrictedManaCounters?.kicked?.[option?.colors[0] ?? 'red']).toBe(2)
      }
    }
  })

  it('restricts Throne of Makindi mana to spells cast with Kicker paid', () => {
    const throne = createLand(getProfile('Throne of Makindi'), 'throne-of-makindi-kicker-test')
    throne.chargeCounters = 1
    const seats = createSeats()
    const state = createTurnState()
    seats[0].battlefieldCards.push(throne)
    const redOptionIndex = getLandManaAbilityOptions(throne, seats, state).findIndex((option) =>
      option.removeChargeCounter && option.colors[0] === 'red')
    expect(redOptionIndex).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(seats, state, 1, throne.id, undefined, redOptionIndex).ok).toBe(true)

    const spell = {
      id: 'burst-lightning',
      name: 'Burst Lightning',
      type_line: 'Instant',
      mana_cost: '{R}',
      cmc: 1,
      colors: ['R'],
      keywords: ['Kicker'],
      keywordCosts: { Kicker: { generic: 4 } },
    }
    const definition = getCardSpellDefinition(spell)
    expect(definition).toBeDefined()
    seats[0].handCards.push(spell)
    expect(castSpell(seats, state, 1, spell.id, definition, { targetSeatId: 2 }).ok).toBe(false)
    seats[0].manaCounters.green = 3
    expect(castSpell(seats, state, 1, spell.id, definition, { targetSeatId: 2 }, [], {
      kicker: true,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(36)
  })
})
