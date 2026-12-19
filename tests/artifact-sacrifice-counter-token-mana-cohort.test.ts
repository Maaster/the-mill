import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { compiled, legacy } from './support/compiled'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  advanceCombatStep,
} from '../server/combat-rules.mjs'
import {
  activateLandAbility,
  castSpell,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'

const cohortNames = [
  'Abzan Banner', "Ashnod's Altar", 'Astrolabe', 'Azorius Cluestone', 'Azorius Locket',
  "Bandit's Haul", 'Barbed Sextant', 'Barrels of Blasting Jelly', 'Blitzball',
  'Boros Cluestone', 'Boros Locket', 'Buried Treasure', 'Chromatic Sphere',
  'Chromatic Star', "Collector's Vault", "Commander's Sphere", 'Component Pouch',
  "Courier's Briefcase", 'Cryptex', 'Daily Bugle Newspaper', 'Darkwater Egg',
  'Diamond Kaleidoscope', 'Dimir Cluestone', 'Dimir Locket', 'Dire Mimic',
  "Dragon's Hoard", "Dragonbroods' Relic", 'Dreamstone Hedron', "Dungeoneer's Pack",
  'Eye of Ramos',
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
      id: `library-${id}-${index}`,
      name: `Library card ${index + 1}`,
      type_line: 'Sorcery',
      cmc: 1,
    })),
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 12, blue: 12, black: 12, red: 12, green: 12, colorless: 20 },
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
  const catalogCard = cards.get(name)
  if (!catalogCard) throw new Error(`Missing local Commander-legal profile for ${name}`)
  return {
    ...structuredClone(catalogCard),
    ownerSeatId: 1,
    rotation: 0,
    ...overrides,
  }
}

function activate(
  seats: Seat[],
  state: State,
  source: Card,
  abilityIndex = 0,
  options: {
    targetCardId?: string
    targetSeatId?: number
    graveyardCostCardIds?: string[]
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
    options.targetCardId,
    undefined,
    options.targetSeatId,
    undefined,
    undefined,
    undefined,
    undefined,
    options.graveyardCostCardIds,
    options.additionalPermanentCostCardIds,
    undefined,
    undefined,
    options.manaColor,
    options.manaColors,
    options.hybridManaPayments,
  )
}

function queueEvents(seats: Seat[], state: State, events: Array<Record<string, any>> = []) {
  return queueTriggeredAbilities(
    seats,
    state,
    events,
    getBattlefieldTriggeredAbilities,
  )
}

function loadCommanderLegalProfiles() {
  const SQL = initSqlJs()
  return SQL.then((sql) => {
    const database = new sql.Database()
    const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT id, name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
        keyword_costs, oracle_text, produced_mana, card_faces, legalities
      FROM cards WHERE name IN (${escapedNames})
    `)
    const profileTexts = new Map<string, Set<string>>()
    const printings = new Set<string>()
    const profileCards = new Map<string, Card>()
    try {
      for (const row of result[0]?.values ?? []) {
        const [
          id, name, typeLine, cmc, manaCost, colorData, keywordData, keywordValues,
          keywordCosts, oracleText, producedMana, faceData, legalities,
        ] = row as Array<string | number | null>
        if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
        const faceList = JSON.parse(String(faceData ?? '[]'))
        const profile = String(oracleText ?? faceList.map((face: Card) =>
          face.oracle_text ?? '').join(' // '))
        const cardName = String(name)
        profileTexts.set(cardName, profileTexts.get(cardName) ?? new Set())
        profileTexts.get(cardName)?.add(profile)
        printings.add(cardName)
        if (!profileCards.has(cardName)) {
          profileCards.set(cardName, {
            id: String(id),
            name: cardName,
            type_line: String(typeLine ?? ''),
            cmc: Number(cmc ?? 0),
            mana_cost: String(manaCost ?? ''),
            colors: JSON.parse(String(colorData ?? '[]')),
            keywords: JSON.parse(String(keywordData ?? '[]')),
            keywordValues: JSON.parse(String(keywordValues ?? '{}')),
            keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
            oracle_text: profile,
            produced_mana: JSON.parse(String(producedMana ?? '[]')),
            card_faces: faceList,
          })
        }
      }
    } finally {
      database.close()
    }
    return { profileTexts, printings, profileCards }
  })
}

describe('sacrifice-, counter-, and token-funded artifact mana cohort', () => {
  it('audits all local Commander-legal Oracle profiles, spell costs, and activated abilities', async () => {
    const catalog = await loadCommanderLegalProfiles()
    cards = catalog.profileCards
    expect([...cards.keys()].sort()).toEqual([...cohortNames].sort())
    expect([...catalog.printings].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(catalog.profileTexts.get(name)).toHaveProperty('size', 1)
      const card = cards.get(name)!
      const abilityDefinition = getCardActivatedAbilityDefinition(card)
      expect(abilityDefinition?.activatedAbilities?.length, name).toBeGreaterThan(0)
      expect(getCardSpellDefinition(card)?.permanentType, name).toBe('artifact')
    }
  })

  it('limits modal mana choices and hybrid payments to the printed options', () => {
    const seats = [createSeat()]
    const state = createState()
    const banner = cardOnBattlefield('Abzan Banner')
    seats[0].battlefieldCards.push(banner)
    expect(activate(seats, state, banner, 0, { manaColor: 'blue' }).ok).toBe(false)
    expect(activate(seats, state, banner, 0, { manaColor: 'green' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.green).toBe(13)

    const commanderSphere = cardOnBattlefield("Commander's Sphere", { rotation: 0 })
    seats[0].battlefieldCards.push(commanderSphere)
    seats[0].commanderCard = { id: 'commander', color_identity: ['U'] }
    expect(activate(seats, state, commanderSphere, 0, { manaColor: 'white' }).ok).toBe(false)
    expect(activate(seats, state, commanderSphere, 0, { manaColor: 'blue' }).ok).toBe(true)

    const locket = cardOnBattlefield('Azorius Locket')
    seats[0].battlefieldCards.push(locket)
    expect(activate(seats, state, locket, 1, {
      hybridManaPayments: ['white', 'white', 'red', 'blue'],
    }).ok).toBe(false)
    expect(activate(seats, state, locket, 1, {
      hybridManaPayments: ['white', 'white', 'blue', 'blue'],
    }).ok).toBe(true)
  })

  it('casts every listed artifact and resolves Cluestone and Locket sacrifice modes', () => {
    for (const name of cohortNames) {
      const seats = [createSeat()]
      const state = createState()
      const artifact = cardOnBattlefield(name)
      seats[0].handCards.push(artifact)
      expect(castSpell(seats, state, 1, artifact.id, getCardSpellDefinition(artifact)!).ok, name)
        .toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok, name).toBe(true)
      expect(seats[0].battlefieldCards.some((card: Card) => card.id === artifact.id), name)
        .toBe(true)
    }

    for (const [name, drawCount, colors] of [
      ['Azorius Cluestone', 1, ['white', 'blue']],
      ['Boros Cluestone', 1, ['red', 'white']],
      ['Dimir Cluestone', 1, ['blue', 'black']],
      ['Azorius Locket', 2, ['white', 'blue']],
      ['Boros Locket', 2, ['red', 'white']],
      ['Dimir Locket', 2, ['blue', 'black']],
    ] as Array<[string, number, string[]]>) {
      const seats = [createSeat()]
      const state = createState()
      const artifact = cardOnBattlefield(name)
      seats[0].battlefieldCards.push(artifact)
      const options = drawCount === 1
        ? {}
        : { hybridManaPayments: Array.from({ length: 4 }, () => colors[0]) }
      expect(activate(seats, state, artifact, 1, options).ok, name).toBe(true)
      expect(resolveTopOfStack(seats, state).ok, name).toBe(true)
      expect(seats[0].handCards).toHaveLength(drawCount)
      expect(seats[0].battlefieldCards.some((card: Card) => card.id === artifact.id)).toBe(false)
    }
  })

  it('covers the cohort’s sacrifice-to-mana and sacrifice-to-draw modes', () => {
    const cases = [
      ['Abzan Banner', 1, undefined, 1],
      ['Chromatic Sphere', 0, { manaColor: 'black' }, 1],
      ["Commander's Sphere", 1, undefined, 1],
      ['Dreamstone Hedron', 1, undefined, 3],
      ["Courier's Briefcase", 1, undefined, 3],
    ] as Array<[string, number, Record<string, any> | undefined, number]>
    for (const [name, abilityIndex, options, drawCount] of cases) {
      const seats = [createSeat()]
      const state = createState()
      const artifact = cardOnBattlefield(name)
      seats[0].battlefieldCards.push(artifact)
      expect(activate(seats, state, artifact, abilityIndex, options).ok, name).toBe(true)
      // Chromatic Sphere's is a mana ability: it doesn't use the stack (605.3b).
      if (name === 'Chromatic Sphere') expect(state.stack ?? []).toEqual([])
      else expect(resolveTopOfStack(seats, state).ok, name).toBe(true)
      expect(seats[0].handCards).toHaveLength(drawCount)
      expect(seats[0].battlefieldCards.some((card: Card) => card.id === artifact.id)).toBe(false)
    }

    for (const [name, abilityIndex, color] of [
      ['Barbed Sextant', 0, 'blue'],
      ['Dreamstone Hedron', 0, undefined],
      ['Eye of Ramos', 1, undefined],
      ['Dire Mimic', 0, 'red'],
      ["Courier's Briefcase", 0, 'green'],
    ] as Array<[string, number, string | undefined]>) {
      const seats = [createSeat()]
      const state = createState()
      const artifact = cardOnBattlefield(name)
      seats[0].battlefieldCards.push(artifact)
      const activation = activate(
        seats,
        state,
        artifact,
        abilityIndex,
        color ? { manaColor: color } : {},
      )
      expect(activation.ok, name).toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      if (name === 'Barbed Sextant') {
        expect(state.delayedTriggers).toHaveLength(1)
      }
      if (name === 'Dreamstone Hedron') {
        expect(seats[0].manaCounters.colorless).toBe(23)
        expect(artifact.rotation).toBe(90)
      } else {
        expect(seats[0].battlefieldCards.some((card: Card) =>
          card.id === artifact.id)).toBe(false)
      }
    }
  })

  it('pays creature, component-counter, evidence, and once-per-turn costs with boundaries', () => {
    const seats = [createSeat()]
    const state = createState()
    const altar = cardOnBattlefield("Ashnod's Altar")
    const creature = {
      id: 'sacrifice-creature',
      ownerSeatId: 1,
      name: 'Bear',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '2',
      colors: [],
      keywords: [],
      rotation: 0,
    }
    seats[0].battlefieldCards.push(altar, creature)
    expect(activate(seats, state, altar).ok).toBe(false)
    expect(activate(seats, state, altar, 0, {
      additionalPermanentCostCardIds: [creature.id],
    }).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card: Card) => card.id === creature.id)).toBe(false)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.colorless).toBe(22)

    const pouch = cardOnBattlefield('Component Pouch', { rotation: 0, componentCounters: 1 })
    seats[0].battlefieldCards.push(pouch)
    expect(activate(seats, state, pouch, 0, { manaColors: ['blue', 'blue'] }).ok).toBe(false)
    expect(activate(seats, state, pouch, 0, { manaColors: ['blue', 'red'] }).ok).toBe(true)
    expect(pouch.componentCounters ?? 0).toBe(0)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.blue).toBe(13)
    expect(seats[0].manaCounters.red).toBe(13)
    pouch.rotation = 0
    expect(activate(seats, state, pouch, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect([1, 2]).toContain(pouch.componentCounters)

    const barrels = cardOnBattlefield('Barrels of Blasting Jelly')
    seats[0].battlefieldCards.push(barrels)
    expect(activate(seats, state, barrels, 0, { manaColor: 'black' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(activate(seats, state, barrels, 0, { manaColor: 'black' }).ok).toBe(false)

    const cryptex = cardOnBattlefield('Cryptex')
    seats[0].battlefieldCards.push(cryptex)
    seats[0].graveyardCards.push(
      { id: 'evidence-one', name: 'Card one', cmc: 1, type_line: 'Sorcery' },
      { id: 'evidence-two', name: 'Card two', cmc: 2, type_line: 'Sorcery' },
    )
    expect(activate(seats, state, cryptex, 0, {
      manaColor: 'red',
      graveyardCostCardIds: ['evidence-one'],
    }).ok).toBe(false)
    expect(activate(seats, state, cryptex, 0, {
      manaColor: 'red',
      graveyardCostCardIds: ['evidence-one', 'evidence-two'],
    }).ok).toBe(true)
    expect(seats[0].exileCards.map((card: Card) => card.id)).toEqual([
      'evidence-one', 'evidence-two',
    ])
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(cryptex.unlockCounters).toBe(1)
    expect(activate(seats, state, cryptex, 1).ok).toBe(false)
    cryptex.unlockCounters = 5
    expect(activate(seats, state, cryptex, 1).ok).toBe(true)
  })

  it('resolves artifact draw, discard, Treasure, graveyard, and counter abilities', () => {
    for (const name of ["Collector's Vault", 'Daily Bugle Newspaper']) {
      const seats = [createSeat()]
      const state = createState()
      const source = cardOnBattlefield(name)
      const discarded = { id: `${name}-discard`, name: 'Discarded card', type_line: 'Sorcery' }
      const drawn = { id: `${name}-draw`, name: 'Drawn card', type_line: 'Sorcery', cmc: 1 }
      seats[0].battlefieldCards.push(source)
      seats[0].handCards.push(discarded)
      seats[0].mainDeck.push(drawn)
      expect(activate(seats, state, source).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: discarded.id }).ok).toBe(true)
      expect(seats[0].graveyardCards).toContainEqual(discarded)
      expect(seats[0].handCards).toContainEqual(drawn)
      const treasure = seats[0].battlefieldCards.find((card: Card) =>
        card.name === 'Treasure' && card.isToken === true)
      expect(treasure).toBeDefined()
      expect(activate(seats, state, treasure, 0, { manaColor: 'red' }).ok).toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(seats[0].manaCounters.red).toBe(13)
    }

    const seats = [createSeat()]
    const state = createState()
    const buriedTreasure = cardOnBattlefield('Buried Treasure')
    seats[0].graveyardCards.push(buriedTreasure)
    const discoverActivation = activate(seats, state, buriedTreasure, 1)
    expect(discoverActivation.ok, discoverActivation.error).toBe(true)
    expect(seats[0].exileCards.some((card: Card) => card.id === buriedTreasure.id)).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].pendingDiscover).toMatchObject({ manaValue: 5 })

    const eggSeats = [createSeat()]
    const eggState = createState()
    const egg = cardOnBattlefield('Darkwater Egg')
    eggSeats[0].battlefieldCards.push(egg)
    egg.rotation = 0
    expect(activate(eggSeats, eggState, egg).ok).toBe(true)
    expect(eggState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(eggSeats[0].manaCounters.blue).toBe(13)
    expect(eggSeats[0].manaCounters.black).toBe(13)
    expect(eggSeats[0].handCards.length).toBeGreaterThan(0)
  })

  it('tracks crime, Dragon entry, and Chromatic Star sacrifice triggers', () => {
    const seats = [createSeat(), createSeat(2)]
    const state = createState()
    const haul = cardOnBattlefield("Bandit's Haul")
    const barrels = cardOnBattlefield('Barrels of Blasting Jelly')
    const target = {
      id: 'opponent-creature',
      ownerSeatId: 2,
      name: 'Opponent creature',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '2',
      colors: [],
      keywords: [],
      rotation: 0,
    }
    seats[0].battlefieldCards.push(haul, barrels)
    seats[1].battlefieldCards.push(target)
    const firstCrime = activate(seats, state, barrels, 1, { targetCardId: target.id })
    expect(firstCrime.ok).toBe(true)
    expect(firstCrime.events).toContainEqual(expect.objectContaining({
      type: 'crime-committed',
      seatId: 1,
      targetCardId: target.id,
    }))
    const crimeTriggers = flatBattlefieldTriggers(seats, firstCrime.events, state)
    expect(crimeTriggers).toHaveLength(1)
    expect(queueTriggeredAbilities(seats, state, firstCrime.events, crimeTriggers)).toBe(1)
    expect(state.stack.at(-1)?.instructions).toEqual([legacy({
      type: 'addCounter',
      targetCardId: 'sourceCard',
      counterType: 'loot',
      amount: 1,
    })])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(haul.lootCounters).toBe(1)

    expect(queueEvents(seats, state, [{
      type: 'crime-committed',
      seatId: 1,
      targetCardId: target.id,
    }])).toBe(0)

    const hoard = cardOnBattlefield("Dragon's Hoard")
    seats[0].battlefieldCards.push(hoard)
    const dragon = {
      id: 'dragon-entered',
      name: 'Dragon',
      type_line: 'Creature — Dragon',
      power: '4',
      toughness: '4',
      colors: ['R'],
      keywords: [],
    }
    seats[0].battlefieldCards.push(dragon)
    const dragonTriggers = flatBattlefieldTriggers(seats, [{
      type: 'permanent-entered',
      cardId: dragon.id,
      seatId: 1,
      scryfallUri: 'local:dragon',
      typeLine: dragon.type_line,
    }], state)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered',
      cardId: dragon.id,
      seatId: 1,
      scryfallUri: 'local:dragon',
      typeLine: dragon.type_line,
    }], dragonTriggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(hoard.goldCounters).toBe(1)
    hoard.rotation = 0
    expect(activate(seats, state, hoard, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(hoard.goldCounters ?? 0).toBe(0)
    expect(seats[0].handCards.length).toBeGreaterThan(0)
    hoard.rotation = 0
    expect(activate(seats, state, hoard, 1, { manaColor: 'green' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].manaCounters.green).toBe(13)

    const star = cardOnBattlefield('Chromatic Star')
    const handSize = seats[0].handCards.length
    seats[0].battlefieldCards.push(star)
    const sacrifice = activate(seats, state, star, 0, { manaColor: 'green' })
    expect(sacrifice.ok).toBe(true)
    queueEvents(seats, state, sacrifice.events)
    expect(state.stack.at(-1)?.instructions).toEqual([compiled({ type: 'drawCards', seatId: 'controller', count: 1 })])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(handSize + 1)
  })

  it('creates the printed Citizen, Treasure, Prism, and Dragon tokens and supports their mana', () => {
    const seats = [createSeat(), createSeat(2)]
    const state = createState()
    const briefcase = cardOnBattlefield("Courier's Briefcase")
    seats[0].handCards.push(briefcase)
    const spell = getCardSpellDefinition(briefcase)!
    expect(castSpell(seats, state, 1, briefcase.id, spell).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.stack.at(-1)?.kind).toBe('triggeredAbility')
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card: Card) =>
      card.name === 'Citizen' && card.type_line === 'Token Creature — Citizen')).toBe(true)

    const kaleidoscope = cardOnBattlefield('Diamond Kaleidoscope')
    seats[0].battlefieldCards.push(kaleidoscope)
    expect(activate(seats, state, kaleidoscope, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const prism = seats[0].battlefieldCards.find((card: Card) => card.name === 'Prism')
    expect(prism?.power).toBe(0)
    expect(getCardActivatedAbilityDefinition(prism)?.activatedAbilities?.[0]?.sacrificeSource)
      .toBe(true)
    expect(activate(seats, state, kaleidoscope, 1, {
      manaColor: 'blue',
      additionalPermanentCostCardIds: [prism.id],
    }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.blue).toBe(13)
    expect(seats[0].battlefieldCards.some((card: Card) => card.id === prism.id)).toBe(false)

    const relic = cardOnBattlefield("Dragonbroods' Relic")
    seats[0].battlefieldCards.push(relic, {
      id: 'tap-creature',
      ownerSeatId: 1,
      name: 'Bear',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '2',
      colors: [],
      keywords: [],
      rotation: 0,
    })
    expect(activate(seats, state, relic, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const dragonToken = seats[0].battlefieldCards.find((card: Card) =>
      card.name === 'Reliquary Dragon')
    expect(dragonToken).toMatchObject({
      power: 4,
      toughness: 4,
      colors: ['W', 'U', 'B', 'R', 'G'],
      keywords: ['Flying', 'Lifelink'],
    })
    expect(flatBattlefieldTriggers(seats, [{
      type: 'permanent-entered',
      cardId: dragonToken.id,
      seatId: 1,
      scryfallUri: 'manual:Reliquary Dragon token',
      typeLine: dragonToken.type_line,
    }], state).some((ability: Card) =>
      ability.sourceCardId === dragonToken.id
      && ability.targetKind === 'anyDamageTarget')).toBe(true)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'anyDamageTarget',
      candidateSeatIds: [1, 2],
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(37)
  })

  it('schedules Astrolabe’s draw for its controller’s next upkeep and animates Dire Mimic accurately', () => {
    const seats = [createSeat(), createSeat(2)]
    const state = createState()
    const astrolabe = cardOnBattlefield('Astrolabe')
    seats[0].battlefieldCards.push(astrolabe)
    expect(activate(seats, state, astrolabe, 0, { manaColor: 'red' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(state.delayedTriggers).toHaveLength(1)

    state.turnNumber = 2
    state.step = 'untap'
    state.activeSeatId = 1
    const advance = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advance.ok).toBe(true)
    Object.assign(state, advance.turnState)
    expect(state.step).toBe('upkeep')
    expect(state.stack.at(-1)?.label).toContain('delayed draw')
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
    expect(state.delayedTriggers).toHaveLength(0)

    const mimic = cardOnBattlefield('Dire Mimic')
    seats[0].battlefieldCards.push(mimic)
    seats[0].manaCounters.colorless = 20
    const mimicActivation = activate(seats, state, mimic, 1)
    expect(mimicActivation.ok, mimicActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.continuousEffects.some((effect: Card) =>
      effect.operation?.type === 'setTypeLine'
      && effect.operation.typeLine === 'Artifact Creature — Treasure Shapeshifter')).toBe(true)
    expect(state.continuousEffects.some((effect: Card) =>
      effect.operation?.type === 'setPowerToughness'
      && effect.operation.power === 5
      && effect.operation.toughness === 5)).toBe(true)
  })

  it('requires Blitzball’s legendary combat-damage condition and enters Dungeoneer’s Pack tapped', () => {
    const seats = [createSeat()]
    const state = createState()
    const blitzball = cardOnBattlefield('Blitzball')
    seats[0].battlefieldCards.push(blitzball)
    expect(activate(seats, state, blitzball, 1).ok).toBe(false)
    state.legendaryCreatureCombatDamageSeatIdsThisTurn = [{ seatId: 1, turnNumber: 1 }]
    expect(activate(seats, state, blitzball, 1).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(2)

    const pack = cardOnBattlefield("Dungeoneer's Pack")
    seats[0].handCards.push(pack)
    expect(castSpell(seats, state, 1, pack.id, getCardSpellDefinition(pack)!).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card: Card) => card.id === pack.id)?.rotation).toBe(90)
    const packPermanent = seats[0].battlefieldCards.find((card: Card) => card.id === pack.id)
    if (packPermanent) packPermanent.rotation = 0
    expect(activate(seats, state, packPermanent, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.initiativeSeatId).toBe(1)
    expect(seats[0].lifeTotal).toBe(43)
    expect(seats[0].battlefieldCards.some((card: Card) =>
      card.name === 'Treasure' && card.isToken === true)).toBe(true)
    expect(state.stack.some((item: Card) =>
      item.instructions?.some((instruction: Card) =>
        instruction.program?.[0]?.do === 'venture'))).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card: Card) =>
      card.isSystemDungeon === true && card.name === 'Undercity'))
      .toMatchObject({ dungeonRoom: 0, dungeonCompleted: false })
  })
})

const profilePromise = loadCommanderLegalProfiles().then((catalog) => {
  cards = catalog.profileCards
})

await profilePromise
