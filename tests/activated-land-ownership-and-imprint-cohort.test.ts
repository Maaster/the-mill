import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
} from '../server/card-rules.mjs'
import {
  getLandManaAbilityOptions,
} from '../server/rules-characteristics.mjs'
import {
  activateLandAbility,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'

const cardNames = [
  'Ghost Town',
  'Homeward Path',
  'Oboro, Palace in the Clouds',
  'Riptide Laboratory',
  'Sanctum of Eternity',
  "Ugin's Labyrinth",
]

type Card = Record<string, any>

let profiles: Record<string, Card> = {}

function createSeats(): any {
  return [1, 2, 3].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [] as Card[],
    deckCount: 0,
    handCards: [] as Card[],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 },
    battlefieldCards: [] as Card[],
    graveyardCards: [] as Card[],
    graveyardCount: 0,
    exileCards: [] as Card[],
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
    stack: [] as Record<string, any>[],
    continuousEffects: [] as Record<string, any>[],
    replacementEffects: [],
  }
}

function land(name: string, id: string, ownerSeatId = 1): Card {
  const card = {
    ...profiles[name],
    id,
    ownerSeatId,
    rotation: 0,
  }
  const definition = getCardLandRulesDefinition(card)
  return { ...card, landRulesDefinition: definition }
}

function permanent(
  id: string,
  name: string,
  type_line: string,
  ownerSeatId: number,
  options: Record<string, unknown> = {},
): Card {
  return {
    id,
    name,
    ownerSeatId,
    type_line,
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
    ...options,
  }
}

function enterLand(seats: ReturnType<typeof createSeats>, state: ReturnType<typeof createTurnState>, source: Card, controllerSeatId: number) {
  const controller = seats.find((seat) => seat.id === controllerSeatId)!
  controller.battlefieldCards.push(source)
  controller.battlefieldCount = controller.battlefieldCards.length
  const event = {
    type: 'permanent-entered',
    cardId: source.id,
    seatId: controllerSeatId,
    cardName: source.name,
    scryfallUri: source.scryfall_uri,
    typeLine: source.type_line,
    keywords: source.keywords,
  }
  const definitions = getBattlefieldTriggeredAbilities(seats, [event], state)
  return queueTriggeredAbilities(seats, state, [event], definitions)
}

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cardNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`
    SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities,
      scryfall_uri
    FROM cards
    WHERE name IN (${escapedNames})
  `)[0]?.values ?? []
  try {
    for (const row of rows) {
      const [
        name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces, legalities, scryfallUri,
      ] = row as [string, string, number, string, string, string, string, string, string, string, string, string, string]
      if (JSON.parse(legalities || '{}').commander !== 'legal') continue
      profiles[name] = {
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
        scryfall_uri: scryfallUri,
        tokens: [],
      }
    }
  } finally {
    database.close()
  }
})

describe('ownership and linked-exile land cohort', () => {
  it('compiles every Commander-legal local Oracle profile in the complete cohort', () => {
    expect(Object.keys(profiles).sort()).toEqual([...cardNames].sort())
    for (const cardName of cardNames) {
      const definition = getCardLandRulesDefinition(profiles[cardName])
      expect(definition, `${cardName} must have a complete local rules definition`).toBeTruthy()
      expect(definition?.manaProductions?.length).toBeGreaterThan(0)
      expect(definition?.activatedAbilities?.length).toBeGreaterThan(0)
    }
    expect(profiles['Ghost Town'].oracle_text).toContain(
      "{0}: Return this land to its owner's hand. Activate only if it's not your turn.",
    )
    expect(profiles['Homeward Path'].oracle_text).toContain(
      '{T}: Each player gains control of all creatures they own.',
    )
    expect(profiles['Oboro, Palace in the Clouds'].oracle_text).toContain(
      "{1}: Return Oboro to its owner's hand.",
    )
    expect(profiles['Riptide Laboratory'].oracle_text).toContain(
      "{1}{U}, {T}: Return target Wizard you control to its owner's hand.",
    )
    expect(profiles['Sanctum of Eternity'].oracle_text).toContain(
      '{2}, {T}: Return target commander you own from the battlefield to your hand. Activate only during your turn.',
    )
    expect(profiles["Ugin's Labyrinth"].oracle_text).toContain(
      'When this land enters, you may exile a colorless card with mana value 7 or greater from your hand.',
    )
    expect(profiles["Ugin's Labyrinth"].oracle_text).toContain(
      '{T}: Add {C}. If a card is exiled with this land, add {C}{C} instead.',
    )
    expect(profiles["Ugin's Labyrinth"].oracle_text).toContain(
      "{T}: Return the exiled card to its owner's hand.",
    )
  })

  it('returns Ghost Town only outside its controller’s turn, without tapping it', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = land('Ghost Town', 'ghost')
    seats[0].battlefieldCards.push(source)

    expect(activateLandAbility(seats, state, 1, source.id, 0).ok).toBe(false)
    expect(source.rotation).toBe(0)
    state.activeSeatId = 2
    state.prioritySeatId = 1
    state.step = 'endStep'
    expect(activateLandAbility(seats, state, 1, source.id, 0).ok).toBe(true)
    expect(source.rotation).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContain(source)
    expect(seats[0].battlefieldCards).not.toContain(source)
  })

  it('restores creatures to their owners across all battlefield controllers', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = land('Homeward Path', 'homeward')
    const stolenOne = permanent('stolen-1', 'First creature', 'Creature — Human', 1)
    const stolenTwo = permanent('stolen-2', 'Second creature', 'Creature — Wizard', 2)
    const local = permanent('local', 'Local creature', 'Creature — Elf', 3)
    const noncreature = permanent('artifact', 'Artifact', 'Artifact', 2)
    seats[0].battlefieldCards.push(source, stolenTwo)
    seats[1].battlefieldCards.push(stolenOne, local, noncreature)

    expect(activateLandAbility(seats, state, 1, source.id, 0).ok).toBe(true)
    expect(source.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toContain('stolen-1')
    expect(seats[1].battlefieldCards.map((card) => card.id)).toContain('stolen-2')
    expect(seats[2].battlefieldCards.map((card) => card.id)).toContain('local')
    expect(seats[1].battlefieldCards.map((card) => card.id)).toContain('artifact')
    source.rotation = 0
    expect(activateLandAbility(seats, state, 1, source.id, 0).ok).toBe(true)
    expect(activateLandAbility(seats, state, 1, source.id, 0).ok).toBe(false)
  })

  it('pays Oboro’s generic cost and returns the land to its owner’s hand', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = land('Oboro, Palace in the Clouds', 'oboro')
    seats[0].battlefieldCards.push(source)
    seats[0].manaCounters.colorless = 0
    expect(activateLandAbility(seats, state, 1, source.id, 0).ok).toBe(false)
    seats[0].manaCounters.colorless = 1
    expect(activateLandAbility(seats, state, 1, source.id, 0).ok).toBe(true)
    expect(source.rotation).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContain(source)
  })

  it('requires and returns a controlled Wizard for Riptide Laboratory', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = land('Riptide Laboratory', 'riptide')
    const wizard = permanent('wizard', 'Wizard', 'Creature — Human Wizard', 1)
    const otherCreature = permanent('creature', 'Not a Wizard', 'Creature — Human', 1)
    const opponentWizard = permanent('opponent-wizard', 'Opponent Wizard', 'Creature — Wizard', 2)
    seats[0].battlefieldCards.push(source, wizard, otherCreature)
    seats[1].battlefieldCards.push(opponentWizard)
    seats[0].manaCounters.blue = 0
    seats[0].manaCounters.colorless = 0
    expect(activateLandAbility(seats, state, 1, source.id, 0, wizard.id).ok).toBe(false)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    expect(activateLandAbility(seats, state, 1, source.id, 0, otherCreature.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, source.id, 0, opponentWizard.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, source.id, 0, wizard.id).ok).toBe(true)
    expect(source.rotation).toBe(90)
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(wizard), 1)
    seats[0].graveyardCards.push(wizard)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards).toContain(wizard)
    expect(seats[0].handCards).not.toContain(wizard)
  })

  it('returns only a commander owned by the activating player and only during their turn', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = land('Sanctum of Eternity', 'sanctum')
    const commander = permanent('commander', 'Commander', 'Legendary Creature — Human', 1)
    const enemyCommander = permanent('enemy-commander', 'Enemy commander', 'Legendary Creature — Wizard', 2)
    const ordinary = permanent('ordinary', 'Ordinary creature', 'Creature — Elf', 1)
    seats[0].commanderCard = commander
    seats[1].commanderCard = enemyCommander
    seats[0].battlefieldCards.push(source, ordinary)
    seats[1].battlefieldCards.push(commander, enemyCommander)
    state.activeSeatId = 2
    expect(activateLandAbility(seats, state, 1, source.id, 0, commander.id).ok).toBe(false)
    state.activeSeatId = 1
    expect(activateLandAbility(seats, state, 1, source.id, 0, enemyCommander.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, source.id, 0, ordinary.id).ok).toBe(false)
    seats[0].manaCounters.colorless = 1
    expect(activateLandAbility(seats, state, 1, source.id, 0, commander.id).ok).toBe(false)
    seats[0].manaCounters.colorless = 2
    expect(activateLandAbility(seats, state, 1, source.id, 0, commander.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContain(commander)
    expect(seats[0].battlefieldCards).not.toContain(commander)
  })

  it('rechecks commander ownership when Sanctum of Eternity resolves', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = land('Sanctum of Eternity', 'sanctum-owner-check')
    const commander = permanent('commander-owner-check', 'Commander', 'Legendary Creature — Human', 1)
    seats[0].commanderCard = commander
    seats[0].battlefieldCards.push(source, commander)

    expect(activateLandAbility(seats, state, 1, source.id, 0, commander.id).ok).toBe(true)
    commander.ownerSeatId = 2
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContain(commander)
    expect(seats[0].handCards).not.toContain(commander)
  })

  it('offers only eligible colorless cards for Ugin’s optional entry Imprint and supports declining', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = land("Ugin's Labyrinth", 'ugin')
    const eligible = permanent('eligible', 'Colorless seven', 'Artifact', 1, {
      cmc: 7,
      colors: [],
    })
    const tooSmall = permanent('too-small', 'Colorless six', 'Artifact', 1, {
      cmc: 6,
      colors: [],
    })
    const colored = permanent('colored', 'Colored seven', 'Artifact', 1, {
      cmc: 7,
      colors: ['U'],
    })
    seats[0].handCards.push(eligible, tooSmall, colored)
    expect(enterLand(seats, state, source, 1)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options).toEqual([
      expect.objectContaining({ value: eligible.id }), { value: 'decline', label: 'Decline' }])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'decline' }).ok).toBe(true)
    expect(seats[0].handCards).toContain(eligible)
    expect(seats[0].exileCards).toEqual([])
    expect(getLandManaAbilityOptions(source, seats, state)).toEqual([
      expect.objectContaining({ colors: ['colorless'] }),
    ])
  })

  it('tracks separate Ugin’s Labyrinth links and returns the associated card to its owner', () => {
    const seats = createSeats()
    const state = createTurnState()
    const first = land("Ugin's Labyrinth", 'ugin-first', 1)
    const second = land("Ugin's Labyrinth", 'ugin-second', 1)
    const firstCard = permanent('first-card', 'First colorless seven', 'Artifact', 1, {
      cmc: 7,
      colors: [],
    })
    const secondCard = permanent('second-card', 'Second colorless seven', 'Artifact', 2, {
      cmc: 8,
      colors: [],
    })
    seats[0].handCards.push(firstCard)
    seats[1].handCards.push(secondCard)
    expect(enterLand(seats, state, first, 1)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: firstCard.id }).ok).toBe(true)
    state.prioritySeatId = 2
    expect(enterLand(seats, state, second, 2)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: secondCard.id }).ok).toBe(true)

    expect(seats[0].exileCards[0]).toMatchObject({
      id: firstCard.id,
      exiledWithCardId: first.id,
    })
    expect(seats[1].exileCards[0]).toMatchObject({
      id: secondCard.id,
      exiledWithCardId: second.id,
    })
    expect(getLandManaAbilityOptions(first, seats, state)[0].colors).toEqual([
      'colorless',
      'colorless',
    ])
    expect(getLandManaAbilityOptions(second, seats, state)[0].colors).toEqual([
      'colorless',
      'colorless',
    ])

    first.rotation = 0
    state.prioritySeatId = 1
    expect(activateLandAbility(seats, state, 1, first.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContain(firstCard)
    expect(seats[0].exileCards).toEqual([])
    expect(seats[1].exileCards[0]).toMatchObject({
      id: secondCard.id,
      exiledWithCardId: second.id,
    })
    expect(getLandManaAbilityOptions(first, seats, state)[0].colors).toEqual(['colorless'])
  })

  it('uses the exiled card owner’s hand when the land is controlled by another player', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = land("Ugin's Labyrinth", 'ugin-stolen', 1)
    const eligible = permanent('owned-by-one', 'Colorless seven', 'Artifact', 1, {
      cmc: 7,
      colors: [],
    })
    seats[0].handCards.push(eligible)
    expect(enterLand(seats, state, source, 1)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: eligible.id }).ok).toBe(true)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({
      id: eligible.id,
      exiledWithCardId: source.id,
    }))
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(source), 1)
    seats[1].battlefieldCards.push(source)
    source.rotation = 0
    state.prioritySeatId = 2
    expect(activateLandAbility(seats, state, 2, source.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContain(eligible)
    expect(seats[0].exileCards).toEqual([])
  })

  it('resolves a linked return after its source land moves away', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = land("Ugin's Labyrinth", 'ugin-moving')
    const linked = permanent('linked', 'Exiled card', 'Artifact', 1, {
      cmc: 7,
      colors: [],
      exiledWithCardId: source.id,
    })
    seats[0].battlefieldCards.push(source)
    seats[0].exileCards.push(linked)
    expect(activateLandAbility(seats, state, 1, source.id, 0).ok).toBe(true)
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(source), 1)
    seats[0].handCards.push(source)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContain(linked)
    expect(seats[0].exileCards).toEqual([])
  })

  it('uses the two colorless output only while that land has a linked exiled card', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = land("Ugin's Labyrinth", 'ugin-mana')
    seats[0].battlefieldCards.push(source)
    expect(getLandManaAbilityOptions(source, seats, state).map((option) => option.colors))
      .toEqual([['colorless']])
    expect(tapBasicLandForMana(seats, state, 1, source.id, undefined, 0).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(21)

    source.rotation = 0
    seats[0].exileCards.push(permanent('linked', 'Linked card', 'Artifact', 1, {
      cmc: 7,
      colors: [],
      exiledWithCardId: source.id,
    }))
    expect(getLandManaAbilityOptions(source, seats, state).map((option) => option.colors))
      .toEqual([['colorless', 'colorless']])
    expect(tapBasicLandForMana(seats, state, 1, source.id, undefined, 0).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(23)
  })

  it('does not present an Imprint choice when no qualifying hand card exists', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = land("Ugin's Labyrinth", 'ugin-empty')
    seats[0].handCards.push(permanent('small', 'Too small', 'Artifact', 1, {
      cmc: 6,
      colors: [],
    }))
    expect(enterLand(seats, state, source, 1)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toBeUndefined()
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].exileCards).toEqual([])
  })
})
