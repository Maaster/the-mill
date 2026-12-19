import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
} from '../server/card-rules.mjs'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'

const cohortNames = [
  'City of Shadows',
  'Endless Sands',
  'Mystifying Maze',
  'Northampton Farm',
  'Ominous Cemetery',
  'Safe Haven',
  'Underdark Rift',
]

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [],
    deckCount: 0,
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 },
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
  }))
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
  id: string,
  name: string,
  oracleText: string,
  producedMana: string[] = ['C'],
): any {
  const card = {
    id,
    name,
    ownerSeatId: 1,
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

function createPermanent(id: string, name: string, typeLine: string, ownerSeatId: number): any {
  return {
    id,
    name,
    ownerSeatId,
    type_line: typeLine,
    cmc: 1,
    mana_cost: '{1}',
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: '',
    card_faces: [],
    rotation: 0,
  }
}

describe('exile, rescue, and zone movement land cohort', () => {
  it('compiles every Commander-legal Oracle profile in the seven-name cohort', async () => {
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
    const failures: string[] = []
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
        const definition = getCardLandRulesDefinition(card)
        if (!definition?.activatedAbilities?.some((ability) => ability.kind === 'ruleSequence')) {
          failures.push(`${name}: ${oracleText}`)
        }
        if (name === 'Safe Haven' && definition?.triggeredAbility?.eventType !== 'upkeep-begins') {
          failures.push(`${name}: upkeep trigger not compiled`)
        }
      }
    } finally {
      database.close()
    }
    expect([...supportedNames].sort()).toEqual([...cohortNames].sort())
    expect(failures).toEqual([])
  })

  it('exiles a creature as City of Shadows activation cost and adds a storage counter', () => {
    const seats = createSeats()
    const state = createTurnState()
    const city = createLand(
      'city',
      'City of Shadows',
      '{T}: Add {C} for each storage counter on this land.\n{T}, Exile a creature you control: Put a storage counter on this land.',
    )
    const creature = createPermanent('creature', 'City Creature', 'Creature — Human', 1)
    seats[0].battlefieldCards.push(city, creature)

    expect(activateLandAbility(
      seats,
      state,
      1,
      city.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [creature.id],
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(city.storageCounters).toBe(1)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: creature.id }))
    expect(getLandManaAbilityOptions(city, seats, state)[0]).toMatchObject({
      scaling: { kind: 'currentCounters' },
    })
  })

  it('returns an Endless Sands creature to its owner when the land is sacrificed', () => {
    const seats = createSeats()
    const state = createTurnState()
    const land = createLand(
      'endless-sands',
      'Endless Sands',
      "{T}: Add {C}.\n{2}, {T}: Exile target creature you control.\n{4}, {T}, Sacrifice this land: Return each creature card exiled with this land to the battlefield under its owner's control.",
    )
    const creature = createPermanent('creature', 'Desert Creature', 'Creature — Human', 1)
    seats[0].battlefieldCards.push(land, creature)

    expect(activateLandAbility(seats, state, 1, land.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].exileCards[0]).toMatchObject({
      id: creature.id,
      exiledWithCardId: land.id,
    })

    land.rotation = 0
    seats[0].manaCounters.colorless = 20
    expect(activateLandAbility(seats, state, 1, land.id, 1).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.id === land.id)).toBe(false)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].exileCards).toEqual([])
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: creature.id }))
  })

  it('returns a Mystifying Maze creature tapped under its owner at the next end step', () => {
    const seats = createSeats()
    const state = createTurnState()
    const land = createLand(
      'maze',
      'Mystifying Maze',
      "{T}: Add {C}.\n{4}, {T}: Exile target attacking creature an opponent controls. At the beginning of the next end step, return it to the battlefield tapped under its owner's control.",
    )
    const attacker = createPermanent('attacker', 'Attacker', 'Creature — Human', 2)
    seats[0].battlefieldCards.push(land)
    seats[1].battlefieldCards.push(attacker)
    state.attackers = [{ cardId: attacker.id, defenderSeatId: 1 }]

    expect(activateLandAbility(seats, state, 1, land.id, 0, attacker.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].exileCards[0]).toMatchObject({
      id: attacker.id,
      mystifyingMazeReturnTurnNumber: 1,
    })
    state.step = 'postcombatMain'
    const endStep = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(endStep).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].exileCards).toEqual([])
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({
      id: attacker.id,
      rotation: 90,
    }))
  })

  it('lets Northampton Farm return one linked creature and returns the others to their owners’ hands', () => {
    const seats = createSeats()
    const state = createTurnState()
    const land = createLand(
      'northampton',
      'Northampton Farm',
      "{T}: Add {C}.\n{1}, {T}: Exile target creature you own.\n{2}, {T}, Sacrifice this land: Return a creature card exiled with this land to the battlefield under your control. Return each other card exiled with this land to its owner's hand.",
    )
    const chosen = createPermanent('chosen', 'Chosen Creature', 'Creature — Human', 1)
    const other = createPermanent('other', 'Other Creature', 'Creature — Elf', 2)
    const artifact = createPermanent('artifact', 'Linked Artifact', 'Artifact', 2)
    for (const card of [chosen, other, artifact]) {
      card.exiledWithCardId = land.id
      seats[card.ownerSeatId - 1].exileCards.push(card)
    }
    seats[0].battlefieldCards.push(land)

    expect(activateLandAbility(seats, state, 1, land.id, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: chosen.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: chosen.id }))
    expect(seats[1].handCards).toContainEqual(expect.objectContaining({ id: other.id }))
    expect(seats[1].handCards).toContainEqual(expect.objectContaining({ id: artifact.id }))
    expect(seats[1].handCount).toBe(2)
    expect(seats[0].exileCount).toBe(0)
    expect(seats[1].exileCount).toBe(0)
  })

  it('exiles Safe Haven to return all linked cards under their owners’ control', () => {
    const seats = createSeats()
    const state = createTurnState()
    const land = createLand(
      'safe-haven',
      'Safe Haven',
      "{2}, {T}: Exile target creature you control.\nAt the beginning of your upkeep, you may sacrifice this land. If you do, return each card exiled with this land to the battlefield under its owner's control.",
      [],
    )
    const creature = createPermanent('creature', 'Saved Creature', 'Creature — Human', 2)
    creature.exiledWithCardId = land.id
    seats[0].battlefieldCards.push(land)
    seats[1].exileCards.push(creature)
    const upkeep = { type: 'upkeep-begins', cardId: land.id, seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [upkeep], state)
    expect(queueTriggeredAbilities(seats, state, [upkeep], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: land.id }))
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({ id: creature.id }))
  })

  it('exiles Ominous Cemetery as a cost and shuffles the targeted creature into its owner’s library', () => {
    const seats = createSeats()
    const state = createTurnState()
    const land = createLand(
      'cemetery',
      'Ominous Cemetery',
      "{T}: Add {C}.\n{5}, {T}, Exile this land: Target creature's owner shuffles it into their library.",
    )
    const creature = createPermanent('creature', 'Target Creature', 'Creature — Human', 2)
    seats[0].battlefieldCards.push(land)
    seats[1].battlefieldCards.push(creature)
    seats[1].mainDeck.push(
      ...Array.from({ length: 6 }, (_, index) => createPermanent(`library-${index}`, `Library ${index}`, 'Sorcery', 2)),
    )

    expect(activateLandAbility(seats, state, 1, land.id, 0, creature.id).ok).toBe(true)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: land.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].mainDeck).toContainEqual(expect.objectContaining({ id: creature.id }))
    expect(seats[1].battlefieldCards).toEqual([])
    expect(seats[1].deckCount).toBe(7)
  })

  it('places an Underdark Rift target among the top ten cards of its owner’s library', () => {
    const seats = createSeats()
    const state = createTurnState()
    const land = createLand(
      'rift',
      'Underdark Rift',
      "{T}: Add {C}.\n{5}, {T}, Exile this land: Roll a d10. Put target artifact, creature, or planeswalker into its owner's library just beneath the top X cards of that library, where X is the result.",
    )
    const target = createPermanent('target', 'Target Creature', 'Creature — Human', 2)
    seats[0].battlefieldCards.push(land)
    seats[1].battlefieldCards.push(target)
    seats[1].mainDeck.push(
      ...Array.from({ length: 20 }, (_, index) => createPermanent(`library-${index}`, `Library ${index}`, 'Sorcery', 2)),
    )
    state.step = 'precombatMain'

    expect(activateLandAbility(seats, state, 1, land.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const targetIndex = seats[1].mainDeck.findIndex((card) => card.id === target.id)
    expect(targetIndex).toBeGreaterThanOrEqual(10)
    expect(targetIndex).toBeLessThan(20)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: land.id }))
  })
})
