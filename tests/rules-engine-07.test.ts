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

describe('Amplify, Fortify, Recover, Transfigure, and Transmute', () => {
  it('chooses matching creature cards for Amplify before the creature enters', () => {
    const seats = createSeats()
    const dragon = {
      id: 'kilnmouth',
      name: 'Kilnmouth Dragon',
      type_line: 'Creature — Dragon',
      scryfall_uri: 'https://scryfall.com/card/test/1/kilnmouth-dragon',
      mana_cost: '{5}{R}{R}',
      keywords: ['Amplify'],
      keywordValues: { Amplify: 3 },
      keywordCosts: {},
      oracle_text: 'Amplify 3',
      card_faces: [],
      power: '3',
      toughness: '3',
      cmc: 7,
    }
    const revealedDragon = {
      id: 'dragon-card',
      name: 'Dragon card',
      type_line: 'Creature — Dragon',
      keywords: [],
    }
    // A creature that shares no creature type is not offered.
    const goblin = { id: 'goblin-card', name: 'Goblin card', type_line: 'Creature — Goblin', keywords: [] }
    seats[0].handCards.push(dragon, revealedDragon, goblin)
    seats[0].handCount = 3
    seats[0].manaCounters.red = 2
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()

    expect(castSpell(seats, state, 1, dragon.id, getCardSpellDefinition(dragon)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects',
      options: [expect.objectContaining({ id: revealedDragon.id })] })
    expect(seats[0].battlefieldCards).toHaveLength(0)

    expect(resolvePendingKeywordChoice(seats, state, 1, { values: [revealedDragon.id] }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards.find((card) => card.id === dragon.id)?.plusOneCounters).toBe(3)
  })

  it('uses Fortify to attach a Fortification to a land you control', () => {
    const seats = createSeats()
    const fortification: any = {
      id: 'garrison',
      name: 'Darksteel Garrison',
      type_line: 'Artifact — Fortification',
      scryfall_uri: 'manual:Darksteel Garrison',
      keywords: ['Fortify'],
      rotation: 0,
    }
    const land: any = { id: 'forest', name: 'Forest', type_line: 'Basic Land — Forest', rotation: 0 }
    seats[0].battlefieldCards.push(fortification, land)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    const activated = activateKeywordAbility(seats, state, 1, fortification.id, 'fortify', land.id)
    expect(activated.ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(fortification.attachedToCardId).toBe(land.id)
    expect(fortification.attachedToLand).toBe(true)

    seats[0].battlefieldCards = [fortification]
    performStateBasedActions(seats, state)
    expect(fortification.attachedToCardId).toBeUndefined()
    expect(fortification.attachedToLand).toBeUndefined()
  })

  it.each(['pay', 'decline'] as const)('resolves Recover when a creature owned by its controller dies (%s)', (choice) => {
    const seats = createSeats()
    const recoveryCard = {
      id: 'krovikan-rot',
      name: 'Krovikan Rot',
      type_line: 'Instant',
      scryfall_uri: 'manual:Krovikan Rot',
    }
    seats[0].graveyardCards.push(recoveryCard)
    seats[0].graveyardCount = 1
    if (choice === 'pay') {
      seats[0].manaCounters.black = 1
      seats[0].manaCounters.colorless = 1
    }
    const state = createTurnState()
    const deathEvent = {
      type: 'creature-died',
      cardId: 'owned-creature',
      seatId: 2,
      ownerSeatId: 1,
      name: 'Owned creature',
      typeLine: 'Creature — Test',
    }
    const definitions = flatBattlefieldTriggers(seats, [deathEvent], state)
    expect(queueTriggeredAbilities(seats, state, [deathEvent], definitions)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'payCost' } })

    expect(resolvePendingKeywordChoice(seats, state, 1, { value: choice }).ok).toBe(true)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(seats[0].graveyardCount).toBe(0)
    expect(choice === 'pay' ? seats[0].handCards : seats[0].exileCards)
      .toContainEqual(expect.objectContaining({ id: recoveryCard.id }))
    expect(choice === 'pay' ? seats[0].handCount : seats[0].exileCount)
      .toBe(choice === 'pay' ? seats[0].handCards.length : seats[0].exileCards.length)
  })

  it('lets Transmute search for a card with the source card mana value', () => {
    const seats = createSeats()
    const source = {
      id: 'dimir-house-guard',
      name: 'Dimir House Guard',
      type_line: 'Creature — Skeleton',
      scryfall_uri: 'manual:Dimir House Guard',
      keywords: ['Transmute'],
      cmc: 4,
    }
    const matchingCard = { id: 'matching-card', name: 'Matching card', type_line: 'Artifact', cmc: 4 }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].mainDeck = [matchingCard]
    seats[0].manaCounters.black = 2
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, source.id, 'transmute').ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: source.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.searchKind).toBe('mana-value')
    expect(resolveLandcycling(seats[0], matchingCard.id).found).toBe(true)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: matchingCard.id }))
  })

  it('lets Transfigure search for a creature with mana value one greater', () => {
    const seats = createSeats()
    const source = {
      id: 'fleshwrither',
      name: 'Fleshwrither',
      type_line: 'Creature — Horror',
      scryfall_uri: 'manual:Fleshwrither',
      keywords: ['Transfigure'],
      cmc: 4,
    }
    const matchingCreature = {
      id: 'five-mana-creature',
      name: 'Five-mana creature',
      type_line: 'Creature — Wizard',
      cmc: 5,
    }
    seats[0].battlefieldCards.push(source)
    seats[0].mainDeck = [matchingCreature]
    seats[0].manaCounters.black = 2
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, source.id, 'transfigure').ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: source.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.searchKind).toBe('creature-mana-value')
    expect(resolveLandcycling(seats[0], matchingCreature.id).found).toBe(true)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: matchingCreature.id }))
  })
})

describe('Landwalk, Hexproof from, Enchant, and Living weapon', () => {
  it('reads the structured Hexproof from qualifier from a named card definition', () => {
    expect(getCardHexproofFromQualities({ name: 'Breaker of Creation' })).toEqual(['each color'])
  })

  it.each([
    ['red', false],
    ['blue', true],
  ] as const)('restricts targeting by the specified color for Hexproof from %s', (quality, canTarget) => {
    const seats = createSeats()
    const shock = {
      id: `shock-${quality}`,
      name: 'Shock',
      type_line: 'Instant',
      scryfall_uri: 'manual:Shock',
      colors: ['R'],
    }
    const target = {
      id: `target-${quality}`,
      name: 'Target creature',
      type_line: 'Creature — Test',
      colors: ['G'],
      hexproofFromQualities: [quality],
    }
    seats[0].handCards.push(shock)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    seats[1].battlefieldCards.push(target)
    const state = createTurnState()

    expect(castSpell(
      seats,
      state,
      1,
      shock.id,
      getCardSpellDefinition(shock),
      { targetCardId: target.id },
    ).ok).toBe(canTarget)
  })

  it('casts an Enchant creature Aura and attaches it to the targeted creature', () => {
    const seats = createSeats()
    const aura = {
      id: 'pacifism',
      name: 'Pacifism',
      type_line: 'Enchantment — Aura',
      scryfall_uri: 'manual:Pacifism',
      keywords: ['Enchant'],
    }
    const creature = {
      id: 'enchanted-creature',
      name: 'Creature',
      type_line: 'Creature — Test',
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(aura)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    seats[1].battlefieldCards.push(creature)
    const state = createTurnState()

    expect(castSpell(
      seats,
      state,
      1,
      aura.id,
      getCardSpellDefinition(aura),
      { targetCardId: creature.id },
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === aura.id)?.attachedToCardId)
      .toBe(creature.id)
  })

  it('does not let an Aura enter if its target is illegal on resolution', () => {
    const seats = createSeats()
    const aura = {
      id: 'pacifism-illegal-target',
      name: 'Pacifism',
      type_line: 'Enchantment — Aura',
      scryfall_uri: 'manual:Pacifism',
      keywords: ['Enchant'],
    }
    const creature = {
      id: 'removed-creature',
      name: 'Creature',
      type_line: 'Creature — Test',
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(aura)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    seats[1].battlefieldCards.push(creature)
    const state = createTurnState()

    expect(castSpell(
      seats,
      state,
      1,
      aura.id,
      getCardSpellDefinition(aura),
      { targetCardId: creature.id },
    ).ok).toBe(true)
    seats[1].battlefieldCards = []
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: aura.id }))
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: aura.id }))
  })

  it('creates and attaches a 1/1 Germ token for Living weapon', () => {
    const seats = createSeats()
    const equipment = {
      id: 'flayer-husk',
      name: 'Flayer Husk',
      type_line: 'Artifact — Equipment',
      scryfall_uri: 'manual:Flayer Husk',
      keywords: ['Living weapon'],
    }
    seats[0].handCards.push(equipment)
    seats[0].handCount = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(castSpell(seats, state, 1, equipment.id, getCardSpellDefinition(equipment)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const germ = seats[0].battlefieldCards.find((card) => card.name === 'Germ')
    const resolvedEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
    expect(germ?.isToken).toBe(true)
    expect(resolvedEquipment?.attachedToCardId).toBe(germ?.id)
    expect(deriveCardCharacteristics(germ, [], seats)).toMatchObject({ power: 1, toughness: 1 })
  })
})

describe('remaining conditional and costed mana-output lands', () => {
  it('adds Urza land bonus mana only while the controller has the complete Tron set', () => {
    const seats = createSeats()
    const mine = createRulesLandCard(
      'urza-mine',
      "Urza's Mine",
      "Land — Urza's Mine",
      ['C'],
      "{T}: Add {C}. If you control an Urza's Power-Plant and an Urza's Tower, add {C}{C} instead.",
    )
    const plant = createRulesLandCard(
      'urza-plant',
      "Urza's Power Plant",
      "Land — Urza's Power-Plant",
      ['C'],
      "{T}: Add {C}. If you control an Urza's Mine and an Urza's Tower, add {C}{C} instead.",
    )
    const tower = createRulesLandCard(
      'urza-tower',
      "Urza's Tower",
      "Land — Urza's Tower",
      ['C'],
      "{T}: Add {C}. If you control an Urza's Mine and an Urza's Power-Plant, add {C}{C}{C} instead.",
    )
    seats[0].battlefieldCards.push(mine, plant)
    expect(getLandManaAbilityOptions(mine, seats)[0].colors).toEqual(['colorless'])
    seats[0].battlefieldCards.push(tower)

    const state = createTurnState()
    expect(getLandManaAbilityOptions(mine, seats)[0].colors).toEqual(['colorless', 'colorless'])
    expect(getLandManaAbilityOptions(plant, seats)[0].colors).toEqual(['colorless', 'colorless'])
    expect(getLandManaAbilityOptions(tower, seats)[0].colors)
      .toEqual(['colorless', 'colorless', 'colorless'])
    for (const land of [mine, plant, tower]) {
      expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 0).ok).toBe(true)
    }
    expect(seats[0].manaCounters.colorless).toBe(7)
  })

  it('grants green and white mana from its owner’s graveyard to only that owner’s lands', () => {
    const seats = createSeats()
    const portal = createRulesLandCard(
      'riftstone-portal',
      'Riftstone Portal',
      'Land',
      ['C', 'G', 'W'],
      '{T}: Add {C}.\nAs long as this card is in your graveyard, lands you control have "{T}: Add {G} or {W}."',
    )
    const forest = createRulesLandCard(
      'forest',
      'Forest',
      'Basic Land — Forest',
      ['G'],
      '{T}: Add {G}.',
    )
    const island = createRulesLandCard(
      'island',
      'Island',
      'Basic Land — Island',
      ['U'],
      '{T}: Add {U}.',
    )
    seats[0].graveyardCards.push({ ...portal, ownerSeatId: 1 })
    seats[0].battlefieldCards.push(forest)
    seats[1].battlefieldCards.push(island)

    expect(getLandManaOptions(forest, seats)).toEqual(['green', 'white'])
    expect(getLandManaOptions(island, seats)).toEqual(['blue'])
    expect(getLandManaAbilityOptions(forest, seats)).toContainEqual({ colors: ['white'] })
    expect(tapBasicLandForMana(seats, createTurnState(), 1, forest.id, undefined, 2).ok).toBe(true)
    expect(seats[0].manaCounters.white).toBe(1)
  })

  it('replaces duplicate Sheltered Valley entries and checks its upkeep land limit on resolution', () => {
    const seats = createSeats()
    const oracleText = [
      'If this land would enter, instead sacrifice each other permanent named Sheltered Valley you control, then put this land onto the battlefield.',
      'At the beginning of your upkeep, if you control three or fewer lands, you gain 1 life.',
      '{T}: Add {C}.',
    ].join('\n')
    const existing = createRulesLandCard(
      'sheltered-old',
      'Sheltered Valley',
      'Land',
      ['C'],
      oracleText,
    )
    const newValley = createRulesLandCard(
      'sheltered-new',
      'Sheltered Valley',
      'Land',
      ['C'],
      oracleText,
    )
    seats[0].battlefieldCards.push(existing)
    seats[0].handCards.push(newValley)
    seats[0].handCount = 1
    const state = createTurnState()

    const entry = playBasicLand(seats, state, 1, newValley.id)
    expect(entry.ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: newValley.id }))
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: existing.id }))
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: existing.id }))

    const upkeepEvent = { type: 'upkeep-begins', cardId: newValley.id, seatId: 1 }
    const definitions = flatBattlefieldTriggers(seats, [upkeepEvent], state)
    expect(queueTriggeredAbilities(seats, state, [upkeepEvent], definitions)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)

    for (let index = 0; index < 3; index += 1) {
      seats[0].battlefieldCards.push({
        id: `extra-land-${index}`,
        name: `Extra land ${index}`,
        type_line: 'Land',
      })
    }
    const nextUpkeep = { ...upkeepEvent }
    const nextDefinitions = flatBattlefieldTriggers(seats, [nextUpkeep], state)
    expect(queueTriggeredAbilities(seats, state, [nextUpkeep], nextDefinitions)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(41)
  })

  it('applies Sheltered Valley entry replacement when a land search puts it onto the battlefield', () => {
    const seats = createSeats()
    const oracleText = [
      'If this land would enter, instead sacrifice each other permanent named Sheltered Valley you control, then put this land onto the battlefield.',
      'At the beginning of your upkeep, if you control three or fewer lands, you gain 1 life.',
      '{T}: Add {C}.',
    ].join('\n')
    const existing = createRulesLandCard(
      'sheltered-search-old',
      'Sheltered Valley',
      'Land',
      ['C'],
      oracleText,
    )
    const searched = createRulesLandCard(
      'sheltered-search-new',
      'Sheltered Valley',
      'Land',
      ['C'],
      oracleText,
    )
    seats[0].battlefieldCards.push(existing)
    seats[0].mainDeck.push(searched)
    seats[0].pendingLandcycling = {
      landType: 'land',
      keyword: 'land ability',
      searchKind: 'card-type',
      searchValue: 'Land',
      destination: 'battlefield',
      candidateCardIds: [searched.id],
    }

    const result = resolveLandcycling(
      seats[0],
      searched.id,
      Math.random,
      false,
      createTurnState(),
      seats,
    )

    expect(result).toMatchObject({ ok: true, found: true, destination: 'battlefield' })
    expect(result.events).toContainEqual(expect.objectContaining({ cardId: existing.id }))
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: searched.id }))
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: existing.id }))
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: existing.id }))
  })

  it('sacrifices City of Traitors when its controller plays another land', () => {
    const seats = createSeats()
    const city = createRulesLandCard(
      'city-of-traitors',
      'City of Traitors',
      'Land',
      ['C'],
      'When you play another land, sacrifice this land.\n{T}: Add {C}{C}.',
    )
    seats[0].battlefieldCards.push(city)
    const state = createTurnState()
    const event = { type: 'land-played', cardId: 'another-land', seatId: 1 }
    const definitions = flatBattlefieldTriggers(seats, [event], state)

    expect(queueTriggeredAbilities(seats, state, [event], definitions)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: city.id }))
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: city.id }))
  })

  it('supports the five threshold abilities with their colored costs and effects', () => {
    const cases = [
      ['Barbarian Ring', 'R', 'Threshold — {R}, {T}, Sacrifice this land: It deals 2 damage to any target. Activate only if there are seven or more cards in your graveyard.'],
      ['Cabal Pit', 'B', 'Threshold — {B}, {T}, Sacrifice this land: Target creature gets -2/-2 until end of turn. Activate only if there are seven or more cards in your graveyard.'],
      ['Centaur Garden', 'G', 'Threshold — {G}, {T}, Sacrifice this land: Target creature gets +3/+3 until end of turn. Activate only if there are seven or more cards in your graveyard.'],
      ['Cephalid Coliseum', 'U', 'Threshold — {U}, {T}, Sacrifice this land: Target player draws three cards, then discards three cards. Activate only if there are seven or more cards in your graveyard.'],
      ['Nomad Stadium', 'W', 'Threshold — {W}, {T}, Sacrifice this land: You gain 4 life. Activate only if there are seven or more cards in your graveyard.'],
    ] as const
    for (const [name, color, abilityText] of cases) {
      const land: any = createRulesLandCard(
        `threshold-${name.toLocaleLowerCase('en').replaceAll(' ', '-')}`,
        name,
        'Land',
        [color],
        `{T}: Add {${color}}. This land deals 1 damage to you.\n${abilityText}`,
      )
      const definition = getCardLandRulesDefinition(land)
      expect(definition?.manaProductionDamages).toEqual([1])
      expect(definition?.activatedAbilities?.[0]?.activationCondition)
        .toEqual({ type: 'graveyardCount', minimum: 7 })
      expect(definition?.activatedAbilities?.[0]?.manaCost[color === 'R' ? 'red'
        : color === 'B' ? 'black' : color === 'G' ? 'green'
          : color === 'U' ? 'blue' : 'white']).toBe(1)
    }

    const seats = createSeats()
    seats[0].graveyardCards = Array.from({ length: 7 }, (_, index) => ({ id: `grave-${index}` }))
    const ring = createRulesLandCard(
      'barbarian-ring',
      'Barbarian Ring',
      'Land',
      ['R'],
      '{T}: Add {R}. This land deals 1 damage to you.\nThreshold — {R}, {T}, Sacrifice this land: It deals 2 damage to any target. Activate only if there are seven or more cards in your graveyard.',
    )
    seats[0].manaCounters.red = 1
    seats[0].battlefieldCards.push(ring)
    const state = createTurnState()
    const activation = activateLandAbility(
      seats,
      state,
      1,
      ring.id,
      0,
      undefined,
      undefined,
      2,
    )
    expect(activation.ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: ring.id }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(38)
  })

  it('supports Susur Secundi, Void Altar and its Station threshold ability', () => {
    const seats = createSeats()
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 1
    seats[0].mainDeck = Array.from({ length: 5 }, (_, index) => ({ name: `Draw ${index}` }))
    const planet: any = createRulesLandCard(
      'susur-secundi',
      'Susur Secundi, Void Altar',
      'Land — Planet',
      ['B'],
      'This land enters tapped.\n'
        + '{T}: Add {B}.\n'
        + 'Station (Tap another creature you control: Put charge counters equal to its power on this Planet. Station only as a sorcery.)\n'
        + '12+ | {1}{B}, {T}, Pay 2 life, Sacrifice a creature: Draw cards equal to the sacrificed creature\'s power. Activate only as a sorcery.',
      ['Station'],
    )
    const creature = {
      id: 'susur-station-creature',
      name: 'Station Creature',
      type_line: 'Creature — Human',
      power: '3',
      toughness: '3',
      rotation: 0,
      ownerSeatId: 1,
    }
    planet.chargeCounters = 9
    seats[0].battlefieldCards.push(planet, creature)
    const state = createTurnState()

    expect(planet.landRulesDefinition).toMatchObject({
      entry: { kind: 'tapped' },
      manaProductions: [['B']],
      activatedAbilities: [{
        kind: 'ruleSequence',
        manaCost: { generic: 1, black: 1 },
        tapCost: true,
        lifeCost: 2,
        sacrificeSource: false,
        sacrificeCreaturePowerDraw: true,
        sorcerySpeed: true,
        activationCondition: { type: 'chargeCountersAtLeast', minimum: 12 },
      }],
    })
    expect(getLandManaOptions(planet, seats)).toEqual(['black'])
    expect(getCardKeywordAbilitySummary(planet, seats)?.station?.amount).toBeNull()

    expect(activateLandAbility(
      seats, state, 1, planet.id, 0, undefined, undefined, undefined,
      undefined, undefined, creature.id,
    ).ok).toBe(false)
    expect(seats[0].manaCounters).toMatchObject({ black: 1, colorless: 1 })
    expect(creature.rotation).toBe(0)

    const stationActivation = activateKeywordAbility(
      seats, state, 1, planet.id, 'station', creature.id,
    )
    expect(stationActivation.ok, stationActivation.error).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(planet.chargeCounters).toBe(12)

    seats[0].lifeTotal = 1
    const insufficientLife = activateLandAbility(
      seats, state, 1, planet.id, 0, undefined, undefined, undefined,
      undefined, undefined, creature.id,
    )
    expect(insufficientLife.ok).toBe(false)
    expect(planet.rotation).toBe(0)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: creature.id }))
    expect(seats[0].manaCounters).toMatchObject({ black: 1, colorless: 1 })
    seats[0].lifeTotal = 40

    const activation = activateLandAbility(
      seats, state, 1, planet.id, 0, undefined, undefined, undefined,
      undefined, undefined, creature.id,
    )
    expect(activation).toMatchObject({ ok: true, lifePaid: 2 })
    expect(planet.rotation).toBe(90)
    expect(seats[0].lifeTotal).toBe(38)
    expect(seats[0].manaCounters).toMatchObject({ black: 0, colorless: 0 })
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: creature.id }))
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: creature.id }))
    expect(state.stack.at(-1)?.instructions).toMatchObject([{
      type: 'effectProgram',
      amount: 3,
      program: [{ op: 'draw', players: 'you', amount: { slot: 'amount' } }],
    }])

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(3)
    expect(seats[0].mainDeck).toHaveLength(2)
  })

  it('supports Station and threshold mana abilities on Evendo and Uthros', () => {
    const cases = [
      {
        name: 'Evendo, Waking Haven',
        color: 'G',
        manaColor: 'green',
        scalingType: 'creature',
        extraPermanents: [
          { id: 'evendo-creature', name: 'Creature', type_line: 'Creature — Human', power: '2', toughness: '2' },
          { id: 'evendo-artifact-creature', name: 'Artifact Creature', type_line: 'Artifact Creature — Construct', power: '1', toughness: '1' },
        ],
        expectedMana: ['green', 'green', 'green'],
        oracleText: 'This land enters tapped.\n'
          + '{T}: Add {G}.\n'
          + 'Station (Tap another creature you control: Put charge counters equal to its power on this Planet. Station only as a sorcery.)\n'
          + '12+ | {G}, {T}: Add {G} for each creature you control.',
      },
      {
        name: 'Uthros, Titanic Godcore',
        color: 'U',
        manaColor: 'blue',
        scalingType: 'artifact',
        extraPermanents: [
          { id: 'uthros-artifact', name: 'Artifact', type_line: 'Artifact — Equipment' },
          { id: 'uthros-artifact-creature', name: 'Artifact Creature', type_line: 'Artifact Creature — Construct', power: '1', toughness: '1' },
        ],
        expectedMana: ['blue', 'blue'],
        oracleText: 'This land enters tapped.\n'
          + '{T}: Add {U}.\n'
          + 'Station (Tap another creature you control: Put charge counters equal to its power on this Planet. Station only as a sorcery.)\n'
          + '12+ | {U}, {T}: Add {U} for each artifact you control.',
      },
    ]

    for (const [index, testCase] of cases.entries()) {
      const seats = createSeats()
      seats[0].manaCounters[testCase.manaColor] = 1
      const land: any = createRulesLandCard(
        `planet-mana-${index}`,
        testCase.name,
        'Land — Planet',
        [testCase.color],
        testCase.oracleText,
        ['Station'],
      )
      const stationCreature = {
        id: `planet-station-creature-${index}`,
        name: 'Station Creature',
        type_line: 'Creature — Human',
        power: '3',
        toughness: '3',
        rotation: 0,
      }
      seats[0].battlefieldCards.push(land, stationCreature, ...testCase.extraPermanents)
      const state = createTurnState()

      expect(land.landRulesDefinition?.manaProductionActivationConditions).toEqual([
        null,
        { type: 'chargeCountersAtLeast', minimum: 12 },
      ])
      expect(activateKeywordAbility(
        seats, state, 1, land.id, 'station', stationCreature.id,
      ).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(land.chargeCounters).toBe(3)
      land.chargeCounters = 11
      expect(getLandManaAbilityOptions(land, seats, state)).toEqual([
        expect.objectContaining({ colors: [testCase.manaColor] }),
      ])

      land.chargeCounters = 12
      const options = getLandManaAbilityOptions(land, seats, state)
      expect(options).toHaveLength(2)
      const scaledOptionIndex = options.findIndex((option) =>
        option.scaling?.cardType === testCase.scalingType)
      expect(scaledOptionIndex).toBe(1)
      const activation = tapBasicLandForMana(
        seats, state, 1, land.id, undefined, scaledOptionIndex,
      )
      expect(activation, activation.error).toMatchObject({
        ok: true,
        manaColors: testCase.expectedMana,
      })
    }
  })

  it('creates a legendary token copy of a target artifact or enchantment with Adagia', () => {
    const seats = createSeats()
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 3
    const adagia: any = createRulesLandCard(
      'adagia-live',
      'Adagia, Windswept Bastion',
      'Land — Planet',
      ['W'],
      'This land enters tapped.\n'
        + '{T}: Add {W}.\n'
        + 'Station (Tap another creature you control: Put charge counters equal to its power on this Planet. Station only as a sorcery.)\n'
        + '12+ | {3}{W}, {T}: Create a token that\'s a copy of target artifact or enchantment you control, except it\'s legendary. Activate only as a sorcery.',
      ['Station'],
    )
    adagia.chargeCounters = 8
    const target = {
      id: 'adagia-copy-target',
      name: 'Clockwork Golem',
      type_line: 'Artifact Creature — Golem',
      power: '2',
      toughness: '2',
      colors: [],
      keywords: ['Flying'],
      plusOneCounters: 2,
      rotation: 0,
      ownerSeatId: 1,
      scryfall_uri: 'https://example.invalid/clockwork-golem',
    }
    const opponentTarget = {
      ...target,
      id: 'adagia-opponent-target',
      name: 'Opponent Golem',
      ownerSeatId: 2,
    }
    seats[0].battlefieldCards.push(adagia, target)
    seats[1].battlefieldCards.push(opponentTarget)
    const state = createTurnState()

    expect(adagia.landRulesDefinition?.activatedAbilities).toMatchObject([{
      kind: 'ruleSequence',
      manaCost: { generic: 3, white: 1 },
      targetFilter: 'artifactOrEnchantment',
      targetController: 'controller',
      sorcerySpeed: true,
      activationCondition: { type: 'chargeCountersAtLeast', minimum: 12 },
    }])
    expect(activateKeywordAbility(
      seats, state, 1, adagia.id, 'station', target.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(adagia.chargeCounters).toBe(12)
    expect(activateLandAbility(
      seats, state, 1, adagia.id, 0, opponentTarget.id,
    ).ok).toBe(false)
    expect(seats[0].manaCounters).toMatchObject({ white: 1, colorless: 3 })
    expect(activateLandAbility(
      seats, state, 1, adagia.id, 0, target.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    const copy = seats[0].battlefieldCards.find((permanent) =>
      permanent.isToken === true && permanent.name === target.name)
    expect(copy).toMatchObject({
      type_line: 'Legendary Artifact Creature — Golem',
      power: '2',
      toughness: '2',
      keywords: ['Flying'],
      isToken: true,
      rotation: 0,
    })
    expect(copy?.plusOneCounters).toBeUndefined()
  })

  it('sacrifices a land for Kavaron and gives controlled creatures +1/+0 and haste', () => {
    const seats = createSeats()
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 1
    const kavaron: any = createRulesLandCard(
      'kavaron-live',
      'Kavaron, Memorial World',
      'Land — Planet',
      ['R'],
      'This land enters tapped.\n'
        + '{T}: Add {R}.\n'
        + 'Station (Tap another creature you control: Put charge counters equal to its power on this Planet. Station only as a sorcery.)\n'
        + '12+ | {1}{R}, {T}, Sacrifice a land: Create a 2/2 colorless Robot artifact creature token, then creatures you control get +1/+0 and gain haste until end of turn.',
      ['Station'],
    )
    kavaron.chargeCounters = 10
    kavaron.tokens = [{
      name: 'Robot',
      type_line: 'Token Artifact Creature — Robot',
      power: '2',
      toughness: '2',
      colors: [],
      keywords: [],
      scryfall_uri: 'https://example.invalid/robot-token',
    }]
    const landToSacrifice = {
      id: 'kavaron-land-cost',
      name: 'Spare Land',
      type_line: 'Land',
      ownerSeatId: 1,
      rotation: 0,
    }
    const creature = {
      id: 'kavaron-creature',
      name: 'Controlled Creature',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
      keywords: [],
      ownerSeatId: 1,
      rotation: 0,
    }
    const opponentCreature = {
      ...creature,
      id: 'kavaron-opponent-creature',
      ownerSeatId: 2,
    }
    seats[0].battlefieldCards.push(kavaron, landToSacrifice, creature)
    seats[1].battlefieldCards.push(opponentCreature)
    const state = createTurnState()

    expect(kavaron.landRulesDefinition?.activatedAbilities).toMatchObject([{
      kind: 'ruleSequence',
      manaCost: { generic: 1, red: 1 },
      sacrificeLandCost: true,
      activationCondition: { type: 'chargeCountersAtLeast', minimum: 12 },
    }])
    expect(activateKeywordAbility(
      seats, state, 1, kavaron.id, 'station', creature.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(kavaron.chargeCounters).toBe(12)
    expect(activateLandAbility(
      seats, state, 1, kavaron.id,
    ).ok).toBe(false)
    expect(activateLandAbility(
      seats, state, 1, kavaron.id, 0, undefined, undefined, undefined,
      undefined, undefined, undefined, landToSacrifice.id,
    ).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(
      expect.objectContaining({ id: landToSacrifice.id }),
    )
    expect(kavaron.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    const robot = seats[0].battlefieldCards.find((permanent) => permanent.name === 'Robot')
    for (const permanent of [creature, robot]) {
      expect(deriveCardCharacteristics(
        permanent,
        state.continuousEffects,
        seats,
        state,
      )).toMatchObject({ power: 3, keywords: expect.arrayContaining(['Haste']) })
    }
    expect(deriveCardCharacteristics(
      opponentCreature,
      state.continuousEffects,
      seats,
      state,
    ).power).toBe(2)
    expect(deriveCardCharacteristics(
      opponentCreature,
      state.continuousEffects,
      seats,
      state,
    ).keywords).not.toContain('Haste')
  })

  it('removes Barbarian Ring damage from planeswalkers and puts one with zero loyalty into the graveyard', () => {
    const seats = createSeats()
    seats[0].graveyardCards = Array.from({ length: 7 }, (_, index) => ({ id: `pw-grave-${index}` }))
    seats[0].manaCounters.red = 2
    const ringOracle = '{T}: Add {R}. This land deals 1 damage to you.\nThreshold — {R}, {T}, Sacrifice this land: It deals 2 damage to any target. Activate only if there are seven or more cards in your graveyard.'
    const rings = ['ring-nonlethal', 'ring-lethal'].map((id) =>
      createRulesLandCard(id, 'Barbarian Ring', 'Land', ['R'], ringOracle))
    const survivors: any = {
      id: 'planeswalker-survivors',
      name: 'Planeswalker Survivors',
      type_line: 'Planeswalker',
      loyalty: '4',
      numberCounter: 4,
    }
    const defeated = {
      id: 'planeswalker-defeated',
      name: 'Planeswalker Defeated',
      type_line: 'Planeswalker',
      loyalty: '2',
      numberCounter: 2,
    }
    seats[0].battlefieldCards.push(...rings)
    seats[1].battlefieldCards.push(survivors, defeated)
    const state = createTurnState()

    expect(activateLandAbility(
      seats,
      state,
      1,
      rings[0].id,
      0,
      survivors.id,
      undefined,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(survivors.numberCounter).toBe(2)
    expect(survivors.damageMarked).toBeUndefined()

    expect(activateLandAbility(
      seats,
      state,
      1,
      rings[1].id,
      0,
      defeated.id,
      undefined,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContainEqual(
      expect.objectContaining({ id: defeated.id }),
    )
    expect(seats[1].graveyardCards).toContainEqual(
      expect.objectContaining({ id: defeated.id }),
    )
  })

  it('lets Barbarian Ring target a battle (115.4, RV36S) and its damage removes defense counters', () => {
    const seats = createSeats()
    seats[0].graveyardCards = Array.from({ length: 7 }, (_, index) => ({ id: `battle-grave-${index}` }))
    seats[0].manaCounters.red = 1
    const ring = createRulesLandCard(
      'barbarian-ring-battle',
      'Barbarian Ring',
      'Land',
      ['R'],
      '{T}: Add {R}. This land deals 1 damage to you.\nThreshold — {R}, {T}, Sacrifice this land: It deals 2 damage to any target. Activate only if there are seven or more cards in your graveyard.',
    )
    const battle = {
      id: 'target-battle',
      name: 'Target Battle',
      type_line: 'Battle — Siege',
      defenseCounters: 5,
      battleProtectorSeatId: 1,
    }
    seats[0].battlefieldCards.push(ring)
    seats[1].battlefieldCards.push(battle)

    const state = createTurnState()
    const result = activateLandAbility(
      seats,
      state,
      1,
      ring.id,
      0,
      battle.id,
      undefined,
    )

    expect(result.ok, result.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards.find((card: any) => card.id === battle.id)?.defenseCounters).toBe(3)
  })

  it('resolves the Cabal Pit, Centaur Garden, and Nomad Stadium threshold abilities', () => {
    const seats = createSeats()
    seats[0].graveyardCards = Array.from({ length: 7 }, (_, index) => ({ id: `ability-grave-${index}` }))
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.white = 1
    const oracleByName = {
      'Cabal Pit': '{T}: Add {B}. This land deals 1 damage to you.\nThreshold — {B}, {T}, Sacrifice this land: Target creature gets -2/-2 until end of turn. Activate only if there are seven or more cards in your graveyard.',
      'Centaur Garden': '{T}: Add {G}. This land deals 1 damage to you.\nThreshold — {G}, {T}, Sacrifice this land: Target creature gets +3/+3 until end of turn. Activate only if there are seven or more cards in your graveyard.',
      'Nomad Stadium': '{T}: Add {W}. This land deals 1 damage to you.\nThreshold — {W}, {T}, Sacrifice this land: You gain 4 life. Activate only if there are seven or more cards in your graveyard.',
    }
    const lands = Object.entries(oracleByName).map(([name, oracleText]) =>
      createRulesLandCard(
        `threshold-${name.toLocaleLowerCase('en').replaceAll(' ', '-')}`,
        name,
        'Land',
        [name === 'Cabal Pit' ? 'B' : name === 'Centaur Garden' ? 'G' : 'W'],
        oracleText,
      ))
    const target = {
      id: 'threshold-target',
      name: 'Threshold target',
      type_line: 'Creature — Human',
      power: '5',
      toughness: '5',
    }
    seats[0].battlefieldCards.push(...lands, target)
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, lands[0].id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).power).toBe(3)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).toughness).toBe(3)

    expect(activateLandAbility(seats, state, 1, lands[1].id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).power).toBe(6)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).toughness).toBe(6)

    expect(activateLandAbility(seats, state, 1, lands[2].id, 0).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(44)
  })

  it('draws before making the targeted player discard three cards with Cephalid Coliseum', () => {
    const seats = createSeats()
    seats[0].graveyardCards = Array.from({ length: 7 }, (_, index) => ({ id: `threshold-${index}` }))
    seats[0].manaCounters.blue = 1
    seats[1].mainDeck = Array.from({ length: 5 }, (_, index) => ({
      id: `drawn-${index}`,
      name: `Drawn ${index}`,
    }))
    const coliseum = createRulesLandCard(
      'cephalid-coliseum',
      'Cephalid Coliseum',
      'Land',
      ['U'],
      '{T}: Add {U}. This land deals 1 damage to you.\nThreshold — {U}, {T}, Sacrifice this land: Target player draws three cards, then discards three cards. Activate only if there are seven or more cards in your graveyard.',
    )
    seats[0].battlefieldCards.push(coliseum)
    const state = createTurnState()

    expect(activateLandAbility(
      seats,
      state,
      1,
      coliseum.id,
      0,
      undefined,
      undefined,
      2,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].handCards).toHaveLength(3)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    for (let index = 0; index < 3; index += 1) {
      const discardedId = state.pendingKeywordChoice?.decision?.options?.[0]?.value
      expect(discardedId).toBeTruthy()
      const result = resolvePendingKeywordChoice(
        seats,
        state,
        2,
        { value: discardedId },
      )
      expect(result.ok).toBe(true)
    }
    expect(seats[1].handCards).toHaveLength(0)
    expect(seats[1].graveyardCards).toHaveLength(3)
    expect(state.pendingKeywordChoice).toBeNull()
  })

  it('deals one damage to its controller when activating each threshold land for mana', () => {
    const cases = [
      ['Barbarian Ring', 'R'],
      ['Cabal Pit', 'B'],
      ['Centaur Garden', 'G'],
      ['Cephalid Coliseum', 'U'],
      ['Nomad Stadium', 'W'],
    ] as const
    for (const [name, color] of cases) {
      const seats = createSeats()
      const land: any = createRulesLandCard(
        name.toLocaleLowerCase('en').replaceAll(' ', '-'),
        name,
        'Land',
        [color],
        `{T}: Add {${color}}. This land deals 1 damage to you.`,
      )
      seats[0].battlefieldCards.push(land)

      expect(tapBasicLandForMana(seats, createTurnState(), 1, land.id, undefined, 0).ok).toBe(true)
      expect(seats[0].lifeTotal).toBe(39)
      expect(seats[0].manaCounters[color === 'R' ? 'red'
        : color === 'B' ? 'black' : color === 'G' ? 'green'
          : color === 'U' ? 'blue' : 'white']).toBe(1)
    }
  })
})

describe("Dungeon Descent and Theorist's Sanctum", () => {
  const dungeonDescentText = 'This land enters tapped.\n'
    + '{T}: Add {C}.\n'
    + '{4}, {T}, Tap an untapped legendary creature you control: Venture into the dungeon. Activate only as a sorcery.'
  const theoristSanctumText = '{T}: Add {U}.\n'
    + 'As this land enters, you may behold a Jace. If you don\'t, this land enters tapped. '
    + '(To behold a Jace, choose a Jace you control or reveal a Jace card from your hand.)\n'
    + '{2}{U}, {T}: Empower Jace 2.'

  it("parses Dungeon Descent costs and Theorist's Sanctum entry and Empower Jace rules", () => {
    const dungeonDescent = createRulesLandCard(
      'dungeon-descent',
      'Dungeon Descent',
      'Land',
      ['C'],
      dungeonDescentText,
      ['Venture into the dungeon'],
    )
    const theoristSanctum = createRulesLandCard(
      'theorists-sanctum',
      "Theorist's Sanctum",
      'Land — Island',
      ['U'],
      theoristSanctumText,
      ['Behold', 'Empower Jace'],
    )

    expect(dungeonDescent.landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 4 },
      tapCost: true,
      sorcerySpeed: true,
      additionalPermanentCost: {
        action: 'tap',
        filter: 'creature',
        count: 1,
        legendary: true,
      },
      instructions: [{ type: 'effectProgram', program: [{ do: 'venture' }] }],
    })
    expect(theoristSanctum.landRulesDefinition).toMatchObject({
      entry: {
        kind: 'revealOrTapped',
        subtypes: ['Jace'],
        controlSubtype: 'Jace',
      },
      activatedAbilities: [{
        kind: 'ruleSequence',
        manaCost: { generic: 2, blue: 1 },
        tapCost: true,
        instructions: [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([
          expect.objectContaining({ do: 'if', condition: { exists: expect.objectContaining({ subtype: 'Jace' }) } })]) })],
      }],
    })
  })

  it('starts a Dungeon, asks for a branching room, and tracks completion', () => {
    const seats = createSeats()
    const source = createRulesLandCard(
      'dungeon-descent-source',
      'Dungeon Descent',
      'Land',
      ['C'],
      dungeonDescentText,
      ['Venture into the dungeon'],
    )
    const legendaryCreature = {
      id: 'legendary-creature',
      name: 'Legendary Creature',
      type_line: 'Legendary Creature — Human',
      rotation: 0,
    }
    const nonlegendaryCreature = {
      id: 'nonlegendary-creature',
      name: 'Nonlegendary Creature',
      type_line: 'Creature — Human',
      rotation: 0,
    }
    const dungeon: any = {
      id: 'lost-mine',
      name: 'Lost Mine of Phandelver',
      type_line: 'Dungeon',
      oracle_text: 'Cave Entrance — You take the initiative. (Leads to: Goblin Lair, Storeroom)\n'
        + 'Goblin Lair — Create a 1/1 red Goblin creature token.\n'
        + 'Storeroom — Scry 1.',
      rotation: 0,
    }
    seats[0].manaCounters.colorless = 4
    seats[0].battlefieldCards.push(source, legendaryCreature, nonlegendaryCreature, dungeon)
    const state = createTurnState()
    const activate = (creatureId = legendaryCreature.id) => activateLandAbility(
      seats,
      state,
      1,
      source.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [creatureId],
    )

    state.step = 'beginningOfCombat'
    expect(activate().ok).toBe(false)
    expect(source.rotation).toBe(0)
    state.step = 'precombatMain'
    expect(activate(nonlegendaryCreature.id).ok).toBe(false)
    expect(nonlegendaryCreature.rotation).toBe(0)
    const successfulActivation = activate()
    expect(successfulActivation.ok, successfulActivation.error).toBe(true)
    expect(source.rotation).toBe(90)
    expect(legendaryCreature.rotation).toBe(90)
    Object.assign(state, sanitizeRulesRuntimeState(state))
    expect(state.stack[0].costTappedCreaturePower).toBeNull()
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(dungeon.dungeonRoom).toBe(0)
    expect(dungeon.dungeonCompleted).toBe(false)

    source.rotation = 0
    legendaryCreature.rotation = 0
    seats[0].manaCounters.colorless = 4
    expect(activate().ok).toBe(true)
    const branch = resolveTopOfStack(seats, state)
    expect(branch).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options).toEqual([
      { value: '1', label: 'Room 2: Goblin Lair' },
      { value: '2', label: 'Room 3: Storeroom' },
    ])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: '2' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(dungeon.dungeonRoom).toBe(2)
    expect(dungeon.dungeonCompleted).toBe(true)
  })

  it("reveals or controls a Jace for Theorist's Sanctum to enter untapped", () => {
    const land: any = createRulesLandCard(
      'theorists-sanctum-entry',
      "Theorist's Sanctum",
      'Land — Island',
      ['U'],
      theoristSanctumText,
      ['Behold', 'Empower Jace'],
    )
    const jaceCard = {
      id: 'jace-card',
      name: "Jace, the Mind Sculptor",
      type_line: 'Legendary Planeswalker — Jace',
    }
    const revealSeats = createSeats()
    revealSeats[0].handCards.push(land, jaceCard)
    revealSeats[0].handCount = 2
    expect(playBasicLand(
      revealSeats,
      createTurnState(),
      1,
      land.id,
      { revealCardId: jaceCard.id },
    )).toMatchObject({ ok: true, entersTapped: false })

    const controlSeats = createSeats()
    const controlledLand = { ...land, id: 'controlled-jace-sanctum' }
    controlSeats[0].handCards.push(controlledLand)
    controlSeats[0].handCount = 1
    controlSeats[0].battlefieldCards.push(jaceCard)
    expect(playBasicLand(
      controlSeats,
      createTurnState(),
      1,
      controlledLand.id,
      { revealCardId: null, beholdControlledSubtype: true },
    )).toMatchObject({ ok: true, entersTapped: false })

    const declineControlSeats = createSeats()
    const declineControlLand = { ...land, id: 'declined-jace-behold-sanctum' }
    declineControlSeats[0].handCards.push(declineControlLand)
    declineControlSeats[0].handCount = 1
    declineControlSeats[0].battlefieldCards.push(jaceCard)
    expect(playBasicLand(
      declineControlSeats,
      createTurnState(),
      1,
      declineControlLand.id,
      { revealCardId: null, beholdControlledSubtype: false },
    )).toMatchObject({ ok: true, entersTapped: true })

    const tappedSeats = createSeats()
    const tappedLand = { ...land, id: 'tapped-jace-sanctum' }
    tappedSeats[0].handCards.push(tappedLand)
    tappedSeats[0].handCount = 1
    expect(playBasicLand(
      tappedSeats,
      createTurnState(),
      1,
      tappedLand.id,
      { revealCardId: null },
    )).toMatchObject({ ok: true, entersTapped: true })
  })

  it("creates a Jace token with two loyalty, then empowers an existing token", () => {
    const seats = createSeats()
    const land: any = createRulesLandCard(
      'theorists-sanctum-activation',
      "Theorist's Sanctum",
      'Land — Island',
      ['U'],
      theoristSanctumText,
      ['Behold', 'Empower Jace'],
    )
    seats[0].manaCounters.colorless = 2
    seats[0].manaCounters.blue = 1
    seats[0].battlefieldCards.push(land)
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, land.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const jace = seats[0].battlefieldCards.find((card) => card.name === 'Jace')
    expect(jace).toMatchObject({
      type_line: 'Token Planeswalker — Jace',
      loyalty: '0',
      colors: ['U'],
      numberCounter: 2,
      showNumberCounter: true,
      isToken: true,
    })

    land.rotation = 0
    seats[0].manaCounters.colorless = 2
    seats[0].manaCounters.blue = 1
    expect(activateLandAbility(seats, state, 1, land.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(jace.numberCounter).toBe(4)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Jace')).toHaveLength(1)
  })

  it('initializes runtime loyalty counters from the imported printed loyalty when a planeswalker resolves', () => {
    const seats = createSeats()
    const state = createTurnState()
    const planeswalker = {
      id: 'imported-planeswalker',
      name: 'Imported Planeswalker',
      type_line: 'Legendary Planeswalker — Test',
      loyalty: '4',
      ownerSeatId: 1,
    }
    seats[0].handCards.push(planeswalker)
    seats[0].handCount = 1
    seats[0].manaCounters.colorless = 4

    const cast = castSpell(seats, state, 1, planeswalker.id, {
      speed: 'sorcery',
      permanentType: 'planeswalker',
      manaCost: { generic: 4 },
      instructions: [],
    })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card) => card.id === planeswalker.id))
      .toMatchObject({ loyalty: '4', numberCounter: 4, showNumberCounter: true })
  })

  it("lets the controller choose which Jace token receives loyalty counters", () => {
    const seats = createSeats()
    const land: any = createRulesLandCard(
      'theorists-sanctum-choice',
      "Theorist's Sanctum",
      'Land — Island',
      ['U'],
      theoristSanctumText,
      ['Behold', 'Empower Jace'],
    )
    const first = {
      id: 'jace-token-one',
      name: 'Jace',
      type_line: 'Token Planeswalker — Jace',
      isToken: true,
      loyalty: '0',
      numberCounter: 1,
    }
    const second = { ...first, id: 'jace-token-two', numberCounter: 5 }
    seats[0].manaCounters.colorless = 2
    seats[0].manaCounters.blue = 1
    seats[0].battlefieldCards.push(land, first, second)
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, land.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseObjects' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: second.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(first.numberCounter).toBe(1)
    expect(second.numberCounter).toBe(7)
  })
})

