import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { activateLandAbility, resolveTopOfStack } from '../server/rules-engine.mjs'

const cohortNames = [
  'Braidwood Sextant',
  "Ecologist's Terrarium",
  'Everything Pizza',
  'Expedition Map',
  'Fountainport Bell',
  'Heaped Harvest',
  'Hithlain Rope',
  'Horizon Spellbomb',
  "Journeyer's Kite",
  'Keys to the House',
  'Mycosynth Wellspring',
  'Ominous Parcel',
  'Renegade Map',
  "Thrór's Map",
  "Traveler's Amulet",
  "Wanderer's Twig",
  "Wayfarer's Bauble",
  'World Map',
]

const activatedSearchNames = [
  'Braidwood Sextant',
  'Expedition Map',
  'Horizon Spellbomb',
  "Journeyer's Kite",
  'Keys to the House',
  'Ominous Parcel',
  'Renegade Map',
  "Traveler's Amulet",
  "Wanderer's Twig",
  "Wayfarer's Bauble",
  'World Map',
]

function createSeat(): any {
  return {
    id: 1,
    resumeToken: 'seat-1',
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

function card(id: string, name: string, typeLine: string, oracleText = '') {
  return {
    id,
    name,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
}

describe('library-to-battlefield ramp artifact search abilities', () => {
  it('recognizes the Commander-legal activated search profiles in the local catalog', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${escapedNames})
    `)
    const seenProfiles = new Set<string>()
    const profileNames = new Set<string>()
    const searchProfileNames = new Set<string>()
    const castableSearchNames = new Set<string>()
    try {
      for (const row of result[0]?.values ?? []) {
        const [
          name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities,
        ] = row as [string, string, number, string, string, string, string, string, string, string, string, string]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        const profileKey = `${name}\n${oracleText}`
        if (seenProfiles.has(profileKey)) continue
        seenProfiles.add(profileKey)
        profileNames.add(name)
        const definition = getCardActivatedAbilityDefinition({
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
        if (definition?.activatedAbilities?.some((ability: { instructions?: { program?: { op?: string }[] }[] }) =>
          ability.instructions?.some((inst) => inst.program?.some((step) => step.op === 'searchLibrary')))) {
          searchProfileNames.add(name)
        }
        if (getCardSpellDefinition({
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
        })?.permanentType === 'artifact') castableSearchNames.add(name)
      }
    } finally {
      database.close()
    }
    expect([...profileNames].sort()).toEqual([...cohortNames].sort())
    expect([...searchProfileNames].sort()).toEqual(expect.arrayContaining([...activatedSearchNames].sort()))
    expect([...castableSearchNames].sort()).toEqual([...[
      'Braidwood Sextant',
      "Ecologist's Terrarium",
      'Everything Pizza',
      'Expedition Map',
      'Fountainport Bell',
      'Heaped Harvest',
      'Horizon Spellbomb',
      'Hithlain Rope',
      "Journeyer's Kite",
      'Keys to the House',
      'Mycosynth Wellspring',
      'Ominous Parcel',
      'Renegade Map',
      "Thrór's Map",
      "Traveler's Amulet",
      "Wanderer's Twig",
      "Wayfarer's Bauble",
      'World Map',
    ]].sort())
  })

  it('charges the printed costs, searches only basic lands, reveals the choice, and shuffles', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    const bauble = card('bauble', "Wayfarer's Bauble", 'Artifact',
      '{2}, {T}, Sacrifice this artifact: Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.')
    const basic = card('basic', 'Forest', 'Basic Land — Forest')
    const nonbasic = card('nonbasic', 'Forest Valley', 'Land — Forest')
    const fillerA = card('filler-a', 'Filler A', 'Instant')
    const fillerB = card('filler-b', 'Filler B', 'Sorcery')
    seat.battlefieldCards.push(bauble)
    seat.mainDeck = [nonbasic, fillerA, fillerB, basic]
    seat.manaCounters.colorless = 1

    expect(activateLandAbility(seats, state, seat.id, bauble.id, 0).ok).toBe(false)
    expect(seat.battlefieldCards).toContain(bauble)
    seat.manaCounters.colorless = 2

    expect(activateLandAbility(seats, state, seat.id, bauble.id, 0)).toMatchObject({ ok: true })
    expect(seat.battlefieldCards).not.toContain(bauble)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.pendingLandcycling?.candidateCardIds).toEqual([basic.id])

    const result = resolveLandcycling(seat, basic.id, () => 0, false, state, seats)
    expect(result).toMatchObject({
      ok: true,
      found: true,
      cardName: basic.name,
      destination: 'battlefieldTapped',
    })
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({
      id: basic.id,
      rotation: 90,
    }))
    expect(seat.mainDeck).toEqual([fillerA, fillerB, nonbasic])
    expect(seat.pendingLandcycling).toBeNull()
  })

  it('supports a land-card search distinct from a basic-land search', () => {
    const seat = createSeat()
    const seats = [seat]
    const state = createTurnState()
    const map = card('map', 'World Map', 'Artifact',
      '{1}, {T}, Sacrifice this artifact: Search your library for a basic land card, reveal it, put it into your hand, then shuffle.\n{3}, {T}, Sacrifice this artifact: Search your library for a land card, reveal it, put it into your hand, then shuffle.')
    const nonbasic = card('nonbasic', 'Command Tower', 'Land')
    expect(getCardActivatedAbilityDefinition(map)?.activatedAbilities).toMatchObject([
      {
        kind: 'ruleSequence',
        manaCost: { generic: 1 },
        instructions: [expect.objectContaining({
          searchKind: 'basic-land',
          destination: 'hand',
          reveal: true,
        })],
      },
      {
        kind: 'ruleSequence',
        manaCost: { generic: 3 },
        instructions: [expect.objectContaining({
          searchKind: 'card-type',
          searchValue: 'Land',
          destination: 'hand',
          reveal: true,
        })],
      },
    ])
    seat.battlefieldCards.push(map)
    seat.mainDeck = [nonbasic]
    seat.manaCounters.colorless = 3

    expect(activateLandAbility(seats, state, seat.id, map.id, 1)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.pendingLandcycling?.candidateCardIds).toEqual([nonbasic.id])
    expect(resolveLandcycling(seat, nonbasic.id, () => 0, false, state, seats)).toMatchObject({
      ok: true,
      found: true,
      cardName: nonbasic.name,
      revealedCardName: nonbasic.name,
      destination: 'hand',
      events: [
        expect.objectContaining({ type: 'card-revealed', cardId: nonbasic.id }),
        expect.objectContaining({ type: 'library-searched', seatId: seat.id }),
      ],
    })
    expect(seat.handCards).toContainEqual(expect.objectContaining({ id: nonbasic.id }))
  })

  it('rejects near-miss wording and unsupported activated search costs', () => {
    const unsupported = card('unsupported', 'Unsupported Search', 'Artifact',
      '{1}, {T}: Search your library for a basic land card, then put it into your hand.')
    const wrongCost = card('wrong-cost', 'Unsupported Cost', 'Artifact',
      '{X}, {T}, Sacrifice this artifact: Search your library for a basic land card, reveal it, put it into your hand, then shuffle.')
    expect(getCardActivatedAbilityDefinition(unsupported)).toBeNull()
    expect(getCardActivatedAbilityDefinition(wrongCost)).toBeNull()
  })
})
