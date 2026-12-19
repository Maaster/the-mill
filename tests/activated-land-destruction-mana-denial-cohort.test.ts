import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'

const cohortNames = [
  'Dust Bowl',
  'Encroaching Wastes',
  'Field of Ruin',
  'Gnottvold Slumbermound',
  'Memorial to War',
  'Rishadan Port',
  'Strip Mine',
  'Tectonic Edge',
  'Wasteland',
]

const oracleTexts: Record<string, string> = {
  'Dust Bowl': '{T}: Add {C}.\n{3}, {T}, Sacrifice a land: Destroy target nonbasic land.',
  'Encroaching Wastes': '{T}: Add {C}.\n{4}, {T}, Sacrifice this land: Destroy target nonbasic land.',
  'Field of Ruin': '{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Destroy target nonbasic land an opponent controls. Each player searches their library for a basic land card, puts it onto the battlefield, then shuffles.',
  'Gnottvold Slumbermound': 'Gnottvold Slumbermound enters the battlefield tapped.\n{T}: Add {C}.\n{3}{R}{G}{G}, {T}, Sacrifice this land: Destroy target land. Create a 4/4 green Troll Warrior creature token with trample.',
  'Memorial to War': 'Memorial to War enters the battlefield tapped.\n{T}: Add {C}.\n{4}{R}, {T}, Sacrifice this land: Destroy target land.',
  'Rishadan Port': '{T}: Add {C}.\n{1}, {T}: Tap target land.',
  'Strip Mine': '{T}: Add {C}.\n{T}, Sacrifice this land: Destroy target land.',
  'Tectonic Edge': '{T}: Add {C}.\n{1}, {T}, Sacrifice this land: Destroy target nonbasic land. Activate only if an opponent controls four or more lands.',
  'Wasteland': '{T}: Add {C}.\n{T}, Sacrifice this land: Destroy target nonbasic land.',
}

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [] as Array<Record<string, unknown>>,
    handCards: [] as Array<Record<string, unknown>>,
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [] as Array<Record<string, unknown>>,
    battlefieldCount: 0,
    graveyardCards: [] as Array<Record<string, unknown>>,
    graveyardCount: 0,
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

function createLand(name: string, tokens: Array<Record<string, unknown>> = []): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    type_line: 'Land',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: ['C'],
    oracle_text: oracleTexts[name],
    card_faces: [],
    tokens,
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createPermanent(
  id: string,
  name: string,
  typeLine: string,
  ownerSeatId: number,
): any {
  return {
    id,
    name,
    type_line: typeLine,
    ownerSeatId,
    cmc: 0,
    mana_cost: '',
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

function activate(
  seats,
  state,
  source,
  targetId: string,
  sacrificeLandCardId?: string,
) {
  return activateLandAbility(
    seats,
    state,
    1,
    source.id,
    0,
    targetId,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    sacrificeLandCardId,
  )
}

describe('land destruction and mana denial activated land cohort', () => {
  it('compiles every Commander-legal Oracle profile in the nine-name cohort', async () => {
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

  it('lets Dust Bowl sacrifice a different land to destroy a nonbasic land', () => {
    const seats = createSeats()
    const state = createTurnState()
    const bowl = createLand('Dust Bowl')
    const sacrifice = createPermanent('sacrifice', 'Plains', 'Basic Land — Plains', 1)
    const basicTarget = createPermanent('basic-target', 'Island', 'Basic Land — Island', 2)
    const target = createPermanent('target', 'Gate', 'Land — Gate', 2)
    seats[0].battlefieldCards.push(bowl, sacrifice)
    seats[1].battlefieldCards.push(basicTarget, target)
    seats[0].manaCounters.colorless = 3

    expect(activate(seats, state, bowl, basicTarget.id, sacrifice.id).ok).toBe(false)
    expect(activate(seats, state, bowl, target.id).ok).toBe(false)
    expect(activate(seats, state, bowl, target.id, sacrifice.id).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: sacrifice.id }))
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: bowl.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: target.id }))
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({ id: basicTarget.id }))
  })

  it.each(['Encroaching Wastes', 'Wasteland'])(
    '%s sacrifices itself and only destroys a nonbasic land',
    (name) => {
      const seats = createSeats()
      const state = createTurnState()
      const source = createLand(name)
      const basicTarget = createPermanent('basic-target', 'Forest', 'Basic Land — Forest', 2)
      const target = createPermanent('target', 'Gate', 'Land — Gate', 2)
      seats[0].battlefieldCards.push(source)
      seats[1].battlefieldCards.push(basicTarget, target)
      if (name === 'Encroaching Wastes') seats[0].manaCounters.colorless = 4

      expect(activate(seats, state, source, basicTarget.id).ok).toBe(false)
      expect(activate(seats, state, source, target.id).ok).toBe(true)
      expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: source.id }))
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: target.id }))
      expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({ id: basicTarget.id }))
    },
  )

  it.each(['Strip Mine', 'Memorial to War'])(
    '%s can destroy a basic land',
    (name) => {
      const seats = createSeats()
      const state = createTurnState()
      const source = createLand(name)
      const target = createPermanent('target', 'Island', 'Basic Land — Island', 2)
      seats[0].battlefieldCards.push(source)
      seats[1].battlefieldCards.push(target)
      if (name === 'Memorial to War') {
        seats[0].manaCounters.colorless = 4
        seats[0].manaCounters.red = 1
      }

      expect(activate(seats, state, source, target.id).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: target.id }))
    },
  )

  it('makes Field of Ruin destroy an opponent nonbasic land and require both basic-land searches', () => {
    const seats = createSeats()
    const state = createTurnState()
    const field = createLand('Field of Ruin')
    const ownTarget = createPermanent('own-target', 'Gate', 'Land — Gate', 1)
    const target = createPermanent('target', 'Gate', 'Land — Gate', 2)
    const opponentBasic = createPermanent('opponent-basic', 'Forest', 'Basic Land — Forest', 2)
    const controllerBasic = createPermanent('controller-basic', 'Island', 'Basic Land — Island', 1)
    seats[0].battlefieldCards.push(field, ownTarget)
    seats[1].battlefieldCards.push(target)
    seats[0].mainDeck.push(controllerBasic)
    seats[1].mainDeck.push(opponentBasic)
    seats[0].manaCounters.colorless = 2

    expect(field.landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      targetController: 'opponent',
      instructions: [expect.objectContaining({
        type: 'effectProgram',
        program: [expect.objectContaining({
          do: 'forEach',
          body: expect.arrayContaining([
            expect.objectContaining({ op: 'destroy' }),
            expect.objectContaining({
              op: 'mark',
              mark: 'landSearchOffered',
              data: expect.objectContaining({
                optionalSearch: false,
                followupSearchSeatId: 'controller',
              }),
            }),
          ]),
        })],
      })],
    })
    expect(activate(seats, state, field, ownTarget.id).ok).toBe(false)
    expect(activate(seats, state, field, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].pendingLandcycling).toMatchObject({
      optionalSearch: false,
      candidateCardIds: [opponentBasic.id],
    })
    expect(resolveLandcycling(seats[1], null, Math.random, true, state, seats).ok).toBe(false)
    expect(resolveLandcycling(seats[1], null, Math.random, false, state, seats)).toMatchObject({
      ok: true,
      found: false,
    })
    expect(seats[0].pendingLandcycling).toMatchObject({
      optionalSearch: false,
      candidateCardIds: [controllerBasic.id],
    })
    expect(resolveLandcycling(seats[0], controllerBasic.id, Math.random, false, state, seats)).toMatchObject({
      ok: true,
      found: true,
    })
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: controllerBasic.id,
      rotation: 0,
    }))
  })

  it('destroys a land and creates Gnottvold Slumbermound’s token', () => {
    const seats = createSeats()
    const state = createTurnState()
    const token = {
      name: 'Troll Warrior',
      type_line: 'Token Creature — Troll Warrior',
      power: '4',
      toughness: '4',
      colors: ['G'],
      keywords: ['Trample'],
      oracle_text: 'Trample',
      scryfall_uri: 'manual:Troll Warrior token',
    }
    const source = createLand('Gnottvold Slumbermound', [token])
    const target = createPermanent('target', 'Island', 'Basic Land — Island', 2)
    seats[0].battlefieldCards.push(source)
    seats[1].battlefieldCards.push(target)
    Object.assign(seats[0].manaCounters, { colorless: 3, red: 1, green: 2 })

    expect(activate(seats, state, source, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Troll Warrior',
      type_line: 'Token Creature — Troll Warrior',
      power: '4',
      toughness: '4',
      keywords: ['Trample'],
    }))
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: target.id }))
  })

  it('taps a target land with Rishadan Port and emits one tapped event', () => {
    const seats = createSeats()
    const state = createTurnState()
    const port = createLand('Rishadan Port')
    const target = createPermanent('target', 'Island', 'Basic Land — Island', 2)
    seats[0].battlefieldCards.push(port)
    seats[1].battlefieldCards.push(target)
    seats[0].manaCounters.colorless = 1

    expect(activate(seats, state, port, target.id).ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok).toBe(true)
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({
      id: target.id,
      rotation: 90,
    }))
    expect(resolution.events?.filter((event) => event.type === 'permanent-became-tapped')).toHaveLength(1)
  })

  it('enforces Tectonic Edge’s four-land opponent threshold', () => {
    const seats = createSeats()
    const state = createTurnState()
    const edge = createLand('Tectonic Edge')
    const target = createPermanent('target', 'Gate', 'Land — Gate', 2)
    seats[0].battlefieldCards.push(edge)
    seats[1].battlefieldCards.push(
      target,
      createPermanent('land-2', 'Plains', 'Basic Land — Plains', 2),
      createPermanent('land-3', 'Island', 'Basic Land — Island', 2),
    )
    seats[0].manaCounters.colorless = 1

    expect(activate(seats, state, edge, target.id).ok).toBe(false)
    seats[1].battlefieldCards.push(createPermanent('land-4', 'Forest', 'Basic Land — Forest', 2))
    expect(activate(seats, state, edge, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: target.id }))
  })
})
