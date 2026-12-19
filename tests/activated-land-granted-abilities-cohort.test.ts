import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  deriveCardCharacteristics,
  playBasicLand,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
} from '../server/card-rules.mjs'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { applyReplacementEffects, expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'

const cohortNames = [
  'Diamond City',
  'Dragon-Cursed Halls',
  'Fire Nation Palace',
  'Flamekin Village',
  'Hanweir Battlements',
  'Hidden Hideout',
  'Minas Morgul, Dark Fortress',
  'Plaza of Heroes',
  'Tower of the Magistrate',
  'Yavimaya Hollow',
]

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [] as Array<Record<string, unknown>>,
    handCards: [] as Array<Record<string, unknown>>,
    battlefieldCards: [] as Array<Record<string, any>>,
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

function createTurnState(step = 'precombatMain'): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Array<Record<string, any>>,
    attackers: [] as Array<Record<string, any>>,
    blockers: [] as Array<Record<string, any>>,
    continuousEffects: [] as Array<Record<string, any>>,
    replacementEffects: [] as Array<Record<string, any>>,
    creaturesEnteredThisTurnBySeatId: {} as Record<number, number>,
  }
}

function createLand(name: string, oracleText: string, producedMana: string[] = []): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: ['Minas Morgul, Dark Fortress', 'Yavimaya Hollow'].includes(name)
      ? 'Legendary Land'
      : 'Land',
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
    shieldCounters: 0,
    landRulesDefinition: null as Record<string, any> | null,
  }
  card.landRulesDefinition = getCardLandRulesDefinition(card)
  return card
}

function createPermanent(
  id: string,
  name: string,
  typeLine: string,
  ownerSeatId: number,
  colors: string[] = [],
): any {
  return {
    id,
    name,
    ownerSeatId,
    type_line: typeLine,
    cmc: 0,
    mana_cost: '',
    colors,
    keywords: [] as string[],
    keywordValues: {} as Record<string, number>,
    keywordCosts: {},
    produced_mana: [],
    oracle_text: '',
    card_faces: [],
    rotation: 0,
    plusOneCounters: 0,
    shieldCounters: 0,
    shadowCounters: 0,
  }
}

describe('granted abilities, protection, and creature identity land cohort', () => {
  it('compiles all Commander-legal profiles, leaving only Hanweir Battlements partial', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards
      WHERE name IN (${escapedNames})
    `)
    const supportedNames = new Set<string>()
    const failures: string[] = []
    const hanweirAbilityCounts: number[] = []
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
        if (!definition || !definition.activatedAbilities?.length) failures.push(name)
        if (name === 'Hanweir Battlements') {
          hanweirAbilityCounts.push(definition?.activatedAbilities?.length ?? 0)
        }
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...cohortNames].sort())
    expect(profileCount).toBeGreaterThan(cohortNames.length)
    expect(failures).toEqual([])
    expect(hanweirAbilityCounts.length).toBeGreaterThan(0)
    expect(hanweirAbilityCounts.every((count) => count === 2)).toBe(true)
  })

  it('moves Diamond City shield counters and applies their damage and destruction protection', () => {
    const seats = createSeats()
    const state = createTurnState()
    const city = createLand(
      'Diamond City',
      'This land enters with a shield counter on it.\n{T}: Add {C}.\n{T}: Move a shield counter from Diamond City onto target creature. Activate only if two or more creatures entered the battlefield under your control this turn.',
      ['C'],
    )
    const target = createPermanent('target', 'Target', 'Creature', 2)
    seats[0].handCards.push(city)
    seats[1].battlefieldCards.push(target)
    state.creaturesEnteredThisTurnBySeatId[1] = 2

    expect(city.landRulesDefinition?.entry.shieldCounters).toBe(1)
    expect(playBasicLand(seats, state, 1, city.id).ok).toBe(true)
    const enteredCity = seats[0].battlefieldCards.find((card) => card.id === city.id)
    expect(enteredCity?.shieldCounters).toBe(1)
    expect(activateLandAbility(seats, state, 1, city.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(enteredCity?.shieldCounters ?? 0).toBe(0)
    expect(target.shieldCounters).toBe(1)
    expect(applyReplacementEffects(seats, state, {
      type: 'damage',
      targetCardId: target.id,
      amount: 3,
    }).event.amount).toBe(0)
    expect(target.shieldCounters ?? 0).toBe(0)
    target.shieldCounters = 1
    expect(destroyPermanentForRules(seats, state, target.id)?.destination).toBe('battlefield')
    expect(target.shieldCounters ?? 0).toBe(0)
    expect(seats[1].battlefieldCards).toContain(target)
  })

  it('grants the combat-damage Treasure trigger from Dragon-Cursed Halls until end of turn', () => {
    const seats = createSeats()
    const state = createTurnState()
    const halls = createLand(
      'Dragon-Cursed Halls',
      '{T}: Add {C}.\n{1}, {T}: Until end of turn, target creature gains "Whenever this creature deals combat damage to a player, create a Treasure token."',
      ['C'],
    )
    const creature = createPermanent('creature', 'Creature', 'Creature', 1)
    seats[0].battlefieldCards.push(halls, creature)
    seats[0].manaCounters.colorless = 1

    expect(activateLandAbility(seats, state, 1, halls.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const damageEvent = {
      type: 'damage-dealt',
      sourceCardId: creature.id,
      targetSeatId: 2,
      amount: 2,
      combatDamage: true,
    }
    const definitions = getBattlefieldTriggeredAbilities(seats, [damageEvent], state)
    expect(definitions).toHaveLength(1)
    queueTriggeredAbilities(seats, state, [damageEvent], definitions)
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.name === 'Treasure')).toBe(true)
    expireEndOfTurnEffects(state, seats)
    expect(creature.landGrantedTreasureTriggerTurnNumber).toBeUndefined()
  })

  it('grants Firebending 4 and temporary haste to controlled creatures', () => {
    const seats = createSeats()
    const state = createTurnState()
    const palace = createLand(
      'Fire Nation Palace',
      'This land enters tapped unless you control a basic land.\n{T}: Add {R}.\n{1}{R}, {T}: Target creature you control gains firebending 4 until end of turn.',
      ['R'],
    )
    const village = createLand(
      'Flamekin Village',
      'As this land enters, you may reveal an Elemental card from your hand. If you don\'t, this land enters tapped.\n{T}: Add {R}.\n{R}, {T}: Target creature gains haste until end of turn.',
      ['R'],
    )
    const elemental = createPermanent('elemental', 'Elemental', 'Creature — Elemental', 1)
    seats[0].battlefieldCards.push(palace, village, elemental)
    seats[0].manaCounters.red = 3
    seats[0].manaCounters.colorless = 1

    expect(palace.landRulesDefinition?.entry.kind).toBe('tappedUnless')
    expect(village.landRulesDefinition?.entry.kind).toBe('revealOrTapped')
    expect(activateLandAbility(seats, state, 1, palace.id, 0, elemental.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(elemental, state.continuousEffects, seats, state).keywords)
      .toContain('Firebending')
    expect(activateLandAbility(seats, state, 1, village.id, 0, elemental.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(elemental, state.continuousEffects, seats, state).keywords)
      .toContain('Haste')
    expireEndOfTurnEffects(state, seats)
    expect(elemental.landGrantedFirebendingUntilEndOfTurn).toBeUndefined()
  })

  it('restricts Hidden Hideout mana and lifelink to the supported choices', () => {
    const seats = createSeats()
    const state = createTurnState()
    seats[0].commanderCard = { color_identity: ['R'] }
    const hideout = createLand(
      'Hidden Hideout',
      'This land enters tapped.\n{T}: Add one mana of any color in your commander\'s color identity.\n{2}, {T}: Target creature you control with a counter on it gains lifelink until end of turn.',
      ['W', 'U', 'B', 'R', 'G'],
    )
    const target = createPermanent('target', 'Target', 'Creature', 1)
    seats[0].battlefieldCards.push(hideout, target)
    seats[0].manaCounters.colorless = 2
    expect(getLandManaAbilityOptions(hideout, seats, state).map((option) => option.colors))
      .toEqual([['red']])
    expect(activateLandAbility(seats, state, 1, hideout.id, 0, target.id).ok).toBe(false)
    target.plusOneCounters = 1
    expect(activateLandAbility(seats, state, 1, hideout.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
      .toContain('Lifelink')
  })

  it('adds a shadow counter and derives the Wraith subtype for Minas Morgul', () => {
    const seats = createSeats()
    const state = createTurnState()
    const minas = createLand(
      'Minas Morgul, Dark Fortress',
      'This land enters tapped.\n{T}: Add {B}.\n{3}{B}, {T}: Put a shadow counter on target creature. For as long as that creature has a shadow counter on it, it\'s a Wraith in addition to its other types.',
      ['B'],
    )
    const target = createPermanent('target', 'Target', 'Creature', 2)
    seats[0].battlefieldCards.push(minas)
    seats[1].battlefieldCards.push(target)
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 3

    expect(activateLandAbility(seats, state, 1, minas.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target.shadowCounters).toBe(1)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).typeLine)
      .toContain('Wraith')
  })

  it('restricts Plaza of Heroes mana by legendary colors and protects a legendary creature', () => {
    const seats = createSeats()
    const state = createTurnState()
    const plaza = createLand(
      'Plaza of Heroes',
      '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a legendary spell.\n{T}: Add one mana of any color among legendary permanents you control.\n{3}, {T}, Exile this land: Target legendary creature gains hexproof and indestructible until end of turn.',
      ['C', 'W', 'U', 'B', 'R', 'G'],
    )
    const legendary = createPermanent('legend', 'Legend', 'Legendary Creature', 1, ['R'])
    seats[0].battlefieldCards.push(plaza, legendary)
    seats[0].manaCounters.colorless = 3

    const manaAbilityOptions = getLandManaAbilityOptions(plaza, seats, state)
    expect(manaAbilityOptions
      .filter((option) => option.spellRestriction === 'legendary')
      .map((option) => option.colors[0]))
      .toEqual(['white', 'blue', 'black', 'red', 'green'])
    expect(manaAbilityOptions).toContainEqual({
      colors: ['red'],
      anyColorAmongLegendaryPermanents: true,
    })
    expect(activateLandAbility(seats, state, 1, plaza.id, 0, legendary.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(legendary, state.continuousEffects, seats, state).keywords)
      .toEqual(expect.arrayContaining(['Hexproof', 'Indestructible']))
  })

  it('grants artifact protection and regeneration with the remaining lands', () => {
    const seats = createSeats()
    const state = createTurnState()
    const tower = createLand(
      'Tower of the Magistrate',
      '{T}: Add {C}.\n{1}, {T}: Target creature gains protection from artifacts until end of turn.',
      ['C'],
    )
    const hollow = createLand(
      'Yavimaya Hollow',
      '{T}: Add {C}.\n{G}, {T}: Regenerate target creature.',
      ['C'],
    )
    const target = createPermanent('target', 'Target', 'Creature', 1)
    seats[0].battlefieldCards.push(tower, hollow, target)
    seats[0].manaCounters.colorless = 2
    seats[0].manaCounters.green = 1

    expect(activateLandAbility(seats, state, 1, tower.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
      .toContain('Protection from artifacts')
    expect(activateLandAbility(seats, state, 1, hollow.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target.regenerationShields).toBe(1)
  })
})
