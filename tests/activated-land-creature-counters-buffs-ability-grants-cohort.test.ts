import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  deriveCardCharacteristics,
  playBasicLand,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'

const cohortNames = [
  'Abandoned Air Temple',
  'Animal Sanctuary',
  'Bretagard Stronghold',
  "Elvenking's Halls",
  'Forge of Heroes',
  'Gavony Township',
  'Goblin-town',
  'Iron Hills',
  'Lake-town',
  'Mirkwood',
  'Novijen, Heart of Progress',
  'Oakhollow Village',
  'Oran-Rief, the Vastwood',
  'Ruins of Oran-Rief',
  'Tyrite Sanctum',
]

const profiles = new Map<string, any>()

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [] as Array<Record<string, any>>,
    handCards: [] as Array<Record<string, any>>,
    handCount: 0,
    battlefieldCards: [] as Array<Record<string, any>>,
    battlefieldCount: 0,
    graveyardCards: [] as Array<Record<string, any>>,
    graveyardCount: 0,
    exileCards: [] as Array<Record<string, any>>,
    exileCount: 0,
    commanderCard: null as Record<string, any> | null,
    partnerCommanderCard: null as Record<string, any> | null,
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
    stack: [] as Array<Record<string, any>>,
    attackers: [] as Array<Record<string, any>>,
    blockers: [] as Array<Record<string, any>>,
    continuousEffects: [] as Array<Record<string, any>>,
    replacementEffects: [] as Array<Record<string, any>>,
  }
}

function createLand(name: string): any {
  const card = structuredClone(profiles.get(name)!)
  card.ownerSeatId = 1
  card.rotation = 0
  card.landRulesDefinition = getCardLandRulesDefinition(card)
  return card
}

function createCreature(
  id: string,
  typeLine = 'Creature — Human',
  colors: string[] = [],
  enteredTurnNumber = 1,
  extras: Record<string, any> = {},
): any {
  return {
    id,
    name: id,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: '',
    cmc: 1,
    colors,
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    power: '1',
    toughness: '1',
    plusOneCounters: 0,
    enteredTurnNumber,
    rotation: 0,
    ...extras,
  }
}

function giveMana(seat: ReturnType<typeof createSeat>, {
  white = 0,
  blue = 0,
  black = 0,
  red = 0,
  green = 0,
  colorless = 0,
}: Partial<typeof seat.manaCounters>) {
  Object.assign(seat.manaCounters, { white, blue, black, red, green, colorless })
}

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities
    FROM cards
    WHERE name IN (${escapedNames})
  `)
  try {
    for (const row of result[0]?.values ?? []) {
      const [
        id, name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces, legalities,
      ] = row as [
        string, string, number, string, string, string, string, string, string, string, string, string, string,
      ]
      if (JSON.parse(legalities || '{}').commander !== 'legal' || profiles.has(name)) continue
      profiles.set(name, {
        id,
        name,
        ownerSeatId: 1,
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
        rotation: 0,
      })
    }
  } finally {
    database.close()
  }
})

describe('creature counter, buff, and ability-grant land cohort', () => {
  it('compiles every Commander-legal Oracle profile from the local catalog', () => {
    expect([...profiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      const card = createLand(name)
      const definition = card.landRulesDefinition
      expect(definition?.activatedAbilities?.length ?? 0, name).toBeGreaterThan(0)
      expect(new Set(definition?.manaProductions?.flat() ?? []), name)
        .toEqual(new Set(card.produced_mana))
    }
  })

  it('applies Abandoned Air Temple’s basic-land entry condition and mass counters', () => {
    const seats = createSeats()
    const state = createTurnState()
    const temple = createLand('Abandoned Air Temple')
    const controlled = createCreature('controlled')
    const opponent = createCreature('opponent', 'Creature — Elf')
    seats[0].handCards.push(temple)
    expect(playBasicLand(seats, state, 1, temple.id).ok).toBe(true)
    expect(seats[0].battlefieldCards[0].rotation).toBe(90)

    const secondSeats = createSeats()
    const secondState = createTurnState()
    const secondTemple = createLand('Abandoned Air Temple')
    const forest = createLand('Gavony Township')
    forest.type_line = 'Basic Land — Forest'
    secondSeats[0].battlefieldCards.push(forest, controlled)
    secondSeats[0].handCards.push(secondTemple)
    expect(playBasicLand(secondSeats, secondState, 1, secondTemple.id).ok).toBe(true)
    expect(secondSeats[0].battlefieldCards.find((card) => card.id === secondTemple.id)?.rotation).toBe(0)
    seats[0].battlefieldCards.push(forest, controlled)
    seats[0].battlefieldCards[0].rotation = 0
    seats[0].battlefieldCards.push(secondTemple)
    seats[1].battlefieldCards.push(opponent)
    giveMana(seats[0], { white: 1, colorless: 3 })

    expect(activateLandAbility(seats, state, 1, secondTemple.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(controlled.plusOneCounters).toBe(1)
    expect(opponent.plusOneCounters).toBe(0)
  })

  it('enters tapped for every unconditional-tapped land in the cohort', () => {
    for (const name of [
      'Bretagard Stronghold',
      "Elvenking's Halls",
      'Goblin-town',
      'Iron Hills',
      'Lake-town',
      'Mirkwood',
      'Oran-Rief, the Vastwood',
      'Ruins of Oran-Rief',
    ]) {
      const seats = createSeats()
      const state = createTurnState()
      const land = createLand(name)
      seats[0].handCards.push(land)

      const result = playBasicLand(seats, state, 1, land.id)
      expect(result.ok, `${name}: ${result.error}`).toBe(true)
      expect(seats[0].battlefieldCards[0].rotation, name).toBe(90)
    }
  })

  it('adds Gavony Township counters to all and only creatures its controller controls', () => {
    const seats = createSeats()
    const state = createTurnState()
    const township = createLand('Gavony Township')
    const controlled = createCreature('controlled')
    const opponent = createCreature('opponent', 'Creature — Elf', [], 1, { ownerSeatId: 2 })
    seats[0].battlefieldCards.push(township, controlled)
    seats[1].battlefieldCards.push(opponent)
    giveMana(seats[0], { green: 1, white: 1, colorless: 2 })

    expect(activateLandAbility(seats, state, 1, township.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(controlled.plusOneCounters).toBe(1)
    expect(opponent.plusOneCounters).toBe(0)
  })

  it('enforces Animal Sanctuary’s target subtype list and allows an opposing legal target', () => {
    const seats = createSeats()
    const state = createTurnState()
    const sanctuary = createLand('Animal Sanctuary')
    const bird = createCreature('bird', 'Creature — Bird', [], 1, { ownerSeatId: 2 })
    const elf = createCreature('elf', 'Creature — Elf')
    seats[0].battlefieldCards.push(sanctuary, elf)
    seats[1].battlefieldCards.push(bird)
    giveMana(seats[0], { colorless: 2 })

    expect(activateLandAbility(seats, state, 1, sanctuary.id, 0, elf.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, sanctuary.id, 0, bird.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(bird.plusOneCounters).toBe(1)
  })

  it('supports Bretagard Stronghold’s up-to-two targets, sacrifice cost, and temporary keywords', () => {
    const seats = createSeats()
    const state = createTurnState()
    const stronghold = createLand('Bretagard Stronghold')
    const first = createCreature('first')
    const second = createCreature('second', 'Creature — Elf')
    const opponent = createCreature('opponent', 'Creature — Elf', [], 1, { ownerSeatId: 2 })
    seats[0].battlefieldCards.push(stronghold, first, second)
    seats[1].battlefieldCards.push(opponent)
    giveMana(seats[0], { green: 1, white: 2 })

    expect(activateLandAbility(
      seats, state, 1, stronghold.id, 0, first.id,
    ).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(stronghold)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(first.plusOneCounters).toBe(1)
    expect(deriveCardCharacteristics(first, state.continuousEffects, seats, state).keywords)
      .toEqual(expect.arrayContaining(['Vigilance', 'Lifelink']))
    expect(second.plusOneCounters).toBe(0)

    const secondStronghold = createLand('Bretagard Stronghold')
    seats[0].battlefieldCards.push(secondStronghold)
    giveMana(seats[0], { green: 1, white: 2 })
    expect(activateLandAbility(
      seats, state, 1, secondStronghold.id, 0, first.id,
      undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, opponent.id,
    ).ok).toBe(false)
    expect(activateLandAbility(
      seats, state, 1, secondStronghold.id, 0, first.id,
      undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, second.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(first.plusOneCounters).toBe(2)
    expect(second.plusOneCounters).toBe(1)

    const zeroTargetStronghold = createLand('Bretagard Stronghold')
    seats[0].battlefieldCards.push(zeroTargetStronghold)
    giveMana(seats[0], { green: 1, white: 2 })
    expect(activateLandAbility(seats, state, 1, zeroTargetStronghold.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(first.plusOneCounters).toBe(2)
    expect(second.plusOneCounters).toBe(1)
  })

  it.each([
    ["Elvenking's Halls", 'Creature — Elf'],
    ['Goblin-town', 'Creature — Goblin'],
    ['Iron Hills', 'Creature — Dwarf'],
    ['Lake-town', 'Creature — Human'],
    ['Mirkwood', 'Creature — Wolf'],
  ])('supports %s subtype-filtered two-counter sacrifice ability', (name, typeLine) => {
    const seats = createSeats()
    const state = createTurnState()
    const land = createLand(name)
    const target = createCreature('target', typeLine)
    const miss = createCreature('miss', 'Creature — Advisor')
    seats[0].battlefieldCards.push(land, target, miss)
    giveMana(seats[0], { blue: 1, green: 1, black: 1, red: 1, white: 1, colorless: 2 })

    expect(activateLandAbility(seats, state, 1, land.id, 0, miss.id).ok).toBe(false)
    expect(seats[0].battlefieldCards).toContain(land)
    const result = activateLandAbility(seats, state, 1, land.id, 0, target.id)
    expect(result.ok, result.error).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(land)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target.plusOneCounters).toBe(2)
    expect(miss.plusOneCounters).toBe(0)
  })

  it('filters Oakhollow Village and Novijen counters by subtype, control, and entry turn', () => {
    const seats = createSeats()
    const state = createTurnState()
    const village = createLand('Oakhollow Village')
    const novijen = createLand('Novijen, Heart of Progress')
    const frog = createCreature('frog', 'Creature — Frog', [], 1)
    const oldRabbit = createCreature('old-rabbit', 'Creature — Rabbit', [], 0)
    const elf = createCreature('elf', 'Creature — Elf', [], 1)
    const opponentCreature = createCreature('opponent-creature', 'Creature — Elf', [], 1, { ownerSeatId: 2 })
    seats[0].battlefieldCards.push(village, novijen, frog, oldRabbit, elf)
    seats[1].battlefieldCards.push(opponentCreature)
    giveMana(seats[0], { green: 2, blue: 1 })

    const villageActivation = activateLandAbility(seats, state, 1, village.id, 0)
    expect(villageActivation.ok, villageActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(frog.plusOneCounters).toBe(1)
    expect(oldRabbit.plusOneCounters).toBe(0)
    expect(elf.plusOneCounters).toBe(0)

    novijen.rotation = 0
    expect(activateLandAbility(seats, state, 1, novijen.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(frog.plusOneCounters).toBe(2)
    expect(elf.plusOneCounters).toBe(1)
    expect(opponentCreature.plusOneCounters).toBe(1)
    expect(oldRabbit.plusOneCounters).toBe(0)
  })

  it('limits Oran-Rief and Ruins of Oran-Rief to qualifying creatures that entered this turn', () => {
    const seats = createSeats()
    const state = createTurnState()
    const oranRief = createLand('Oran-Rief, the Vastwood')
    const ruins = createLand('Ruins of Oran-Rief')
    const newGreen = createCreature('new-green', 'Creature — Elf', ['G'], 1)
    const oldGreen = createCreature('old-green', 'Creature — Elf', ['G'], 0)
    const newColorless = createCreature('new-colorless', 'Creature — Golem', [], 1)
    const newBlue = createCreature('new-blue', 'Creature — Merfolk', ['U'], 1)
    seats[0].battlefieldCards.push(oranRief, ruins, newGreen, oldGreen, newColorless, newBlue)

    expect(activateLandAbility(seats, state, 1, oranRief.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(newGreen.plusOneCounters).toBe(1)
    expect(oldGreen.plusOneCounters).toBe(0)
    expect(newBlue.plusOneCounters).toBe(0)

    oranRief.rotation = 0
    expect(activateLandAbility(seats, state, 1, ruins.id, 0, newBlue.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, ruins.id, 0, oldGreen.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, ruins.id, 0, newColorless.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(newColorless.plusOneCounters).toBe(1)
  })

  it('targets only a commander that entered this turn with Forge of Heroes', () => {
    const seats = createSeats()
    const state = createTurnState()
    const forge = createLand('Forge of Heroes')
    const commander = createCreature('commander', 'Legendary Creature — Human', [], 1)
    const oldCommander = createCreature('old-commander', 'Legendary Creature — Elf', [], 0)
    const noncommander = createCreature('noncommander', 'Legendary Creature — Elf', [], 1)
    seats[0].commanderCard = { id: commander.id }
    seats[0].battlefieldCards.push(forge, commander, oldCommander, noncommander)

    expect(activateLandAbility(seats, state, 1, forge.id, 0, oldCommander.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, forge.id, 0, noncommander.id).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, forge.id, 0, commander.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(commander.plusOneCounters).toBe(1)

    const planeswalkerCommander = createCreature(
      'planeswalker-commander',
      'Legendary Planeswalker — Jace',
      [],
      1,
      { loyalty: '3' },
    )
    seats[0].commanderCard = { id: planeswalkerCommander.id }
    seats[0].battlefieldCards.push(planeswalkerCommander)
    forge.rotation = 0
    expect(activateLandAbility(seats, state, 1, forge.id, 0, planeswalkerCommander.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(planeswalkerCommander.numberCounter).toBe(4)
  })

  it('adds God and indestructible counters with Tyrite Sanctum', () => {
    const seats = createSeats()
    const state = createTurnState()
    const sanctum = createLand('Tyrite Sanctum')
    const legendary = createCreature('legendary', 'Legendary Creature — Human')
    const ordinary = createCreature('ordinary', 'Creature — Human')
    seats[0].battlefieldCards.push(sanctum, legendary, ordinary)
    giveMana(seats[0], { colorless: 6 })

    expect(activateLandAbility(seats, state, 1, sanctum.id, 0, ordinary.id).ok).toBe(false)
    expect(sanctum.rotation).toBe(0)
    expect(seats[0].manaCounters.colorless).toBe(6)
    expect(activateLandAbility(seats, state, 1, sanctum.id, 0, legendary.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(legendary.plusOneCounters).toBe(1)
    expect(deriveCardCharacteristics(legendary, state.continuousEffects, seats, state).typeLine)
      .toContain('God')

    sanctum.rotation = 0
    giveMana(seats[0], { colorless: 4 })
    expect(activateLandAbility(seats, state, 1, sanctum.id, 1, ordinary.id).ok).toBe(false)
    const sanctumActivation = activateLandAbility(seats, state, 1, sanctum.id, 1, legendary.id)
    expect(sanctumActivation.ok, sanctumActivation.error).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(sanctum)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(legendary.indestructibleCounters).toBe(1)
    expect(deriveCardCharacteristics(legendary, state.continuousEffects, seats, state).keywords)
      .toContain('Indestructible')

    const events: Array<Record<string, unknown>> = []
    executeRuleInstruction(seats, state, { controllerSeatId: 1 }, {
      type: 'destroyCreature',
      targetCardId: legendary.id,
    }, events)
    expect(seats[0].battlefieldCards).toContain(legendary)

    sacrificePermanentForRules(seats, state, legendary.id)
    expect(seats[0].battlefieldCards).not.toContain(legendary)
    expect(legendary.indestructibleCounters).toBeUndefined()
    expect(legendary.permanentSubtypes).toBeUndefined()
    expect(deriveCardCharacteristics(legendary, state.continuousEffects, seats, state).typeLine)
      .not.toContain('God')
  })
})
