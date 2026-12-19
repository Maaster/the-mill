import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { asExecuted, compiled, legacy, onStack } from './support/compiled'
import {
  CHARACTERISTIC_LAYERS,
  activateLandAbility,
  activateKeywordAbility,
  applyReplacementEffects,
  castSpell,
  cycleCard,
  discardMadnessCard,
  deriveCardCharacteristics,
  expireEndOfTurnEffects,
  getBasicLandManaColor,
  getLandManaOptions,
  getLandRulesDefinition,
  performStateBasedActions,
  playBasicLand,
  putObjectOnStack,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  resolveMadness,
  resolveWardPayment,
  sanitizeRulesRuntimeState,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import {
  getCardLandRulesDefinition,
  getCardLandRulesDefinitions,
  getBattlefieldTriggeredAbilities,
  getCardHexproofFromQualities,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
  getCardSpellSummary,
} from '../server/card-rules.mjs'
import {
  advanceCombatStep,
  beginTurn,
  declareBlocker,
  passPriority,
} from '../server/combat-rules.mjs'
import { moveCardToBattlefield, moveCardToHand } from '../server/table/card-movement.mjs'
import {
  matchesCyclingSearch,
  resolveInspection,
  resolveLandcycling,
} from '../server/table/library-actions.mjs'
import { hasCreatureSubtype, sharesCreatureType } from '../server/rules-characteristics.mjs'

function createSeats(): any {
  return [
    {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      mainDeck: [{ name: 'One' }, { name: 'Two' }],
      handCards: [],
      handCount: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [],
      graveyardCards: [],
      graveyardCount: 0,
    },
    {
      id: 2,
      resumeToken: 'two',
      lifeTotal: 40,
      mainDeck: [{ name: 'Three' }, { name: 'Four' }],
      handCards: [],
      handCount: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [],
      graveyardCards: [],
      graveyardCount: 0,
    },
  ]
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

function createRulesLandCard(
  id: string,
  name: string,
  typeLine: string,
  producedMana: string[],
  oracleText: string,
  keywords: string[] = [],
) {
  const card = {
    id,
    name,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    keywords,
    keywordCosts: {},
    produced_mana: producedMana,
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

describe('rules interaction infrastructure (part 3)', () => {
  it('rechecks Plaza of Harmony Gates when its life-gain trigger resolves', () => {
    const seats = createSeats()
    seats[0].lifeTotal = 40
    const plaza = createRulesLandCard(
      'plaza-resolution-check',
      'Plaza of Harmony',
      'Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      'This land enters the battlefield tapped unless you control two or more Gates.\nWhen this land enters, if you control two or more Gates, you gain 3 life.\n{T}: Add {C}.\n{T}: Add one mana of any type that a Gate you control could produce.',
    )
    seats[0].battlefieldCards.push(
      createRulesLandCard('gate-resolution-1', 'Gate One', 'Land — Gate', ['U'], '{T}: Add {U}.'),
      createRulesLandCard('gate-resolution-2', 'Gate Two', 'Land — Gate', ['W'], '{T}: Add {W}.'),
    )
    seats[0].handCards.push(plaza)
    seats[0].handCount = 1
    const state = createTurnState()
    playBasicLand(seats, state, 1, plaza.id)
    const event = {
      type: 'permanent-entered',
      cardId: plaza.id,
      seatId: 1,
      scryfallUri: 'manual:plaza-resolution-check',
      typeLine: plaza.type_line,
      keywords: [],
    }

    expect(queueTriggeredAbilities(
      seats,
      state,
      [event],
      flatBattlefieldTriggers(seats, [event], state),
    )).toBe(1)
    seats[0].battlefieldCards.splice(
      seats[0].battlefieldCards.findIndex((card) => card.id === 'gate-resolution-2'),
      1,
    )
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(40)
  })

  it("gains life from Seraph Sanctuary for its entry and its controller's Angels", () => {
    const seats = createSeats()
    seats[0].lifeTotal = 40
    const sanctuary = createRulesLandCard(
      'seraph-sanctuary-test',
      'Seraph Sanctuary',
      'Land',
      ['C'],
      'When this land enters, you gain 1 life.\nWhenever an Angel you control enters, you gain 1 life.\n{T}: Add {C}.',
    )
    seats[0].handCards.push(sanctuary)
    seats[0].handCount = 1
    const state = createTurnState()
    playBasicLand(seats, state, 1, sanctuary.id)
    const sanctuaryEvent = {
      type: 'permanent-entered',
      cardId: sanctuary.id,
      seatId: 1,
      scryfallUri: 'manual:seraph-sanctuary-test',
      typeLine: sanctuary.type_line,
      keywords: [],
    }
    expect(queueTriggeredAbilities(
      seats,
      state,
      [sanctuaryEvent],
      flatBattlefieldTriggers(seats, [sanctuaryEvent], state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)

    const angel = {
      id: 'own-angel',
      name: 'Test Angel',
      type_line: 'Creature — Angel',
      keywords: [],
    }
    seats[0].battlefieldCards.push(angel)
    const ownAngelEvent = {
      type: 'permanent-entered',
      cardId: angel.id,
      seatId: 1,
      scryfallUri: 'manual:own-angel',
      typeLine: angel.type_line,
      keywords: [],
    }
    expect(queueTriggeredAbilities(
      seats,
      state,
      [ownAngelEvent],
      flatBattlefieldTriggers(seats, [ownAngelEvent], state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(42)

    const opponentAngel = {
      id: 'opponents-angel',
      name: 'Opponent Angel',
      type_line: 'Creature — Angel',
      keywords: [],
    }
    seats[1].battlefieldCards.push(opponentAngel)
    const opponentAngelEvent = {
      type: 'permanent-entered',
      cardId: opponentAngel.id,
      seatId: 2,
      scryfallUri: 'manual:opponents-angel',
      typeLine: opponentAngel.type_line,
      keywords: [],
    }
    expect(queueTriggeredAbilities(
      seats,
      state,
      [opponentAngelEvent],
      flatBattlefieldTriggers(seats, [opponentAngelEvent], state),
    )).toBe(0)
    expect(seats[0].lifeTotal).toBe(42)
  })

  it.each([
    {
      keyword: 'Scry',
      oracleText: 'When this land enters, scry 1.',
      inspection: 'scry',
      placement: 'bottom',
    },
    {
      keyword: 'Surveil',
      oracleText: 'When this land enters, surveil 1. (Look at the top card of your library. You may put that card into your graveyard.)',
      inspection: 'surveil',
      placement: 'graveyard',
    },
  ])('queues and resolves a land $inspection trigger with matching keyword metadata', (definition) => {
    const seats = createSeats()
    const land = createRulesLandCard(
      `inspection-land-${definition.inspection}`,
      'Test Inspection Land',
      'Land',
      ['U'],
      `${definition.oracleText}\n{T}: Add {U}.`,
      [definition.keyword],
    )
    seats[0].handCards.push(land)
    seats[0].handCount = 1
    seats[0].mainDeck = [{ id: 'top-card', name: 'Top Card', type_line: 'Sorcery' }]
    const state = createTurnState()
    const play = playBasicLand(seats, state, 1, land.id)
    const event = {
      type: 'permanent-entered',
      cardId: land.id,
      seatId: 1,
      scryfallUri: `manual:${definition.inspection}-land`,
      typeLine: land.type_line,
      keywords: land.keywords,
    }
    const abilities = flatBattlefieldTriggers(seats, [event], state)

    expect(land.landRulesDefinition?.triggeredAbility?.instructions).toMatchObject([
      legacy({ type: definition.inspection, seatId: 'controller', count: 1 }),
    ])
    expect(play.ok).toBe(true)
    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({
      ok: true,
      pendingInspectionChoice: true,
    })
    expect(seats[0].pendingInspection).toBe(definition.inspection)
    expect(resolveInspection(seats[0], [definition.placement], [0]).ok).toBe(true)
    if (definition.inspection === 'surveil') {
      expect(seats[0].graveyardCards[0].id).toBe('top-card')
    } else {
      expect(seats[0].mainDeck[0].id).toBe('top-card')
    }
  })

  it('plays one basic land from hand during the active main phase only once per turn', () => {
    const seats = createSeats()
    const island = { id: 'island', name: 'Island', type_line: 'Basic Land — Island' }
    const secondIsland = { id: 'second-island', name: 'Island', type_line: 'Basic Land — Island' }
    seats[0].handCards.push(island, secondIsland)
    seats[0].handCount = 2
    const state = createTurnState()

    expect(playBasicLand(seats, { ...state, step: 'upkeep' }, 1, island.id).ok).toBe(false)
    const result = playBasicLand(seats, state, 1, island.id, { x: 24, y: 38 })

    expect(result).toMatchObject({ ok: true, cardName: 'Island', manaColor: 'blue' })
    expect(seats[0].handCards).toEqual([secondIsland])
    expect(seats[0].handCount).toBe(1)
    expect(seats[0].battlefieldCards[0]).toMatchObject({
      id: 'island',
      rotation: 0,
      x: 24,
      y: 38,
    })
    expect(state.landPlayUsedThisTurn).toBe(true)
    expect(playBasicLand(seats, state, 1, secondIsland.id)).toEqual({
      ok: false,
      error: 'You have already played a land this turn.',
    })
  })

  it('requires priority and an empty stack to play a land', () => {
    const seats = createSeats()
    const island = { id: 'island', name: 'Island', type_line: 'Basic Land — Island' }
    seats[0].handCards.push(island)
    seats[0].handCount = 1
    const state = createTurnState()

    expect(playBasicLand(seats, { ...state, prioritySeatId: 2 }, 1, island.id)).toEqual({
      ok: false,
      error: 'Only the player with priority can play a land.',
    })
    expect(playBasicLand(seats, {
      ...state,
      stack: [{ id: 'spell', kind: 'spell' }],
    }, 1, island.id)).toEqual({
      ok: false,
      error: 'Lands can only be played during your main phase with priority and an empty stack.',
    })
    expect(seats[0].handCards).toEqual([island])
  })

  it('taps a basic land for mana and spends that mana when casting a spell', () => {
    const seats = createSeats()
    const mountain = {
      id: 'mountain',
      name: 'Mountain',
      type_line: 'Basic Land — Mountain',
      rotation: 0,
    }
    const shock = {
      id: 'shock',
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
    }
    seats[0].battlefieldCards.push(mountain)
    seats[0].handCards.push(shock)
    seats[0].handCount = 1
    const state = createTurnState()

    const activation = tapBasicLandForMana(seats, state, 1, mountain.id)
    const cast = castSpell(seats, state, 1, shock.id, getCardSpellDefinition(shock), { targetSeatId: 2 })

    expect(activation).toMatchObject({
      ok: true,
      cardName: 'Mountain',
      manaColor: 'red',
      events: expect.arrayContaining([expect.objectContaining({
        type: 'mana-produced',
        sourceCardId: mountain.id,
        manaColors: ['red'],
        isBasicLand: true,
      })]),
    })
    expect(mountain.rotation).toBe(90)
    expect(cast.ok).toBe(true)
    expect(seats[0].manaCounters.red).toBe(0)
    expect(seats[0].handCards).toHaveLength(0)
    expect(state.stack).toHaveLength(1)
    expect(tapBasicLandForMana(seats, state, 1, mountain.id)).toEqual({
      ok: false,
      error: 'That basic land is already tapped.',
    })
  })

  it('adds a bundled mana production from a supported land ability', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'tundra',
      'Tundra',
      'Land — Plains Island',
      ['W', 'U'],
      '{T}: Add {W}{U}.',
    )
    seats[0].battlefieldCards.push(land)

    const activation = tapBasicLandForMana(seats, createTurnState(), 1, land.id, undefined, 0)

    expect(activation).toEqual({
      ok: true,
      cardName: 'Tundra',
      manaColors: ['white', 'blue'],
      events: expect.arrayContaining([expect.objectContaining({
        type: 'mana-produced',
        sourceCardId: land.id,
        manaColors: ['white', 'blue'],
        isLandAbility: true,
      })]),
    })
    expect(seats[0].manaCounters.white).toBe(1)
    expect(seats[0].manaCounters.blue).toBe(1)
  })

  it('supports a mana ability that sacrifices its land to add one mana of any color', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'sacrifice-mana-land',
      'Sacrifice Mana Land',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      '{T}, Sacrifice this land: Add one mana of any color.',
    )
    seats[0].battlefieldCards.push(land)
    const state = createTurnState()

    expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 2)).toMatchObject({
      ok: true,
      manaColor: 'black',
      sacrificed: land.name,
      event: { type: 'permanent-sacrificed' },
    })
    expect(seats[0].manaCounters.black).toBe(1)
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: land.id }))
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: land.id }))
  })

  it('supports charge-counter costs and an added mana skip-next-untap restriction', () => {
    const seats = createSeats()
    const energyDepot: any = createRulesLandCard(
      'charge-counter-land',
      'Charge Counter Land',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      '{T}, Remove a charge counter from this land: Add one mana of any color.',
    )
    energyDepot.chargeCounters = 1
    seats[0].battlefieldCards.push(energyDepot)
    expect(tapBasicLandForMana(
      seats,
      createTurnState(),
      1,
      energyDepot.id,
      undefined,
      2,
    )).toMatchObject({ ok: true, manaColor: 'black' })
    expect(energyDepot.chargeCounters).toBe(0)

    const depletedLand: any = createRulesLandCard(
      'depleted-land',
      'Depleted Land',
      'Land',
      ['B', 'R'],
      "{T}: Add {B} or {R}. This land doesn't untap during your next untap step.",
    )
    seats[0].battlefieldCards.push(depletedLand)
    expect(tapBasicLandForMana(
      seats,
      createTurnState(),
      1,
      depletedLand.id,
      undefined,
      0,
    )).toMatchObject({ ok: true, manaColor: 'black' })
    expect(depletedLand.doesNotUntapNextTurn).toBe(true)
  })

  it('adds one chosen-color mana per other Gate for Baldur’s Gate', () => {
    const seats = createSeats()
    const gate = createRulesLandCard(
      'baldurs-gate',
      "Baldur's Gate",
      'Land — Gate',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      '{T}: Add {C}.\n{2}, {T}: Add X mana of any one color, where X is the number of other Gates you control.',
    )
    const otherGate = { id: 'other-gate', type_line: 'Land — Gate' }
    seats[0].battlefieldCards.push(gate, otherGate)
    seats[0].manaCounters.colorless = 2

    expect(tapBasicLandForMana(
      seats,
      createTurnState(),
      1,
      gate.id,
      undefined,
      2,
    )).toMatchObject({ ok: true, manaColor: 'blue' })
    expect(seats[0].manaCounters.blue).toBe(1)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('selects one mana output from a land ability with alternatives', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'choice-land',
      'Choice Land',
      'Land',
      ['W', 'U'],
      '({T}: Add {W} or {U}.)',
    )
    seats[0].battlefieldCards.push(land)
    const state = createTurnState()

    expect(tapBasicLandForMana(seats, state, 1, land.id)).toMatchObject({ ok: false })
    const activation = tapBasicLandForMana(seats, state, 1, land.id, undefined, 1)

    expect(activation).toMatchObject({
      ok: true,
      cardName: 'Choice Land',
      manaColor: 'blue',
      events: expect.arrayContaining([expect.objectContaining({
        type: 'mana-produced',
        sourceCardId: land.id,
        manaColors: ['blue'],
      })]),
    })
    expect(seats[0].manaCounters.white).toBe(0)
    expect(seats[0].manaCounters.blue).toBe(1)
  })

  it('rejects a sorcery during an opponent main phase even when its caster has priority', () => {
    const seats = createSeats()
    const card = {
      id: 'divination',
      name: 'Divination',
      type_line: 'Sorcery',
      scryfall_uri: 'https://scryfall.com/card/plst/M19-51/divination',
    }
    seats[0].handCards.push(card)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.green = 2
    const state = {
      ...createTurnState(),
      activeSeatId: 2,
      prioritySeatId: 1,
      step: 'postcombatMain',
    }

    const cast = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card))

    expect(cast).toEqual({
      ok: false,
      error: 'Sorcery-speed spells require your main phase and an empty stack.',
    })
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].manaCounters).toMatchObject({ blue: 1, green: 2 })
  })

  it('casts Divination, pays its colored and generic costs, and draws two cards on resolution', () => {
    const seats = createSeats()
    const card = {
      id: 'divination',
      name: 'Divination',
      type_line: 'Sorcery',
      scryfall_uri: 'https://scryfall.com/card/plst/M19-51/divination?utm_source=api',
    }
    seats[0].handCards.push(card)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.green = 2
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card))
    const responsePass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, responsePass.turnState, 2)

    expect(cast.ok).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ blue: 0, green: 0 })
    expect(seats[0].handCount).toBe(2)
    expect(seats[0].handCards.map((item) => item.name)).toEqual(expect.arrayContaining(['One', 'Two']))
    expect(seats[0].graveyardCards[0]).toEqual(card)
    expect(resolution.turnState.stack).toHaveLength(0)
  })

  it('resolves Grizzly Bears onto the battlefield instead of sending it to the graveyard', () => {
    const seats = createSeats()
    const bears = {
      id: 'bears',
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      scryfall_uri: 'https://scryfall.com/card/slz/77/grizzly-bears',
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(bears)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 2
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, bears.id, getCardSpellDefinition(bears))
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(cast.ok).toBe(true)
    expect(seats[0].battlefieldCards[0]).toMatchObject({
      ...bears,
      enteredTurnNumber: 1,
      isFlipped: false,
      rotation: 0,
    })
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'permanent-entered',
      cardId: bears.id,
      cardName: bears.name,
    }))
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'spell-resolved',
      destination: 'battlefield',
    }))
  })

  it('casts and resolves a vanilla creature without a card-specific spell definition', () => {
    const seats = createSeats()
    const vanillaCreature = {
      id: 'vanilla-bear',
      name: 'Vanilla Bear',
      type_line: 'Creature — Bear',
      scryfall_uri: 'https://scryfall.com/card/test/6/vanilla-bear',
      mana_cost: '{1}{G}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: '',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(vanillaCreature)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    const definition = getCardSpellDefinition(vanillaCreature)

    const cast = castSpell(seats, state, 1, vanillaCreature.id, definition)
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(definition).toMatchObject({
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 1, green: 1 },
      instructions: [],
    })

    expect(cast.ok).toBe(true)
    expect(seats[0].battlefieldCards[0]).toMatchObject({
      name: 'Vanilla Bear',
      power: '2',
      toughness: '2',
    })
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'spell-resolved',
      destination: 'battlefield',
    }))
  })

  it('casts a single-face catalog creature when card_faces is omitted', () => {
    const card = {
      id: 'catalog-creature',
      name: 'Catalog Creature',
      type_line: 'Creature — Bird',
      scryfall_uri: 'https://scryfall.com/card/test/1/catalog-creature',
      mana_cost: '{1}{W}',
      keywords: ['Flying'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Flying',
      power: '2',
      toughness: '2',
    }
    const seats = createSeats()
    seats[0].handCards.push(card)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(getCardSpellDefinition(card)).toMatchObject({
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 1, white: 1 },
    })
    expect(castSpell(seats, state, 1, card.id, getCardSpellDefinition(card)).ok).toBe(true)
  })

  it('requires and spends a selected color for each hybrid mana symbol', () => {
    const seats = createSeats()
    const creature = {
      id: 'hybrid-creature',
      name: 'Hybrid Creature',
      type_line: 'Creature — Bird',
      mana_cost: '{1}{W/U}',
      keywords: ['Flying'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Flying',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(creature)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    const definition = getCardSpellDefinition(creature)
    const state = createTurnState()

    expect(definition).toMatchObject({
      manaCost: { generic: 1 },
      hybridManaSymbols: [{ options: ['white', 'blue'] }],
    })
    expect(castSpell(seats, state, 1, creature.id, definition).ok).toBe(false)
    expect(castSpell(seats, state, 1, creature.id, definition, {}, [], {
      hybridManaPayments: ['blue'],
    }).ok).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
  })

  it('allows monocolored hybrid symbols to be paid with their generic alternative', () => {
    const seats = createSeats()
    const creature = {
      id: 'monocolored-hybrid-creature',
      name: 'Monocolored Hybrid Creature',
      type_line: 'Creature — Elf',
      mana_cost: '{2/W}{U}',
      keywords: ['Flying'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Flying',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(creature)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 2
    const definition = getCardSpellDefinition(creature)

    expect(definition).toMatchObject({
      hybridManaSymbols: [{ options: ['white'], genericAmount: 2 }],
    })
    expect(castSpell(seats, createTurnState(), 1, creature.id, definition, {}, [], {
      hybridManaPayments: ['generic'],
    }).ok).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
  })

  it('casts and resolves a creature with only supported keyword abilities', () => {
    const seats = createSeats()
    const keywordCreature = {
      id: 'keyword-creature',
      name: 'Keyword Creature',
      type_line: 'Creature — Bird',
      scryfall_uri: 'https://scryfall.com/card/test/8/keyword-creature',
      mana_cost: '{1}{W}',
      keywords: ['Flying', 'Lifelink'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Flying, lifelink',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(keywordCreature)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    const definition = getCardSpellDefinition(keywordCreature)

    const cast = castSpell(seats, state, 1, keywordCreature.id, definition)
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(definition).toMatchObject({
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 1, white: 1 },
      instructions: [],
    })
    expect(cast.ok).toBe(true)
    expect(seats[0].battlefieldCards[0]).toMatchObject({
      name: 'Keyword Creature',
      keywords: ['Flying', 'Lifelink'],
    })
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'spell-resolved',
      destination: 'battlefield',
    }))
  })

  it('casts a keyword-only Morph creature using its imported Morph cost', () => {
    const seats = createSeats()
    const morphCreature = {
      id: 'morph-creature',
      name: 'Morph Creature',
      type_line: 'Creature — Beast',
      mana_cost: '{1}{G}',
      keywords: ['Morph'],
      keywordValues: {},
      keywordCosts: { Morph: { generic: 3 } },
      oracle_text: 'Morph {3}',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(morphCreature)
    seats[0].handCount = 1
    seats[0].manaCounters.colorless = 3
    const definition = getCardSpellDefinition(morphCreature)
    const state = createTurnState()

    expect(definition?.morphCost).toEqual({ generic: 3 })
    const cast = castSpell(seats, state, 1, morphCreature.id, definition, {}, [], { morph: true })

    expect(cast.ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('applies flash timing to a keyword-only creature without a card-specific definition', () => {
    const seats = createSeats()
    const flashCreature = {
      id: 'flash-creature',
      name: 'Flash Creature',
      type_line: 'Creature — Insect',
      scryfall_uri: 'https://scryfall.com/card/test/9/flash-creature',
      mana_cost: '{G}',
      keywords: ['Flash'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Flash',
      card_faces: [],
      power: '1',
      toughness: '1',
    }
    seats[0].handCards.push(flashCreature)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 1
    const state = {
      ...createTurnState(),
      activeSeatId: 2,
      prioritySeatId: 1,
      step: 'combatDamage',
      stack: [{
        id: 'opponent-spell',
        kind: 'spell',
        controllerSeatId: 2,
        label: 'Opponent spell',
        targets: [],
        instructions: [],
      }],
    }

    const definition = getCardSpellDefinition(flashCreature)
    const cast = castSpell(seats, state, 1, flashCreature.id, definition)

    expect(getCardSpellSummary(flashCreature)).toEqual({ speed: 'sorcery', flash: true })
    expect(cast.ok).toBe(true)
    expect(state.stack.at(-1)).toMatchObject({
      kind: 'spell',
      permanentType: 'creature',
      cardSnapshot: flashCreature,
    })
  })

  it('casts a keyword-only creature when its Oracle text includes supported reminder text', () => {
    const seats = createSeats()
    const wardCreature = {
      id: 'ward-creature',
      name: 'Ward Creature',
      type_line: 'Creature — Bird',
      mana_cost: '{1}{W}',
      keywords: ['Ward'],
      keywordValues: { Ward: 2 },
      keywordCosts: {},
      oracle_text: 'Ward {2} (Whenever this creature becomes the target of a spell or ability an opponent controls, counter it unless that player pays {2}.)',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(wardCreature)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const definition = getCardSpellDefinition(wardCreature)
    const cast = castSpell(seats, state, 1, wardCreature.id, definition)

    expect(definition).toMatchObject({
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { white: 1, generic: 1 },
    })
    expect(cast.ok).toBe(true)
  })

  it('keeps artifact creatures on the generic creature casting path', () => {
    const ornithopter = {
      id: 'ornithopter',
      name: 'Ornithopter',
      type_line: 'Artifact Creature — Thopter',
      mana_cost: '{0}',
      keywords: ['Flying'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Flying',
      card_faces: [],
      power: '0',
      toughness: '2',
    }

    expect(getCardSpellDefinition(ornithopter)).toMatchObject({
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 0 },
      instructions: [],
    })
  })

  it('allows a creature with flash to be cast at instant speed', () => {
    const seats = createSeats()
    const ambushViper = {
      id: 'ambush-viper',
      name: 'Ambush Viper',
      type_line: 'Creature — Snake',
      scryfall_uri: 'https://scryfall.com/card/isd/165/ambush-viper',
      keywords: ['Flash', 'Deathtouch'],
      power: '2',
      toughness: '1',
    }
    seats[0].handCards.push(ambushViper)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 1
    expect(getCardSpellSummary(ambushViper)).toEqual({ speed: 'sorcery', flash: true })
    const state = {
      ...createTurnState(),
      activeSeatId: 2,
      prioritySeatId: 1,
      step: 'combatDamage',
      stack: [{
        id: 'opponent-spell',
        kind: 'spell',
        controllerSeatId: 2,
        label: 'Opponent spell',
        targets: [],
        instructions: [],
      }],
    }

    const cast = castSpell(seats, state, 1, ambushViper.id, getCardSpellDefinition(ambushViper))

    expect(cast.ok).toBe(true)
    expect(state.stack.at(-1)).toMatchObject({
      kind: 'spell',
      permanentType: 'creature',
      cardSnapshot: ambushViper,
    })
    expect(seats[0].handCards).toHaveLength(0)
  })

  it('does not allow a creature without flash to be cast outside a sorcery window', () => {
    const seats = createSeats()
    const bears = {
      id: 'bears',
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      scryfall_uri: 'https://scryfall.com/card/slz/77/grizzly-bears',
    }
    seats[0].handCards.push(bears)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 1
    const state = { ...createTurnState(), step: 'combatDamage' }

    const cast = castSpell(seats, state, 1, bears.id, getCardSpellDefinition(bears))

    expect(cast).toEqual({
      ok: false,
      error: 'Sorcery-speed spells require your main phase and an empty stack.',
    })
    expect(seats[0].handCards).toEqual([bears])
    expect(state.stack).toHaveLength(0)
  })

  it('triggers prowess for your noncreature spell and gives the creature +1/+1 until end of turn', () => {
    const seats = createSeats()
    const swiftspear = {
      id: 'swiftspear',
      name: 'Monastery Swiftspear',
      type_line: 'Creature — Human Monk',
      scryfall_uri: 'https://scryfall.com/card/ktk/118/monastery-swiftspear',
      keywords: ['Haste', 'Prowess'],
      power: '1',
      toughness: '2',
    }
    const shock = {
      id: 'shock',
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
    }
    seats[0].battlefieldCards.push(swiftspear)
    seats[0].handCards.push(shock)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      shock.id,
      getCardSpellDefinition(shock),
      { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities,
    )

    expect(cast.ok).toBe(true)
    expect(cast.queuedTriggerCount).toBe(1)
    expect(state.stack.at(-1)).toMatchObject({
      kind: 'triggeredAbility',
      sourceCardId: swiftspear.id,
      label: "Monastery Swiftspear's prowess",
    })
    const firstPass = passPriority(seats, state, 1, getBattlefieldTriggeredAbilities)
    const prowessResolution = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(prowessResolution.stackObject.kind).toBe('triggeredAbility')
    expect(deriveCardCharacteristics(swiftspear, state.continuousEffects, seats)).toMatchObject({
      power: 2,
      toughness: 3,
    })
    expect(state.stack).toHaveLength(1)
  })

  it('queues and resolves Elvish Visionary’s enter-the-battlefield draw trigger', () => {
    const seats = createSeats()
    const visionary = {
      id: 'visionary',
      name: 'Elvish Visionary',
      type_line: 'Creature — Elf Shaman',
      scryfall_uri: 'https://scryfall.com/card/hoc/206/elvish-visionary',
      power: '1',
      toughness: '1',
    }
    seats[0].handCards.push(visionary)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 2
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, visionary.id, getCardSpellDefinition(visionary))
    const firstPass = passPriority(seats, state, 1)
    const creatureResolution = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(cast.ok).toBe(true)
    expect(creatureResolution.queuedTriggerCount).toBe(1)
    expect(creatureResolution.turnState.stack.at(-1)).toMatchObject({
      kind: 'triggeredAbility',
      sourceCardId: visionary.id,
      label: 'Elvish Visionary enters',
    })
    expect(seats[0].battlefieldCards).toHaveLength(1)
    expect(seats[0].handCount).toBe(0)

    const triggerPass = passPriority(seats, creatureResolution.turnState, 1)
    const triggerResolution = passPriority(
      seats,
      triggerPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(triggerResolution.stackObject.label).toBe('Elvish Visionary enters')
    expect(seats[0].handCount).toBe(1)
    expect(seats[0].handCards[0].name).toBe('Two')
  })

  it('compiles and resolves a generic creature enter-and-draw trigger', () => {
    const seats = createSeats()
    const blossoms = {
      id: 'blossoms',
      name: 'Wall of Blossoms',
      type_line: 'Creature — Plant Wall',
      scryfall_uri: 'https://scryfall.com/card/uma/182/wall-of-blossoms',
      mana_cost: '{1}{G}',
      keywords: ['Defender'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Defender\nWhen this creature enters, draw a card.',
      card_faces: [],
      power: '0',
      toughness: '4',
    }
    seats[0].handCards.push(blossoms)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, blossoms.id, getCardSpellDefinition(blossoms))
    const firstPass = passPriority(seats, state, 1)
    const creatureResolution = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(cast.ok).toBe(true)
    expect(creatureResolution.queuedTriggerCount).toBe(1)
    expect(creatureResolution.turnState.stack.at(-1)).toMatchObject({
      kind: 'triggeredAbility',
      sourceCardId: blossoms.id,
      label: 'Wall of Blossoms enters',
    })

    const triggerPass = passPriority(seats, creatureResolution.turnState, 1)
    const triggerResolution = passPriority(
      seats,
      triggerPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )
    expect(triggerResolution.stackObject.label).toBe('Wall of Blossoms enters')
    expect(seats[0].handCards[0].name).toBe('Two')
  })

  it('compiles and resolves a generic artifact enter-and-draw trigger', () => {
    const seats = createSeats()
    const artifact = {
      id: 'drawing-artifact',
      name: 'Drawing Artifact',
      type_line: 'Artifact',
      scryfall_uri: 'manual:drawing-artifact',
      mana_cost: '{2}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this artifact enters, draw a card.',
      card_faces: [],
    }
    seats[0].handCards.push(artifact)
    seats[0].handCount = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, artifact.id, getCardSpellDefinition(artifact))
    const firstPass = passPriority(seats, state, 1)
    const permanentResolution = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )
    const triggerPass = passPriority(seats, permanentResolution.turnState, 1)
    const triggerResolution = passPriority(
      seats,
      triggerPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(cast.ok).toBe(true)
    expect(permanentResolution.queuedTriggerCount).toBe(1)
    expect(triggerResolution.stackObject.label).toBe('Drawing Artifact enters')
    expect(seats[0].handCards[0].name).toBe('Two')
  })

  it('compiles and resolves a generic creature enter-and-gain-life trigger', () => {
    const seats = createSeats()
    const healer = {
      id: 'healer',
      name: 'Angel of Mercy',
      type_line: 'Creature — Angel',
      scryfall_uri: 'https://scryfall.com/card/10e/1/angel-of-mercy',
      mana_cost: '{4}{W}',
      keywords: ['Flying'],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'Flying\nWhen this creature enters, you gain 3 life.',
      card_faces: [],
      power: '3',
      toughness: '3',
    }
    seats[0].handCards.push(healer)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 4
    seats[0].lifeTotal = 20
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, healer.id, getCardSpellDefinition(healer))
    const firstPass = passPriority(seats, state, 1)
    const creatureResolution = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )
    expect(creatureResolution.queuedTriggerCount).toBe(1)
    expect(creatureResolution.turnState.stack.at(-1)).toMatchObject({
      kind: 'triggeredAbility',
      sourceCardId: healer.id,
      label: 'Angel of Mercy enters',
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 3 })],
    })

    const triggerPass = passPriority(seats, creatureResolution.turnState, 1)
    const triggerResolution = passPriority(
      seats,
      triggerPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(cast.ok).toBe(true)
    expect(triggerResolution.stackObject.label).toBe('Angel of Mercy enters')
    expect(seats[0].lifeTotal).toBe(23)
  })

  it('mills the requested number of cards from an enter-triggered effect', () => {
    const seats = createSeats()
    const source = {
      id: 'mill-trigger-source',
      name: 'Mill Trigger',
      type_line: 'Creature — Horror',
      mana_cost: '{1}{B}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, mill two cards.',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].mainDeck = [
      { id: 'library-bottom', name: 'Bottom' },
      { id: 'library-middle', name: 'Middle' },
      { id: 'library-top', name: 'Top' },
    ]
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    castSpell(seats, state, 1, source.id, getCardSpellDefinition(source))
    const firstPass = passPriority(seats, state, 1)
    const creatureResolution = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )
    const triggerPass = passPriority(seats, creatureResolution.turnState, 1)
    const triggerResolution = passPriority(
      seats,
      triggerPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(creatureResolution.queuedTriggerCount).toBe(1)
    expect(triggerResolution.stackObject.label).toBe('Mill Trigger enters')
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Top', 'Middle'])
    expect(seats[0].graveyardCount).toBe(2)
  })

  it.each([
    {
      name: 'Counter Sample',
      oracleText: 'When this creature enters, put two +1/+1 counters on target creature.',
      verify: (
        target: { plusOneCounters?: number },
        _seats: ReturnType<typeof createSeats>,
      ) => expect(target.plusOneCounters).toBe(2),
    },
    {
      name: 'Removal Sample',
      oracleText: 'When this creature enters, destroy target creature.',
      verify: (target: { id: string }, seats: ReturnType<typeof createSeats>) =>
        expect(seats[1].graveyardCards.some((card) => card.id === target.id)).toBe(true),
    },
    {
      name: 'Tap Opponent',
      oracleText: 'When this creature enters, tap target creature an opponent controls.',
      verify: (target: { rotation?: number }) => expect(target.rotation).toBe(90),
    },
    {
      name: 'Return Opponent',
      oracleText: 'When this creature enters, return target creature an opponent controls to its owner\'s hand.',
      verify: (target: { id: string }, seats: ReturnType<typeof createSeats>) =>
        expect(seats[1].handCards.some((card) => card.id === target.id)).toBe(true),
    },
    {
      name: 'Damage Sample',
      oracleText: 'When this creature enters, it deals two damage to target creature.',
      verify: (target: { damageMarked?: number }) => expect(target.damageMarked).toBe(2),
    },
    {
      name: 'Nonland Removal',
      oracleText: 'When this creature enters, destroy target nonland permanent an opponent controls.',
      verify: (target: { id: string }, seats: ReturnType<typeof createSeats>) =>
        expect(seats[1].graveyardCards.some((card) => card.id === target.id)).toBe(true),
    },
    {
      name: 'Opponent Removal',
      oracleText: 'When this creature enters, destroy target creature an opponent controls.',
      verify: (target: { id: string }, seats: ReturnType<typeof createSeats>) =>
        expect(seats[1].graveyardCards.some((card) => card.id === target.id)).toBe(true),
    },
  ])('chooses and resolves a legal creature target for $name', ({ name, oracleText, verify }) => {
    const seats = createSeats()
    const target = {
      id: 'target-creature',
      name: 'Target Bear',
      type_line: 'Creature — Bear',
      keywords: [],
      power: '2',
      toughness: '3',
    }
    const source = {
      id: `source-${name}`,
      name,
      type_line: 'Creature — Wizard',
      mana_cost: '{1}{U}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: oracleText,
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    seats[1].battlefieldCards.push(target)
    seats[1].battlefieldCount = seats[1].battlefieldCards.length
    const state = createTurnState()
    const cast = castSpell(seats, state, 1, source.id, getCardSpellDefinition(source))
    const firstPass = passPriority(seats, state, 1)
    const triggerChoice = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(triggerTargetView(triggerChoice.turnState)).toMatchObject({
      kind: 'triggerTarget',
    })
    expect(triggerTargetView(triggerChoice.turnState)!.candidateCards)
      .toContainEqual(expect.objectContaining({ id: target.id, seatId: 2 }))
    expect(resolvePendingKeywordChoice(
      seats,
      triggerChoice.turnState,
      1,
      { value: 'not-a-legal-target' },
    ).ok).toBe(false)
    const selected = resolvePendingKeywordChoice(
      seats,
      triggerChoice.turnState,
      1,
      { value: target.id },
    )
    expect(selected.ok).toBe(true)
    const afterChoicePass = passPriority(seats, selected.turnState, 1)
    const resolved = passPriority(
      seats,
      afterChoicePass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(cast.ok).toBe(true)
    expect(resolved.stackObject.label).toBe(`${name} enters`)
    verify(target, seats)
  })

  it('does not queue a targeted enter trigger when no creature is a legal target', () => {
    const seats = createSeats()
    const source = {
      id: 'shrouded-target-source',
      name: 'Shrouded Targeter',
      type_line: 'Creature — Wizard',
      mana_cost: '{1}{U}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, destroy target attacking creature.',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    seats[1].battlefieldCards.push({
      id: 'another-shrouded-creature',
      name: 'Shrouded Bear',
      type_line: 'Creature — Bear',
      keywords: ['Shroud'],
      power: '2',
      toughness: '2',
    })

    seats[1].battlefieldCount = seats[1].battlefieldCards.length
    const state = createTurnState()
    const cast = castSpell(seats, state, 1, source.id, getCardSpellDefinition(source))
    const firstPass = passPriority(seats, state, 1)
    const triggerWindow = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(triggerWindow.turnState.pendingKeywordChoice).toBeUndefined()
    expect(triggerWindow.turnState.stack).toHaveLength(0)
  })

  it('allows declining an optional targeted enter trigger', () => {
    const seats = createSeats()
    const target = {
      id: 'optional-artifact',
      name: 'Optional Artifact',
      type_line: 'Artifact',
      keywords: [],
    }
    const source = {
      id: 'optional-removal-source',
      name: 'Optional Removal',
      type_line: 'Creature — Wizard',
      mana_cost: '{1}{U}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, you may destroy target artifact or enchantment.',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    seats[1].battlefieldCards.push(target)
    seats[1].battlefieldCount = 1
    const state = createTurnState()
    castSpell(seats, state, 1, source.id, getCardSpellDefinition(source))
    const firstPass = passPriority(seats, state, 1)
    const triggerChoice = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(triggerTargetView(triggerChoice.turnState)).toMatchObject({
      kind: 'triggerTarget',
      optionalSelection: true,
    })
    const declined = resolvePendingKeywordChoice(
      seats,
      triggerChoice.turnState,
      1,
      { value: 'decline' },
    )
    expect(declined.ok).toBe(true)
    const afterChoicePass = passPriority(seats, declined.turnState, 1)
    passPriority(seats, afterChoicePass.turnState, 2, getBattlefieldTriggeredAbilities)
    expect(seats[1].battlefieldCards.some((card) => card.id === target.id)).toBe(true)
  })

  it('returns a chosen creature card from the controller graveyard to hand', () => {
    const seats = createSeats()
    const target = {
      id: 'graveyard-creature',
      name: 'Graveyard Bear',
      type_line: 'Creature — Bear',
      keywords: [],
      power: '2',
      toughness: '2',
    }
    const source = {
      id: 'graveyard-return-source',
      name: 'Graveyard Returner',
      type_line: 'Creature — Wizard',
      mana_cost: '{1}{U}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, you may return target creature card from your graveyard to your hand.',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].graveyardCards.push(target)
    seats[0].graveyardCount = 1
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    castSpell(seats, state, 1, source.id, getCardSpellDefinition(source))
    const firstPass = passPriority(seats, state, 1)
    const triggerChoice = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(triggerTargetView(triggerChoice.turnState)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'graveyardCreature',
      candidateCards: [expect.objectContaining({ id: target.id, seatId: 1 })],
    })
    const selected = resolvePendingKeywordChoice(
      seats,
      triggerChoice.turnState,
      1,
      { value: target.id },
    )
    const afterChoicePass = passPriority(seats, selected.turnState, 1)
    passPriority(seats, afterChoicePass.turnState, 2, getBattlefieldTriggeredAbilities)

    expect(selected.ok).toBe(true)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(seats[0].handCards.some((card) => card.id === target.id)).toBe(true)
  })

  it('chooses a legal permanent target for an enter-triggered removal ability', () => {
    const seats = createSeats()
    const artifact = {
      id: 'target-artifact',
      name: 'Target Relic',
      type_line: 'Artifact',
      keywords: [],
    }
    const source = {
      id: 'artifact-removal-source',
      name: 'Artifact Remover',
      type_line: 'Creature — Wizard',
      mana_cost: '{1}{U}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, destroy target artifact.',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    seats[1].battlefieldCards.push(artifact)
    seats[1].battlefieldCount = seats[1].battlefieldCards.length
    const state = createTurnState()
    castSpell(seats, state, 1, source.id, getCardSpellDefinition(source))
    const firstPass = passPriority(seats, state, 1)
    const triggerChoice = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(triggerTargetView(triggerChoice.turnState)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'permanent',
    })
    expect(triggerTargetView(triggerChoice.turnState)!.candidateCards)
      .toContainEqual(expect.objectContaining({ id: artifact.id, seatId: 2 }))
    const selected = resolvePendingKeywordChoice(
      seats,
      triggerChoice.turnState,
      1,
      { value: artifact.id },
    )
    const afterChoicePass = passPriority(seats, selected.turnState, 1)
    const resolved = passPriority(
      seats,
      afterChoicePass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(resolved.stackObject.label).toBe('Artifact Remover enters')
    expect(seats[1].graveyardCards.some((card) => card.id === artifact.id)).toBe(true)
  })

  it('enforces controller restrictions on creature targets for enter triggers', () => {
    const seats = createSeats()
    const ownCreature = {
      id: 'own-target-creature',
      name: 'Own Bear',
      type_line: 'Creature — Bear',
      keywords: [],
      power: '2',
      toughness: '2',
    }
    const opposingCreature = {
      id: 'opposing-target-creature',
      name: 'Opposing Bear',
      type_line: 'Creature — Bear',
      keywords: [],
      power: '2',
      toughness: '2',
    }
    const source = {
      id: 'controller-target-source',
      name: 'Controller Counterer',
      type_line: 'Creature — Wizard',
      mana_cost: '{1}{U}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, put a +1/+1 counter on target creature you control.',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    seats[0].battlefieldCards.push(ownCreature)
    seats[0].battlefieldCount = 1
    seats[1].battlefieldCards.push(opposingCreature)
    seats[1].battlefieldCount = 1
    const state = createTurnState()
    castSpell(seats, state, 1, source.id, getCardSpellDefinition(source))
    const firstPass = passPriority(seats, state, 1)
    const triggerChoice = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(triggerTargetView(triggerChoice.turnState)!.candidateCards)
      .toContainEqual(expect.objectContaining({ id: ownCreature.id, seatId: 1 }))
    expect(triggerTargetView(triggerChoice.turnState)!.candidateCards)
      .not.toContainEqual(expect.objectContaining({ id: opposingCreature.id, seatId: 2 }))
    expect(resolvePendingKeywordChoice(
      seats,
      triggerChoice.turnState,
      1,
      { value: opposingCreature.id },
    ).ok).toBe(false)
  })

})
