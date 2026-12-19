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

describe('rules interaction infrastructure (part 4)', () => {
  it('resolves an enter trigger that makes each opponent lose life', () => {
    const seats = createSeats()
    const source = {
      id: 'life-loss-source',
      name: 'Life Drainer',
      type_line: 'Creature — Horror',
      mana_cost: '{1}{B}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, each opponent loses two life.',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    castSpell(seats, state, 1, source.id, getCardSpellDefinition(source))
    const firstPass = passPriority(seats, state, 1)
    const triggerQueued = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )
    const secondPass = passPriority(seats, triggerQueued.turnState, 1)
    const resolved = passPriority(
      seats,
      secondPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(resolved.stackObject.label).toBe('Life Drainer enters')
    expect(seats[0].lifeTotal).toBe(40)
    expect(seats[1].lifeTotal).toBe(38)
  })

  it('resolves an enter trigger that makes each opponent lose life', () => {
    const seats = createSeats()
    const source = {
      id: 'life-loss-source',
      name: 'Life Drainer',
      type_line: 'Creature — Horror',
      mana_cost: '{1}{B}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, each opponent loses two life.',
      card_faces: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    castSpell(seats, state, 1, source.id, getCardSpellDefinition(source))
    const firstPass = passPriority(seats, state, 1)
    const triggerQueued = passPriority(
      seats,
      firstPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )
    const secondPass = passPriority(seats, triggerQueued.turnState, 1)
    const resolved = passPriority(
      seats,
      secondPass.turnState,
      2,
      getBattlefieldTriggeredAbilities,
    )

    expect(resolved.stackObject.label).toBe('Life Drainer enters')
    expect(seats[0].lifeTotal).toBe(40)
    expect(seats[1].lifeTotal).toBe(38)
  })

  it('resolves locally linked creature tokens from enter triggers', () => {
    const seats = createSeats()
    const token = {
      name: 'Soldier',
      type_line: 'Token Creature — Soldier',
      scryfall_uri: 'manual:soldier-token',
      power: '1',
      toughness: '1',
      colors: ['W'],
    }
    const creature = {
      id: 'triggered-token-maker',
      name: 'Token Maker',
      type_line: 'Creature — Human',
      scryfall_uri: 'manual:token-maker',
      mana_cost: '{2}{W}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, create two 1/1 white Soldier creature tokens.',
      card_faces: [],
      power: '2',
      toughness: '2',
      tokens: [token],
    }
    seats[0].handCards.push(creature)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, creature.id, getCardSpellDefinition(creature))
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

    expect(cast.ok).toBe(true)
    expect(creatureResolution.queuedTriggerCount).toBe(1)
    expect(triggerResolution.stackObject.label).toBe('Token Maker enters')
    expect(seats[0].battlefieldCards.filter((card) => card.isToken)).toHaveLength(2)
    expect(seats[0].battlefieldCards.filter((card) => card.isToken)[0]).toMatchObject({
      name: 'Soldier',
      type_line: 'Token Creature — Soldier',
      power: '1',
      toughness: '1',
    })
  })

  it('resolves a fixed multi-card creature enter-and-draw trigger', () => {
    const seats = createSeats()
    const creature = {
      id: 'draw-two-creature',
      name: 'Draw Two Creature',
      type_line: 'Creature — Human',
      scryfall_uri: 'manual:draw-two-creature',
      mana_cost: '{1}{U}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, draw two cards.',
      card_faces: [],
      power: '1',
      toughness: '1',
    }
    seats[0].handCards.push(creature)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, creature.id, getCardSpellDefinition(creature))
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

    expect(cast.ok).toBe(true)
    expect(creatureResolution.queuedTriggerCount).toBe(1)
    expect(triggerResolution.stackObject.label).toBe('Draw Two Creature enters')
    expect(seats[0].handCards.map((card) => card.name)).toEqual(['Two', 'One'])
  })

  it('resolves fixed +1/+1 counters on the creature that entered', () => {
    const seats = createSeats()
    const creature = {
      id: 'counter-creature',
      name: 'Counter Creature',
      type_line: 'Creature — Human',
      scryfall_uri: 'manual:counter-creature',
      mana_cost: '{1}{G}',
      keywords: [],
      keywordValues: {},
      keywordCosts: {},
      oracle_text: 'When this creature enters, put two +1/+1 counters on it.',
      card_faces: [],
      power: '1',
      toughness: '1',
    }
    seats[0].handCards.push(creature)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, creature.id, getCardSpellDefinition(creature))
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

    expect(cast.ok).toBe(true)
    expect(creatureResolution.queuedTriggerCount).toBe(1)
    expect(triggerResolution.stackObject.label).toBe('Counter Creature enters')
    expect(seats[0].battlefieldCards.find((card) => card.id === creature.id)?.plusOneCounters).toBe(2)
  })

  it.each([
    {
      name: 'Augury Owl',
      type_line: 'Creature — Bird',
      mana_cost: '{U}',
      keywords: ['Flying', 'Scry'],
      oracle_text: 'Flying\nWhen this creature enters, scry 1.',
      power: '1',
      toughness: '1',
      manaColor: 'blue',
      manaGeneric: 0,
      inspection: 'scry',
      placement: 'bottom',
      topCardType: 'Sorcery',
      expectedCounterCount: 0,
    },
    {
      name: 'Dimir Informant',
      type_line: 'Creature — Human Rogue',
      mana_cost: '{2}{U}',
      keywords: ['Surveil'],
      oracle_text: 'When this creature enters, surveil 1. (Look at the top card of your library. You may put that card into your graveyard.)',
      power: '1',
      toughness: '4',
      manaColor: 'blue',
      manaGeneric: 2,
      inspection: 'surveil',
      placement: 'graveyard',
      topCardType: 'Sorcery',
      expectedCounterCount: 0,
    },
    {
      name: "Merfolk Branchwalker",
      type_line: 'Creature — Merfolk Scout',
      mana_cost: '{1}{G}',
      keywords: ['Explore'],
      oracle_text: "When this creature enters, it explores. (Reveal the top card of your library. Put that card into your hand if it's a land. Otherwise, put a +1/+1 counter on this creature, then put the card back or put it into your graveyard.)",
      power: '2',
      toughness: '1',
      manaColor: 'green',
      manaGeneric: 1,
      inspection: 'explore',
      placement: 'top',
      topCardType: 'Creature — Bear',
      expectedCounterCount: 1,
    },
  ])('compiles and resolves the generic $inspection enter trigger on $name', (definition) => {
    const seats = createSeats()
    const card = {
      ...definition,
      id: `trigger-${definition.inspection}`,
      scryfall_uri: `manual:${definition.name}`,
      keywordValues: {},
      keywordCosts: {},
      card_faces: [],
    }
    seats[0].handCards.push(card)
    seats[0].handCount = 1
    seats[0].manaCounters[definition.manaColor] = 1
    seats[0].manaCounters.colorless = definition.manaGeneric
    seats[0].mainDeck = [
      { id: 'lower-card', name: 'Lower Card', type_line: 'Sorcery' },
      { id: 'top-card', name: 'Top Card', type_line: definition.topCardType },
    ]
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card))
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

    expect(cast.ok).toBe(true)
    expect(creatureResolution.queuedTriggerCount).toBe(1)
    expect(triggerResolution.pendingInspectionChoice).toBe(true)
    expect(seats[0].pendingInspection).toBe(definition.inspection)
    expect(resolveInspection(seats[0], [definition.placement], [0]).ok).toBe(true)
    expect(seats[0].battlefieldCards[0].plusOneCounters ?? 0).toBe(definition.expectedCounterCount)
    if (definition.inspection === 'surveil') {
      expect(seats[0].graveyardCards[0].id).toBe('top-card')
    }
  })

  it('does not enter or trigger a creature that is countered on the stack', () => {
    const seats = createSeats()
    const bears = {
      id: 'bears',
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      scryfall_uri: 'https://scryfall.com/card/slz/77/grizzly-bears',
      power: '2',
      toughness: '2',
    }
    const counterspell = {
      id: 'counterspell',
      name: 'Counterspell',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/fdc/61/counterspell',
    }
    seats[0].handCards.push(bears)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 2
    seats[1].handCards.push(counterspell)
    seats[1].handCount = 1
    seats[1].manaCounters.blue = 2
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, bears.id, getCardSpellDefinition(bears))
    const responseWindow = passPriority(seats, state, 1)
    const counter = castSpell(
      seats,
      responseWindow.turnState,
      2,
      counterspell.id,
      getCardSpellDefinition(counterspell),
      { stackObjectId: cast.stackObject.id },
    )
    const firstPass = passPriority(seats, responseWindow.turnState, 2)
    const resolution = passPriority(seats, firstPass.turnState, 1)

    expect(counter.ok).toBe(true)
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].graveyardCards).toEqual([bears])
    expect(resolution.events.some((event) => event.type === 'permanent-entered')).toBe(false)
    expect(resolution.queuedTriggerCount).toBe(0)
  })

  it('casts Shock at a legal creature and applies lethal damage during state-based actions', () => {
    const seats = createSeats()
    const shock = {
      id: 'shock',
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock?utm_source=api',
    }
    const creature = {
      id: 'creature',
      name: 'Test Creature',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(shock)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    seats[1].battlefieldCards.push(creature)
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, shock.id, getCardSpellDefinition(shock), {
      targetCardId: creature.id,
    })
    const responsePass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, responsePass.turnState, 2)

    expect(cast.ok).toBe(true)
    expect(seats[1].battlefieldCards).toHaveLength(0)
    expect(seats[1].graveyardCards[0]).toEqual(creature)
    expect(seats[0].graveyardCards[0]).toEqual(shock)
    expect(resolution.events.some((event) => event.type === 'creature-died')).toBe(true)
  })

  it('prevents targeting an opponent creature with hexproof but permits its controller to target it', () => {
    const seats = createSeats()
    const shock = {
      id: 'shock',
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
    }
    seats[0].handCards.push(shock)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    seats[1].battlefieldCards.push({
      id: 'opponent-hexproof',
      name: 'Opponent Hexproof Creature',
      type_line: 'Creature',
      power: '1',
      toughness: '4',
      keywords: ['Hexproof'],
    })
    seats[0].battlefieldCards.push({
      id: 'own-hexproof',
      name: 'Own Hexproof Creature',
      type_line: 'Creature',
      power: '1',
      toughness: '4',
      keywords: ['Hexproof'],
    })
    const state = createTurnState()

    const opponentTarget = castSpell(seats, state, 1, shock.id, getCardSpellDefinition(shock), {
      targetCardId: 'opponent-hexproof',
    })

    expect(opponentTarget).toEqual({
      ok: false,
      error: "You can't target an opponent's creature with hexproof.",
    })
    expect(seats[0].manaCounters.red).toBe(1)
    expect(seats[0].handCards).toHaveLength(1)

    const ownTarget = castSpell(seats, state, 1, shock.id, getCardSpellDefinition(shock), {
      targetCardId: 'own-hexproof',
    })

    expect(ownTarget.ok).toBe(true)
    expect(seats[0].manaCounters.red).toBe(0)
    expect(seats[0].handCards).toHaveLength(0)
  })

  it('rechecks hexproof granted by a continuous effect before resolving a spell', () => {
    const seats = createSeats()
    const shock = {
      id: 'shock',
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
    }
    const target: any = {
      id: 'target',
      name: 'Target Creature',
      type_line: 'Creature',
      power: '1',
      toughness: '4',
    }
    seats[0].handCards.push(shock)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    seats[1].battlefieldCards.push(
      target,
      { id: 'hexproof-source', name: 'Hexproof Source', type_line: 'Enchantment' },
    )
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, shock.id, getCardSpellDefinition(shock), {
      targetCardId: target.id,
    })
    state.continuousEffects.push({
      id: 'grant-hexproof',
      sourceCardId: 'hexproof-source',
      targetCardId: target.id,
      layer: CHARACTERISTIC_LAYERS.ability,
      timestamp: 1,
      operation: { type: 'addKeyword', keyword: 'Hexproof' },
    })
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2)

    expect(cast.ok).toBe(true)
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'all-targets-illegal',
      cardName: 'Shock',
    }))
    expect(target.damageMarked).toBeUndefined()
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Shock'])
  })

  it('prevents both a creature controller and opponents from targeting a creature with shroud', () => {
    const seats = createSeats()
    const firstShock = {
      id: 'first-shock',
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
    }
    const secondShock = { ...firstShock, id: 'second-shock' }
    seats[0].handCards.push(firstShock)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    seats[0].battlefieldCards.push({
      id: 'controller-shroud',
      name: 'Controller Shroud Creature',
      type_line: 'Creature',
      power: '1',
      toughness: '4',
      keywords: ['Shroud'],
    })
    seats[1].handCards.push(secondShock)
    seats[1].handCount = 1
    seats[1].manaCounters.red = 1
    seats[1].battlefieldCards.push({
      id: 'opponent-shroud',
      name: 'Opponent Shroud Creature',
      type_line: 'Creature',
      power: '1',
      toughness: '4',
      keywords: ['Shroud'],
    })
    const state = createTurnState()

    const controllerTarget = castSpell(seats, state, 1, firstShock.id, getCardSpellDefinition(firstShock), {
      targetCardId: 'controller-shroud',
    })
    const opponentTarget = castSpell(seats, state, 1, firstShock.id, getCardSpellDefinition(firstShock), {
      targetCardId: 'opponent-shroud',
    })
    state.prioritySeatId = 2
    const secondControllerTarget = castSpell(seats, state, 2, secondShock.id, getCardSpellDefinition(secondShock), {
      targetCardId: 'opponent-shroud',
    })

    for (const result of [controllerTarget, opponentTarget, secondControllerTarget]) {
      expect(result).toEqual({
        ok: false,
        error: "You can't target a creature with shroud.",
      })
    }
    expect(seats[0].manaCounters.red).toBe(1)
    expect(seats[1].manaCounters.red).toBe(1)
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[1].handCards).toHaveLength(1)
  })

  it('rechecks shroud granted by a continuous effect before resolving a spell', () => {
    const seats = createSeats()
    const shock = {
      id: 'shock',
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
    }
    const target: any = {
      id: 'target',
      name: 'Target Creature',
      type_line: 'Creature',
      power: '1',
      toughness: '4',
    }
    seats[0].handCards.push(shock)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    seats[1].battlefieldCards.push(
      target,
      { id: 'shroud-source', name: 'Shroud Source', type_line: 'Enchantment' },
    )
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, shock.id, getCardSpellDefinition(shock), {
      targetCardId: target.id,
    })
    state.continuousEffects.push({
      id: 'grant-shroud',
      sourceCardId: 'shroud-source',
      targetCardId: target.id,
      layer: CHARACTERISTIC_LAYERS.ability,
      timestamp: 1,
      operation: { type: 'addKeyword', keyword: 'Shroud' },
    })
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2)

    expect(cast.ok).toBe(true)
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'all-targets-illegal',
      cardName: 'Shock',
    }))
    expect(target.damageMarked).toBeUndefined()
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Shock'])
  })

  it('casts Shock at a legal player and rejects a noncreature target without paying', () => {
    const seats = createSeats()
    const shock = {
      id: 'shock',
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
    }
    seats[0].handCards.push(shock)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 2
    seats[1].battlefieldCards.push({
      id: 'enchantment',
      name: 'Enchantment',
      type_line: 'Enchantment',
    })
    const state = createTurnState()

    const invalidTarget = castSpell(seats, state, 1, shock.id, getCardSpellDefinition(shock), {
      targetCardId: 'enchantment',
    })
    expect(invalidTarget.ok).toBe(false)
    expect(seats[0].manaCounters.red).toBe(2)
    expect(seats[0].handCards).toHaveLength(1)

    const cast = castSpell(seats, state, 1, shock.id, getCardSpellDefinition(shock), {
      targetSeatId: 2,
    })
    const responsePass = passPriority(seats, state, 1)
    passPriority(seats, responsePass.turnState, 2)

    expect(cast.ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(38)
    expect(seats[0].manaCounters.red).toBe(1)
  })

  it('casts Giant Growth only at a creature and grants +3/+3 until end of turn', () => {
    const seats = createSeats()
    const giantGrowth = {
      id: 'giant-growth',
      name: 'Giant Growth',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msh/167/giant-growth?utm_source=api',
    }
    const target: any = {
      id: 'target',
      name: 'Target Creature',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(giantGrowth)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 1
    seats[1].battlefieldCards.push(
      target,
      { id: 'shrouded', name: 'Shrouded Creature', type_line: 'Creature', keywords: ['Shroud'] },
    )
    const state = createTurnState()

    const playerTarget = castSpell(seats, state, 1, giantGrowth.id, getCardSpellDefinition(giantGrowth), {
      targetSeatId: 2,
    })
    const shroudTarget = castSpell(seats, state, 1, giantGrowth.id, getCardSpellDefinition(giantGrowth), {
      targetCardId: 'shrouded',
    })
    expect(playerTarget).toEqual({ ok: false, error: 'Choose a creature as the target.' })
    expect(shroudTarget).toEqual({ ok: false, error: "You can't target a creature with shroud." })
    expect(seats[0].manaCounters.green).toBe(1)
    expect(seats[0].handCards).toEqual([giantGrowth])

    const cast = castSpell(seats, state, 1, giantGrowth.id, getCardSpellDefinition(giantGrowth), {
      targetCardId: target.id,
    })
    expect(cast.ok).toBe(true)
    expect(state.stack[0].instructions[0].effect.targetCardId).toBe(target.id)
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2)

    expect(resolution.events.some((event) => event.type === 'all-targets-illegal')).toBe(false)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats)).toMatchObject({
      power: 5,
      toughness: 5,
    })
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Giant Growth'])
    expect(expireEndOfTurnEffects(state)).toBe(1)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats)).toMatchObject({
      power: 2,
      toughness: 2,
    })
  })

  it('destroys a target creature with Murder and queues its death triggers', () => {
    const seats = createSeats()
    const murder = {
      id: 'murder',
      name: 'Murder',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/j25/467/murder?utm_source=api',
    }
    const target: any = {
      id: 'target',
      name: 'Target Creature',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(murder)
    seats[0].handCount = 1
    seats[0].manaCounters.black = 2
    seats[0].manaCounters.green = 1
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()
    const deathTrigger = [{
      eventType: 'creature-died',
      controllerSeatId: 2,
      filterCardId: target.id,
      label: 'Target died',
      instructions: [],
    }]

    const cast = castSpell(seats, state, 1, murder.id, getCardSpellDefinition(murder), {
      targetCardId: target.id,
    })
    expect(cast.ok).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ black: 0, green: 0 })
    const firstPass = passPriority(seats, state, 1, deathTrigger)
    const resolution = passPriority(seats, firstPass.turnState, 2, deathTrigger)

    expect(seats[1].battlefieldCards).toHaveLength(0)
    expect(seats[1].graveyardCards).toEqual([target])
    expect(seats[0].graveyardCards).toEqual([murder])
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'creature-died',
      cardId: target.id,
      reason: 'destroyed',
    }))
    expect(resolution.queuedTriggerCount).toBe(1)
    expect(resolution.turnState.stack.at(-1)).toMatchObject({
      kind: 'triggeredAbility',
      label: 'Target died',
    })
  })

  it('does not destroy an indestructible creature with Murder', () => {
    const seats = createSeats()
    const murder = {
      id: 'murder',
      name: 'Murder',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/j25/467/murder',
    }
    const target: any = {
      id: 'indestructible',
      name: 'Indestructible Creature',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
      keywords: ['Indestructible'],
    }
    seats[0].handCards.push(murder)
    seats[0].handCount = 1
    seats[0].manaCounters.black = 2
    seats[0].manaCounters.green = 1
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, murder.id, getCardSpellDefinition(murder), {
      targetCardId: target.id,
    })
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2)

    expect(cast.ok).toBe(true)
    expect(seats[1].battlefieldCards).toEqual([target])
    expect(seats[1].graveyardCards).toEqual([])
    expect(seats[0].graveyardCards).toEqual([murder])
    expect(resolution.events.some((event) => event.type === 'creature-died')).toBe(false)
  })

  it('gains life and draws a card when Revitalize resolves', () => {
    const seats = createSeats()
    const revitalize = {
      id: 'revitalize',
      name: 'Revitalize',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/m19/35/revitalize',
    }
    seats[0].handCards.push(revitalize)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, revitalize.id, getCardSpellDefinition(revitalize))
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2)

    expect(cast.ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(43)
    expect(seats[0].handCount).toBe(1)
    expect(seats[0].graveyardCards).toEqual([revitalize])
    expect(resolution.events).toContainEqual({ type: 'life-changed', seatId: 1, delta: 3 })
  })

  it('returns an Unsummon target to its owner’s hand without a death event', () => {
    const seats = createSeats()
    const unsummon = {
      id: 'unsummon',
      name: 'Unsummon',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/m19/78/unsummon',
    }
    const target: any = {
      id: 'target',
      ownerSeatId: 2,
      name: 'Target Creature',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(unsummon)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, unsummon.id, getCardSpellDefinition(unsummon), {
      targetCardId: target.id,
    })
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2)

    expect(cast.ok).toBe(true)
    expect(seats[1].battlefieldCards).toHaveLength(0)
    expect(seats[1].handCards).toEqual([target])
    expect(seats[1].graveyardCards).toHaveLength(0)
    expect(resolution.events.some((event) => event.type === 'creature-died')).toBe(false)
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'creature-returned',
      ownerSeatId: 2,
      isToken: false,
    }))
  })

  it('exiles an Unmake target, including an indestructible creature', () => {
    const seats = createSeats()
    // The printed card: {W/B}{W/B}{W/B} (HM1).
    const unmake = {
      id: 'unmake',
      name: 'Unmake',
      type_line: 'Instant',
      mana_cost: '{W/B}{W/B}{W/B}',
      oracle_text: 'Exile target creature.',
      scryfall_uri: 'https://scryfall.com/card/eve/91/unmake',
    }
    const target: any = {
      id: 'indestructible',
      ownerSeatId: 2,
      name: 'Indestructible Creature',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
      keywords: ['Indestructible'],
    }
    seats[0].handCards.push(unmake)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.black = 2
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, unmake.id, getCardSpellDefinition(unmake), {
      targetCardId: target.id,
    }, [], { hybridManaPayments: ['white', 'black', 'black'] })
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2)

    expect(cast.ok).toBe(true)
    expect(seats[1].battlefieldCards).toHaveLength(0)
    expect(seats[1].exileCards).toEqual([target])
    expect(seats[1].graveyardCards).toHaveLength(0)
    expect(resolution.events.some((event) => event.type === 'creature-died')).toBe(false)
  })

  it('creates two Soldier tokens when Raise the Alarm resolves', () => {
    const seats = createSeats()
    const raiseTheAlarm = {
      id: 'raise-the-alarm',
      name: 'Raise the Alarm',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/m15/23/raise-the-alarm',
      tokens: [{
        id: 'soldier-token',
        name: 'Soldier',
        type_line: 'Token Creature — Soldier',
        scryfall_uri: 'https://scryfall.com/card/tm15/1/soldier',
        colors: ['W'],
        power: '1',
        toughness: '1',
      }],
    }
    seats[0].handCards.push(raiseTheAlarm)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, raiseTheAlarm.id, getCardSpellDefinition(raiseTheAlarm))
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2)
    const tokens = seats[0].battlefieldCards

    expect(cast.ok).toBe(true)
    expect(tokens).toHaveLength(2)
    expect(tokens.map((token) => token.name)).toEqual(['Soldier', 'Soldier'])
    expect(new Set(tokens.map((token) => token.id)).size).toBe(2)
    expect(tokens.every((token) => token.isToken && token.enteredTurnNumber === 1)).toBe(true)
    expect(resolution.events.filter((event) => event.type === 'token-created')).toHaveLength(2)
    expect(seats[0].graveyardCards).toEqual([raiseTheAlarm])
  })

  it('rechecks Unsummon target legality when the creature leaves before resolution', () => {
    const seats = createSeats()
    const unsummon = {
      id: 'unsummon',
      name: 'Unsummon',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/m19/78/unsummon',
    }
    const target: any = { id: 'target', name: 'Target Creature', type_line: 'Creature', power: '2', toughness: '2' }
    seats[0].handCards.push(unsummon)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, unsummon.id, getCardSpellDefinition(unsummon), {
      targetCardId: target.id,
    })
    seats[1].battlefieldCards = []
    const firstPass = passPriority(seats, state, 1)
    const resolution = passPriority(seats, firstPass.turnState, 2)

    expect(cast.ok).toBe(true)
    expect(resolution.events).toContainEqual(expect.objectContaining({ type: 'all-targets-illegal' }))
    expect(seats[1].handCards).toHaveLength(0)
    expect(seats[0].graveyardCards).toEqual([unsummon])
  })

  it('makes a token cease to exist when Unsummon returns it or Unmake exiles it', () => {
    const cases = [
      {
        name: 'Unsummon',
        uri: 'https://scryfall.com/card/m19/78/unsummon',
        mana: { blue: 1 },
      },
      {
        name: 'Unmake',
        uri: 'https://scryfall.com/card/eve/91/unmake',
        mana: { white: 1, black: 2 },
        // The printed card: {W/B}{W/B}{W/B} (HM1).
        printed: { mana_cost: '{W/B}{W/B}{W/B}', oracle_text: 'Exile target creature.' },
        hybridManaPayments: ['white', 'black', 'black'],
      },
    ] as { name: string, uri: string, mana: object, printed?: object, hybridManaPayments?: string[] }[]

    for (const [index, cardCase] of cases.entries()) {
      const seats = createSeats()
      const spell = {
        id: `spell-${index}`,
        name: cardCase.name,
        type_line: 'Instant',
        scryfall_uri: cardCase.uri,
        ...cardCase.printed,
      }
      const token = {
        id: `token-${index}`,
        ownerSeatId: 2,
        name: 'Soldier',
        type_line: 'Token Creature — Soldier',
        isToken: true,
        power: '1',
        toughness: '1',
      }
      seats[0].handCards.push(spell)
      seats[0].handCount = 1
      Object.assign(seats[0].manaCounters, cardCase.mana)
      seats[1].battlefieldCards.push(token)
      const state = createTurnState()

      const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {
        targetCardId: token.id,
      }, [], cardCase.hybridManaPayments ? { hybridManaPayments: cardCase.hybridManaPayments } : {})
      const firstPass = passPriority(seats, state, 1)
      const resolution = passPriority(seats, firstPass.turnState, 2)

      expect(cast.ok).toBe(true)
      expect(seats[1].battlefieldCards).toHaveLength(0)
      expect(seats[1].handCards).toHaveLength(0)
      expect(seats[1].exileCards ?? []).toHaveLength(0)
      expect(seats[1].graveyardCards).toHaveLength(0)
      expect(resolution.events.some((event) => event.type === 'creature-died')).toBe(false)
    }
  })

  it('does not resolve Shock when its target creature leaves before resolution', () => {
    const seats = createSeats()
    const firstShock = {
      id: 'first-shock',
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
    }
    const responseShock = { ...firstShock, id: 'response-shock' }
    const creature = {
      id: 'target-creature',
      name: 'Target Creature',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(firstShock)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    seats[1].handCards.push(responseShock)
    seats[1].handCount = 1
    seats[1].manaCounters.red = 1
    seats[1].battlefieldCards.push(creature)
    const definition = getCardSpellDefinition(firstShock)
    const state = createTurnState()

    const castFirst = castSpell(seats, state, 1, firstShock.id, definition, { targetCardId: creature.id })
    const responseWindow = passPriority(seats, state, 1)
    const castResponse = castSpell(
      seats,
      responseWindow.turnState,
      2,
      responseShock.id,
      definition,
      { targetCardId: creature.id },
    )
    const responsePass = passPriority(seats, responseWindow.turnState, 2)
    const responseResolution = passPriority(seats, responsePass.turnState, 1)
    const originalPass = passPriority(seats, responseResolution.turnState, 1)
    const originalResolution = passPriority(seats, originalPass.turnState, 2)

    expect(castFirst.ok).toBe(true)
    expect(castResponse.ok).toBe(true)
    expect(seats[1].battlefieldCards).toHaveLength(0)
    expect(seats[1].graveyardCards).toContainEqual(creature)
    expect(originalResolution.events).toContainEqual(expect.objectContaining({
      type: 'all-targets-illegal',
      cardName: 'Shock',
    }))
    expect(seats[0].lifeTotal).toBe(40)
    expect(seats[1].lifeTotal).toBe(40)
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Shock'])
    expect(seats[1].graveyardCards.map((card) => card.name)).toEqual(
      expect.arrayContaining(['Target Creature', 'Shock']),
    )
  })

  it('does not resolve Counterspell when another Counterspell removes its target first', () => {
    const seats = createSeats()
    const shock = {
      id: 'shock',
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
    }
    const firstCounter = {
      id: 'first-counter',
      name: 'Counterspell',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/fdc/61/counterspell',
    }
    const responseCounter = { ...firstCounter, id: 'response-counter' }
    seats[0].handCards.push(shock, responseCounter)
    seats[0].handCount = 2
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.blue = 2
    seats[1].handCards.push(firstCounter)
    seats[1].handCount = 1
    seats[1].manaCounters.blue = 2
    const state = createTurnState()

    const shockCast = castSpell(seats, state, 1, shock.id, getCardSpellDefinition(shock), {
      targetSeatId: 2,
    })
    const firstCounterWindow = passPriority(seats, state, 1)
    const firstCounterCast = castSpell(
      seats,
      firstCounterWindow.turnState,
      2,
      firstCounter.id,
      getCardSpellDefinition(firstCounter),
      { stackObjectId: shockCast.stackObject.id },
    )
    const responseCounterWindow = passPriority(seats, firstCounterWindow.turnState, 2)
    const responseCounterCast = castSpell(
      seats,
      responseCounterWindow.turnState,
      1,
      responseCounter.id,
      getCardSpellDefinition(responseCounter),
      { stackObjectId: shockCast.stackObject.id },
    )
    const passToResponseCounter = passPriority(seats, responseCounterWindow.turnState, 1)
    const responseResolution = passPriority(seats, passToResponseCounter.turnState, 2)
    const passToFirstCounter = passPriority(seats, responseResolution.turnState, 1)
    const firstCounterResolution = passPriority(seats, passToFirstCounter.turnState, 2)

    expect(shockCast.ok).toBe(true)
    expect(firstCounterCast.ok).toBe(true)
    expect(responseCounterCast.ok).toBe(true)
    expect(responseResolution.events.some((event) => event.type === 'spell-countered')).toBe(true)
    expect(firstCounterResolution.events).toContainEqual(expect.objectContaining({
      type: 'all-targets-illegal',
      cardName: 'Counterspell',
    }))
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Shock', 'Counterspell'])
    expect(seats[1].graveyardCards.map((card) => card.name)).toEqual(['Counterspell'])
  })

  it('rechecks targets inferred from stack instructions when no target list is supplied', () => {
    const seats = createSeats()
    const state = createTurnState()
    const stackResult = putObjectOnStack(seats, state, 1, {
      kind: 'spell',
      controllerSeatId: 1,
      label: 'Targeted damage',
      instructions: [onStack({ type: 'dealDamage', targetCardId: 'targetCard', amount: 2 },
        { targetCardId: 'departed-creature' })],
    })

    expect(stackResult.ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state)

    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'all-targets-illegal',
    }))
    expect(seats[0].lifeTotal).toBe(40)
    expect(seats[1].lifeTotal).toBe(40)
  })

  it('casts an instant response and counters a spell already on the stack', () => {
    const seats = createSeats()
    const sorcery = {
      id: 'divination',
      name: 'Divination',
      type_line: 'Sorcery',
      scryfall_uri: 'https://scryfall.com/card/plst/M19-51/divination',
    }
    const counterspell = {
      id: 'counterspell',
      name: 'Counterspell',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/fdc/61/counterspell',
    }
    seats[0].handCards.push(sorcery)
    seats[0].handCount = 1
    seats[1].handCards.push(counterspell)
    seats[1].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.green = 2
    seats[1].manaCounters.blue = 2
    const state = createTurnState()
    const cast = castSpell(seats, state, 1, sorcery.id, getCardSpellDefinition(sorcery))
    const responseWindow = passPriority(seats, state, 1)
    const response = castSpell(seats, responseWindow.turnState, 2, counterspell.id,
      getCardSpellDefinition(counterspell), { stackObjectId: cast.stackObject.id })
    const nextPriority = passPriority(seats, responseWindow.turnState, 2)
    const resolution = passPriority(seats, nextPriority.turnState, 1)

    expect(response.ok).toBe(true)
    expect(seats[1].manaCounters.blue).toBe(0)
    expect(resolution.turnState.stack).toHaveLength(0)
    expect(resolution.turnState.step).toBe('precombatMain')
    expect(seats[0].graveyardCards[0]).toEqual(sorcery)
    expect(seats[1].graveyardCards[0]).toEqual(counterspell)
  })

  it('exposes only a concise cast summary and recognizes supported cards across printings', () => {
    const shock = {
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/other/set/shock',
    }

    expect(getCardSpellSummary(shock)).toEqual({ speed: 'instant', targetKind: 'creatureOrPlayer' })
    expect(getCardSpellDefinition({ name: 'Unsupported', scryfall_uri: 'https://scryfall.com/card/x/y/z' })).toBeNull()
  })

  it('runs state-based actions for zero toughness, lethal damage, and player loss', () => {
    const seats = createSeats()
    seats[0].lifeTotal = 0
    seats[0].battlefieldCards.push({
      id: 'zero',
      name: 'Zero toughness',
      type_line: 'Creature',
      power: '1',
      toughness: '0',
    })
    seats[1].battlefieldCards.push({
      id: 'lethal',
      name: 'Lethal damage',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
      damageMarked: 2,
    })

    const result = performStateBasedActions(seats, createTurnState())

    expect(result.destroyedCards.map((card) => card.name)).toEqual(['Zero toughness', 'Lethal damage'])
    expect(result.eliminatedSeatIds).toEqual([1])
    expect(seats[0].isEliminated).toBe(true)
    expect(seats[1].graveyardCount).toBe(1)
  })

  it('queues death triggers after stack resolution and state-based actions', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push({
      id: 'source',
      name: 'Source',
      type_line: 'Creature',
      power: '1',
      toughness: '1',
    })
    seats[1].battlefieldCards.push({
      id: 'victim',
      name: 'Victim',
      type_line: 'Creature',
      power: '1',
      toughness: '1',
    })
    const state = createTurnState()
    putObjectOnStack(seats, state, 1, {
      kind: 'spell',
      controllerSeatId: 1,
      sourceCardId: 'source',
      label: 'Damage spell',
      instructions: [onStack({ type: 'dealDamage', targetCardId: 'targetCard', amount: 1 },
        { targetCardId: 'victim' })],
    })

    const resolution = resolveTopOfStack(seats, state, [{
      eventType: 'creature-died',
      controllerSeatId: 2,
      label: 'Death trigger',
      instructions: [],
    }])

    expect(resolution.stateBasedActions.destroyedCards).toHaveLength(1)
    expect(resolution.queuedTriggerCount).toBe(1)
    expect(resolution.turnState.stack.at(-1)).toMatchObject({
      kind: 'triggeredAbility',
      controllerSeatId: 2,
      label: 'Death trigger',
    })
  })

  it('applies continuous effects in characteristic-layer and timestamp order', () => {
    const card = {
      id: 'creature',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
      keywords: [],
    }
    const characteristics = deriveCardCharacteristics(card, [
      {
        id: 'modify',
        targetCardId: 'creature',
        layer: 'powerToughnessModify',
        timestamp: 1,
        operation: { type: 'modifyPowerToughness', power: 2, toughness: 1 },
      },
      {
        id: 'set',
        targetCardId: 'creature',
        layer: CHARACTERISTIC_LAYERS.powerToughnessSet,
        timestamp: 2,
        operation: { type: 'setPowerToughness', power: 3, toughness: 3 },
      },
      {
        id: 'keyword',
        targetCardId: 'creature',
        layer: 'ability',
        timestamp: 3,
        operation: { type: 'addKeyword', keyword: 'Flying' },
      },
    ])

    expect(characteristics).toMatchObject({ power: 5, toughness: 4, keywords: ['Flying'] })
  })

  it('applies a finite prevention effect once to matching damage events', () => {
    const seats = createSeats()
    const state = createTurnState()
    state.replacementEffects = [{
      id: 'shield',
      eventType: 'damage',
      targetSeatId: 2,
      remainingUses: 1,
      operation: { type: 'prevent' },
    }]

    const prevented = applyReplacementEffects(seats, state, { type: 'damage', targetSeatId: 2, amount: 3 })
    const nextEvent = applyReplacementEffects(seats, state, { type: 'damage', targetSeatId: 2, amount: 3 })

    expect(prevented.event.amount).toBe(0)
    expect(nextEvent.event.amount).toBe(3)
  })

  it('orders simultaneous triggered abilities using APNAP stack order', () => {
    const seats = createSeats()
    const state = createTurnState()
    const count = queueTriggeredAbilities(seats, state, [{ type: 'creature-died', seatId: 2 }], [
      { eventType: 'creature-died', controllerSeatId: 1, label: 'Active trigger', instructions: [] },
      { eventType: 'creature-died', controllerSeatId: 2, label: 'Nonactive trigger', instructions: [] },
    ])

    expect(count).toBe(2)
    // CR 603.3b: Active Player puts triggers on stack first (bottom), Nonactive on top (resolves first).
    expect(state.stack.map((item) => item.label)).toEqual(['Active trigger', 'Nonactive trigger'])
  })

  it('resolves Fabricate by choosing counters or Servo tokens', () => {
    const seats = createSeats()
    const angel = {
      id: 'angel',
      name: 'Angel of Invention',
      type_line: 'Creature — Angel',
      scryfall_uri: 'manual:Angel of Invention',
      power: '2',
      toughness: '1',
      tokens: [{
        name: 'Servo',
        type_line: 'Token Artifact Creature — Servo',
        scryfall_uri: 'token:servo',
        power: '1',
        toughness: '1',
        colors: [],
      }],
    }
    seats[0].handCards.push(angel)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 2
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()
    const cast = castSpell(seats, state, 1, angel.id, getCardSpellDefinition(angel))
    const entered = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    const choiceWindow = resolveTopOfStack(seats, entered.turnState, getBattlefieldTriggeredAbilities)

    expect(cast.ok).toBe(true)
    expect(choiceWindow).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
      turnState: {
        pendingKeywordChoice: { kind: 'effect-decision', chooserSeatId: 1,
          decision: { type: 'chooseOption', prompt: 'Fabricate 2: choose one.' } },
      },
    })
    const selected = resolvePendingKeywordChoice(seats, choiceWindow.turnState, 1, { value: 'tokens' })
    const resolved = passPriority(seats, selected.turnState, 1, getBattlefieldTriggeredAbilities)

    expect(resolved.ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Servo')).toHaveLength(2)
  })

  it('resolves Fabricate by placing the chosen +1/+1 counters', () => {
    const seats = createSeats()
    const angel = {
      id: 'angel-counters',
      name: 'Angel of Invention',
      type_line: 'Creature — Angel',
      scryfall_uri: 'manual:Angel of Invention',
      power: '2',
      toughness: '1',
    }
    seats[0].handCards.push(angel)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 2
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()
    castSpell(seats, state, 1, angel.id, getCardSpellDefinition(angel))
    const entered = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    const choiceWindow = resolveTopOfStack(seats, entered.turnState, getBattlefieldTriggeredAbilities)
    const selected = resolvePendingKeywordChoice(
      seats,
      choiceWindow.turnState,
      1,
      { value: 'counters' },
    )
    const resolved = passPriority(seats, selected.turnState, 1, getBattlefieldTriggeredAbilities)

    expect(resolved.ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === angel.id)?.plusOneCounters).toBe(2)
  })

  it('lets Devour sacrifice chosen creatures as the creature enters', () => {
    const seats = createSeats()
    const food = {
      id: 'food',
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '2',
    }
    const mycoloth = {
      id: 'mycoloth',
      name: 'Mycoloth',
      type_line: 'Creature — Fungus',
      scryfall_uri: 'manual:Mycoloth',
      power: '4',
      toughness: '4',
    }
    seats[0].battlefieldCards.push(food)
    seats[0].handCards.push(mycoloth)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 2
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()
    castSpell(seats, state, 1, mycoloth.id, getCardSpellDefinition(mycoloth))
    const choiceWindow = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    // Devour is chosen while the creature spell resolves, before it enters.
    expect(choiceWindow.turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', min: 0 })
    const resolved = resolvePendingKeywordChoice(
      seats,
      choiceWindow.turnState,
      1,
      { values: [food.id] },
    )

    expect(resolved.ok, resolved.error).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === mycoloth.id)?.plusOneCounters).toBe(2)
    expect(seats[0].battlefieldCards.some((card) => card.id === food.id)).toBe(false)
    expect(seats[0].graveyardCards).toContain(food)
  })

  it('supports Exploit sacrifice and Minister of Pain temporary debuff', () => {
    const seats = createSeats()
    const ally = {
      id: 'ally',
      name: 'Ally',
      type_line: 'Creature',
      power: '1',
      toughness: '1',
    }
    const enemy: any = {
      id: 'enemy',
      name: 'Enemy',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
    }
    const minister = {
      id: 'minister',
      name: 'Minister of Pain',
      type_line: 'Creature — Human Cleric',
      scryfall_uri: 'manual:Minister of Pain',
      power: '2',
      toughness: '3',
    }
    seats[0].battlefieldCards.push(ally)
    seats[1].battlefieldCards.push(enemy)
    seats[0].handCards.push(minister)
    seats[0].handCount = 1
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()
    castSpell(seats, state, 1, minister.id, getCardSpellDefinition(minister))
    const entered = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    const choiceWindow = resolveTopOfStack(seats, entered.turnState, getBattlefieldTriggeredAbilities)
    const selected = resolvePendingKeywordChoice(
      seats,
      choiceWindow.turnState,
      1,
      { value: ally.id },
    )
    const resolved = passPriority(seats, selected.turnState, 1, getBattlefieldTriggeredAbilities)

    expect(resolved.ok).toBe(true)
    expect(seats[0].graveyardCards).toContain(ally)
    expect(enemy.minusOneCounters).toBeUndefined()
    expect(deriveCardCharacteristics(enemy, resolved.turnState.continuousEffects, seats).power).toBe(1)
  })

  it('lets the chosen opponent accept or decline Tribute', () => {
    const seats = createSeats()
    seats.push({
      ...seats[1],
      id: 3,
      resumeToken: 'three',
      playerName: 'Player 3',
      mainDeck: [],
      handCards: [],
      handCount: 0,
      battlefieldCards: [],
      graveyardCards: [],
      graveyardCount: 0,
    })
    const fanatic = {
      id: 'fanatic',
      name: 'Fanatic of Xenagos',
      type_line: 'Creature — Centaur Warrior',
      scryfall_uri: 'manual:Fanatic of Xenagos',
      power: '3',
      toughness: '3',
    }
    seats[0].handCards.push(fanatic)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    castSpell(seats, state, 1, fanatic.id, getCardSpellDefinition(fanatic))
    const choiceWindow = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)

    expect(choiceWindow.turnState.pendingKeywordChoice).toMatchObject({
      chooserSeatId: 1,
      decision: { type: 'choosePlayer', options: [expect.objectContaining({ seatId: 2 }), expect.objectContaining({ seatId: 3 })] },
    })
    const opponentSelected = resolvePendingKeywordChoice(seats, choiceWindow.turnState, 1, { value: '3' })
    expect(opponentSelected.ok, opponentSelected.error).toBe(true)
    expect(opponentSelected.turnState.pendingKeywordChoice).toMatchObject({ chooserSeatId: 3, decision: { type: 'yesNo' } })
    const entered = resolvePendingKeywordChoice(seats, opponentSelected.turnState, 3, { value: 'no' },
      getBattlefieldTriggeredAbilities)
    expect(entered.ok, entered.error).toBe(true)
    // Tribute was not paid: its trigger is on the stack.
    expect(entered.turnState.stack).toHaveLength(1)
    expect(seats[0].battlefieldCards.find((card) => card.id === fanatic.id)?.plusOneCounters ?? 0).toBe(0)
    const resolved = resolveTopOfStack(seats, entered.turnState, getBattlefieldTriggeredAbilities)

    expect(deriveCardCharacteristics(
      fanatic,
      resolved.turnState.continuousEffects,
      seats,
    ).power).toBe(5)
  })

  it('adds Modular counters on entry and transfers them to a chosen artifact creature on death', () => {
    const seats = createSeats()
    const worker = {
      id: 'worker',
      name: 'Arcbound Worker',
      type_line: 'Artifact Creature — Construct',
      scryfall_uri: 'manual:Arcbound Worker',
      power: '0',
      toughness: '0',
    }
    const target: any = {
      id: 'artifact-creature',
      name: 'Artifact Creature',
      type_line: 'Artifact Creature',
      power: '1',
      toughness: '1',
    }
    seats[0].handCards.push(worker)
    seats[0].handCount = 1
    seats[0].manaCounters.colorless = 1
    seats[0].battlefieldCards.push(target)
    const state = createTurnState()
    castSpell(seats, state, 1, worker.id, getCardSpellDefinition(worker))
    resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(seats[0].battlefieldCards.find((card) => card.id === worker.id)?.plusOneCounters).toBe(1)

    putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      label: 'Sacrifice Arcbound Worker',
      instructions: [{ type: 'effectProgram', program: [{ op: 'sacrifice', objects: { card: worker.id } }] }],
    })
    const death = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    const targetChoice = resolvePendingKeywordChoice(
      seats,
      death.turnState,
      1,
      { value: target.id },
    )
    const firstPass = passPriority(seats, targetChoice.turnState, 1, getBattlefieldTriggeredAbilities)
    const effectChoice = passPriority(seats, firstPass.turnState, 2, getBattlefieldTriggeredAbilities)
    const selected = resolvePendingKeywordChoice(
      seats,
      effectChoice.turnState,
      1,
      { value: 'yes' },
    )
    const resolved = passPriority(seats, selected.turnState, 1, getBattlefieldTriggeredAbilities)

    expect(resolved.ok).toBe(true)
    expect(target.plusOneCounters).toBe(1)
  })
})

