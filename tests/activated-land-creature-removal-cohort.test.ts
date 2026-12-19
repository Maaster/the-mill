import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  deriveCardCharacteristics,
  getLandManaAbilityOptions,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'

const cohortNames = [
  'Arena',
  'Blast Zone',
  'Contested Cliffs',
  'Grasping Dunes',
  'HELIOS One',
  'Ifnir Deadlands',
  'Island of Wak-Wak',
  'Mount Doom',
  'Mouth of Ronom',
  'Skemfar Elderhall',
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
    handCount: 0,
    battlefieldCards: [] as Array<Record<string, unknown>>,
    battlefieldCount: 0,
    graveyardCards: [] as Array<Record<string, unknown>>,
    graveyardCount: 0,
    exileCards: [] as Array<Record<string, unknown>>,
    exileCount: 0,
  }
}

function createSeats(): any {
  return [createSeat(1), createSeat(2)]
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

function createLand(
  name: string,
  oracleText: string,
  producedMana: string[],
  typeLine = 'Land',
  keywords: string[] = [],
  tokens: Array<Record<string, unknown>> = [],
): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords,
    keywordValues: {},
    keywordCosts: {},
    produced_mana: producedMana,
    oracle_text: oracleText,
    card_faces: [],
    tokens,
    rotation: 0,
    ...(name === 'Blast Zone' ? { chargeCounters: 1 } : {}),
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createPermanent(
  id: string,
  name: string,
  typeLine: string,
  ownerSeatId: number,
  options: {
    cmc?: number
    power?: string
    toughness?: string
    keywords?: string[]
  } = {},
): any {
  return {
    id,
    name,
    ownerSeatId,
    type_line: typeLine,
    cmc: options.cmc ?? 0,
    mana_cost: '',
    colors: [],
    keywords: options.keywords ?? [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: '',
    card_faces: [],
    rotation: 0,
    ...(options.power !== undefined ? { power: options.power } : {}),
    ...(options.toughness !== undefined ? { toughness: options.toughness } : {}),
  }
}

describe('creature and permanent removal land cohort', () => {
  it('compiles every Commander-legal Oracle profile in the ten-name cohort', async () => {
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
        if (!getCardLandRulesDefinition(card)?.activatedAbilities?.length) {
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

  it('lets Arena have an opponent select the opposing creature that fights', () => {
    const seats = createSeats()
    const state = createTurnState()
    const arena = createLand(
      'Arena',
      "{3}, {T}: Tap target creature you control and target creature of an opponent's choice they control. Those creatures fight each other. (Each deals damage equal to its power to the other.)",
      [],
      'Land',
      ['Fight'],
    )
    const ownCreature = createPermanent('own-creature', 'Own Creature', 'Creature', 1, {
      power: '3',
      toughness: '3',
    })
    const opposingCreature = createPermanent('opposing-creature', 'Opposing Creature', 'Creature', 2, {
      power: '2',
      toughness: '2',
    })
    const otherOpposingCreature = createPermanent('other-opposing', 'Other Opposing Creature', 'Creature', 2)
    seats[0].battlefieldCards.push(arena, ownCreature)
    seats[1].battlefieldCards.push(opposingCreature, otherOpposingCreature)
    seats[0].manaCounters.colorless = 3

    expect(activateLandAbility(seats, state, 1, arena.id, 0, ownCreature.id, undefined, 2))
      .toMatchObject({ ok: true, waitingForChoice: true })
    // The opponent chooses the target as the ability is activated.
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 2,
      decision: { type: 'chooseOption', options: [expect.objectContaining({ value: opposingCreature.id }),
        expect.objectContaining({ value: otherOpposingCreature.id })] },
    })
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: opposingCreature.id }).ok).toBe(true)
    expect(state.prioritySeatId).toBe(1)
    expect(state.stack[0].targets).toContainEqual(expect.objectContaining({ cardId: opposingCreature.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(ownCreature).toMatchObject({ rotation: 90, damageMarked: 2 })
    expect(seats[1].battlefieldCards).not.toContain(opposingCreature)
  })

  it('still taps Arena’s creature but does not fight when the opponent’s creature became an illegal target', () => {
    const seats = createSeats()
    const state = createTurnState()
    const arena = createLand(
      'Arena',
      "{3}, {T}: Tap target creature you control and target creature of an opponent's choice they control. Those creatures fight each other. (Each deals damage equal to its power to the other.)",
      [],
      'Land',
      ['Fight'],
    )
    const ownCreature = createPermanent('own-creature', 'Own Creature', 'Creature', 1, { power: '3', toughness: '3' })
    const opposingCreature = createPermanent('opposing-creature', 'Opposing Creature', 'Creature', 2, {
      power: '2', toughness: '2' })
    seats[0].battlefieldCards.push(arena, ownCreature)
    seats[1].battlefieldCards.push(opposingCreature)
    seats[0].manaCounters.colorless = 3

    expect(activateLandAbility(seats, state, 1, arena.id, 0, ownCreature.id, undefined, 2).ok).toBe(true)
    if (state.pendingKeywordChoice) {
      expect(resolvePendingKeywordChoice(seats, state, 2, { value: opposingCreature.id }).ok).toBe(true)
    }
    opposingCreature.keywords = ['Hexproof']
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(ownCreature).toMatchObject({ rotation: 90 })
    expect(ownCreature.damageMarked ?? 0).toBe(0)
    expect(seats[1].battlefieldCards).toContain(opposingCreature)
  })

  it('requires Contested Cliffs targets to be a controlled Beast and an opponent creature', () => {
    const seats = createSeats()
    const state = createTurnState()
    const cliffs = createLand(
      'Contested Cliffs',
      '{T}: Add {C}.\n{R}{G}, {T}: Target Beast creature you control fights target creature an opponent controls. (Each deals damage equal to its power to the other.)',
      ['C'],
      'Land',
      ['Fight'],
    )
    const beast = createPermanent('beast', 'Beast', 'Creature — Beast', 1, {
      power: '4',
      toughness: '4',
    })
    const wrongSubtype = createPermanent('wrong-subtype', 'Other Creature', 'Creature', 1)
    const opponent = createPermanent('opponent-creature', 'Opponent Creature', 'Creature', 2, {
      power: '3',
      toughness: '3',
    })
    seats[0].battlefieldCards.push(cliffs, beast, wrongSubtype)
    seats[1].battlefieldCards.push(opponent)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.green = 1

    expect(activateLandAbility(seats, state, 1, cliffs.id, 0, wrongSubtype.id, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, opponent.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, cliffs.id, 0, beast.id, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, opponent.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(beast.damageMarked).toBe(3)
    expect(seats[1].battlefieldCards).not.toContain(opponent)
  })

  it('adds Blast Zone charge counters and destroys only matching-mana-value nonland permanents', () => {
    const seats = createSeats()
    const state = createTurnState()
    const blastZone = createLand(
      'Blast Zone',
      'This land enters with a charge counter on it.\n{T}: Add {C}.\n{X}{X}, {T}: Put X charge counters on this land.\n{3}, {T}, Sacrifice this land: Destroy each nonland permanent with mana value equal to the number of charge counters on this land.',
      ['C'],
    )
    const matching = createPermanent('matching', 'Matching Artifact', 'Artifact', 2, { cmc: 3 })
    const otherValue = createPermanent('other-value', 'Other Value', 'Creature', 2, { cmc: 4 })
    const land = createPermanent('land', 'Land', 'Land', 2, { cmc: 3 })
    seats[0].battlefieldCards.push(blastZone)
    seats[1].battlefieldCards.push(matching, otherValue, land)
    seats[0].manaCounters.colorless = 7

    expect(activateLandAbility(seats, state, 1, blastZone.id, 0, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(blastZone.chargeCounters).toBe(3)
    blastZone.rotation = 0
    expect(activateLandAbility(seats, state, 1, blastZone.id, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: matching.id }))
    expect(seats[1].battlefieldCards).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: otherValue.id }),
      expect.objectContaining({ id: land.id }),
    ]))
  })

  it('pays HELIOS One energy to destroy a nonland permanent with the selected mana value', () => {
    const seats = createSeats()
    const state = createTurnState()
    const helios = createLand(
      'HELIOS One',
      '{T}: Add {C}.\n{1}, {T}: You get {E}.\n{3}, {T}, Sacrifice this land, Pay X {E}: Destroy target nonland permanent with mana value X. Activate only as a sorcery.',
      ['C'],
    )
    const target = createPermanent('target', 'Target Artifact', 'Artifact', 2, { cmc: 2 })
    seats[0].battlefieldCards.push(helios)
    seats[1].battlefieldCards.push(target)
    seats[0].manaCounters.colorless = 3
    seats[0].energyCounters = 2

    expect(activateLandAbility(seats, state, 1, helios.id, 1, target.id, 2).ok).toBe(true)
    expect(seats[0].energyCounters).toBe(0)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: helios.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: target.id }))
  })

  it('puts two -1/-1 counters on an opponent creature with Ifnir Deadlands', () => {
    const seats = createSeats()
    const state = createTurnState()
    const ifnir = createLand(
      'Ifnir Deadlands',
      '{T}: Add {C}.\n{T}, Pay 1 life: Add {B}.\n{2}{B}{B}, {T}, Sacrifice a Desert: Put two -1/-1 counters on target creature an opponent controls. Activate only as a sorcery.',
      ['C', 'B'],
      'Land — Desert',
    )
    const otherDesert = createPermanent('desert', 'Other Desert', 'Land — Desert', 1)
    const ownCreature = createPermanent('own-creature', 'Own Creature', 'Creature', 1)
    const opposingCreature = createPermanent('opposing-creature', 'Opposing Creature', 'Creature', 2)
    seats[0].battlefieldCards.push(ifnir, otherDesert, ownCreature)
    seats[1].battlefieldCards.push(opposingCreature)
    seats[0].manaCounters.black = 2
    seats[0].manaCounters.colorless = 2

    expect(ifnir.landRulesDefinition?.manaProductionLifeCosts).toContain(1)
    expect(activateLandAbility(seats, state, 1, ifnir.id, 0, ownCreature.id, undefined,
      undefined, undefined, undefined, undefined, otherDesert.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, ifnir.id, 0, opposingCreature.id, undefined,
      undefined, undefined, undefined, undefined, otherDesert.id).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: otherDesert.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(opposingCreature).toMatchObject({ minusOneCounters: 2 })
    ifnir.rotation = 0
    const lifeCostManaOption = getLandManaAbilityOptions(ifnir, seats, state)
      .findIndex((option) => option.colors[0] === 'black' && option.lifeCost === 1)
    expect(lifeCostManaOption).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(seats, state, 1, ifnir.id, undefined, lifeCostManaOption))
      .toMatchObject({ ok: true, manaColor: 'black', lifePaid: 1 })
    expect(seats[0].lifeTotal).toBe(39)
  })

  it('sets flying creatures to base power zero with Island of Wak-Wak', () => {
    const seats = createSeats()
    const state = createTurnState()
    const island = createLand(
      'Island of Wak-Wak',
      '{T}: Target creature with flying has base power 0 until end of turn.',
      [],
    )
    const flyer = createPermanent('flyer', 'Flyer', 'Creature', 2, {
      power: '5',
      toughness: '5',
      keywords: ['Flying'],
    })
    const groundCreature = createPermanent('ground', 'Ground Creature', 'Creature', 2, {
      power: '2',
      toughness: '2',
    })
    seats[0].battlefieldCards.push(island)
    seats[1].battlefieldCards.push(flyer, groundCreature)

    expect(activateLandAbility(seats, state, 1, island.id, 0, groundCreature.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, island.id, 0, flyer.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(flyer, state.continuousEffects, seats, state).power).toBe(0)
  })

  it('sacrifices Mount Doom and a legendary artifact to spare up to two creatures', () => {
    const seats = createSeats()
    const state = createTurnState()
    const mountDoom = createLand(
      'Mount Doom',
      '{T}, Pay 1 life: Add {B} or {R}.\n{1}{B}{R}, {T}: Mount Doom deals 1 damage to each opponent.\n{5}{B}{R}, {T}, Sacrifice Mount Doom and a legendary artifact: Choose up to two creatures, then destroy the rest. Activate only as a sorcery.',
      ['B', 'R'],
      'Legendary Land',
    )
    const artifact = createPermanent('legendary-artifact', 'Legendary Artifact', 'Legendary Artifact', 1)
    const kept = createPermanent('kept-creature', 'Kept Creature', 'Creature', 1)
    const destroyed = createPermanent('destroyed-creature', 'Destroyed Creature', 'Creature', 2)
    seats[0].battlefieldCards.push(mountDoom, artifact, kept)
    seats[1].battlefieldCards.push(destroyed)
    seats[0].manaCounters.colorless = 5
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.red = 1

    expect(activateLandAbility(seats, state, 1, mountDoom.id, 1, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, [artifact.id]).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseObjects', min: 0, max: 2 } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { values: [kept.id] }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].graveyardCards).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: mountDoom.id }),
      expect.objectContaining({ id: artifact.id }),
    ]))
    expect(seats[0].battlefieldCards).toContain(kept)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: destroyed.id }))
  })

  it('pays snow mana and sacrifices Mouth of Ronom to deal four damage', () => {
    const seats = createSeats()
    const state = createTurnState()
    const mouth = createLand(
      'Mouth of Ronom',
      '{T}: Add {C}.\n{4}{S}, {T}, Sacrifice this land: It deals 4 damage to target creature. ({S} can be paid with one mana from a snow source.)',
      ['C'],
      'Snow Land',
    )
    const snowForest = createPermanent(
      'snow-forest',
      'Snow-Covered Forest',
      'Basic Snow Land — Forest',
      1,
    )
    const target = createPermanent('target', 'Target Creature', 'Creature', 2, {
      power: '2',
      toughness: '4',
    })
    seats[0].battlefieldCards.push(mouth, snowForest)
    seats[1].battlefieldCards.push(target)
    seats[0].manaCounters.colorless = 4

    expect(tapBasicLandForMana(seats, state, 1, snowForest.id)).toMatchObject({ ok: true })
    expect(seats[0].snowManaCounters.green).toBe(1)
    expect(activateLandAbility(seats, state, 1, mouth.id, 0, target.id).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: mouth.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: target.id }))
  })

  it('lets Skemfar Elderhall create its tokens when its optional target is declined', () => {
    const seats = createSeats()
    const state = createTurnState()
    const elfWarrior = {
      name: 'Elf Warrior',
      type_line: 'Token Creature — Elf Warrior',
      power: '1',
      toughness: '1',
      colors: ['G'],
      keywords: [],
      oracle_text: '',
      scryfall_uri: 'manual:Elf Warrior token',
    }
    const elderhall = createLand(
      'Skemfar Elderhall',
      "This land enters tapped.\n{T}: Add {G}.\n{2}{B}{B}{G}, {T}, Sacrifice this land: Up to one target creature you don't control gets -2/-2 until end of turn. Create two 1/1 green Elf Warrior creature tokens. Activate only as a sorcery.",
      ['G'],
      'Land',
      [],
      [elfWarrior],
    )
    expect(elderhall.landRulesDefinition?.entry).toMatchObject({ kind: 'tapped' })
    const opposingCreature = createPermanent('opposing-creature', 'Opposing Creature', 'Creature', 2, {
      power: '3',
      toughness: '3',
    })
    seats[0].battlefieldCards.push(elderhall)
    seats[1].battlefieldCards.push(opposingCreature)
    seats[0].manaCounters.colorless = 2
    seats[0].manaCounters.black = 2
    seats[0].manaCounters.green = 1

    expect(activateLandAbility(seats, state, 1, elderhall.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Elf Warrior')).toHaveLength(2)
    expect(seats[1].battlefieldCards).toContain(opposingCreature)
  })
})
