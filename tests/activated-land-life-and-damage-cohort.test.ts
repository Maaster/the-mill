import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  activateLandAbility,
  createRulesRuntimeState,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'

const cohort = [
  'Leechridden Swamp',
  'Orzhova, the Church of Deals',
  "Phyrexia's Core",
  'Ramunap Ruins',
  "Rath's Edge",
  'Sapseep Forest',
  'Shivan Gorge',
  'Starlit Sanctum',
  'Stensia Bloodhall',
  'Tomb of the Spirit Dragon',
]

const oracleText: Record<string, string> = {
  'Leechridden Swamp': '({T}: Add {B}.)\nThis land enters tapped.\n{B}, {T}: Each opponent loses 1 life. Activate only if you control two or more black permanents.',
  'Orzhova, the Church of Deals': '{T}: Add {C}.\n{3}{W}{B}, {T}: Target player loses 1 life and you gain 1 life.',
  "Phyrexia's Core": '{T}: Add {C}.\n{1}, {T}, Sacrifice an artifact: You gain 1 life.',
  'Ramunap Ruins': '{T}: Add {C}.\n{T}, Pay 1 life: Add {R}.\n{2}{R}{R}, {T}, Sacrifice a Desert: This land deals 2 damage to each opponent.',
  "Rath's Edge": '{T}: Add {C}.\n{4}, {T}, Sacrifice a land: Rath\'s Edge deals 1 damage to any target.',
  'Sapseep Forest': '({T}: Add {G}.)\nThis land enters tapped.\n{G}, {T}: You gain 1 life. Activate only if you control two or more green permanents.',
  'Shivan Gorge': '{T}: Add {C}.\n{2}{R}, {T}: Shivan Gorge deals 1 damage to each opponent.',
  'Starlit Sanctum': '{T}: Add {C}.\n{W}, {T}, Sacrifice a Cleric creature: You gain life equal to the sacrificed creature\'s toughness.\n{B}, {T}, Sacrifice a Cleric creature: Target player loses life equal to the sacrificed creature\'s power.',
  'Stensia Bloodhall': '{T}: Add {C}.\n{3}{B}{R}, {T}: This land deals 2 damage to target player or planeswalker.',
  'Tomb of the Spirit Dragon': '{T}: Add {C}.\n{2}, {T}: You gain 1 life for each colorless creature you control.',
}

function createSeats(count = 3): any {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    resumeToken: `seat-${index + 1}`,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    mainDeck: [],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
  }))
}

function createState(): any {
  return {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    activeSeatId: 1,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
  }
}

function createLand(name: string, typeLine: string, producedMana: string[]): any {
  const card = {
    id: name,
    ownerSeatId: 1,
    name,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    produced_mana: producedMana,
    oracle_text: oracleText[name],
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createPermanent(
  id: string,
  typeLine: string,
  ownerSeatId = 1,
  options: Record<string, unknown> = {},
): any {
  return {
    id,
    ownerSeatId,
    name: id,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    produced_mana: [],
    oracle_text: '',
    card_faces: [],
    tokens: [],
    rotation: 0,
    ...options,
  }
}

function activate(
  seats: ReturnType<typeof createSeats>,
  state: ReturnType<typeof createState>,
  land: ReturnType<typeof createLand>,
  abilityIndex = 0,
  choices: {
    targetCardId?: string
    targetSeatId?: number
    sacrificeLandCardId?: string
    additionalPermanentCostCardIds?: string[]
  } = {},
) {
  return activateLandAbility(
    seats,
    state,
    1,
    land.id,
    abilityIndex,
    choices.targetCardId,
    undefined,
    choices.targetSeatId,
    undefined,
    undefined,
    undefined,
    choices.sacrificeLandCardId,
    undefined,
    choices.additionalPermanentCostCardIds,
  )
}

function setMana(
  seats: ReturnType<typeof createSeats>,
  values: Partial<Record<'white' | 'black' | 'red' | 'green' | 'colorless', number>>,
) {
  Object.assign(seats[0].manaCounters, values)
}

describe('life and damage activated-land cohort', () => {
  it('matches every Commander-legal local Oracle profile and all ten structured definitions', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const names = cohort.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const results = database.exec(`
      SELECT name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, loyalty, oracle_text, power, toughness, produced_mana,
        card_faces, legalities
      FROM cards
      WHERE name IN (${names})
    `)
    const found = new Set<string>()
    const legalPrintings = new Map<string, number>()
    const profiles = new Map<string, Set<string>>()
    const failures: string[] = []
    try {
      for (const row of results[0]?.values ?? []) {
        const [
          name, typeLine, cmc, manaCost, colors, keywords, keywordValues, keywordCosts,
          loyalty, text, power, toughness, mana, faces, legalities,
        ] = row as [
          string, string, number, string, string, string, string, string, string,
          string, string, string, string, string, string,
        ]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        found.add(name)
        legalPrintings.set(name, (legalPrintings.get(name) ?? 0) + 1)
        if (text !== oracleText[name]) failures.push(`${name}: unexpected local Oracle text.`)
        const profile = JSON.stringify({
          typeLine,
          cmc,
          manaCost,
          colors: JSON.parse(colors || '[]'),
          keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'),
          keywordCosts: JSON.parse(keywordCosts || '{}'),
          loyalty,
          oracleText: text,
          power,
          toughness,
          producedMana: JSON.parse(mana || '[]'),
          faces: JSON.parse(faces || '[]'),
        })
        const nameProfiles = profiles.get(name) ?? new Set<string>()
        nameProfiles.add(profile)
        profiles.set(name, nameProfiles)
        if (JSON.parse(faces || '[]').length !== 0) {
          failures.push(`${name}: expected a single-face local profile.`)
        }
        const card = {
          name,
          type_line: typeLine,
          cmc,
          mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'),
          keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'),
          keywordCosts: JSON.parse(keywordCosts || '{}'),
          loyalty,
          oracle_text: text,
          power,
          toughness,
          produced_mana: JSON.parse(mana || '[]'),
          card_faces: JSON.parse(faces || '[]'),
        }
        if (!getCardLandRulesDefinition(card)) failures.push(`${name}: definition missing.`)
      }
    } finally {
      database.close()
    }
    expect([...found].sort()).toEqual([...cohort].sort())
    expect([...legalPrintings.values()].reduce((total, count) => total + count, 0)).toBe(34)
    expect([...profiles.values()].every((nameProfiles) => nameProfiles.size === 1)).toBe(true)
    expect(failures).toEqual([])

    const parsed = cohort.map((name) => {
      const typeLine = name === 'Leechridden Swamp' ? 'Land — Swamp'
        : name === 'Sapseep Forest' ? 'Land — Forest'
          : name === 'Ramunap Ruins' ? 'Land — Desert'
            : name === "Rath's Edge" || name === 'Shivan Gorge'
              ? 'Legendary Land' : 'Land'
      const mana = name === 'Leechridden Swamp' ? ['B']
        : name === 'Sapseep Forest' ? ['G']
          : name === 'Ramunap Ruins' ? ['C', 'R'] : ['C']
      return createLand(name, typeLine, mana)
    })
    expect(parsed.every((card) => card.landRulesDefinition)).toBe(true)
    expect(parsed.find((card) => card.name === 'Leechridden Swamp')?.landRulesDefinition)
      .toMatchObject({
        entry: { kind: 'tapped' },
        activatedAbilities: [{
          manaCost: { black: 1 },
          activationCondition: {
            type: 'controlledColorPermanentCountAtLeast',
            color: 'black',
            minimum: 2,
          },
        }],
      })
    expect(parsed.find((card) => card.name === 'Sapseep Forest')?.landRulesDefinition)
      .toMatchObject({
        entry: { kind: 'tapped' },
        activatedAbilities: [{
          manaCost: { green: 1 },
          activationCondition: {
            type: 'controlledColorPermanentCountAtLeast',
            color: 'green',
            minimum: 2,
          },
        }],
      })
    expect(parsed.find((card) => card.name === 'Ramunap Ruins')?.landRulesDefinition)
      .toMatchObject({
        manaProductionLifeCosts: [null, 1],
        activatedAbilities: [{ sacrificeDesertCost: true }],
      })
    expect(parsed.find((card) => card.name === 'Starlit Sanctum')?.landRulesDefinition)
      .toMatchObject({
        activatedAbilities: [
          { sacrificedCreatureStat: 'toughness', additionalPermanentCost: { filter: 'cleric' } },
          { sacrificedCreatureStat: 'power', targetKind: 'player' },
        ],
      })
    expect(parsed.find((card) => card.name === 'Stensia Bloodhall')?.landRulesDefinition)
      .toMatchObject({
        activatedAbilities: [{
          kind: 'ruleSequence',
          targetKind: 'playerOrPlaneswalker',
        }],
      })
    expect(parsed.find((card) => card.name === 'Tomb of the Spirit Dragon')?.landRulesDefinition)
      .toMatchObject({
        activatedAbilities: [{
          instructions: [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'gainLife' })]) })],
        }],
      })
  })

  it('gates Leechridden Swamp and Sapseep Forest by colored permanent counts and distinguishes loss from damage', () => {
    const seats = createSeats()
    const state = createState()
    const swamp = createLand('Leechridden Swamp', 'Land — Swamp', ['B'])
    const forest = createLand('Sapseep Forest', 'Land — Forest', ['G'])
    seats[0].battlefieldCards.push(swamp, forest)
    seats[0].manaCounters.black = 1

    seats[0].battlefieldCards.push(createPermanent('one-black', 'Creature — Shade', 1, { colors: ['B'] }))
    expect(activate(seats, state, swamp).ok).toBe(false)
    expect(swamp.rotation).toBe(0)
    seats[0].battlefieldCards.push(createPermanent('two-black', 'Enchantment', 1, { colors: ['B'] }))
    expect(activate(seats, state, swamp).ok).toBe(true)
    const lifeLoss = resolveTopOfStack(seats, state)
    expect(lifeLoss.ok).toBe(true)
    expect(seats.map((seat) => seat.lifeTotal)).toEqual([40, 39, 39])
    expect(lifeLoss.events?.filter((event) => event.type === 'damage')).toHaveLength(0)
    expect(state.damageDealtToSeatsThisTurn?.[2] ?? 0).toBe(0)

    forest.rotation = 0
    seats[0].manaCounters.green = 1
    seats[0].battlefieldCards.push(createPermanent('one-green', 'Creature — Elf', 1, { colors: ['G'] }))
    expect(activate(seats, state, forest).ok).toBe(false)
    seats[0].battlefieldCards.push(createPermanent('two-green', 'Artifact', 1, { colors: ['G'] }))
    expect(activate(seats, state, forest).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)
  })

  it('targets exactly one Orzhova player and fizzles when that player is no longer legal', () => {
    const seats = createSeats()
    const state = createState()
    const orzhova = createLand('Orzhova, the Church of Deals', 'Land', ['C'])
    seats[0].battlefieldCards.push(orzhova)
    setMana(seats, { colorless: 3, white: 1, black: 1 })

    expect(activate(seats, state, orzhova, 0, { targetSeatId: 99 }).ok).toBe(false)
    expect(orzhova.rotation).toBe(0)
    expect(activate(seats, state, orzhova, 0, { targetSeatId: 2 }).ok).toBe(true)
    seats[1].isEliminated = true
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(40)
    expect(seats[1].lifeTotal).toBe(40)

    seats[1].isEliminated = false
    orzhova.rotation = 0
    setMana(seats, { colorless: 3, white: 1, black: 1 })
    expect(activate(seats, state, orzhova, 0, { targetSeatId: 3 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)
    expect(seats[1].lifeTotal).toBe(40)
    expect(seats[2].lifeTotal).toBe(39)
  })

  it('requires and sacrifices an artifact to pay Phyrexia’s Core cost before gaining life', () => {
    const seats = createSeats()
    const state = createState()
    const core = createLand("Phyrexia's Core", 'Land', ['C'])
    const creature = createPermanent('ordinary-creature', 'Creature — Human')
    const artifact = createPermanent('artifact', 'Artifact')
    seats[0].battlefieldCards.push(core, creature, artifact)
    seats[0].manaCounters.colorless = 1

    expect(activate(seats, state, core).ok).toBe(false)
    expect(activate(seats, state, core, 0, {
      additionalPermanentCostCardIds: [creature.id],
    }).ok).toBe(false)
    expect(activate(seats, state, core, 0, {
      additionalPermanentCostCardIds: [artifact.id],
    }).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card) => card.id === artifact.id)).toBe(false)
    expect(seats[0].graveyardCards.some((card) => card.id === artifact.id)).toBe(true)
    expect(seats[0].lifeTotal).toBe(40)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)
  })

  it('pays Ramunap Ruins life as a mana cost and damages each opponent from the sacrificed-Desert source', () => {
    const seats = createSeats()
    const state = createState()
    const ruins = createLand('Ramunap Ruins', 'Land — Desert', ['C', 'R'])
    const desert = createPermanent('other-desert', 'Land — Desert')
    seats[0].battlefieldCards.push(ruins, desert)

    const redOption = getLandManaAbilityOptions(ruins, seats, state)
      .findIndex((option) => option.colors.includes('red') && option.lifeCost === 1)
    expect(redOption).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(seats, state, 1, ruins.id, undefined, redOption))
      .toMatchObject({ ok: true, manaColor: 'red', lifePaid: 1 })
    expect(seats[0].lifeTotal).toBe(39)
    expect(state.damageDealtToSeatsThisTurn?.[1] ?? 0).toBe(0)

    ruins.rotation = 0
    setMana(seats, { colorless: 2, red: 2 })
    expect(activate(seats, state, ruins, 0, { sacrificeLandCardId: 'missing-desert' }).ok).toBe(false)
    expect(activate(seats, state, ruins).ok).toBe(false)
    expect(activate(seats, state, ruins, 0, { sacrificeLandCardId: desert.id }).ok).toBe(true)
    expect(seats[0].graveyardCards.some((card) => card.id === desert.id)).toBe(true)
    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok).toBe(true)
    expect(seats.map((seat) => seat.lifeTotal)).toEqual([39, 38, 38])
    expect(resolution.events?.filter((event) => event.type === 'damage-dealt'))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ sourceCardId: ruins.id, targetSeatId: 2, amount: 2 }),
        expect.objectContaining({ sourceCardId: ruins.id, targetSeatId: 3, amount: 2 }),
      ]))
  })

  it('lets Rath’s Edge target a legal damage recipient and rejects a land target', () => {
    const seats = createSeats()
    const state = createState()
    const edge = createLand("Rath's Edge", 'Legendary Land', ['C'])
    const paymentLand = createPermanent('payment-land', 'Land')
    const illegalLand = createPermanent('illegal-target', 'Land', 2)
    const battle = createPermanent('battle-target', 'Battle — Siege', 2, { numberCounter: 5 })
    const creature = createPermanent('valid-creature', 'Creature — Human', 2, {
      power: '2',
      toughness: '2',
    })
    const walker = createPermanent('valid-walker', 'Planeswalker — Jace', 3, {
      loyalty: '4',
      numberCounter: 4,
    })
    seats[0].battlefieldCards.push(edge, paymentLand)
    seats[1].battlefieldCards.push(illegalLand, battle, creature)
    seats[2].battlefieldCards.push(walker)
    setMana(seats, { colorless: 4 })

    expect(activate(seats, state, edge, 0, { targetSeatId: 2 }).ok).toBe(false)
    expect(activate(seats, state, edge, 0, {
      targetCardId: illegalLand.id,
      sacrificeLandCardId: paymentLand.id,
    }).ok).toBe(false)
    expect(edge.rotation).toBe(0)
    expect(activate(seats, state, edge, 0, {
      targetSeatId: 2,
      sacrificeLandCardId: paymentLand.id,
    }).ok).toBe(true)
    expect(seats[0].graveyardCards.some((card) => card.id === paymentLand.id)).toBe(true)
    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(39)
    expect(resolution.events?.find((event) => event.type === 'damage-dealt'))
      .toMatchObject({ sourceCardId: edge.id, targetSeatId: 2, amount: 1 })

    edge.rotation = 0
    const secondPaymentLand = createPermanent('second-payment-land', 'Land')
    seats[0].battlefieldCards.push(secondPaymentLand)
    setMana(seats, { colorless: 4 })
    expect(activate(seats, state, edge, 0, {
      targetCardId: creature.id,
      sacrificeLandCardId: secondPaymentLand.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.damageMarked).toBe(1)

    edge.rotation = 0
    const thirdPaymentLand = createPermanent('third-payment-land', 'Land')
    seats[0].battlefieldCards.push(thirdPaymentLand)
    setMana(seats, { colorless: 4 })
    expect(activate(seats, state, edge, 0, {
      targetCardId: walker.id,
      sacrificeLandCardId: thirdPaymentLand.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(walker.numberCounter).toBe(3)
  })

  it('deals Shivan Gorge damage to each opponent, not life loss', () => {
    const seats = createSeats()
    const state = createState()
    const gorge = createLand('Shivan Gorge', 'Legendary Land', ['C'])
    seats[0].battlefieldCards.push(gorge)
    setMana(seats, { colorless: 2, red: 1 })

    expect(activate(seats, state, gorge).ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok).toBe(true)
    expect(seats.map((seat) => seat.lifeTotal)).toEqual([40, 39, 39])
    expect(resolution.events?.filter((event) => event.type === 'damage-dealt')).toHaveLength(2)
    expect(resolution.events?.filter((event) => event.type === 'damage-dealt')
      .every((event) => event.sourceCardId === gorge.id)).toBe(true)
    expect(state.damageDealtToSeatsThisTurn?.[2]).toBe(1)
    expect(state.damageDealtToSeatsThisTurn?.[3]).toBe(1)
  })

  it('snapshots Starlit Sanctum Cleric toughness and power when paying its sacrifice costs', () => {
    const seats = createSeats()
    const state = createState()
    const sanctum = createLand('Starlit Sanctum', 'Land', ['C'])
    const clericForLife = createPermanent('cleric-life', 'Creature — Cleric', 1, {
      power: '2',
      toughness: '4',
    })
    seats[0].battlefieldCards.push(sanctum, clericForLife)
    seats[0].manaCounters.white = 1

    expect(activate(seats, state, sanctum, 0).ok).toBe(false)
    expect(activate(seats, state, sanctum, 0, {
      additionalPermanentCostCardIds: [clericForLife.id],
    }).ok).toBe(true)
    const sacrificedForLife = seats[0].graveyardCards.find((card) => card.id === clericForLife.id)!
    sacrificedForLife.toughness = '1'
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(44)

    sanctum.rotation = 0
    const clericForLoss = createPermanent('cleric-loss', 'Creature — Cleric', 1, {
      power: '3',
      toughness: '2',
    })
    seats[0].battlefieldCards.push(clericForLoss)
    seats[0].manaCounters.black = 1
    expect(activate(seats, state, sanctum, 1, {
      targetSeatId: 2,
      additionalPermanentCostCardIds: [clericForLoss.id],
    }).ok).toBe(true)
    const sacrificedForLoss = seats[0].graveyardCards.find((card) => card.id === clericForLoss.id)!
    sacrificedForLoss.power = '0'
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(37)
    expect(seats[0].lifeTotal).toBe(44)
    expect(state.damageDealtToSeatsThisTurn?.[2] ?? 0).toBe(0)
  })

  it('restricts Stensia Bloodhall to players or planeswalkers and attributes its damage', () => {
    const seats = createSeats()
    const state = createState()
    const bloodhall = createLand('Stensia Bloodhall', 'Land', ['C'])
    const creature = createPermanent('not-legal-target', 'Creature — Human', 2)
    const walker = createPermanent('walker', 'Planeswalker — Jace', 2, {
      loyalty: '5',
      numberCounter: 5,
    })
    seats[0].battlefieldCards.push(bloodhall)
    seats[1].battlefieldCards.push(creature, walker)
    setMana(seats, { colorless: 3, black: 1, red: 1 })

    expect(activate(seats, state, bloodhall, 0, { targetCardId: creature.id }).ok).toBe(false)
    expect(bloodhall.rotation).toBe(0)
    expect(activate(seats, state, bloodhall, 0, { targetCardId: walker.id }).ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok).toBe(true)
    expect(walker.numberCounter).toBe(3)
    expect(seats[1].lifeTotal).toBe(40)
    expect(resolution.events?.find((event) => event.type === 'damage-dealt'))
      .toMatchObject({ sourceCardId: bloodhall.id, targetCardId: walker.id, amount: 2 })

    bloodhall.rotation = 0
    setMana(seats, { colorless: 3, black: 1, red: 1 })
    expect(activate(seats, state, bloodhall, 0, { targetSeatId: 3 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[2].lifeTotal).toBe(38)
  })

  it('counts Tomb of the Spirit Dragon’s colorless creatures on resolution', () => {
    const seats = createSeats()
    const state = createState()
    const tomb = createLand('Tomb of the Spirit Dragon', 'Land', ['C'])
    const firstColorless = createPermanent('colorless-one', 'Creature — Golem')
    const secondColorless = createPermanent('colorless-two', 'Creature — Spirit')
    const colored = createPermanent('colored', 'Creature — Human', 1, { colors: ['W'] })
    seats[0].battlefieldCards.push(tomb, firstColorless, secondColorless, colored)
    seats[0].manaCounters.colorless = 2

    expect(activate(seats, state, tomb).ok).toBe(true)
    seats[0].battlefieldCards.splice(
      seats[0].battlefieldCards.findIndex((card) => card.id === secondColorless.id),
      1,
    )
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)

    tomb.rotation = 0
    seats[0].manaCounters.colorless = 2
    expect(activate(seats, state, tomb).ok).toBe(true)
    seats[0].battlefieldCards.push(createPermanent('new-colorless', 'Artifact Creature — Golem'))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(43)
  })
})
