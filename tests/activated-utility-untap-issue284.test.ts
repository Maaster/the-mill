import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import {
  activateLandAbility,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'

const cardNames = [
  'Candelabra of Tawnos',
  'Leyline Dowser',
  'Manifold Key',
  'Unbender Tine',
]

type CatalogCard = {
  name: string
  type_line: string
  cmc: number
  mana_cost: string
  colors: string[]
  keywords: string[]
  keywordValues: Record<string, unknown>
  keywordCosts: Record<string, unknown>
  oracle_text: string
  produced_mana: string[]
  card_faces: unknown[]
}

const catalogCards = new Map<string, CatalogCard>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cardNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  try {
    const rows = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces
      FROM cards
      WHERE name IN (${escapedNames})
    `)[0]?.values ?? []
    for (const row of rows) {
      const [
        name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces,
      ] = row as [string, string, number, string, string, string, string, string, string, string, string]
      if (catalogCards.has(name)) continue
      catalogCards.set(name, {
        name,
        type_line: typeLine,
        cmc,
        mana_cost: manaCost,
        colors: JSON.parse(colors || '[]') as string[],
        keywords: JSON.parse(keywords || '[]') as string[],
        keywordValues: JSON.parse(keywordValues || '{}') as Record<string, unknown>,
        keywordCosts: JSON.parse(keywordCosts || '{}') as Record<string, unknown>,
        oracle_text: oracleText,
        produced_mana: JSON.parse(producedMana || '[]') as string[],
        card_faces: JSON.parse(cardFaces || '[]') as unknown[],
      })
    }
  } finally {
    database.close()
  }
})

function createSeat(id = 1) {
  return {
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    mainDeck: [] as ReturnType<typeof createCard>[],
    deckCount: 0,
    handCards: [] as ReturnType<typeof createCard>[],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [] as ReturnType<typeof createCard>[],
    battlefieldCount: 0,
    graveyardCards: [] as ReturnType<typeof createCard>[],
    graveyardCount: 0,
    exileCards: [] as ReturnType<typeof createCard>[],
    exileCount: 0,
  }
}

function createTurnState() {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [] as number[],
    stack: [] as Record<string, unknown>[],
    continuousEffects: [] as Record<string, unknown>[],
    replacementEffects: [] as Record<string, unknown>[],
  }
}

function createCard(
  id: string,
  name: string,
  type_line: string,
  cmc = 0,
  options: Record<string, unknown> = {},
) {
  return {
    id,
    ownerSeatId: 1,
    name,
    type_line,
    mana_cost: '',
    cmc,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: '',
    scryfall_uri: `local:${name}`,
    card_faces: [],
    tokens: [],
    rotation: 0,
    x: 50,
    y: 50,
    ...options,
  }
}

function catalogCard(name: string, id = `source-${name}`, ownerSeatId = 1) {
  const data = catalogCards.get(name)
  if (!data) throw new Error(`Local catalog is missing ${name}.`)
  return createCard(id, name, data.type_line, data.cmc, {
    ...structuredClone(data),
    id,
    ownerSeatId,
    scryfall_uri: `local:${name}`,
  })
}

function activate(
  seats: ReturnType<typeof createSeat>[],
  state: ReturnType<typeof createTurnState>,
  source: ReturnType<typeof createCard>,
  options: {
    abilityIndex?: number
    additionalPermanentCostCardIds?: string[]
    targetCardId?: string
    targetCardIds?: string[]
    xValue?: number
  } = {},
) {
  return activateLandAbility(
    seats,
    state,
    source.ownerSeatId as number,
    source.id,
    options.abilityIndex ?? 0,
    options.targetCardId,
    options.xValue,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.additionalPermanentCostCardIds,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.targetCardIds,
  )
}

describe('issue #284 untap, tap, and ready effects', () => {
  it('has a local activated profile for every assigned card', () => {
    expect([...catalogCards.keys()].sort()).toEqual([...cardNames].sort())
    for (const name of cardNames) {
      const card = catalogCard(name)
      const abilities = getCardActivatedAbilityDefinition(card)?.activatedAbilities ?? []
      expect(abilities.length, name).toBeGreaterThan(0)
      expect(abilities.every((ability) =>
        ability.sacrificeSource === false
        && ability.instructions.length > 0
        && ability.instructions.every(isValidRuleInstruction)), name).toBe(true)
    }
    expect(getCardActivatedAbilityDefinition(catalogCard('Leyline Dowser'))?.activatedAbilities)
      .toHaveLength(2)
    expect(getCardActivatedAbilityDefinition(catalogCard('Manifold Key'))?.activatedAbilities)
      .toHaveLength(2)
  })

  it('untaps exactly X target lands with Candelabra of Tawnos', () => {
    const controller = createSeat()
    const opponent = createSeat(2)
    const seats = [controller, opponent]
    const candelabra = catalogCard('Candelabra of Tawnos')
    const lands = ['land-a', 'land-b'].map((id) =>
      createCard(id, id, 'Land', 0, { ownerSeatId: opponent.id, rotation: 90 }))
    controller.battlefieldCards.push(candelabra)
    opponent.battlefieldCards.push(...lands)
    controller.manaCounters.colorless = 2
    const state = createTurnState()

    expect(activate(seats, state, candelabra, {
      xValue: 1,
      targetCardIds: lands.map((land) => land.id),
    })).toMatchObject({
      ok: false,
      error: 'Choose exactly X legal lands.',
    })
    expect(activate(seats, state, candelabra, {
      xValue: 2,
      targetCardIds: lands.map((land) => land.id),
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(lands.map((land) => land.rotation)).toEqual([0, 0])
  })

  it('mills with Leyline Dowser, optionally returns the milled spell, and untaps it by tapping a legendary creature', () => {
    const controller = createSeat()
    const seats = [controller]
    const dowser = catalogCard('Leyline Dowser')
    const instant = createCard('milled-instant', 'Milled Instant', 'Instant')
    const creature = createCard('legendary-creature', 'Legendary Creature',
      'Legendary Creature — Elf', 2, { power: 2, toughness: 2 })
    controller.mainDeck = [createCard('lower-card', 'Lower Card', 'Sorcery'), instant]
    controller.deckCount = controller.mainDeck.length
    controller.battlefieldCards.push(dowser, creature)
    controller.manaCounters.colorless = 1
    const millState = createTurnState()

    expect(activate(seats, millState, dowser).ok).toBe(true)
    expect(resolveTopOfStack(seats, millState)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
      turnState: { pendingKeywordChoice: { decision: { type: 'chooseOption' } } },
    })
    expect(resolvePendingKeywordChoice(seats, millState, controller.id, {
      value: instant.id,
    }).ok).toBe(true)
    expect(controller.handCards).toContainEqual(expect.objectContaining({ id: instant.id }))
    expect(controller.handCount).toBe(controller.handCards.length)
    expect(controller.graveyardCards).not.toContainEqual(expect.objectContaining({ id: instant.id }))
    expect(controller.graveyardCount).toBe(controller.graveyardCards.length)
    expect(dowser.rotation).toBe(90)

    const untapState = createTurnState()
    const untapActivation = activate(seats, untapState, dowser, {
      abilityIndex: 1,
      additionalPermanentCostCardIds: [creature.id],
    })
    expect(untapActivation).toMatchObject({ ok: true })
    expect(creature.rotation).toBe(90)
    expect(resolveTopOfStack(seats, untapState).ok).toBe(true)
    expect(dowser.rotation).toBe(0)

    controller.manaCounters.colorless = 1
    const declineState = createTurnState()
    expect(activate(seats, declineState, dowser).ok).toBe(true)
    expect(resolveTopOfStack(seats, declineState)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(resolvePendingKeywordChoice(seats, declineState, controller.id, {
      value: 'decline',
    }).ok).toBe(true)
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: 'lower-card' }))
    expect(controller.handCards).not.toContainEqual(expect.objectContaining({ id: 'lower-card' }))
  })

  it('untaps another artifact or makes a creature unblockable with Manifold Key', () => {
    const controller = createSeat()
    const opponent = createSeat(2)
    const seats = [controller, opponent]
    const key = catalogCard('Manifold Key')
    const artifact = createCard('target-artifact', 'Target Artifact', 'Artifact', 2, {
      ownerSeatId: opponent.id,
      rotation: 90,
    })
    controller.battlefieldCards.push(key)
    opponent.battlefieldCards.push(artifact)
    controller.manaCounters.colorless = 1
    const untapState = createTurnState()

    expect(activate(seats, untapState, key, {
      abilityIndex: 0,
      targetCardId: artifact.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, untapState).ok).toBe(true)
    expect(artifact.rotation).toBe(0)

    const attacker = createCard('key-attacker', 'Key Attacker', 'Creature — Bear', 2, {
      power: 2,
      toughness: 2,
    })
    const blocker = createCard('key-blocker', 'Key Blocker', 'Creature — Bear', 2, {
      ownerSeatId: opponent.id,
      power: 2,
      toughness: 2,
    })
    controller.battlefieldCards.push(attacker)
    opponent.battlefieldCards.push(blocker)
    key.rotation = 0
    controller.manaCounters.colorless = 3
    const unblockableState = createTurnState()
    expect(activate(seats, unblockableState, key, {
      abilityIndex: 1,
      targetCardId: attacker.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, unblockableState).ok).toBe(true)
    expect(canBlockAttacker(seats, unblockableState, blocker, attacker, controller)).toBe(false)
  })

  it('untaps another target permanent with Unbender Tine', () => {
    const controller = createSeat()
    const opponent = createSeat(2)
    const seats = [controller, opponent]
    const tine = catalogCard('Unbender Tine')
    const target = createCard('target-permanent', 'Target Permanent', 'Artifact', 2, {
      ownerSeatId: opponent.id,
      rotation: 90,
    })
    controller.battlefieldCards.push(tine)
    opponent.battlefieldCards.push(target)
    const state = createTurnState()

    expect(activate(seats, state, tine, { targetCardId: tine.id })).toMatchObject({
      ok: false,
      error: 'That ability must target a different artifact.',
    })
    expect(activate(seats, state, tine, { targetCardId: target.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target.rotation).toBe(0)
  })
})
