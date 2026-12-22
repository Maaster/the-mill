import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { answerProliferate } from './support/table-helpers'
import {
  activateLandAbility,
  playBasicLand,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
} from '../server/card-rules.mjs'

const cohortNames = [
  'Dark Depths',
  'Hellion Crucible',
  "Karn's Bastion",
  'Magosi, the Waterveil',
  'Nesting Grounds',
  'The Monumental Facade',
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

function createLand(name: string): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: 'Land',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: '',
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createPermanent(
  id: string,
  typeLine: string,
  counters: Record<string, number> = {},
): any {
  return {
    id,
    name: id,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: '',
    card_faces: [],
    rotation: 0,
    ...counters,
  }
}

function queueActivationTriggers(seats: ReturnType<typeof createSeats>, state: ReturnType<typeof createTurnState>, events: Array<Record<string, unknown>> = []) {
  queueTriggeredAbilities(
    seats,
    state,
    events,
    getBattlefieldTriggeredAbilities(seats, events, state),
  )
}

describe('counter movement, proliferate, and counter-gated land cohort', () => {
  it('compiles every Commander-legal Oracle profile in the six-name cohort', async () => {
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
        const definition = getCardLandRulesDefinition(card)
        if (!definition
          || (!definition.activatedAbilities?.length && !definition.triggeredAbility)) {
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

  it('puts entry counters and tapped status on the appropriate lands', () => {
    const seats = createSeats()
    const state = createTurnState()
    const depths = createLand('Dark Depths')
    const magosi = createLand('Magosi, the Waterveil')
    const facade = createLand('The Monumental Facade')
    seats[0].handCards.push(depths, magosi, facade)

    expect(playBasicLand(seats, state, 1, depths.id)).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards.find((card) => card.id === depths.id)?.iceCounters).toBe(10)
    state.turnNumber = 2
    state.landPlayUsedThisTurn = false
    state.landPlaysThisTurn = 0
    state.landsPlayedThisTurnBySeatId = {}
    expect(playBasicLand(seats, state, 1, magosi.id)).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards.find((card) => card.id === magosi.id)?.rotation).toBe(90)
    state.turnNumber = 3
    state.landPlayUsedThisTurn = false
    state.landPlaysThisTurn = 0
    state.landsPlayedThisTurnBySeatId = {}
    expect(playBasicLand(seats, state, 1, facade.id)).toMatchObject({ ok: true })
    expect(seats[0].battlefieldCards.find((card) => card.id === facade.id)?.oilCounters).toBe(2)
  })

  it('removes Dark Depths ice counters as a cost and resolves its Marit Lage trigger', () => {
    const seats = createSeats()
    const state = createTurnState()
    const depths = createLand('Dark Depths')
    depths.iceCounters = 1
    seats[0].battlefieldCards.push(depths)

    expect(activateLandAbility(seats, state, 1, depths.id, 0).ok).toBe(false)
    expect(depths.iceCounters).toBe(1)
    seats[0].manaCounters.colorless = 3
    const activation = activateLandAbility(seats, state, 1, depths.id, 0)
    expect(activation.ok).toBe(true)
    expect(depths.iceCounters).toBeUndefined()
    queueActivationTriggers(seats, state, [{
      type: 'counter-removed',
      cardId: depths.id,
      seatId: 1,
      counterType: 'ice',
      amount: 1,
      remaining: 0,
    }])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(depths)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Marit Lage',
      isToken: true,
      power: 20,
      toughness: 20,
      keywords: ['Flying', 'Indestructible'],
    }))
  })

  it('adds and pays Hellion Crucible pressure counters before creating a hasty Hellion', () => {
    const seats = createSeats()
    const state = createTurnState()
    const crucible = createLand('Hellion Crucible')
    seats[0].battlefieldCards.push(crucible)
    seats[0].manaCounters.red = 2
    seats[0].manaCounters.colorless = 2

    expect(activateLandAbility(seats, state, 1, crucible.id, 1).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, crucible.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(crucible.pressureCounters).toBe(1)
    crucible.rotation = 0
    expect(activateLandAbility(seats, state, 1, crucible.id, 1).ok).toBe(false)
    expect(crucible.pressureCounters).toBe(1)

    seats[0].manaCounters.red = 2
    seats[0].manaCounters.colorless = 2
    expect(activateLandAbility(seats, state, 1, crucible.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(crucible.pressureCounters).toBe(2)
    crucible.rotation = 0
    seats[0].manaCounters.red = 2
    seats[0].manaCounters.colorless = 2
    expect(activateLandAbility(seats, state, 1, crucible.id, 1).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(crucible)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Hellion',
      isToken: true,
      power: 4,
      toughness: 4,
      keywords: expect.arrayContaining(['Haste']),
    }))
  })

  it('proliferates each selected permanent counter and player counter with Karn’s Bastion', () => {
    const seats = createSeats()
    const state = createTurnState()
    const bastion = createLand("Karn's Bastion")
    const oilArtifact = createPermanent('oil-artifact', 'Artifact', { oilCounters: 2 })
    const timePermanent = createPermanent('time-permanent', 'Enchantment', { timeCounters: 1 })
    seats[0].battlefieldCards.push(bastion, oilArtifact, timePermanent)
    seats[1].poisonCounters = 2
    seats[2].energyCounters = 3
    seats[0].manaCounters.colorless = 4

    expect(activateLandAbility(seats, state, 1, bastion.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(answerProliferate(seats, state, 1, [oilArtifact.id, timePermanent.id], [2, 3])).toBe(true)
    expect(oilArtifact.oilCounters).toBe(3)
    expect(timePermanent.timeCounters).toBe(2)
    expect(seats[1].poisonCounters).toBe(3)
    expect(seats[2].energyCounters).toBe(4)
  })

  it('moves a chosen counter with Nesting Grounds and rejects illegal targets', () => {
    const seats = createSeats()
    const state = createTurnState()
    const grounds = createLand('Nesting Grounds')
    const source = createPermanent('counter-source', 'Creature', { shieldCounters: 1, plusOneCounters: 1 })
    const destination = createPermanent('counter-destination', 'Artifact')
    seats[0].battlefieldCards.push(grounds, source, destination)
    seats[0].manaCounters.colorless = 1

    expect(activateLandAbility(seats, state, 1, grounds.id, 0, source.id, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, source.id).ok)
      .toBe(false)
    expect(activateLandAbility(seats, state, 1, grounds.id, 0, source.id, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, destination.id).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: { value: string }) => option.value))
      .toEqual(['shield', '+1/+1'])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'shield' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(source.plusOneCounters).toBe(1)
    expect(destination.shieldCounters).toBe(1)
    expect(source.shieldCounters ?? 0).toBe(0)
  })

  it('moves Monumental Facade oil counters only to a controlled artifact or creature', () => {
    const seats = createSeats()
    const state = createTurnState()
    const facade = createLand('The Monumental Facade')
    facade.oilCounters = 2
    const artifact = createPermanent('artifact', 'Artifact')
    const creature = createPermanent('creature', 'Creature')
    const enchantment = createPermanent('enchantment', 'Enchantment')
    seats[0].battlefieldCards.push(facade, artifact, creature, enchantment)
    seats[0].manaCounters.colorless = 1

    expect(activateLandAbility(seats, state, 1, facade.id, 0, enchantment.id).ok).toBe(false)
    expect(facade.oilCounters).toBe(2)
    expect(activateLandAbility(seats, state, 1, facade.id, 0, artifact.id).ok).toBe(true)
    expect(facade.oilCounters).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(artifact.oilCounters).toBe(1)
    facade.rotation = 0
    expect(activateLandAbility(seats, state, 1, facade.id, 0, creature.id).ok).toBe(true)
    expect(facade.oilCounters).toBeUndefined()
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.oilCounters).toBe(1)
  })

  it('schedules Magosi turns and consumes skipped queued turns in order', () => {
    const seats = createSeats()
    const state = createTurnState()
    const magosi = createLand('Magosi, the Waterveil')
    seats[0].battlefieldCards.push(magosi)
    seats[0].manaCounters.blue = 1

    expect(activateLandAbility(seats, state, 1, magosi.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(magosi.eonCounters).toBe(1)
    expect(state.skippedTurnSeatIds).toEqual([1])

    // The most recently queued extra turn is taken first (500.7): seat 2's is queued last.
    state.extraTurnSeatIds = [3, 2]
    state.activeSeatId = 1
    const nextState = advanceTurnWithCombat(seats, state)
    expect(nextState.activeSeatId).toBe(2)
    expect(nextState.extraTurnSeatIds).toEqual([3])
    expect(nextState.skippedTurnSeatIds).toEqual([1])
    const afterSkippedExtra = advanceTurnWithCombat(seats, nextState)
    expect(afterSkippedExtra.activeSeatId).toBe(3)
    expect(afterSkippedExtra.extraTurnSeatIds).toEqual([])
    const afterMagosiSkip = advanceTurnWithCombat(seats, afterSkippedExtra)
    expect(afterMagosiSkip.activeSeatId).toBe(2)
    expect(afterMagosiSkip.skippedTurnSeatIds).toEqual([])

    const extraTurnSeats = createSeats()
    const extraTurnState = createTurnState()
    const returnedMagosi = createLand('Magosi, the Waterveil')
    returnedMagosi.eonCounters = 1
    extraTurnSeats[0].battlefieldCards.push(returnedMagosi)
    expect(activateLandAbility(extraTurnSeats, extraTurnState, 1, returnedMagosi.id, 1).ok)
      .toBe(true)
    expect(extraTurnSeats[0].handCards).toContain(returnedMagosi)
    expect(returnedMagosi.eonCounters).toBeUndefined()
    expect(resolveTopOfStack(extraTurnSeats, extraTurnState).ok).toBe(true)
    expect(extraTurnState.extraTurnSeatIds).toEqual([1])
  })
})
