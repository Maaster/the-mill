import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  getLandManaAbilityOptions,
  getLandManaOptions,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  resolveRhysticCavePayment,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { getManaPayment, spendManaPayment } from '../server/rules-mana.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'

const cohortNames = [
  'Meteor Crater',
  'Nykthos, Shrine to Nyx',
  'Rhystic Cave',
  'Tarnation Vista',
  'Three Tree City',
]

const oracleByName: Record<string, string> = {
  'Meteor Crater':
    '{T}: Choose a color of a permanent you control. Add one mana of that color.',
  'Nykthos, Shrine to Nyx':
    '{T}: Add {C}.\n{2}, {T}: Choose a color. Add an amount of mana of that color equal to your devotion to that color. (Your devotion to a color is the number of mana symbols of that color in the mana costs of permanents you control.)',
  'Rhystic Cave':
    '{T}: Choose a color. Add one mana of that color unless any player pays {1}. Activate only as an instant.',
  'Tarnation Vista':
    'This land enters tapped. As it enters, choose a color.\n{T}: Add one mana of the chosen color.\n{1}, {T}: For each color among monocolored permanents you control, add one mana of that color.',
  'Three Tree City':
    'As Three Tree City enters, choose a creature type.\n{T}: Add {C}.\n{2}, {T}: Choose a color. Add an amount of mana of that color equal to the number of creatures you control of the chosen type.',
}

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

function createLand(name: string, typeLine = 'Land'): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: name === 'Meteor Crater'
      ? ['B', 'G', 'R', 'U', 'W']
      : name === 'Rhystic Cave'
        ? ['B', 'G', 'R', 'U', 'W']
        : name === 'Tarnation Vista'
          ? ['B', 'G', 'R', 'U', 'W']
          : ['C', 'B', 'G', 'R', 'U', 'W'],
    oracle_text: oracleByName[name],
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createPermanent(
  id: string,
  typeLine: string,
  manaCost = '',
  colors: string[] = [],
  keywords: string[] = [],
): any {
  return {
    id,
    name: id,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: manaCost,
    cmc: 0,
    colors,
    keywords,
    keywordValues: {},
    keywordCosts: {},
    power: '1',
    toughness: '1',
    rotation: 0,
  }
}

describe('scalable and color-choice land mana cohort', () => {
  it('parses every Commander-legal Oracle profile in the local catalog', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards WHERE name IN (${escapedNames})
    `)
    const legalNames = new Set<string>()
    const profileKeys = new Set<string>()
    const failures: string[] = []
    let legalProfileCount = 0
    try {
      for (const row of result[0]?.values ?? []) {
        const [
          name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
          keywordCosts, oracleText, producedMana, cardFaces, legalities,
        ] = row as [
          string, string, number, string, string, string, string, string, string, string, string, string,
        ]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        legalProfileCount += 1
        legalNames.add(name)
        profileKeys.add(`${name}\n${oracleText}`)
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
        if (!definition?.manaProductions?.length) failures.push(`${name}: ${oracleText}`)
        expect(oracleText).toBe(oracleByName[name])
        if (name === 'Nykthos, Shrine to Nyx') {
          expect(definition?.manaProductionCosts?.[1]).toEqual({ generic: 2 })
          expect(definition?.manaProductionScalings?.[1]).toEqual({ kind: 'devotion' })
        } else if (name === 'Rhystic Cave') {
          expect(definition?.manaProductionRhysticPayments).toEqual([1])
          expect(definition?.manaProductionRequiresEmptyManaPools).toEqual([false])
        } else if (name === 'Tarnation Vista') {
          expect(definition?.entry).toEqual({ kind: 'tapped' })
          expect(definition?.manaProductionScalings?.at(-1))
            .toEqual({ kind: 'distinctMonocoloredColors' })
        } else if (name === 'Three Tree City') {
          expect(definition?.chooseCreatureTypeOnEntry).toBe(true)
          expect(definition?.manaProductionChoices?.[1]).toBe('color')
          expect(definition?.manaProductionScalings?.[1]).toEqual({ kind: 'creatureType' })
        } else {
          expect(definition?.manaProductionChoices).toEqual(['controlledPermanentColor'])
        }
      }
    } finally {
      database.close()
    }
    expect([...legalNames].sort()).toEqual([...cohortNames].sort())
    expect(legalProfileCount).toBeGreaterThanOrEqual(cohortNames.length)
    expect(profileKeys.size).toBe(cohortNames.length)
    expect(failures).toEqual([])
  })

  it('requires an existing colored permanent for Meteor Crater and produces only that color', () => {
    const seats = createSeats()
    const state = createTurnState()
    const crater = createLand('Meteor Crater')
    seats[0].battlefieldCards.push(crater, createPermanent('colorless', 'Artifact', '', []))

    expect(getLandManaOptions(crater, seats, state)).toEqual([])
    expect(getLandManaAbilityOptions(crater, seats, state)).toEqual([])
    expect(tapBasicLandForMana(seats, state, 1, crater.id, 'green', 0).ok).toBe(false)

    seats[0].battlefieldCards.push(
      createPermanent('blue-permanent', 'Enchantment', '', ['U']),
      createPermanent('multicolored-permanent', 'Creature — Wizard', '', ['U', 'R']),
    )
    const options = getLandManaAbilityOptions(crater, seats, state)
    expect(options).toHaveLength(1)
    expect(options[0].colors).toEqual(['blue', 'red'])
    expect(getLandManaOptions(crater, seats, state)).toEqual(['blue', 'red'])
    expect(tapBasicLandForMana(seats, state, 1, crater.id, 'green', 0).ok).toBe(false)
    expect(tapBasicLandForMana(seats, state, 1, crater.id, 'colorless', 0).ok).toBe(false)
    expect(tapBasicLandForMana(seats, state, 1, crater.id, 'red', 0)).toMatchObject({
      ok: true,
      manaColor: 'red',
    })
    expect(seats[0].manaCounters.red).toBe(1)
    expect(seats[0].manaCounters.blue).toBe(0)

    const payment = getManaPayment(seats[0], { red: 1 })
    expect(payment).not.toBeNull()
    spendManaPayment(seats[0], payment!)
    expect(seats[0].manaCounters.red).toBe(0)
  })

  it('pays Nykthos’s {2} cost and counts colored, hybrid, and phyrexian symbols for devotion', () => {
    const seats = createSeats()
    const state = createTurnState()
    const nykthos = createLand('Nykthos, Shrine to Nyx', 'Legendary Land')
    seats[0].battlefieldCards.push(
      nykthos,
      createPermanent('blue-permanent', 'Creature — Wizard', '{2}{U}{U}', ['U']),
      createPermanent('hybrid-permanent', 'Artifact', '{G/U}', ['G', 'U']),
      createPermanent('phyrexian-permanent', 'Enchantment', '{U/P}', ['U']),
    )
    const blueIndex = getLandManaAbilityOptions(nykthos, seats, state)
      .findIndex((option) => option.scaling?.kind === 'devotion')
    expect(blueIndex).toBe(1)
    expect(tapBasicLandForMana(seats, state, 1, nykthos.id, 'purple', blueIndex).ok).toBe(false)
    expect(tapBasicLandForMana(seats, state, 1, nykthos.id, 'blue', blueIndex).ok).toBe(false)
    seats[0].manaCounters.colorless = 1
    expect(tapBasicLandForMana(seats, state, 1, nykthos.id, 'blue', blueIndex).ok).toBe(false)
    seats[0].manaCounters.colorless = 2
    expect(tapBasicLandForMana(seats, state, 1, nykthos.id, 'blue', blueIndex)).toMatchObject({
      ok: true,
      manaColors: ['blue', 'blue', 'blue', 'blue'],
    })
    expect(seats[0].manaCounters).toMatchObject({
      blue: 4,
      colorless: 0,
    })

    const greenSeats = createSeats()
    const greenState = createTurnState()
    const greenNykthos = createLand('Nykthos, Shrine to Nyx', 'Legendary Land')
    greenSeats[0].battlefieldCards.push(greenNykthos)
    greenSeats[0].manaCounters.colorless = 2
    const greenIndex = getLandManaAbilityOptions(greenNykthos, greenSeats, greenState)
      .findIndex((option) => option.scaling?.kind === 'devotion')
    expect(tapBasicLandForMana(greenSeats, greenState, 1, greenNykthos.id, 'green', greenIndex))
      .toMatchObject({ ok: true, manaColors: [] })
    expect(greenSeats[0].manaCounters.green).toBe(0)
  })

  it('asks each eligible player about Rhystic Cave and suppresses the mana if anyone pays', () => {
    const seats = createSeats()
    const state = createTurnState()
    const cave = createLand('Rhystic Cave')
    seats[0].battlefieldCards.push(cave)
    seats[1].manaCounters.blue = 0
    seats[1].restrictedManaCounters = {
      'second-spell': { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
    }
    seats[2].manaCounters.red = 1

    const activated = tapBasicLandForMana(seats, state, 1, cave.id, 'red', 0)
    expect(activated).toMatchObject({ ok: true, pendingPayment: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 1,
      sourceCardId: cave.id,
      sourceCardName: 'Rhystic Cave',
      decision: {
        type: 'payCost',
        chooserSeatId: 1,
        payLabel: 'Pay {1}',
        declineLabel: 'Decline',
        canPay: false,
      },
      rhysticCavePayment: {
        sourceCardId: cave.id,
        activatingSeatId: 1,
        payerSeatId: 1,
        color: 'red',
        amount: 1,
      },
    })
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Rhystic Cave'),
    })
    expect(seats[0].manaCounters.red).toBe(0)
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: 'decline' }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'decline' })).toMatchObject({
      ok: true,
      pendingPayment: true,
      waitingForChoice: true,
    })
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(state.pendingKeywordChoice?.decision?.canPay).toBe(false)
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: 'pay' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('enough mana'),
    })
    expect(seats[1].manaCounters.blue).toBe(0)
    expect(seats[1].restrictedManaCounters['second-spell'].blue).toBe(1)
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: 'decline' })).toMatchObject({
      ok: true,
      pendingPayment: true,
      waitingForChoice: true,
    })
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(3)
    expect(state.pendingKeywordChoice?.decision?.canPay).toBe(true)
    expect(resolvePendingKeywordChoice(seats, state, 3, { value: 'pay' })).toMatchObject({
      ok: true,
      paid: true,
      manaProduced: false,
    })
    expect(seats[2].manaCounters.red).toBe(0)
    expect(seats[0].manaCounters.red).toBe(0)
    expect(state.pendingKeywordChoice).toBeNull()
  })

  it('allows Rhystic Cave at instant speed with a nonempty pool per its local Oracle profile; all declines produce mana', () => {
    const seats = createSeats()
    const state = createTurnState()
    const cave = createLand('Rhystic Cave')
    seats[0].battlefieldCards.push(cave)
    seats[0].manaCounters.green = 1

    expect(tapBasicLandForMana(seats, state, 1, cave.id, 'blue', 0))
      .toMatchObject({ ok: true, pendingPayment: true })
    expect(resolveRhysticCavePayment(seats, state, 1, false))
      .toMatchObject({ ok: true, pendingPayment: true })
    expect(resolveRhysticCavePayment(seats, state, 2, false))
      .toMatchObject({ ok: true, pendingPayment: true })
    expect(resolveRhysticCavePayment(seats, state, 3, false)).toMatchObject({
      ok: true,
      paid: false,
      manaProduced: true,
      manaColor: 'blue',
    })
    expect(seats[0].manaCounters).toMatchObject({ green: 1, blue: 1 })
  })

  it('makes Tarnation Vista’s {1} ability add one mana per distinct monocolor, excluding other permanents', () => {
    const seats = createSeats()
    const state = createTurnState()
    const vista = createLand('Tarnation Vista')
    vista.chosenManaColor = 'blue'
    seats[0].battlefieldCards.push(
      vista,
      createPermanent('red-one', 'Creature — Human', '', ['R']),
      createPermanent('red-two', 'Enchantment', '', ['R']),
      createPermanent('green', 'Artifact', '', ['G']),
      createPermanent('multi', 'Creature — Elf', '', ['G', 'R']),
      createPermanent('colorless', 'Artifact', '', []),
    )
    const abilityIndex = getLandManaAbilityOptions(vista, seats, state)
      .findIndex((option) => option.scaling?.kind === 'distinctMonocoloredColors')
    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(seats, state, 1, vista.id, undefined, abilityIndex).ok).toBe(false)
    seats[0].manaCounters.colorless = 1
    expect(tapBasicLandForMana(seats, state, 1, vista.id, undefined, abilityIndex)).toMatchObject({
      ok: true,
      manaColors: ['red', 'green'],
    })
    expect(seats[0].manaCounters).toMatchObject({ red: 1, green: 1, blue: 0 })
  })

  it('lets Tarnation Vista’s chosen-color mana ability produce one mana and permits zero distinct colors', () => {
    const chosenColorSeats = createSeats()
    const chosenColorState = createTurnState()
    const chosenColorVista = createLand('Tarnation Vista')
    chosenColorVista.chosenManaColor = 'blue'
    chosenColorSeats[0].battlefieldCards.push(chosenColorVista)
    expect(tapBasicLandForMana(chosenColorSeats, chosenColorState, 1, chosenColorVista.id, undefined, 0))
      .toMatchObject({ ok: true, manaColor: 'blue' })
    expect(chosenColorSeats[0].manaCounters.blue).toBe(1)

    const emptySeats = createSeats()
    const emptyState = createTurnState()
    const emptyVista = createLand('Tarnation Vista')
    emptyVista.chosenManaColor = 'blue'
    emptySeats[0].battlefieldCards.push(emptyVista)
    emptySeats[0].manaCounters.colorless = 1
    const abilityIndex = getLandManaAbilityOptions(emptyVista, emptySeats, emptyState)
      .findIndex((option) => option.scaling?.kind === 'distinctMonocoloredColors')
    expect(tapBasicLandForMana(emptySeats, emptyState, 1, emptyVista.id, undefined, abilityIndex))
      .toMatchObject({ ok: true, manaColors: [] })
    expect(emptySeats[0].manaCounters.blue).toBe(0)
  })

  it('uses Three Tree City’s chosen entry type, including multi-type and changeling creatures', () => {
    const seats = createSeats()
    const state = createTurnState()
    const city = createLand('Three Tree City', 'Legendary Land')
    city.chosenCreatureType = 'Elf'
    seats[0].battlefieldCards.push(
      city,
      createPermanent('elf', 'Creature — Elf', '', []),
      createPermanent('elf-warrior', 'Creature — Elf Warrior', '', []),
      createPermanent('changeling', 'Creature — Shapeshifter', '', [], ['Changeling']),
      createPermanent('human', 'Creature — Human', '', []),
    )
    const abilityIndex = getLandManaAbilityOptions(city, seats, state)
      .findIndex((option) => option.scaling?.kind === 'creatureType')
    expect(abilityIndex).toBe(1)
    expect(tapBasicLandForMana(seats, state, 1, city.id, 'green', abilityIndex).ok).toBe(false)
    expect(tapBasicLandForMana(seats, state, 1, city.id, 'colorless', abilityIndex).ok).toBe(false)
    seats[0].manaCounters.colorless = 2
    expect(tapBasicLandForMana(seats, state, 1, city.id, 'green', abilityIndex)).toMatchObject({
      ok: true,
      manaColors: ['green', 'green', 'green'],
    })
    expect(seats[0].manaCounters.green).toBe(3)

    const noTypeSeats = createSeats()
    const noTypeState = createTurnState()
    const unchosenCity = createLand('Three Tree City', 'Legendary Land')
    noTypeSeats[0].battlefieldCards.push(unchosenCity)
    noTypeSeats[0].manaCounters.colorless = 2
    const unchosenIndex = getLandManaAbilityOptions(unchosenCity, noTypeSeats, noTypeState)
      .findIndex((option) => option.scaling?.kind === 'creatureType')
    expect(tapBasicLandForMana(noTypeSeats, noTypeState, 1, unchosenCity.id, 'green', unchosenIndex))
      .toMatchObject({ ok: false, error: expect.stringContaining('creature type') })
  })
})
