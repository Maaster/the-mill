import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compiled } from './support/compiled'
import {
  getBattlefieldContinuousEffects,
  getCardActivatedAbilityDefinition,
} from '../server/card-rules.mjs'
import {
  activateLandAbility,
  queueTriggeredAbilities,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { deriveCardCharacteristics, getKeywordValue } from '../server/rules-characteristics.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'

const cohortNames = [
  'Gemstone Array', 'Golden Egg', 'Golgari Cluestone', 'Golgari Locket',
  'Gruul Cluestone', 'Gruul Locket', 'Guild Globe', 'Heart of Ramos',
  'Hedron Archive', 'Horn of Ramos', 'Hot Dog Cart', 'Hourglass of the Lost',
  'Ice Cauldron', 'Idol of False Gods', 'Implements of Sacrifice', 'Infernal Idol',
  'Izzet Cluestone', 'Izzet Locket', "Jack-o'-Lantern", 'Jeskai Banner',
  'Jeweled Amulet', 'Kaleidostone', 'Krark-Clan Ironworks', 'Lavabrink Floodgates',
  'Letter of Acceptance', "Lion's Eye Diamond", 'Lotus Bloom', 'Lotus Petal',
  'Magnifying Glass', 'Mardu Banner',
]

type Card = Record<string, any>
type Seat = Record<string, any>
type State = Record<string, any>

let cards = new Map<string, Card>()

function createSeat(id = 1): Seat {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: Array.from({ length: 12 }, (_, index) => ({
      id: `library-${index}`,
      name: `Library card ${index + 1}`,
      type_line: 'Sorcery',
      cmc: 1,
    })),
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
  }
}

function createState(): State {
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

function cardOnBattlefield(name: string, overrides: Card = {}): Card {
  const card = cards.get(name)
  if (!card) throw new Error(`Missing local Commander-legal profile for ${name}`)
  return { ...structuredClone(card), ownerSeatId: 1, rotation: 0, ...overrides }
}

function activate(
  seats: Seat[],
  state: State,
  source: Card,
  abilityIndex = 0,
  options: {
    additionalPermanentCostCardIds?: string[]
    manaColor?: string
    manaColors?: string[]
    hybridManaPayments?: string[]
  } = {},
) {
  return activateLandAbility(
    seats,
    state,
    1,
    source.id,
    abilityIndex,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.additionalPermanentCostCardIds,
    undefined,
    undefined,
    options.manaColor,
    options.manaColors,
    options.hybridManaPayments,
  )
}

function queueEvents(seats: Seat[], state: State, events: Array<Record<string, any>>) {
  const triggered = flatBattlefieldTriggers(seats, events, state)
  return queueTriggeredAbilities(seats, state, events, triggered)
}

async function loadCommanderLegalProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities, all_parts
    FROM cards WHERE name IN (${escapedNames})
  `)
  const profiles = new Map<string, Set<string>>()
  const loadedCards = new Map<string, Card>()
  for (const row of result[0]?.values ?? []) {
    const [
      id, name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
      keywordCosts, oracleText, producedMana, faceData, legalities, relatedParts,
    ] = row as Array<string | number | null>
    if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
    const cardName = String(name)
    const faces = JSON.parse(String(faceData ?? '[]'))
    const profile = String(oracleText ?? faces.map((face: Card) =>
      face.oracle_text ?? '').join(' // '))
    const tokens = JSON.parse(String(relatedParts ?? '[]'))
      .filter((part: Card) => part.component === 'token')
      .flatMap((part: Card) => {
        const tokenRow = database.exec(`
          SELECT id, name, type_line, scryfall_uri, oracle_text, colors, keywords
          FROM cards WHERE id = '${String(part.id).replaceAll("'", "''")}' LIMIT 1
        `)[0]?.values?.[0]
        if (!tokenRow) return []
        const [tokenId, tokenName, tokenType, tokenUri, tokenText, tokenColors, tokenKeywords] = tokenRow
        return [{
          id: String(tokenId),
          name: String(tokenName),
          type_line: String(tokenType),
          scryfall_uri: String(tokenUri),
          oracle_text: String(tokenText ?? ''),
          colors: JSON.parse(String(tokenColors ?? '[]')),
          keywords: JSON.parse(String(tokenKeywords ?? '[]')),
        }]
      })
    profiles.set(cardName, profiles.get(cardName) ?? new Set())
    profiles.get(cardName)?.add(profile)
    if (loadedCards.has(cardName)) continue
    loadedCards.set(cardName, {
      id: String(id),
      name: cardName,
      type_line: String(typeLine ?? ''),
      cmc: Number(cmc ?? 0),
      mana_cost: String(manaCost ?? ''),
      colors: JSON.parse(String(colors ?? '[]')),
      keywords: JSON.parse(String(keywords ?? '[]')),
      keywordValues: JSON.parse(String(keywordValues ?? '{}')),
      keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
      oracle_text: profile,
      produced_mana: JSON.parse(String(producedMana ?? '[]')),
      card_faces: faces,
      tokens,
      rotation: 0,
    })
  }
  database.close()
  return { profiles, loadedCards }
}

beforeAll(async () => {
  const loaded = await loadCommanderLegalProfiles()
  cards = loaded.loadedCards
})

describe('sacrifice-, counter-, and token-funded artifact mana slice 5', () => {
  it('loads every requested Commander-legal local Oracle profile without live lookups', async () => {
    const { profiles } = await loadCommanderLegalProfiles()
    expect([...profiles.keys()].sort()).toEqual([...cohortNames].sort())
    expect([...profiles.values()].every((profileSet) => profileSet.size === 1)).toBe(true)
  })

  it('compiles every activated ability for the fully supported cards in the cohort', () => {
    const abilityCounts: Record<string, number> = {
      'Gemstone Array': 2,
      'Golden Egg': 2,
      'Golgari Cluestone': 2,
      'Golgari Locket': 2,
      'Gruul Cluestone': 2,
      'Gruul Locket': 2,
      'Guild Globe': 1,
      'Heart of Ramos': 2,
      'Hedron Archive': 2,
      'Horn of Ramos': 2,
      'Hot Dog Cart': 1,
      'Idol of False Gods': 1,
      'Implements of Sacrifice': 1,
      'Infernal Idol': 2,
      'Izzet Cluestone': 2,
      'Izzet Locket': 2,
      'Jeskai Banner': 2,
      'Kaleidostone': 1,
      'Krark-Clan Ironworks': 1,
      'Letter of Acceptance': 2,
      "Lion's Eye Diamond": 1,
      'Lotus Bloom': 1,
      'Lotus Petal': 1,
      'Magnifying Glass': 2,
      'Mardu Banner': 2,
    }
    for (const [name, abilityCount] of Object.entries(abilityCounts)) {
      const abilities = getCardActivatedAbilityDefinition(cardOnBattlefield(name))?.activatedAbilities
      expect(abilities, name).toHaveLength(abilityCount)
    }
  })

  it('handles counter-funded mana and restricts the selected color and counter payment', () => {
    const seats = [createSeat()]
    const state = createState()
    const array = cardOnBattlefield('Gemstone Array')
    seats[0].battlefieldCards.push(array)

    const addCounter = activate(seats, state, array, 1)
    expect(addCounter.ok).toBe(true)
    const firstResolution = resolveTopOfStack(seats, state)
    expect(firstResolution.ok, firstResolution.error).toBe(true)
    expect(array.chargeCounters).toBe(1)

    const addMana = activate(seats, state, array, 0, { manaColor: 'green' })
    expect(addMana.ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(array.chargeCounters ?? 0).toBe(0)
    expect(seats[0].manaCounters.green).toBe(21)
    expect(activate(seats, state, array, 1, { manaColor: 'green' }).ok).toBe(false)
  })

  it('supports restricted color options, hybrid draw costs, and sacrifice payment', () => {
    const seats = [createSeat()]
    const state = createState()
    const cluestone = cardOnBattlefield('Golgari Cluestone')
    seats[0].battlefieldCards.push(cluestone)

    expect(activate(seats, state, cluestone, 0, { manaColor: 'red' }).ok).toBe(false)
    expect(activate(seats, state, cluestone, 0, { manaColor: 'green' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.green).toBe(21)

    const drawAbility = getCardActivatedAbilityDefinition(cluestone)?.activatedAbilities?.[1]
    expect(drawAbility).toMatchObject({
      manaCost: { black: 1, green: 1 },
      tapCost: true,
      sacrificeSource: true,
      instructions: [compiled({ type: 'drawCards', count: 1 })],
    })
    cluestone.rotation = 0
    const sacrificeDraw = activate(seats, state, cluestone, 1)
    expect(sacrificeDraw.ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards.some((card: Card) => card.id === cluestone.id)).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
  })

  it('adds multiple same-color mana for Implements and sacrifices its source', () => {
    const seats = [createSeat()]
    const state = createState()
    const implement = cardOnBattlefield('Implements of Sacrifice')
    seats[0].battlefieldCards.push(implement)

    expect(activate(seats, state, implement, 0, { manaColor: 'blue' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.blue).toBe(22)
    expect(seats[0].battlefieldCards.some((card: Card) => card.id === implement.id)).toBe(false)
  })

  it('adds different colors for Guild Globe and a fixed five-color bundle for Kaleidostone', () => {
    const seats = [createSeat()]
    const state = createState()
    const globe = cardOnBattlefield('Guild Globe')
    seats[0].battlefieldCards.push(globe)
    expect(activate(seats, state, globe, 0, {
      manaColors: ['blue', 'red'],
    }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.blue).toBe(21)
    expect(seats[0].manaCounters.red).toBe(21)

    const kaleidostone = cardOnBattlefield('Kaleidostone')
    seats[0].battlefieldCards.push(kaleidostone)
    const definition = getCardActivatedAbilityDefinition(kaleidostone)?.activatedAbilities?.[0]
    expect(definition?.manaChoice).toBeUndefined()
    const activation = activate(seats, state, kaleidostone, 0)
    expect(activation.ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.white).toBe(21)
    expect(seats[0].manaCounters.blue).toBe(22)
    expect(seats[0].manaCounters.black).toBe(21)
    expect(seats[0].manaCounters.red).toBe(22)
    expect(seats[0].manaCounters.green).toBe(21)
  })

  it('limits Banner mana choices to printed colors and resolves the sacrifice-to-draw mode', () => {
    const seats = [createSeat()]
    const state = createState()
    const jeskai = cardOnBattlefield('Jeskai Banner')
    seats[0].battlefieldCards.push(jeskai)
    const options = getCardActivatedAbilityDefinition(jeskai)?.activatedAbilities?.[0]
    expect(options?.manaChoiceColors).toEqual(['blue', 'red', 'white'])
    expect(activate(seats, state, jeskai, 0, { manaColor: 'green' }).ok).toBe(false)
    expect(activate(seats, state, jeskai, 0, { manaColor: 'white' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.white).toBe(21)

    jeskai.rotation = 0
    expect(activate(seats, state, jeskai, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].battlefieldCards.some((card: Card) => card.id === jeskai.id)).toBe(false)

    const mardu = cardOnBattlefield('Mardu Banner')
    const marduOptions = getCardActivatedAbilityDefinition(mardu)?.activatedAbilities?.[0]
    expect(marduOptions?.manaChoiceColors).toEqual(['red', 'white', 'black'])
  })

  it('requires an artifact sacrifice for Krark-Clan Ironworks and pays two colorless', () => {
    const seats = [createSeat()]
    const state = createState()
    const ironworks = cardOnBattlefield('Krark-Clan Ironworks')
    const egg = cardOnBattlefield('Golden Egg')
    seats[0].battlefieldCards.push(ironworks, egg)

    expect(activate(seats, state, ironworks).ok).toBe(false)
    const activation = activate(seats, state, ironworks, 0, {
      additionalPermanentCostCardIds: [egg.id],
    })
    expect(activation).toMatchObject({ ok: true })
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.colorless).toBe(22)
    expect(seats[0].graveyardCards.some((card: Card) => card.id === egg.id)).toBe(true)
  })

  it('sacrifices Lotus Petal and selects any legal color for its mana', () => {
    const seats = [createSeat()]
    const state = createState()
    const petal = cardOnBattlefield('Lotus Petal')
    seats[0].battlefieldCards.push(petal)
    expect(activate(seats, state, petal, 0, { manaColor: 'black' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.black).toBe(21)
    expect(seats[0].graveyardCards.some((card: Card) => card.id === petal.id)).toBe(true)
  })

  it('adds a time counter as part of Hourglass of the Lost’s white mana ability', () => {
    const seats = [createSeat()]
    const state = createState()
    const hourglass = cardOnBattlefield('Hourglass of the Lost')
    seats[0].battlefieldCards.push(hourglass)

    expect(activate(seats, state, hourglass, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.white).toBe(21)
    expect(hourglass.timeCounters).toBe(1)
  })

  it('pays hybrid Locket costs and draws two cards when sacrificed', () => {
    const seats = [createSeat()]
    const state = createState()
    const locket = cardOnBattlefield('Golgari Locket')
    seats[0].battlefieldCards.push(locket)
    const ability = getCardActivatedAbilityDefinition(locket)?.activatedAbilities?.[1]
    expect(ability).toMatchObject({
      hybridManaSymbols: [
        ['black', 'green'],
        ['black', 'green'],
        ['black', 'green'],
        ['black', 'green'],
      ],
      tapCost: true,
      sacrificeSource: true,
      instructions: [compiled({ type: 'drawCards', count: 2 })],
    })

    expect(activate(seats, state, locket, 1, {
      hybridManaPayments: ['black', 'green', 'black', 'green'],
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(2)
    expect(seats[0].graveyardCards.some((card: Card) => card.id === locket.id)).toBe(true)
  })

  it('handles the discard-hand cost of Lion’s Eye Diamond', () => {
    const seats = [createSeat()]
    const state = createState()
    const diamond = cardOnBattlefield("Lion's Eye Diamond")
    const discarded = { id: 'discarded-one', name: 'Discarded card', type_line: 'Sorcery' }
    seats[0].handCards.push(discarded)
    seats[0].battlefieldCards.push(diamond)

    const activation = activate(seats, state, diamond, 0, { manaColor: 'red' })
    expect(activation.ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].handCards).toHaveLength(0)
    expect(seats[0].graveyardCards).toContain(discarded)
    expect(seats[0].manaCounters.red).toBe(23)
    expect(seats[0].graveyardCards.some((card: Card) => card.id === diamond.id)).toBe(true)
  })

  it('supports Golden Egg’s life mode and Magnifying Glass investigation', () => {
    const seats = [createSeat()]
    const state = createState()
    const egg = cardOnBattlefield('Golden Egg')
    seats[0].battlefieldCards.push(egg)
    const life = activate(seats, state, egg, 1)
    expect(life.ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(43)

    const glass = cardOnBattlefield('Magnifying Glass')
    seats[0].battlefieldCards.push(glass)
    const investigate = activate(seats, state, glass, 1)
    expect(investigate.ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const clue = seats[0].battlefieldCards.find((card: Card) => card.name === 'Clue')
    expect(clue).toBeDefined()
    expect(clue).toMatchObject({
      isToken: true,
      type_line: 'Token Artifact — Clue',
      oracle_text: '{2}, Sacrifice this token: Draw a card.',
    })
    expect(getCardActivatedAbilityDefinition(clue)).toBeDefined()
    const clueActivation = activate(seats, state, clue, 0)
    expect(clueActivation.ok, clueActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].battlefieldCards.some((card: Card) => card.id === clue.id)).toBe(false)
  })

  it('queues the cohort’s simple enter triggers for card draw and Food creation', () => {
    const seats = [createSeat()]
    const state = createState()
    const egg = cardOnBattlefield('Golden Egg')
    const cart = cardOnBattlefield('Hot Dog Cart')
    seats[0].battlefieldCards.push(egg, cart)
    const events = [
      { type: 'permanent-entered', cardId: egg.id, seatId: 1, scryfallUri: 'local:golden-egg' },
      { type: 'permanent-entered', cardId: cart.id, seatId: 1, scryfallUri: 'local:hot-dog-cart' },
    ]
    expect(queueEvents(seats, state, events)).toBe(2)
    const firstTriggerResolution = resolveTopOfStack(seats, state)
    expect(firstTriggerResolution.ok, firstTriggerResolution.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
    const food = seats[0].battlefieldCards.find((card: Card) => card.name === 'Food')
    expect(food).toBeDefined()
    expect(activate(seats, state, food, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(43)
  })

  it('creates an Eldrazi Spawn that can be sacrificed for colorless mana', () => {
    const seats = [createSeat()]
    const state = createState()
    const idol = cardOnBattlefield('Idol of False Gods')
    seats[0].battlefieldCards.push(idol)

    expect(activate(seats, state, idol).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const token = seats[0].battlefieldCards.find((card: Card) => card.name === 'Eldrazi Spawn')
    expect(token).toMatchObject({ isToken: true, type_line: 'Token Creature — Eldrazi Spawn' })

    const spawnActivation = activate(seats, state, token)
    expect(spawnActivation.ok, spawnActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    if (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(19)
    expect(seats[0].battlefieldCards.some((card: Card) => card.id === token?.id)).toBe(false)
  })

  it('counts controlled Eldrazi deaths and grants creature stats and annihilator at eight counters', () => {
    const seats = [createSeat(), createSeat(2)]
    const state = createState()
    const idol = cardOnBattlefield('Idol of False Gods', { plusOneCounters: 7 })
    const spawn = idol.tokens.find((token: Card) => token.name === 'Eldrazi Spawn')
    expect(spawn).toBeDefined()
    const ownSpawn = {
      ...structuredClone(spawn),
      id: 'own-spawn',
      ownerSeatId: seats[0].id,
      isToken: true,
    }
    const opponentSpawn = {
      ...structuredClone(spawn),
      id: 'opponent-spawn',
      ownerSeatId: seats[1].id,
      isToken: true,
    }
    const human = {
      id: 'human',
      name: 'Human',
      type_line: 'Creature — Human',
      power: 1,
      toughness: 1,
      ownerSeatId: seats[0].id,
    }
    seats[0].battlefieldCards.push(idol, ownSpawn, human)
    seats[1].battlefieldCards.push(opponentSpawn)

    const getCharacteristics = () => deriveCardCharacteristics(
      idol,
      getBattlefieldContinuousEffects(seats),
      seats,
      state,
    )
    expect(getCharacteristics().typeLine).not.toMatch(/\bCreature\b/)
    expect(getCharacteristics().keywords).not.toContain('Annihilator')

    const opponentDeath = destroyPermanentForRules(seats, state, opponentSpawn.id)
    expect(opponentDeath?.event).toMatchObject({ type: 'creature-died', seatId: seats[1].id })
    const opponentTriggers = flatBattlefieldTriggers(seats, [opponentDeath!.event], state)
    expect(opponentTriggers).toHaveLength(1)
    expect(queueTriggeredAbilities(seats, state, [opponentDeath!.event], opponentTriggers)).toBe(0)
    const nonEldraziDeath = destroyPermanentForRules(seats, state, human.id)
    expect(nonEldraziDeath?.event.type).toBe('creature-died')
    expect(queueEvents(seats, state, [nonEldraziDeath!.event])).toBe(0)

    const ownDeath = destroyPermanentForRules(seats, state, ownSpawn.id)
    expect(ownDeath?.event.type).toBe('creature-died')
    expect(queueEvents(seats, state, [ownDeath!.event])).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(idol.plusOneCounters).toBe(8)

    const awakened = getCharacteristics()
    expect(awakened.typeLine).toMatch(/\bCreature\b/)
    expect(awakened).toMatchObject({
      power: 8,
      toughness: 8,
      keywords: expect.arrayContaining(['Annihilator']),
    })
    expect(getKeywordValue(idol, 'Annihilator', seats, state)).toBe(2)
    expect(flatBattlefieldTriggers(seats, [{
      type: 'annihilator-triggered',
      cardId: idol.id,
      seatId: seats[0].id,
      targetSeatId: seats[1].id,
    }], state)).toContainEqual(expect.objectContaining({
      // Annihilator 2: the defending player chooses two permanents to sacrifice.
      instructions: [expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({
        then: [expect.objectContaining({ do: 'chooseObjects', chooser: { seat: seats[1].id }, min: 2, max: 2 }),
          { op: 'sacrifice', objects: { binding: 'annihilated' } }] })] })],
    }))

    idol.plusOneCounters = 7
    expect(getCharacteristics().typeLine).not.toMatch(/\bCreature\b/)
    expect(getCharacteristics().keywords).not.toContain('Annihilator')
  })
})
