import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  activateLandAbility,
  castSpell,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'

const cohortNames = [
  'Sultai Banner', 'Sungrass Egg', 'Temur Banner', 'Terrarion', 'The Golden Throne',
  'The Mana Rig', 'Tooth of Ramos', 'Transmogrant Altar', 'Unstable Obelisk',
  'Urn of Godfire', 'Weather Maker', "Wizard's Rockets",
]

type Card = any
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
    targetCardId?: string
    targetSeatId?: number
    xValue?: number
    additionalPermanentCostCardIds?: string[]
    manaColor?: string
    manaColors?: string[]
  } = {},
) {
  return activateLandAbility(
    seats,
    state,
    1,
    source.id,
    abilityIndex,
    options.targetCardId,
    options.xValue,
    options.targetSeatId,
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
  )
}

async function loadCommanderLegalProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, cmc, mana_cost, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities
    FROM cards WHERE name IN (${escapedNames})
  `)
  const profiles = new Map<string, Set<string>>()
  const printings = new Set<string>()
  const legalPrintingIds: Array<{ id: string; name: string }> = []
  const profileCards = new Map<string, Card>()
  try {
    for (const row of result[0]?.values ?? []) {
      const [
        id, name, typeLine, cmc, manaCost, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, faceData, legalities,
      ] = row as Array<string | number | null>
      if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
      const faces = JSON.parse(String(faceData ?? '[]'))
      const profile = String(oracleText ?? faces.map((face: Card) =>
        face.oracle_text ?? '').join(' // '))
      const cardName = String(name)
      legalPrintingIds.push({ id: String(id), name: cardName })
      profiles.set(cardName, profiles.get(cardName) ?? new Set())
      profiles.get(cardName)?.add(profile)
      printings.add(cardName)
      if (!profileCards.has(cardName)) {
        profileCards.set(cardName, {
          id: String(id),
          scryfall_uri: `local-card:${String(id)}`,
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
        })
      }
    }
  } finally {
    database.close()
  }
  return { profiles, printings, legalPrintingIds, profileCards }
}

function queueEvents(seats: Seat[], state: State, events: any[] = []) {
  return queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)
}

describe('sacrifice-, counter-, and token-funded artifact mana slice 7', () => {
  it('audits every local Commander-legal profile, spell cost, and activated mode', async () => {
    const catalog = await loadCommanderLegalProfiles()
    cards = catalog.profileCards
    expect([...cards.keys()].sort()).toEqual([...cohortNames].sort())
    expect([...catalog.printings].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(catalog.profiles.get(name), name).toHaveProperty('size', 1)
      const card = cards.get(name)!
      expect(getCardSpellDefinition(card)?.permanentType, name).toBe('artifact')
      expect(getCardActivatedAbilityDefinition(card)?.activatedAbilities?.length, name)
        .toBeGreaterThan(0)
    }
    for (const printing of catalog.legalPrintingIds) {
      const card = { ...cards.get(printing.name)!, id: printing.id }
      expect(getCardSpellDefinition(card)?.permanentType, printing.name).toBe('artifact')
      expect(getCardActivatedAbilityDefinition(card)?.activatedAbilities?.length, printing.name)
        .toBeGreaterThan(0)
    }
  })

  it('restricts Sultai and Temur Banner colors and pays their matching draw costs', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    for (const [name, color] of [
      ['Sultai Banner', 'blue'],
      ['Temur Banner', 'red'],
    ] as Array<[string, string]>) {
      const seats = [createSeat()]
      const state = createState()
      const banner = cardOnBattlefield(name)
      seats[0].battlefieldCards.push(banner)
      expect(activate(seats, state, banner, 0, { manaColor: 'white' }).ok, name).toBe(false)
      expect(banner.rotation).toBe(0)
      expect(activate(seats, state, banner, 0, { manaColor: color }).ok, name).toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(seats[0].manaCounters[color]).toBe(21)
      expect(seats[0].battlefieldCards.some((card: Card) => card.id === banner.id)).toBe(true)

      seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      banner.rotation = 0
      const sacrifice = activate(seats, state, banner, 1)
      expect(sacrifice.ok, name).toBe(false)
      expect(banner.rotation).toBe(0)
      expect(seats[0].battlefieldCards.some((card: Card) => card.id === banner.id)).toBe(true)
      seats[0].manaCounters = { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 }
      expect(activate(seats, state, banner, 1).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[0].handCards).toHaveLength(1)
      expect(seats[0].battlefieldCards.some((card: Card) => card.id === banner.id)).toBe(false)
    }
  })

  it('pays Sungrass Egg, Terrarion, and Wizard’s Rockets costs and selects mana colors', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const eggSeats = [createSeat()]
    const eggState = createState()
    const egg = cardOnBattlefield('Sungrass Egg')
    eggSeats[0].battlefieldCards.push(egg)
    expect(activate(eggSeats, eggState, egg).ok).toBe(true)
    expect(eggState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(eggSeats[0].manaCounters.green).toBe(21)
    expect(eggSeats[0].manaCounters.white).toBe(21)
    expect(eggSeats[0].handCards).toHaveLength(1)
    expect(eggSeats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: egg.id }))

    const terrarionSeats = [createSeat()]
    const terrarionState = createState()
    const terrarion = cardOnBattlefield('Terrarion')
    terrarionSeats[0].handCards.push(terrarion)
    const terrarionSpell = getCardSpellDefinition(terrarion)
    expect(terrarionSpell?.entersTapped).toBe(true)
    expect(castSpell(terrarionSeats, terrarionState, 1, terrarion.id, terrarionSpell).ok).toBe(true)
    expect(resolveTopOfStack(terrarionSeats, terrarionState).ok).toBe(true)
    const enteredTerrarion = terrarionSeats[0].battlefieldCards.find((card: Card) =>
      card.id === terrarion.id)
    expect(enteredTerrarion?.rotation).toBe(90)
    enteredTerrarion.rotation = 0
    const terrarionActivation = activate(terrarionSeats, terrarionState, enteredTerrarion, 0, {
      manaColors: ['red', 'red'],
    })
    expect(terrarionActivation.ok).toBe(true)
    expect(terrarionActivation.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(terrarionSeats, terrarionState).ok).toBe(true)
    expect(terrarionSeats[0].handCards).toHaveLength(1)
    expect(terrarionState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(terrarionSeats[0].manaCounters.red).toBe(22)

    const rocketSeats = [createSeat()]
    const rocketState = createState()
    const rocketSpellCard = cardOnBattlefield("Wizard's Rockets")
    rocketSeats[0].handCards.push(rocketSpellCard)
    const rocketSpell = getCardSpellDefinition(rocketSpellCard)
    // RW5: printed at {1}; the {X} is the mana ability's.
    expect(rocketSpell).toMatchObject({
      manaCost: { generic: 1 },
      entersTapped: true,
    })
    expect(rocketSpell).not.toHaveProperty('variableManaCost')
    const castRockets = castSpell(rocketSeats, rocketState, 1, rocketSpellCard.id, rocketSpell, {
      }, [], {})
    expect(castRockets.ok).toBe(true)
    expect(resolveTopOfStack(rocketSeats, rocketState).ok).toBe(true)
    expect(rocketSeats[0].battlefieldCards.find((card: Card) =>
      card.id === rocketSpellCard.id)?.rotation).toBe(90)

    const secondRocket = {
      ...cardOnBattlefield("Wizard's Rockets"),
      id: '2d55bac1-57a6-4a2e-983e-57da019ce0e6',
    }
    rocketSeats[0].handCards.push(secondRocket)
    rocketSeats[0].manaCounters = {
      white: 0,
      blue: 0,
      black: 0,
      red: 0,
      green: 0,
      colorless: 0,
    }
    expect(castSpell(rocketSeats, rocketState, 1, secondRocket.id,
      getCardSpellDefinition(secondRocket), {}, [], {}).ok).toBe(false)
    rocketSeats[0].manaCounters = {
      white: 20,
      blue: 20,
      black: 20,
      red: 20,
      green: 20,
      colorless: 20,
    }
    expect(castSpell(rocketSeats, rocketState, 1, secondRocket.id,
      getCardSpellDefinition(secondRocket), {}, [], {}).ok).toBe(true)
    expect(resolveTopOfStack(rocketSeats, rocketState).ok).toBe(true)
    expect(rocketSeats[0].battlefieldCards.find((card: Card) =>
      card.id === secondRocket.id)?.rotation).toBe(90)

    const activationSeats = [createSeat()]
    const activationState = createState()
    const rockets = cardOnBattlefield("Wizard's Rockets")
    activationSeats[0].battlefieldCards.push(rockets)
    const rocketActivation = activate(activationSeats, activationState, rockets, 0, {
      xValue: 3,
      manaColors: ['black', 'green', 'black'],
    })
    expect(rocketActivation.ok).toBe(true)
    expect(rocketActivation.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(activationSeats, activationState).ok).toBe(true)
    expect(activationSeats[0].handCards).toHaveLength(1)
    expect(activationState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(activationSeats[0].manaCounters.black).toBe(22)
    expect(activationSeats[0].manaCounters.green).toBe(21)
    expect(activationSeats[0].battlefieldCards.some((card: Card) => card.id === rockets.id)).toBe(false)
  })

  it('sacrifices a creature for Golden Throne mana and replaces a life-total loss', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const throne = cardOnBattlefield('The Golden Throne')
    const creature = {
      id: 'throne-creature',
      name: 'Sacrifice creature',
      type_line: 'Creature — Human',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(throne, creature)
    expect(activate(seats, state, throne, 0, {
      additionalPermanentCostCardIds: [creature.id],
      manaColors: ['red', 'blue', 'red'],
    }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.red).toBe(22)
    expect(seats[0].manaCounters.blue).toBe(21)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: creature.id }))

    seats[0].lifeTotal = 0
    const result = performStateBasedActions(seats, state)
    expect(result.eliminatedSeatIds).not.toContain(1)
    expect(seats[0].lifeTotal).toBe(1)
    expect(seats[0].isEliminated).not.toBe(true)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: throne.id }))
  })

  it('creates Powerstones only for multicolored spells and bounds the Mana Rig selection', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const seats = [createSeat()]
    const state = createState()
    const rig = cardOnBattlefield('The Mana Rig')
    seats[0].battlefieldCards.push(rig)
    const cast = {
      id: 'multicolored-test-spell',
      name: 'Multicolored test spell',
      type_line: 'Instant',
      mana_cost: '{W}{U}',
      colors: ['W', 'U'],
      ownerSeatId: 1,
    }
    seats[0].handCards.push(cast)
    const spellCast = castSpell(seats, state, 1, cast.id, {
      speed: 'instant',
      manaCost: { generic: 0 },
      instructions: [],
    }, {}, getBattlefieldTriggeredAbilities)
    expect(spellCast.ok).toBe(true)
    expect(spellCast.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const powerstone = seats[0].battlefieldCards.find((card: Card) =>
      card.name === 'Powerstone')
    expect(powerstone).toMatchObject({
      rotation: 90,
      type_line: 'Token Artifact — Powerstone',
    })

    const monoSeats = [createSeat()]
    const monoState = createState()
    monoSeats[0].battlefieldCards.push(cardOnBattlefield('The Mana Rig'))
    const monoSpell = {
      id: 'monocolored-test-spell',
      name: 'Monocolored test spell',
      type_line: 'Instant',
      mana_cost: '{W}',
      colors: ['W'],
      ownerSeatId: 1,
    }
    monoSeats[0].handCards.push(monoSpell)
    const monoCast = castSpell(monoSeats, monoState, 1, monoSpell.id, {
      speed: 'instant',
      manaCost: { generic: 0 },
      instructions: [],
    }, {}, getBattlefieldTriggeredAbilities)
    expect(monoCast.ok).toBe(true)
    expect(monoCast.queuedTriggerCount ?? 0).toBe(0)

    const librarySeats = [createSeat()]
    const libraryState = createState()
    const libraryRig = cardOnBattlefield('The Mana Rig')
    librarySeats[0].battlefieldCards.push(libraryRig)
    librarySeats[0].mainDeck = ['below', 'one', 'two', 'three'].map((id) => ({
      id: `library-${id}`,
      name: id,
      type_line: 'Sorcery',
    }))
    const zeroXSeats = [createSeat()]
    const zeroXState = createState()
    const zeroXRig = cardOnBattlefield('The Mana Rig')
    zeroXSeats[0].battlefieldCards.push(zeroXRig)
    zeroXSeats[0].mainDeck = []
    expect(activate(zeroXSeats, zeroXState, zeroXRig, 0, { xValue: 0 }).ok).toBe(true)
    expect(resolveTopOfStack(zeroXSeats, zeroXState).ok).toBe(true)
    expect(zeroXSeats[0].mainDeck).toHaveLength(0)
    expect(zeroXRig.rotation).toBe(90)
    expect(activate(librarySeats, libraryState, libraryRig, 0, { xValue: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(librarySeats, libraryState).ok).toBe(true)
    expect(libraryState.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', max: 2 })
    expect(libraryState.pendingKeywordChoice?.decision?.options).toHaveLength(2)
    const first = libraryState.pendingKeywordChoice.decision.options[0].id
    expect(resolvePendingKeywordChoice(librarySeats, libraryState, 1, { values: [first] }).ok).toBe(true)
    expect(librarySeats[0].handCards).toHaveLength(1)
    expect(librarySeats[0].mainDeck[0].id).toBe('library-two')

    const twoCardSeats = [createSeat()]
    const twoCardState = createState()
    const twoCardRig = cardOnBattlefield('The Mana Rig')
    twoCardSeats[0].battlefieldCards.push(twoCardRig)
    twoCardSeats[0].mainDeck = ['bottom', 'one', 'two', 'three'].map((id) => ({
      id: `two-card-${id}`,
      name: id,
      type_line: 'Sorcery',
    }))
    expect(activate(twoCardSeats, twoCardState, twoCardRig, 0, { xValue: 3 }).ok).toBe(true)
    expect(resolveTopOfStack(twoCardSeats, twoCardState).ok).toBe(true)
    const [firstChoice, secondChoice] = twoCardState.pendingKeywordChoice.decision.options.map((card: any) => card.id)
    expect(resolvePendingKeywordChoice(twoCardSeats, twoCardState, 1, {
      values: [firstChoice, secondChoice],
    }).ok).toBe(true)
    expect(twoCardSeats[0].handCards).toHaveLength(2)
    expect(twoCardSeats[0].mainDeck).toHaveLength(2)
  })

  it('supports Tooth of Ramos, Transmogrant Altar, and legal removal targets', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const toothSeats = [createSeat()]
    const toothState = createState()
    const tooth = cardOnBattlefield('Tooth of Ramos')
    toothSeats[0].battlefieldCards.push(tooth)
    expect(activate(toothSeats, toothState, tooth, 0).ok).toBe(true)
    expect(toothState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(toothSeats[0].manaCounters.white).toBe(21)
    expect(tooth.rotation).toBe(90)
    expect(activate(toothSeats, toothState, tooth, 1).ok).toBe(true)
    expect(toothState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(toothSeats[0].manaCounters.white).toBe(22)
    expect(toothSeats[0].battlefieldCards.some((card: Card) => card.id === tooth.id)).toBe(false)

    const altarSeats = [createSeat()]
    const altarState = createState()
    const altar = cardOnBattlefield('Transmogrant Altar')
    const victim: any = { id: 'altar-victim', name: 'Creature', type_line: 'Creature — Human', ownerSeatId: 1 }
    altarSeats[0].battlefieldCards.push(altar, victim)
    expect(activate(altarSeats, altarState, altar, 0, {
      additionalPermanentCostCardIds: [victim.id],
    }).ok).toBe(true)
    expect(altarState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(altarSeats[0].manaCounters.colorless).toBe(23)
    altar.rotation = 0
    const secondCreature = { ...victim, id: 'altar-victim-two' }
    altarSeats[0].battlefieldCards.push(secondCreature)
    const tokenAbility = activate(altarSeats, altarState, altar, 1, {
      additionalPermanentCostCardIds: [secondCreature.id],
    })
    expect(tokenAbility.ok, tokenAbility.error).toBe(true)
    expect(resolveTopOfStack(altarSeats, altarState).ok).toBe(true)
    expect(altarSeats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Zombie',
      type_line: 'Token Artifact Creature — Zombie',
      power: 3,
      toughness: 3,
    }))

    const obeliskSeats = [createSeat()]
    const obeliskState = createState()
    const obelisk = cardOnBattlefield('Unstable Obelisk')
    const target = { id: 'target-permanent', name: 'Target land', type_line: 'Basic Land — Island' }
    const nonpermanent = { id: 'not-permanent', name: 'Instant', type_line: 'Instant' }
    obeliskSeats[0].battlefieldCards.push(obelisk, target)
    expect(activate(obeliskSeats, obeliskState, obelisk, 1, {
      targetCardId: nonpermanent.id,
    }).ok).toBe(false)
    expect(obelisk.rotation).toBe(0)
    expect(activate(obeliskSeats, obeliskState, obelisk, 1, {
      targetCardId: target.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(obeliskSeats, obeliskState).ok).toBe(true)
    expect(obeliskSeats[0].battlefieldCards.some((card: Card) => card.id === target.id)).toBe(false)
  })

  it('restricts Urn of Godfire targets and Weather Maker counter payments', async () => {
    cards = (await loadCommanderLegalProfiles()).profileCards
    const urnSeats = [createSeat()]
    const urnState = createState()
    const urn = cardOnBattlefield('Urn of Godfire')
    const artifact = { id: 'target-artifact', name: 'Artifact', type_line: 'Artifact' }
    const enchantment = { id: 'target-enchantment', name: 'Enchantment' + '', type_line: 'Enchantment' }
    urnSeats[0].battlefieldCards.push(urn, artifact, enchantment)
    expect(activate(urnSeats, urnState, urn, 0, { manaColor: 'green' }).ok).toBe(true)
    expect(urnState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(urnSeats[0].manaCounters.green).toBe(21)
    expect(activate(urnSeats, urnState, urn, 1, {
      targetCardId: artifact.id,
    }).ok).toBe(false)
    expect(urn.rotation).toBe(0)
    const urnDestroy = activate(urnSeats, urnState, urn, 1, {
      targetCardId: enchantment.id,
    })
    expect(urnDestroy.ok, urnDestroy.error).toBe(true)
    expect(urnState.stack.at(-1)?.instructions).toContainEqual(legacy({
      type: 'destroyPermanent',
      targetCardId: enchantment.id,
      targetFilter: 'creatureOrEnchantment',
    }))
    expect(resolveTopOfStack(urnSeats, urnState).ok).toBe(true)
    expect(urnSeats[0].battlefieldCards.some((card: Card) => card.id === enchantment.id)).toBe(false)

    const weatherSeats = [createSeat()]
    const weatherState = createState()
    const weather = cardOnBattlefield('Weather Maker')
    weatherSeats[0].battlefieldCards.push(weather)
    const land = { id: 'landfall-forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    weatherSeats[0].battlefieldCards.push(land)
    expect(queueEvents(weatherSeats, weatherState, [{
      type: 'permanent-entered',
      cardId: land.id,
      seatId: 1,
      name: land.name,
      scryfallUri: 'local-card:forest',
      typeLine: land.type_line,
    }])).toBe(1)
    expect(resolveTopOfStack(weatherSeats, weatherState).ok).toBe(true)
    expect(weather.chargeCounters).toBe(1)
    const opponent = createSeat(2)
    weatherSeats.push(opponent)
    const opponentLand = {
      id: 'opponent-landfall-forest',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
    }
    opponent.battlefieldCards.push(opponentLand)
    expect(queueEvents(weatherSeats, weatherState, [{
      type: 'permanent-entered',
      cardId: opponentLand.id,
      seatId: 2,
      name: opponentLand.name,
      scryfallUri: 'local-card:forest',
      typeLine: opponentLand.type_line,
    }])).toBe(0)
    expect(weather.chargeCounters).toBe(1)
    expect(activate(weatherSeats, weatherState, weather, 0, {
      manaColor: 'blue',
    }).ok).toBe(true)
    expect(weatherState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(weatherSeats[0].manaCounters.blue).toBe(21)
    weather.rotation = 0
    expect(activate(weatherSeats, weatherState, weather, 1).ok).toBe(false)
    expect(weather.chargeCounters).toBe(1)
    expect(weather.rotation).toBe(0)
    weather.chargeCounters = 3
    expect(activate(weatherSeats, weatherState, weather, 1).ok).toBe(true)
    expect(weather.chargeCounters).toBe(1)
    expect(weatherState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(weatherSeats[0].manaCounters.colorless).toBe(22)
    weather.rotation = 0
    weather.chargeCounters = 3
    const victim: any = { id: 'weather-victim', name: 'Creature', type_line: 'Creature — Bear' }
    const nonDamageTarget = { id: 'weather-artifact', name: 'Artifact', type_line: 'Artifact' }
    weatherSeats[0].battlefieldCards.push(victim)
    weatherSeats[0].battlefieldCards.push(nonDamageTarget)
    expect(activate(weatherSeats, weatherState, weather, 2, {
      targetCardId: nonDamageTarget.id,
    }).ok).toBe(false)
    expect(activate(weatherSeats, weatherState, weather, 2, {
      targetCardId: victim.id,
    }).ok).toBe(true)
    expect(weather.chargeCounters ?? 0).toBe(0)
    expect(resolveTopOfStack(weatherSeats, weatherState).ok).toBe(true)
    expect(victim.damageMarked).toBe(3)
  })
})
