import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy, manaOf } from './support/compiled'
import { activateLandAbility, resolveTopOfStack } from '../server/rules-engine.mjs'
import { getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'

const cohortNames = [
  'Aetheric Amplifier', 'Agility Bobblehead', 'All-Fates Scroll', 'Altar of Shadows',
  'Ancient Cornucopia', 'Astral Cornucopia', 'Bag End Banquet', 'Black Mana Battery',
  'Blinkmoth Urn', 'Blue Mana Battery', 'Charisma Bobblehead', 'Charmed Pendant',
  'Chromatic Orrery', 'Coalition Relic', 'Coin of Mastery', 'Crowded Crypt',
  "Elementalist's Palette", 'Empowered Autogenerator', 'Endurance Bobblehead',
  'Everflowing Chalice', 'Exploding Barrel', 'Five Hundred Year Diary',
  "Forger's Foundry", "Giant's Boulder", 'Glittering Stockpile', 'Green Mana Battery',
  'Intelligence Bobblehead', 'Kyren Toy', 'Lapis Orb of Dragonkind', 'Lotus Blossom',
]

function createSeat() {
  return {
    id: 1,
    resumeToken: 'seat-one',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [] as Array<Record<string, any>>,
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }
}

function createTurnState() {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Array<Record<string, any>>,
    continuousEffects: [],
    replacementEffects: [],
  }
}

function createArtifact(name: string, oracleText: string) {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: 'Artifact',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: oracleText,
    card_faces: [],
    rotation: 0,
  }
  return { ...card, ...getCardActivatedAbilityDefinition(card) }
}

function createToken(id: string, subtype: string) {
  return {
    id,
    name: subtype,
    ownerSeatId: 1,
    type_line: `Token Artifact — ${subtype}`,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    rotation: 0,
    isToken: true,
  }
}

describe('artifact scaled mana-output templates', () => {
  it('confirms the full Commander-legal local profile set for all 29 names', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT name, oracle_text, card_faces, legalities
      FROM cards WHERE name IN (${escapedNames})
    `)
    const legalProfiles = new Map<string, Set<string>>()
    const legalPrintings = new Map<string, number>()
    try {
      for (const [name, oracleText, cardFaces, legalities] of result[0]?.values ?? []) {
        if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
        const faces = JSON.parse(String(cardFaces || '[]'))
        const profile = String(oracleText || faces.map((face: { oracle_text?: string }) =>
          face.oracle_text ?? '').join(' // '))
        legalProfiles.set(String(name), legalProfiles.get(String(name)) ?? new Set())
        legalProfiles.get(String(name))?.add(profile)
        legalPrintings.set(String(name), (legalPrintings.get(String(name)) ?? 0) + 1)
      }
    } finally {
      database.close()
    }
    expect([...legalProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(legalPrintings.get(name)).toBeGreaterThan(0)
      expect(legalProfiles.get(name)).toHaveProperty('size', 1)
    }
  })

  it('compiles recurring fixed-color, current-counter, and controlled-subtype mana abilities', () => {
    const cases = [
      {
        name: 'Crowded Crypt',
        text: '{T}: Add {B}.\nWhenever a creature you control dies, put a corpse counter on this artifact.',
        amount: 1,
        color: 'black',
      },
      {
        name: 'Everflowing Chalice',
        text: '{T}: Add {C} for each charge counter on this artifact.',
        amount: { kind: 'sourceCounterCount', counterType: 'charge' },
        color: 'colorless',
      },
      {
        name: 'Five Hundred Year Diary',
        text: '{T}: Add {U} for each Clue you control.',
        amount: { kind: 'controlledSubtypeCount', subtype: 'clue' },
        color: 'blue',
      },
      {
        name: 'Bag End Banquet',
        text: '{T}: Add {C} for each Food you control.',
        amount: { kind: 'controlledSubtypeCount', subtype: 'food' },
        color: 'colorless',
      },
    ]

    for (const item of cases) {
      const definition = getCardActivatedAbilityDefinition(createArtifact(item.name, item.text))
      expect(definition?.activatedAbilities).toHaveLength(1)
      expect(definition?.activatedAbilities?.[0]).toMatchObject({
        kind: 'ruleSequence',
        tapCost: true,
        manaAbility: true,
        instructions: [legacy({
          type: 'addMana',
          color: item.color,
          amount: item.amount,
        })],
      })
    }

    const genericCost = getCardActivatedAbilityDefinition(createArtifact(
      'Generic Mana Source',
      '{2}, {T}: Add {C}.',
    ))
    expect(genericCost?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { generic: 2 },
      instructions: [{ mana: { amount: 1, color: 'colorless' } }],
    })
    expect(getCardActivatedAbilityDefinition(createArtifact(
      'Fixed Mixed Output',
      '{T}: Add {G}{U}.',
    ))?.activatedAbilities?.[0]?.instructions).toEqual([
      legacy({ type: 'addMana', seatId: 'controller', color: 'green', amount: 1 }),
      legacy({ type: 'addMana', seatId: 'controller', color: 'blue', amount: 1 }),
    ])
  })

  it('counts controlled Food tokens when a scaled mana ability resolves', () => {
    const seat = createSeat()
    const state = createTurnState()
    const source = createArtifact(
      'Bag End Banquet',
      'When this artifact enters, create three Food tokens.\n{T}: Add {C} for each Food you control.',
    )
    seat.battlefieldCards.push(source, createToken('food-one', 'Food'), createToken('food-two', 'Food'))

    expect(activateLandAbility([seat], state, 1, source.id, 0).ok).toBe(true)
    // A mana ability resolves at once, without the stack (605.3b).
    expect(state.stack).toEqual([])
    expect(seat.battlefieldCards.some((card) => card.id === source.id)).toBe(true)
    expect(seat.manaCounters.colorless).toBe(2)
  })

  it('checks the source charge-counter count on resolution and produces no mana at zero', () => {
    const seat = createSeat()
    const state = createTurnState()
    const source = createArtifact(
      'Everflowing Chalice',
      'This artifact enters with a charge counter on it for each time it was kicked.\n{T}: Add {C} for each charge counter on this artifact.',
    )
    source.chargeCounters = 3
    seat.battlefieldCards.push(source)

    expect(activateLandAbility([seat], state, 1, source.id, 0).ok).toBe(true)
    expect(state.stack).toEqual([])
    expect(seat.manaCounters.colorless).toBe(3)

    const zeroCounterSeat = createSeat()
    const zeroCounterState = createTurnState()
    const emptySource = createArtifact(
      'Everflowing Chalice',
      '{T}: Add {C} for each charge counter on this artifact.',
    )
    zeroCounterSeat.battlefieldCards.push(emptySource)
    expect(activateLandAbility([zeroCounterSeat], zeroCounterState, 1, emptySource.id, 0).ok).toBe(true)
    expect(zeroCounterState.stack).toEqual([])
    expect(zeroCounterSeat.manaCounters.colorless).toBe(0)
  })
})
