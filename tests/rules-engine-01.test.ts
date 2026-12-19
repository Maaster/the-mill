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
    tokens: [] as any[],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

describe('color-choice and bundled land mana', () => {
  it('parses remaining color-choice lands and excludes draft-only Paliano', () => {
    const cases = [
      ['Branch of Vitu-Ghazi', 'Land', ['B', 'C', 'G', 'R', 'U', 'W'], ['Disguise'],
        '{T}: Add {C}.\nDisguise {3} (You may cast this card face down for {3} as a 2/2 creature with ward {2}. Turn it face up any time for its disguise cost.)\nWhen this land is turned face up, add two mana of any one color. Until end of turn, you don\'t lose this mana as steps and phases end.'],
      ['Daily Bugle Building', 'Land', ['B', 'C', 'G', 'R', 'U', 'W'], ['Smear Campaign'],
        '{T}: Add {C}.\n{1}, {T}: Add one mana of any color.\nSmear Campaign — {1}, {T}: Target legendary creature gains menace until end of turn. Activate only as a sorcery.'],
      ['Forbidden Orchard', 'Land', ['B', 'G', 'R', 'U', 'W'], [],
        '{T}: Add one mana of any color.\nWhenever you tap this land for mana, target opponent creates a 1/1 colorless Spirit creature token.'],
      ['Forgotten Monument', 'Land — Cave', ['B', 'C', 'G', 'R', 'U', 'W'], [],
        '{T}: Add {C}.\nOther Caves you control have "{T}, Pay 1 life: Add one mana of any color."'],
      ['Forsaken City', 'Land', ['B', 'G', 'R', 'U', 'W'], [],
        'This land doesn\'t untap during your untap step.\nAt the beginning of your upkeep, you may exile a card from your hand. If you do, untap this land.\n{T}: Add one mana of any color.'],
      ['Gemstone Caverns', 'Legendary Land', ['B', 'C', 'G', 'R', 'U', 'W'], [],
        'If this card is in your opening hand and you\'re not the starting player, you may begin the game with Gemstone Caverns on the battlefield with a luck counter on it. If you do, exile a card from your hand.\n{T}: Add {C}. If Gemstone Caverns has a luck counter on it, instead add one mana of any color.'],
      ['Glimmervoid', 'Land', ['B', 'G', 'R', 'U', 'W'], [],
        'At the beginning of the end step, if you control no artifacts, sacrifice this land.\n{T}: Add one mana of any color.'],
      ['Gond Gate', 'Land — Gate', ['B', 'C', 'G', 'R', 'U', 'W'], [],
        'Gates you control enter untapped.\n{T}: Add {C}.\n{T}: Add one mana of any color that a Gate you control could produce.'],
      ['Lotus Vale', 'Land', ['B', 'G', 'R', 'U', 'W'], [],
        'If this land would enter, sacrifice two untapped lands instead. If you do, put this land onto the battlefield. If you don\'t, put it into its owner\'s graveyard.\n{T}: Add three mana of any one color.'],
      ['Planar Nexus', 'Land', ['B', 'C', 'G', 'R', 'U', 'W'], [],
        'This land is every nonbasic land type. (Nonbasic land types include Cave, Desert, Gate, Lair, Locus, Mine, Power-Plant, Sphere, Tower, and Urza\'s.)\n{T}: Add {C}.\n{1}, {T}: Add one mana of any color.'],
      ['Rainbow Vale', 'Land', ['B', 'G', 'R', 'U', 'W'], [],
        '{T}: Add one mana of any color. An opponent gains control of this land at the beginning of the next end step.'],
      ['Thran Quarry', 'Land', ['B', 'G', 'R', 'U', 'W'], [],
        'At the beginning of the end step, if you control no creatures, sacrifice this land.\n{T}: Add one mana of any color.'],
      ['Undiscovered Paradise', 'Land', ['B', 'G', 'R', 'U', 'W'], [],
        '{T}: Add one mana of any color. During your next untap step, as you untap your permanents, return this land to its owner\'s hand.'],
    ] as const

    const unsupported: string[] = []
    for (const [index, [name, typeLine, producedMana, keywords, oracleText]] of cases.entries()) {
      const land: any = createRulesLandCard(
        `remaining-color-choice-${index}`,
        name,
        typeLine,
        [...producedMana],
        oracleText,
        [...keywords],
      )
      if (!land.landRulesDefinition) unsupported.push(name)
    }
    expect(unsupported).toEqual([])
    expect(createRulesLandCard(
      'excluded-paliano',
      'Paliano, the High City',
      'Legendary Land',
      ['B', 'G', 'R', 'U', 'W'],
      'Reveal this card as you draft it.',
    ).landRulesDefinition).toBeNull()
  })

  it('offers all five-color bundles and validates dynamic color sources', () => {
    const cataracts = createRulesLandCard(
      'cascading-cataracts',
      'Cascading Cataracts',
      'Land',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      '{T}: Add {C}.\n{5}, {T}: Add five mana in any combination of colors.',
    )
    const cataractOptions = getLandManaAbilityOptions(cataracts)
    const fiveColorBundleIndex = cataractOptions.findIndex((option) =>
      option.colors.join(',') === 'white,blue,black,red,green')
    expect(cataracts.landRulesDefinition).not.toBeNull()
    expect(cataractOptions).toHaveLength(127)
    expect(fiveColorBundleIndex).toBeGreaterThan(0)

    const bundleSeats = createSeats()
    bundleSeats[0].battlefieldCards.push(cataracts)
    bundleSeats[0].manaCounters.colorless = 5
    const bundleResult = tapBasicLandForMana(
      bundleSeats, createTurnState(), 1, cataracts.id, undefined, fiveColorBundleIndex,
    )
    expect(bundleResult).toMatchObject({
      ok: true,
      manaColors: ['white', 'blue', 'black', 'red', 'green'],
    })

    const orchard = createRulesLandCard(
      'exotic-orchard',
      'Exotic Orchard',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      '{T}: Add one mana of any color that a land an opponent controls could produce.',
    )
    const orchardSeats = createSeats()
    orchardSeats[0].battlefieldCards.push(orchard)
    orchardSeats[1].battlefieldCards.push({
      id: 'opponent-island',
      name: 'Island',
      type_line: 'Basic Land — Island',
      produced_mana: ['U'],
      rotation: 0,
    })
    expect(tapBasicLandForMana(
      orchardSeats, createTurnState(), 1, orchard.id, undefined, 1,
    ).ok).toBe(true)
    orchard.rotation = 0
    expect(tapBasicLandForMana(
      orchardSeats, createTurnState(), 1, orchard.id, undefined, 0,
    )).toMatchObject({ ok: false })

    const greyHavens = createRulesLandCard(
      'grey-havens',
      'The Grey Havens',
      'Legendary Land',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      'When The Grey Havens enters, scry 1.\n{T}: Add {C}.\n{T}: Add one mana of any color among legendary creature cards in your graveyard.',
    )
    const graveyardSeats = createSeats()
    graveyardSeats[0].battlefieldCards.push(greyHavens)
    graveyardSeats[0].graveyardCards.push({
      id: 'legendary-red-creature',
      name: 'Legendary Red Creature',
      type_line: 'Legendary Creature — Human',
      colors: ['R'],
      keywords: [],
    })
    expect(greyHavens.landRulesDefinition?.triggeredAbility?.instructions).toEqual([
      legacy({ type: 'scry', count: 1, seatId: 'controller' }),
    ])
    expect(tapBasicLandForMana(
      graveyardSeats, createTurnState(), 1, greyHavens.id, undefined, 4,
    ).ok).toBe(true)
    greyHavens.rotation = 0
    expect(tapBasicLandForMana(
      graveyardSeats, createTurnState(), 1, greyHavens.id, undefined, 2,
    )).toMatchObject({ ok: false })
  })

  it('keeps activation validation side-effect free until a request succeeds', () => {
    const source: any = createRulesLandCard(
      'daily-bugle-validation',
      'Daily Bugle Building',
      'Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      '{T}: Add {C}.\n{1}, {T}: Add one mana of any color.\nSmear Campaign — {1}, {T}: Target legendary creature gains menace until end of turn. Activate only as a sorcery.',
      ['Smear Campaign'],
    )
    Object.assign(source, {
      activatedAbilitiesDisabledUntilNextTurn: { turnNumber: 0, controllerSeatId: 1 },
    })
    const seats = createSeats()
    const state = createTurnState()
    const target = {
      id: 'daily-bugle-validation-target',
      name: 'Legendary Creature',
      type_line: 'Legendary Creature — Human',
      keywords: [],
      rotation: 0,
    }
    seats[0].battlefieldCards.push(source, target)

    expect(activateLandAbility(seats, state, 1, source.id, 0, 'missing-target').ok).toBe(false)
    expect(source.activatedAbilitiesDisabledUntilNextTurn)
      .toEqual({ turnNumber: 0, controllerSeatId: 1 })
    expect(activateLandAbility(seats, state, 1, source.id, 0, target.id).ok).toBe(false)
    expect(source.activatedAbilitiesDisabledUntilNextTurn)
      .toEqual({ turnNumber: 0, controllerSeatId: 1 })
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(source.rotation).toBe(0)

    seats[0].manaCounters.colorless = 1
    expect(activateLandAbility(seats, state, 1, source.id, 0, target.id).ok).toBe(true)
    expect(source.activatedAbilitiesDisabledUntilNextTurn).toBeUndefined()
  })

  it('supports Daily Bugle Building and Forgotten Monument companion abilities', () => {
    const dailyBugle = createRulesLandCard(
      'daily-bugle-building-live',
      'Daily Bugle Building',
      'Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      '{T}: Add {C}.\n{1}, {T}: Add one mana of any color.\nSmear Campaign — {1}, {T}: Target legendary creature gains menace until end of turn. Activate only as a sorcery.',
      ['Smear Campaign'],
    )
    const seats = createSeats()
    const state = createTurnState()
    const legendaryCreature = {
      id: 'daily-bugle-legend',
      name: 'Legendary Creature',
      type_line: 'Legendary Creature — Human',
      keywords: [],
      colors: ['W'],
      rotation: 0,
    }
    seats[0].battlefieldCards.push(dailyBugle, legendaryCreature)
    seats[0].manaCounters.colorless = 1
    expect(activateLandAbility(
      seats, state, 1, dailyBugle.id, 0, legendaryCreature.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(
      legendaryCreature, state.continuousEffects, seats, state,
    ).keywords).toContain('Menace')

    const monument = createRulesLandCard(
      'forgotten-monument-live',
      'Forgotten Monument',
      'Land — Cave',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      '{T}: Add {C}.\nOther Caves you control have "{T}, Pay 1 life: Add one mana of any color."',
    )
    const otherCave = createRulesLandCard(
      'forgotten-monument-other-cave',
      'Other Cave',
      'Land — Cave',
      ['C'],
      '{T}: Add {C}.',
    )
    seats[0].battlefieldCards.push(monument, otherCave)
    expect(getLandManaAbilityOptions(monument, seats).some((option) =>
      option.lifeCost === 1)).toBe(false)
    const redCaveOption = getLandManaAbilityOptions(otherCave, seats).findIndex((option) =>
      option.lifeCost === 1 && option.colors[0] === 'red')
    expect(redCaveOption).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(
      seats, state, 1, otherCave.id, undefined, redCaveOption,
    )).toMatchObject({ ok: true, manaColor: 'red', lifePaid: 1 })
    expect(seats[0].lifeTotal).toBe(39)
  })

  it('lets Gond Gate grant untapped entry and use colors from other Gates, including Planar Nexus', () => {
    const gondGate = createRulesLandCard(
      'gond-gate-live',
      'Gond Gate',
      'Land — Gate',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      'Gates you control enter untapped.\n{T}: Add {C}.\n{T}: Add one mana of any color that a Gate you control could produce.',
    )
    const azoriusGate = createRulesLandCard(
      'azorius-guildgate-live',
      'Azorius Guildgate',
      'Land — Gate',
      ['U', 'W'],
      'This land enters tapped.\n{T}: Add {U} or {W}.',
    )
    const seats = createSeats()
    const state = createTurnState()
    seats[0].battlefieldCards.push(gondGate, azoriusGate)
    const redOption = getLandManaAbilityOptions(gondGate, seats).findIndex((option) =>
      option.anyColorAmongControlledGates === true && option.colors[0] === 'red')
    expect(tapBasicLandForMana(
      seats, state, 1, gondGate.id, undefined, redOption,
    )).toMatchObject({ ok: false })

    const nexus = createRulesLandCard(
      'planar-nexus-live',
      'Planar Nexus',
      'Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      'This land is every nonbasic land type. (Nonbasic land types include Cave, Desert, Gate, Lair, Locus, Mine, Power-Plant, Sphere, Tower, and Urza\'s.)\n{T}: Add {C}.\n{1}, {T}: Add one mana of any color.',
    )
    seats[0].battlefieldCards.push(nexus)
    expect(deriveCardCharacteristics(nexus).typeLine).toContain('Gate')
    gondGate.rotation = 0
    expect(tapBasicLandForMana(
      seats, state, 1, gondGate.id, undefined, redOption,
    )).toMatchObject({ ok: true, manaColor: 'red' })

    const entrant = createRulesLandCard(
      'gond-gate-entry-test',
      'Guildgate',
      'Land — Gate',
      ['U', 'W'],
      'This land enters tapped.\n{T}: Add {U} or {W}.',
    )
    seats[0].handCards.push(entrant)
    seats[0].handCount = 1
    expect(playBasicLand(seats, state, 1, entrant.id).ok).toBe(true)
    expect(entrant.rotation).toBe(0)
  })

  it("requires tapping an untapped creature for Holdout Settlement and Survivors' Encampment", () => {
    for (const [index, name] of ['Holdout Settlement', "Survivors' Encampment"].entries()) {
      const land: any = createRulesLandCard(
        `creature-cost-land-${index}`,
        name,
        'Land',
        ['W', 'U', 'B', 'R', 'G'],
        '{T}, Tap an untapped creature you control: Add one mana of any color.',
      )
      expect(land.landRulesDefinition?.manaProductionTapCreatureCosts)
        .toEqual(Array(5).fill(true))
      const seats = createSeats()
      const creature = {
        id: `mana-creature-${index}`,
        name: 'Creature',
        type_line: 'Creature — Human',
        rotation: 0,
      }
      seats[0].battlefieldCards.push(land, creature)
      expect(tapBasicLandForMana(
        seats, createTurnState(), 1, land.id, undefined, 0,
      )).toMatchObject({ ok: false })
      expect(tapBasicLandForMana(
        seats, createTurnState(), 1, land.id, undefined, 0, undefined, creature.id,
      )).toMatchObject({ ok: true, tappedCreatureName: 'Creature' })
      expect(creature.rotation).toBe(90)
    }
  })

  it("returns Undiscovered Paradise during its controller's next untap step", () => {
    const land: any = createRulesLandCard(
      'undiscovered-paradise-live',
      'Undiscovered Paradise',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      "{T}: Add one mana of any color. During your next untap step, as you untap your permanents, return this land to its owner's hand.",
    )
    const seats = createSeats()
    seats[0].battlefieldCards.push(land)
    expect(tapBasicLandForMana(
      seats, createTurnState(), 1, land.id, undefined, 0,
    ).ok).toBe(true)
    expect(land.returnAtNextUntap).toBe(true)
    beginTurn(seats, createTurnState(), 1)
    expect(seats[0].battlefieldCards).not.toContain(land)
    expect(seats[0].handCards).toContain(land)
    expect(land.returnAtNextUntap).toBeUndefined()
  })

  it('sacrifices Glimmervoid and Thran Quarry at the end step only when their condition is false', () => {
    for (const [index, [name, oracleText]] of [
      ['Glimmervoid', 'At the beginning of the end step, if you control no artifacts, sacrifice this land.'],
      ['Thran Quarry', 'At the beginning of the end step, if you control no creatures, sacrifice this land.'],
    ].entries()) {
      const land: any = createRulesLandCard(
        `conditional-end-step-land-${index}`,
        name,
        'Land',
        ['W', 'U', 'B', 'R', 'G'],
        `${oracleText}\n{T}: Add one mana of any color.`,
      )
      const seats = createSeats()
      const state = createTurnState()
      seats[0].battlefieldCards.push(land)
      const event = { type: 'end-step-begins', cardId: land.id, seatId: 1 }
      let definitions = flatBattlefieldTriggers(seats, [event], state)
      expect(definitions).toHaveLength(1)
      expect(queueTriggeredAbilities(seats, state, [event], definitions)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].graveyardCards).toContain(land)

      const protectedLand = createRulesLandCard(
        `conditional-end-step-protected-${index}`,
        name,
        'Land',
        ['W', 'U', 'B', 'R', 'G'],
        `${oracleText}\n{T}: Add one mana of any color.`,
      )
      seats[0].battlefieldCards.push(protectedLand, {
        id: `condition-permanent-${index}`,
        name: 'Artifact Creature',
        type_line: 'Artifact Creature — Construct',
        rotation: 0,
      })
      definitions = flatBattlefieldTriggers(
        seats,
        [{ type: 'end-step-begins', cardId: protectedLand.id, seatId: 1 }],
        state,
      )
      expect(definitions).toHaveLength(0)
    }
  })

  it('lets an opponent create the Forbidden Orchard Spirit token when its mana is tapped', () => {
    const orchard = createRulesLandCard(
      'forbidden-orchard-live',
      'Forbidden Orchard',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      '{T}: Add one mana of any color.\nWhenever you tap this land for mana, target opponent creates a 1/1 colorless Spirit creature token.',
    )
    orchard.tokens = [{
      name: 'Spirit',
      type_line: 'Token Creature — Spirit',
      scryfall_uri: 'manual:Spirit',
      power: '1',
      toughness: '1',
    }]
    orchard.landRulesDefinition = getCardLandRulesDefinition(orchard)
    const seats = createSeats()
    const state = createTurnState()
    seats[0].battlefieldCards.push(orchard)
    const manaResult = tapBasicLandForMana(
      seats, state, 1, orchard.id, undefined, 0,
    )
    const definitions = flatBattlefieldTriggers(seats, manaResult.events, state)
    expect(manaResult.ok).toBe(true)
    expect(definitions).toHaveLength(1)
    expect(queueTriggeredAbilities(seats, state, manaResult.events, definitions)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget',
      targetKind: 'player',
      candidateSeatIds: [2],
    })
    const targeted = resolvePendingKeywordChoice(seats, state, 1, { value: 2 })
    expect(targeted.ok, targeted.error).toBe(true)
    expect(resolveTopOfStack(seats, targeted.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards).toHaveLength(1)
    expect(seats[1].battlefieldCards[0]).toMatchObject({
      name: 'Spirit',
      power: '1',
      toughness: '1',
    })
  })

  it("applies Lotus Vale's two-land entry replacement and puts it in the graveyard when declined", () => {
    const oracleText = `If this land would enter, sacrifice two untapped lands instead. If you do, put this land onto the battlefield. If you don't, put it into its owner's graveyard.
{T}: Add three mana of any one color.`
    const vale: any = createRulesLandCard(
      'lotus-vale-live',
      'Lotus Vale',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      oracleText,
    )
    expect(vale.landRulesDefinition?.sacrificeTwoUntappedLandsOnEntry).toBe(true)

    const manaVale = createRulesLandCard(
      'lotus-vale-mana-output',
      'Lotus Vale',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      '{T}: Add three mana of any one color.',
    )
    const manaSeats = createSeats()
    manaSeats[0].battlefieldCards.push(manaVale)
    const tripleRedOption = getLandManaAbilityOptions(manaVale).findIndex((option) =>
      option.colors.length === 3 && option.colors.every((color) => color === 'red'))
    expect(tapBasicLandForMana(
      manaSeats, createTurnState(), 1, manaVale.id, undefined, tripleRedOption,
    )).toMatchObject({ ok: true, manaColors: ['red', 'red', 'red'] })

    const seats = createSeats()
    const firstLand = { id: 'vale-sacrifice-1', name: 'Plains', type_line: 'Basic Land — Plains', rotation: 0 }
    const secondLand = { id: 'vale-sacrifice-2', name: 'Island', type_line: 'Basic Land — Island', rotation: 0 }
    seats[0].battlefieldCards.push(firstLand, secondLand)
    seats[0].handCards.push(vale)
    seats[0].handCount = 1
    const entered = playBasicLand(seats, createTurnState(), 1, vale.id, {
      sacrificeLandCardIds: [firstLand.id, secondLand.id],
    })
    expect(entered).toMatchObject({
      ok: true,
      sacrificedCards: ['Plains', 'Island'],
    })
    expect(seats[0].battlefieldCards.some((permanent) => permanent.id === vale.id)).toBe(true)
    expect(seats[0].graveyardCards).toContain(firstLand)
    expect(seats[0].graveyardCards).toContain(secondLand)

    const declinedVale = createRulesLandCard(
      'lotus-vale-declined',
      'Lotus Vale',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      oracleText,
    )
    seats[0].handCards.push(declinedVale)
    seats[0].handCount = 1
    const declined = playBasicLand(seats, createTurnState(), 1, declinedVale.id, {
      sacrificeLandCardIds: [],
    })
    expect(declined).toMatchObject({ ok: true, destination: 'graveyard' })
    expect(seats[0].graveyardCards).toContain(declinedVale)
  })

  it('supports Gemstone Caverns opening-hand entry and luck-counter mana replacement', () => {
    const cavern = createRulesLandCard(
      'gemstone-caverns-live',
      'Gemstone Caverns',
      'Legendary Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      `If this card is in your opening hand and you're not the starting player, you may begin the game with Gemstone Caverns on the battlefield with a luck counter on it. If you do, exile a card from your hand.
{T}: Add {C}. If this land has a luck counter on it, instead add one mana of any color.`,
    )
    expect(cavern.landRulesDefinition?.openingHandLuckCounterEntry).toBe(true)
    expect(getLandManaAbilityOptions(cavern).map((option) => option.colors))
      .toEqual([['colorless']])

    const seats = createSeats()
    const exileCard = { id: 'gemstone-exile', name: 'Exile Card', type_line: 'Sorcery' }
    seats[1].handCards.push(cavern, exileCard)
    seats[1].handCount = 2
    const state = {
      ...createTurnState(),
      step: 'untap',
      activeSeatId: 1,
      prioritySeatId: null,
      gemstoneCavernsOpeningWindowOpen: true,
    }
    const result = playBasicLand(seats, state, 2, cavern.id, {
      beginWithLuckCounter: true,
      exileCardId: exileCard.id,
    })
    expect(result).toMatchObject({
      ok: true,
      enteredWithLuckCounter: true,
      exiledCardName: exileCard.name,
    })
    const battlefieldCavern = seats[1].battlefieldCards[0]
    expect(battlefieldCavern.luckCounters).toBe(1)
    expect(seats[1].exileCards).toContain(exileCard)
    expect(getLandManaAbilityOptions(battlefieldCavern).map((option) => option.colors))
      .toEqual([['white'], ['blue'], ['black'], ['red'], ['green']])
  })

  it('keeps Forsaken City tapped until a card is exiled at upkeep', () => {
    const city = createRulesLandCard(
      'forsaken-city-live',
      'Forsaken City',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      `This land doesn't untap during your untap step.
At the beginning of your upkeep, you may exile a card from your hand. If you do, untap this land.
{T}: Add one mana of any color.`,
    )
    expect(city.landRulesDefinition?.triggeredAbility?.eventType).toBe('upkeep-begins')
    const seats = createSeats()
    const state = createTurnState()
    const handCard = { id: 'forsaken-exile', name: 'Hand Card', type_line: 'Sorcery' }
    seats[0].battlefieldCards.push(city)
    seats[0].handCards.push(handCard)
    seats[0].handCount = 1
    city.rotation = 90
    beginTurn(seats, state, 1)
    expect(city.rotation).toBe(90)

    const event = { type: 'upkeep-begins', cardId: city.id, seatId: 1 }
    const definitions = flatBattlefieldTriggers(seats, [event], state)
    expect(definitions).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'upkeep-begins' }),
    ]))
    expect(queueTriggeredAbilities(seats, state, [event], definitions)).toBe(1)
    const choiceWindow = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(choiceWindow.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', options: [expect.objectContaining({ value: handCard.id }),
        { value: 'decline', label: 'Decline' }] },
    })
    const choice = resolvePendingKeywordChoice(
      seats,
      choiceWindow.turnState,
      1,
      { value: handCard.id },
    )
    expect(choice.ok).toBe(true)
    expect(city.rotation).toBe(0)
    expect(seats[0].exileCards).toContain(handCard)
    expect(seats[0].handCount).toBe(0)
    expect(seats[0].exileCount).toBe(1)
  })

  it('casts Branch of Vitu-Ghazi face down and keeps its mana until end of turn', () => {
    const branch: any = createRulesLandCard(
      'branch-of-vitu-ghazi-live',
      'Branch of Vitu-Ghazi',
      'Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      '{T}: Add {C}.\nDisguise {3} (You may cast this card face down for {3} as a 2/2 creature with ward {2}. Turn it face up any time for its disguise cost.)\nWhen this land is turned face up, add two mana of any one color. Until end of turn, you don\'t lose this mana as steps and phases end.',
      ['Disguise'],
    )
    branch.keywordCosts.Disguise = { generic: 3 }
    const seats = createSeats()
    const state = createTurnState()
    seats[0].handCards.push(branch)
    seats[0].handCount = 1
    seats[0].manaCounters.colorless = 3
    const definition = getCardSpellDefinition(branch)
    expect(definition).toMatchObject({
      castOnlyFaceDown: true,
      disguiseCost: { generic: 3 },
    })
    const cast = castSpell(
      seats, state, 1, branch.id, definition, {}, [], { disguise: true },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(cast.faceDownCast).toBe(true)
    const resolvedBranch = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolvedBranch.ok, resolvedBranch.error).toBe(true)
    const battlefieldBranch = seats[0].battlefieldCards[0]
    expect(battlefieldBranch.isDisguisedFaceDown).toBe(true)

    seats[0].manaCounters.colorless = 3
    expect(activateKeywordAbility(
      seats, state, 1, battlefieldBranch.id, 'disguise', undefined, getBattlefieldTriggeredAbilities,
    )).toMatchObject({ ok: true, faceUp: true, queuedTriggerCount: 1 })
    const triggerChoice = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(triggerChoice.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', options: ['white', 'blue', 'black', 'red', 'green']
        .map((value) => expect.objectContaining({ value })) },
    })
    expect(resolvePendingKeywordChoice(
      seats, triggerChoice.turnState, 1, { value: 'blue' }, getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(seats[0].manaCounters.blue).toBe(2)
    expect(seats[0].endOfTurnManaCounters?.blue).toBe(2)
    expect(state.stack).toHaveLength(0)

    state.step = 'postcombatMain'
    const endStep = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(endStep.ok).toBe(true)
    expect(seats[0].manaCounters.blue).toBe(2)
    const cleanup = advanceCombatStep(seats, endStep.turnState, getBattlefieldTriggeredAbilities)
    expect(cleanup.turnState.step).toBe('cleanup')
    expect(seats[0].manaCounters.blue).toBe(2)
    const nextTurn = advanceCombatStep(seats, cleanup.turnState, getBattlefieldTriggeredAbilities)
    expect(nextTurn.turnState.step).toBe('untap')
    expect(seats[0].manaCounters.blue).toBe(0)
  })

  it('transfers Rainbow Vale to an opponent at the next end step', () => {
    const vale: any = createRulesLandCard(
      'rainbow-vale-live',
      'Rainbow Vale',
      'Land',
      ['W', 'U', 'B', 'R', 'G'],
      '{T}: Add one mana of any color. An opponent gains control of this land at the beginning of the next end step.',
    )
    expect(vale.landRulesDefinition?.triggeredAbility?.eventType).toBe('rainbow-vale-end-step')
    const seats = createSeats()
    const state = { ...createTurnState(), step: 'postcombatMain' }
    seats[0].battlefieldCards.push(vale)
    expect(tapBasicLandForMana(seats, state, 1, vale.id, undefined, 0).ok).toBe(true)
    expect(vale.rainbowValeControlTransferAtEndStep).toBe(true)

    const endStep = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(endStep).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(endStep.turnState.pendingKeywordChoice).toBeUndefined()
    // The only opponent is chosen without a prompt.
    const resolved = resolveTopOfStack(seats, endStep.turnState, getBattlefieldTriggeredAbilities)
    expect(resolved.ok).toBe(true)
    expect(resolved.turnState.pendingKeywordChoice ?? null).toBeNull()
    expect(seats[0].battlefieldCards).not.toContain(vale)
    expect(seats[1].battlefieldCards).toContain(vale)
  })
})

describe('restricted land mana', () => {
  const cases = [
    {
      name: 'Ancient Ziggurat',
      producedMana: ['W', 'U', 'B', 'R', 'G'],
      text: '{T}: Add one mana of any color. Spend this mana only to cast a creature spell.',
      restriction: 'creature',
      typeLine: 'Creature — Human',
      colors: ['R'],
      cost: { generic: 1 },
    },
    {
      name: 'Pillar of the Paruns',
      producedMana: ['W', 'U', 'B', 'R', 'G'],
      text: '{T}: Add one mana of any color. Spend this mana only to cast a multicolored spell.',
      restriction: 'multicolored',
      typeLine: 'Sorcery',
      colors: ['R', 'G'],
      cost: { generic: 1 },
    },
    {
      name: "Mishra's Workshop",
      producedMana: ['C'],
      text: '{T}: Add {C}{C}{C}. Spend this mana only to cast artifact spells.',
      restriction: 'artifact',
      typeLine: 'Artifact',
      colors: [],
      cost: { generic: 3 },
    },
    {
      name: 'Untaidake, the Cloud Keeper',
      producedMana: ['C'],
      text: 'This land enters tapped.\n{T}, Pay 2 life: Add {C}{C}. Spend this mana only to cast legendary spells.',
      restriction: 'legendary',
      typeLine: 'Legendary Creature — Spirit',
      colors: ['W'],
      cost: { generic: 2 },
    },
    {
      name: 'Tournament Grounds',
      producedMana: ['R', 'W', 'B'],
      text: '{T}: Add {R}, {W}, or {B}. Spend this mana only to cast Knight or Equipment spells.',
      restriction: 'knight-or-equipment',
      typeLine: 'Creature — Human Knight',
      colors: ['R'],
      cost: { generic: 1 },
    },
    {
      name: 'Dragon or Omen restriction',
      producedMana: ['W', 'U', 'B', 'R', 'G'],
      text: '{T}: Add one mana of any color. Spend this mana only to cast a Dragon spell or an Omen spell.',
      restriction: 'dragon-or-omen',
      typeLine: 'Creature — Dragon',
      colors: ['R'],
      cost: { generic: 1 },
    },
    {
      name: 'Brotherhood Headquarters',
      producedMana: ['B', 'C', 'G', 'R', 'U', 'W'],
      text: '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast an Assassin spell or a spell that has freerunning, or to activate an ability of an Assassin source.',
      restriction: 'assassin-or-freerunning',
      typeLine: 'Creature — Assassin',
      colors: ['B'],
      cost: { generic: 1 },
    },
    {
      name: 'Corrupted Crossroads',
      producedMana: ['B', 'C', 'G', 'R', 'U', 'W'],
      text: '{T}: Add {C}.\n{T}, Pay 1 life: Add one mana of any color. Spend this mana only to cast a spell with devoid.',
      restriction: 'devoid',
      typeLine: 'Creature — Eldrazi',
      colors: [],
      keywords: ['Devoid'],
      cost: { generic: 1 },
    },
    {
      name: 'Eldrazi Temple',
      producedMana: ['C'],
      text: '{T}: Add {C}.\n{T}: Add {C}{C}. Spend this mana only to cast colorless Eldrazi spells or activate abilities of colorless Eldrazi.',
      restriction: 'colorless-eldrazi',
      typeLine: 'Creature — Eldrazi',
      colors: [],
      cost: { generic: 2 },
    },
    {
      name: 'Gallifrey Council Chamber',
      producedMana: ['B', 'C', 'G', 'R', 'U', 'W'],
      text: 'When Gallifrey Council Chamber enters, surveil 1.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Time Lord or Alien spell or activate an ability of a Time Lord or Alien.',
      restriction: 'time-lord-or-alien',
      typeLine: 'Creature — Time Lord',
      colors: ['U'],
      cost: { generic: 1 },
    },
    {
      name: 'Great Hall of the Citadel',
      producedMana: ['B', 'C', 'G', 'R', 'U', 'W'],
      text: '{T}: Add {C}.\n{1}, {T}: Add two mana in any combination of colors. Spend this mana only to cast legendary spells.',
      restriction: 'legendary',
      typeLine: 'Legendary Sorcery',
      colors: ['R'],
      cost: { generic: 2 },
    },
    {
      name: 'Interplanar Beacon',
      producedMana: ['B', 'C', 'G', 'R', 'U', 'W'],
      text: 'Whenever you cast a planeswalker spell, you gain 1 life.\n{T}: Add {C}.\n{1}, {T}: Add two mana of different colors. Spend this mana only to cast planeswalker spells.',
      restriction: 'planeswalker',
      typeLine: 'Planeswalker',
      colors: ['U'],
      cost: { generic: 2 },
    },
    {
      name: 'Shrine of the Forsaken Gods',
      producedMana: ['C'],
      text: '{T}: Add {C}.\n{T}: Add {C}{C}. Spend this mana only to cast colorless spells. Activate only if you control seven or more lands.',
      restriction: 'colorless',
      typeLine: 'Creature',
      colors: [],
      cost: { generic: 2 },
    },
    {
      name: 'The Seedcore',
      producedMana: ['B', 'C', 'G', 'R', 'U', 'W'],
      text: '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast Phyrexian creature spells.\nCorrupted — {T}: Target 1/1 creature gets +2/+1 until end of turn. Activate only if an opponent has three or more poison counters.',
      restriction: 'phyrexian-creature',
      typeLine: 'Creature — Phyrexian Horror',
      colors: ['B'],
      cost: { generic: 1 },
    },
    {
      name: 'White Lotus Hideout',
      producedMana: ['B', 'C', 'G', 'R', 'U', 'W'],
      text: '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Lesson or Shrine spell.\n{1}, {T}: Add one mana of any color.',
      restriction: 'lesson-or-shrine',
      typeLine: 'Sorcery — Lesson',
      colors: ['U'],
      cost: { generic: 1 },
    },
  ] as const

  it('parses the supported spell-restriction patterns', () => {
    for (const [index, landCase] of cases.entries()) {
      const land: any = createRulesLandCard(
        `restricted-land-${index}`,
        landCase.name,
        'Land',
        [...landCase.producedMana],
        landCase.text,
      )
      expect(land.landRulesDefinition?.manaProductionSpellRestrictions, landCase.name)
        .toContain(landCase.restriction)
    }

    const greatHall = createRulesLandCard(
      'great-hall-bundles',
      'Great Hall of the Citadel',
      'Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      '{T}: Add {C}.\n{1}, {T}: Add two mana in any combination of colors. Spend this mana only to cast legendary spells.',
    )
    expect(getLandManaAbilityOptions(greatHall).filter((option) =>
      option.spellRestriction === 'legendary' && option.colors.length === 2)).toHaveLength(15)

    const hideout = createRulesLandCard(
      'white-lotus-hideout-options',
      'White Lotus Hideout',
      'Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Lesson or Shrine spell.\n{1}, {T}: Add one mana of any color.',
    )
    const hideoutOptions = getLandManaAbilityOptions(hideout)
    expect(hideoutOptions.filter((option) =>
      option.spellRestriction === 'lesson-or-shrine')).toHaveLength(5)
    expect(hideoutOptions.filter((option) =>
      option.spellRestriction === undefined && option.manaCost?.generic === 1)).toHaveLength(5)
  })

  it('spends restricted mana only on a spell matching its restriction', () => {
    for (const [index, landCase] of cases.entries()) {
      const makeAttempt = (typeLine: string, colors: string[], keywords?: string[]) => {
        const seats = createSeats()
        const state = createTurnState()
        const land: any = createRulesLandCard(
          `restricted-land-cast-${index}`,
          landCase.name,
          'Land',
          [...landCase.producedMana],
          landCase.text,
        )
        seats[0].battlefieldCards.push(land)
        if (landCase.name === 'Untaidake, the Cloud Keeper') land.rotation = 0
        if (landCase.name === 'Shrine of the Forsaken Gods') {
          seats[0].battlefieldCards.push(...Array.from({ length: 6 }, (_, landIndex) => ({
            id: `shrine-extra-land-${landIndex}`,
            name: `Land ${landIndex}`,
            type_line: 'Land',
            rotation: 0,
          })))
        }
        if (landCase.name === 'Great Hall of the Citadel'
          || landCase.name === 'Interplanar Beacon') {
          seats[0].manaCounters.colorless = 1
        }
        const manaOptionIndex = getLandManaAbilityOptions(land).findIndex((option) =>
          option.spellRestriction === landCase.restriction)
        expect(tapBasicLandForMana(
          seats, state, 1, land.id, undefined, manaOptionIndex,
        ).ok).toBe(true)
        const spell = {
          id: `restricted-spell-${index}`,
          name: 'Restricted Spell',
          type_line: typeLine,
          colors,
          keywords: keywords ?? ('keywords' in landCase ? [...landCase.keywords] : []),
          card_faces: [],
        }
        seats[0].handCards.push(spell)
        seats[0].handCount = 1
        return castSpell(seats, state, 1, spell.id, {
          speed: 'sorcery',
          permanentType: /\bCreature\b/i.test(typeLine) ? 'creature'
            : /\bArtifact\b/i.test(typeLine) ? 'artifact'
              : /\bPlaneswalker\b/i.test(typeLine) ? 'planeswalker'
                : undefined,
          manaCost: { ...landCase.cost },
          instructions: [],
        })
      }

      const matchingAttempt = makeAttempt(
        landCase.typeLine,
        [...landCase.colors],
        'keywords' in landCase ? [...landCase.keywords] : undefined,
      )
      expect(matchingAttempt.ok, `${landCase.name}: ${matchingAttempt.error}`).toBe(true)
      const mismatchingType = landCase.restriction === 'creature' ? 'Sorcery'
        : landCase.restriction === 'multicolored' ? 'Sorcery'
          : landCase.restriction === 'artifact' ? 'Sorcery'
            : landCase.restriction === 'legendary' ? 'Creature — Spirit'
              : 'Creature — Human'
      const mismatchingColors = landCase.restriction === 'multicolored'
        || landCase.restriction === 'colorless' ? ['R'] : []
      expect(makeAttempt(
        mismatchingType,
        mismatchingColors,
        landCase.restriction === 'devoid' ? [] : undefined,
      ).ok, landCase.name).toBe(false)
    }
  })

  it('spends restricted mana on activated abilities of the allowed Assassin, Eldrazi, and Time Lord sources', () => {
    const cases = [
      ['assassin-or-freerunning', 'Creature — Assassin', ['B']],
      ['colorless-eldrazi', 'Creature — Eldrazi', []],
      ['time-lord-or-alien', 'Creature — Time Lord', ['U']],
    ] as const
    for (const [index, [restriction, typeLine, colors]] of cases.entries()) {
      const seats = createSeats()
      const state = createTurnState()
      const source: any = {
        id: `restricted-ability-source-${index}`,
        name: `Restricted Ability Source ${index}`,
        type_line: typeLine,
        keywords: ['Regenerate'],
        keywordCosts: { Regenerate: { generic: 1 } },
        colors,
      }
      seats[0].battlefieldCards.push(source)
      seats[0].restrictedManaCounters = {
        [restriction]: { colorless: 1 },
      }
      expect(activateKeywordAbility(
        seats, state, 1, source.id, 'regenerate',
      )).toMatchObject({ ok: true })
      expect(seats[0].restrictedManaCounters[restriction].colorless).toBe(0)
    }
  })

  it('resolves Gallifrey Council Chamber, Interplanar Beacon, and The Seedcore extra abilities', () => {
    const seats = createSeats()
    const state = createTurnState()
    const chamber = createRulesLandCard(
      'gallifrey-council-chamber-live',
      'Gallifrey Council Chamber',
      'Legendary Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      'When Gallifrey Council Chamber enters, surveil 1.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a Time Lord or Alien spell or activate an ability of a Time Lord or Alien.',
      ['Surveil'],
    )
    seats[0].battlefieldCards.push(chamber)
    const entryEvent = {
      type: 'permanent-entered',
      cardId: chamber.id,
      seatId: 1,
      scryfallUri: 'manual:Gallifrey Council Chamber',
    }
    const entryTriggers = flatBattlefieldTriggers(seats, [entryEvent], state)
    expect(entryTriggers).toHaveLength(1)
    expect(queueTriggeredAbilities(seats, state, [entryEvent], entryTriggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].pendingInspection).toBeDefined()

    const beaconSeats = createSeats()
    const beaconState = createTurnState()
    const beacon = createRulesLandCard(
      'interplanar-beacon-live',
      'Interplanar Beacon',
      'Land',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      'Whenever you cast a planeswalker spell, you gain 1 life.\n{T}: Add {C}.\n{1}, {T}: Add two mana of different colors. Spend this mana only to cast planeswalker spells.',
    )
    beaconSeats[0].battlefieldCards.push(beacon)
    const castEvent = {
      type: 'spell-cast',
      cardId: 'planeswalker-spell',
      seatId: 1,
      spellType: 'Planeswalker',
    }
    const castTriggers = flatBattlefieldTriggers(beaconSeats, [castEvent], beaconState)
    expect(castTriggers).toHaveLength(1)
    expect(queueTriggeredAbilities(beaconSeats, beaconState, [castEvent], castTriggers)).toBe(1)
    expect(resolveTopOfStack(beaconSeats, beaconState).ok).toBe(true)
    expect(beaconSeats[0].lifeTotal).toBe(41)
    expect(getLandManaAbilityOptions(beacon).filter((option) =>
      option.spellRestriction === 'planeswalker'
        && option.colors.length === 2
      && option.colors[0] !== option.colors[1])).toHaveLength(10)

    const seedcore = createRulesLandCard(
      'the-seedcore-live',
      'The Seedcore',
      'Land — Sphere',
      ['B', 'C', 'G', 'R', 'U', 'W'],
      '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast Phyrexian creature spells.\nCorrupted — {T}: Target 1/1 creature gets +2/+1 until end of turn. Activate only if an opponent has three or more poison counters.',
      ['Corrupted'],
    )
    const oneOne = {
      id: 'seedcore-one-one',
      name: 'One-One Creature',
      type_line: 'Creature — Phyrexian',
      power: '1',
      toughness: '1',
      rotation: 0,
    }
    const seedcoreSeats = createSeats()
    const seedcoreState = createTurnState()
    seedcoreSeats[0].battlefieldCards.push(seedcore, oneOne)
    seedcoreSeats[1].poisonCounters = 2
    expect(activateLandAbility(
      seedcoreSeats, seedcoreState, 1, seedcore.id, 0, oneOne.id,
    ).ok).toBe(false)
    seedcoreSeats[1].poisonCounters = 3
    expect(activateLandAbility(
      seedcoreSeats, seedcoreState, 1, seedcore.id, 0, oneOne.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack(seedcoreSeats, seedcoreState).ok).toBe(true)
    expect(deriveCardCharacteristics(
      oneOne, seedcoreState.continuousEffects, seedcoreSeats, seedcoreState,
    ))
      .toMatchObject({ power: 3, toughness: 2 })
  })
})

describe('land mana output families', () => {
  it('supports conditional colored mana and depletion-counter lands', () => {
    const conditionalLands = [
      ['Dark Fortress', ['B', 'C', 'R'], '{T}: Add {C}.\n{T}: Add {B} or {R}. Activate only if this land entered this turn or if you control a basic land.'],
      ['Gathering Place', ['C', 'G', 'W'], '{T}: Add {C}.\n{T}: Add {G} or {W}. Activate only if this land entered this turn or if you control a basic land.'],
      ['Gleaming Bastion', ['C', 'U', 'W'], '{T}: Add {C}.\n{T}: Add {W} or {U}. Activate only if this land entered this turn or if you control a basic land.'],
      ['Hidden Lair', ['B', 'C', 'U'], '{T}: Add {C}.\n{T}: Add {U} or {B}. Activate only if this land entered this turn or if you control a basic land.'],
      ['Training Compound', ['C', 'G', 'R'], '{T}: Add {C}.\n{T}: Add {R} or {G}. Activate only if this land entered this turn or if you control a basic land.'],
    ] as const

    for (const [index, [name, producedMana, oracleText]] of conditionalLands.entries()) {
      const land: any = createRulesLandCard(
        `conditional-mana-${index}`,
        name,
        'Land',
        [...producedMana],
        oracleText,
      )
      expect(land.landRulesDefinition).not.toBeNull()
      expect(land.landRulesDefinition?.manaProductionRequiresEntryTurnOrBasic)
        .toEqual([false, true, true])
    }

    const enteredThisTurnSeats = createSeats()
    const enteredThisTurn: any = createRulesLandCard(
      'conditional-mana-entered',
      'Dark Fortress',
      'Land',
      ['B', 'C', 'R'],
      conditionalLands[0][2],
    )
    enteredThisTurn.enteredTurnNumber = 1
    enteredThisTurnSeats[0].battlefieldCards.push(enteredThisTurn)
    expect(tapBasicLandForMana(
      enteredThisTurnSeats,
      createTurnState(),
      1,
      enteredThisTurn.id,
      undefined,
      1,
    )).toMatchObject({ ok: true })

    const basicLandSeats = createSeats()
    const conditionalLand = createRulesLandCard(
      'conditional-mana-basic',
      'Dark Fortress',
      'Land',
      ['B', 'C', 'R'],
      conditionalLands[0][2],
    )
    basicLandSeats[0].battlefieldCards.push(
      conditionalLand,
      { id: 'controlled-basic', name: 'Plains', type_line: 'Basic Land — Plains', rotation: 0 },
    )
    expect(tapBasicLandForMana(
      basicLandSeats,
      createTurnState(),
      1,
      conditionalLand.id,
      undefined,
      1,
    )).toMatchObject({ ok: true })

    const unavailableSeats = createSeats()
    const unavailableLand = createRulesLandCard(
      'conditional-mana-unavailable',
      'Dark Fortress',
      'Land',
      ['B', 'C', 'R'],
      conditionalLands[0][2],
    )
    unavailableSeats[0].battlefieldCards.push(unavailableLand)
    expect(tapBasicLandForMana(
      unavailableSeats,
      createTurnState(),
      1,
      unavailableLand.id,
      undefined,
      1,
    )).toMatchObject({ ok: false, error: expect.stringContaining('entered this turn') })
    expect(unavailableLand.rotation).toBe(0)

    const depletionLands = [
      ['Land Cap', ['U', 'W'], '{W}', '{U}'],
      ['Lava Tubes', ['B', 'R'], '{B}', '{R}'],
      ['River Delta', ['B', 'U'], '{U}', '{B}'],
      ['Timberline Ridge', ['G', 'R'], '{R}', '{G}'],
      ['Veldt', ['G', 'W'], '{G}', '{W}'],
    ] as const
    for (const [index, [name, producedMana, firstColor, secondColor]] of depletionLands.entries()) {
      const land: any = createRulesLandCard(
        `depletion-mana-${index}`,
        name,
        'Land',
        [...producedMana],
        `This land doesn't untap during your untap step if it has a depletion counter on it.\nAt the beginning of your upkeep, remove a depletion counter from this land.\n{T}: Add ${firstColor} or ${secondColor}. Put a depletion counter on this land.`,
      )
      expect(land.landRulesDefinition).toMatchObject({
        doesNotUntapWithDepletionCounter: true,
        triggeredAbility: {
          eventType: 'upkeep-begins',
          instructions: [expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({
            op: 'removeCounters', counterType: 'depletion' })] })],
        },
        manaProductionAddsDepletionCounters: [true, true],
      })
    }

    const depletionSeats = createSeats()
    const landCap: any = createRulesLandCard(
      'depletion-mana-runtime',
      'Land Cap',
      'Land',
      ['U', 'W'],
      `This land doesn't untap during your untap step if it has a depletion counter on it.\nAt the beginning of your upkeep, remove a depletion counter from this land.\n{T}: Add {W} or {U}. Put a depletion counter on this land.`,
    )
    depletionSeats[0].battlefieldCards.push(landCap)
    expect(tapBasicLandForMana(
      depletionSeats,
      createTurnState(),
      1,
      landCap.id,
      undefined,
      0,
    )).toMatchObject({ ok: true })
    expect(landCap.depletionCounters).toBe(1)

    const untapState = beginTurn(depletionSeats, createTurnState(), 1)
    expect(landCap.rotation).toBe(90)
    const upkeep = advanceCombatStep(depletionSeats, untapState, getBattlefieldTriggeredAbilities)
    expect(upkeep).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(resolveTopOfStack(depletionSeats, upkeep.turnState)).toMatchObject({ ok: true })
    expect(landCap.depletionCounters).toBeUndefined()

    beginTurn(depletionSeats, upkeep.turnState, 1)
    expect(landCap.rotation).toBe(0)
    landCap.depletionCounters = 1
    expect(moveCardToHand(depletionSeats, { id: landCap.id, targetSeatId: 1 })).toMatchObject({ ok: true })
    expect(landCap.depletionCounters).toBeUndefined()
  })

  it('supports the depletion-counter storage lands from entry through final sacrifice', () => {
    const depletionLands = [
      ['Hickory Woodlot', 'G', 'green'],
      ['Peat Bog', 'B', 'black'],
      ['Remote Farm', 'W', 'white'],
      ['Sandstone Needle', 'R', 'red'],
      ['Saprazzan Skerry', 'U', 'blue'],
    ] as const

    for (const [index, [name, symbol, color]] of depletionLands.entries()) {
      const land: any = createRulesLandCard(
        `depletion-storage-${index}`,
        name,
        'Land',
        [symbol],
        `This land enters tapped with two depletion counters on it.\n{T}, Remove a depletion counter from this land: Add {${symbol}}{${symbol}}. If there are no depletion counters on this land, sacrifice it.`,
      )
      expect(land.landRulesDefinition).toMatchObject({
        entry: { kind: 'tapped', depletionCounters: 2 },
        manaProductions: [[symbol, symbol]],
        manaProductionRemoveDepletionCounters: [true],
        manaProductionSacrificeWhenNoDepletionCounters: [true],
      })

      const seats = createSeats()
      const state = createTurnState()
      seats[0].handCards.push(land)
      seats[0].handCount = 1
      expect(playBasicLand(seats, state, 1, land.id)).toMatchObject({
        ok: true,
        entersTapped: true,
        events: [expect.objectContaining({
          type: 'counter-added',
          counterType: 'depletion',
          amount: 2,
        })],
      })
      const enteredLand = seats[0].battlefieldCards[0]
      expect(enteredLand.depletionCounters).toBe(2)

      beginTurn(seats, state, 1)
      expect(tapBasicLandForMana(seats, state, 1, land.id)).toMatchObject({
        ok: true,
        manaColors: [color, color],
      })
      expect(enteredLand.depletionCounters).toBe(1)
      expect(seats[0].manaCounters[color]).toBe(2)

      beginTurn(seats, state, 1)
      expect(tapBasicLandForMana(seats, state, 1, land.id)).toMatchObject({
        ok: true,
        manaColors: [color, color],
        sacrificed: name,
        events: expect.arrayContaining([
          expect.objectContaining({ type: 'counter-removed', counterType: 'depletion' }),
          expect.objectContaining({ type: 'permanent-sacrificed' }),
        ]),
      })
      expect(seats[0].manaCounters[color]).toBe(2)
      expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: land.id }))
      expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: land.id }))
    }
  })

  it('supports Vivid lands with two charge counters and limited any-color mana', () => {
    const vividLands = [
      ['Vivid Crag', 'R', 'red'],
      ['Vivid Creek', 'U', 'blue'],
      ['Vivid Grove', 'G', 'green'],
      ['Vivid Marsh', 'B', 'black'],
      ['Vivid Meadow', 'W', 'white'],
    ] as const

    for (const [index, [name, symbol, color]] of vividLands.entries()) {
      const land: any = createRulesLandCard(
        `vivid-land-${index}`,
        name,
        'Land',
        ['B', 'G', 'R', 'U', 'W'],
        `This land enters tapped with two charge counters on it.\n{T}: Add {${symbol}}.\n{T}, Remove a charge counter from this land: Add one mana of any color.`,
      )
      expect(land.landRulesDefinition).toMatchObject({
        entry: { kind: 'tapped', chargeCounters: 2 },
        manaProductionRemoveChargeCounters: [false, true, true, true, true, true],
      })

      const seats = createSeats()
      const state = createTurnState()
      seats[0].handCards.push(land)
      seats[0].handCount = 1
      expect(playBasicLand(seats, state, 1, land.id)).toMatchObject({
        ok: true,
        entersTapped: true,
        events: [expect.objectContaining({
          type: 'counter-added',
          counterType: 'Charge',
          amount: 2,
        })],
      })
      const enteredLand = seats[0].battlefieldCards[0]
      expect(enteredLand.chargeCounters).toBe(2)
      expect(getLandManaAbilityOptions(enteredLand, seats, state)).toHaveLength(6)

      beginTurn(seats, state, 1)
      expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 0))
        .toMatchObject({ ok: true, manaColor: color })
      expect(enteredLand.chargeCounters).toBe(2)

      beginTurn(seats, state, 1)
      expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 1))
        .toMatchObject({ ok: true, manaColor: 'white' })
      expect(enteredLand.chargeCounters).toBe(1)

      beginTurn(seats, state, 1)
      expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 1))
        .toMatchObject({ ok: true, manaColor: 'white' })
      expect(enteredLand.chargeCounters).toBe(0)
      expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: land.id }))
      expect(getLandManaAbilityOptions(enteredLand, seats, state)).toHaveLength(1)
      expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 1).ok).toBe(false)
      beginTurn(seats, state, 1)
      expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 0))
        .toMatchObject({ ok: true, manaColor: color })
    }
  })

  it('parses Demolition Field searches and the Elven Passage behold choice', () => {
    const demolitionField = createRulesLandCard(
      'demolition-field-parser',
      'Demolition Field',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Destroy target nonbasic land an opponent controls. That land\'s controller may search their library for a basic land card, put it onto the battlefield, then shuffle. You may search your library for a basic land card, put it onto the battlefield, then shuffle.',
    )
    const elvenPassage = createRulesLandCard(
      'elven-passage-parser',
      'Elven Passage',
      'Land',
      [],
      '{T}, Pay 1 life, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle. You may behold an Elf. If you do, untap that land. (To behold an Elf, choose an Elf you control or reveal an Elf card from your hand.)',
    )

    expect(demolitionField.landRulesDefinition)
      .toMatchObject({
        activatedAbilities: [{
          kind: 'ruleSequence',
          targetController: 'opponent',
          instructions: [expect.objectContaining({
            type: 'effectProgram',
            program: [expect.objectContaining({
              do: 'forEach',
              body: expect.arrayContaining([
                expect.objectContaining({ op: 'destroy' }),
                expect.objectContaining({
                  op: 'mark',
                  mark: 'landSearchOffered',
                  data: expect.objectContaining({
                    optionalSearch: true,
                    followupSearchSeatId: 'controller',
                  }),
                }),
              ]),
            })],
          })],
        }],
      })
    expect(elvenPassage.landRulesDefinition)
      .toMatchObject({
        activatedAbilities: [{
          kind: 'ruleSequence',
          lifeCost: 1,
          instructions: [expect.objectContaining({
            type: 'effectProgram',
            optionalBeholdSubtype: 'Elf',
            destination: 'battlefieldTapped',
            program: [expect.objectContaining({ op: 'searchLibrary' })],
          })],
        }],
      })
  })

  it('parses subtype scaling and Springjack-style X output without treating life gain as a spend trigger', () => {
    const stronghold = createRulesLandCard(
      'test-cabal-stronghold',
      'Cabal Stronghold',
      'Land',
      ['B'],
      '{3}, {T}: Add {B} for each basic Swamp you control.',
    )
    const pasture = createRulesLandCard(
      'test-springjack-pasture',
      'Springjack Pasture',
      'Land',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      '{T}: Add {C}.\n{T}, Sacrifice X Goats: Add X mana of any one color. You gain X life.',
    )

    expect(stronghold.landRulesDefinition).toMatchObject({
      manaProductionScalings: [expect.objectContaining({
        kind: 'subtype',
        subtype: 'Basic Swamp',
        basicOnly: true,
      })],
    })
    expect(pasture.landRulesDefinition).toMatchObject({
      manaProductionLifeGainXs: [false, true, true, true, true, true],
      manaProductionSpendEffects: [null, null, null, null, null, null],
      manaProductionSacrificeXSubtypes: [null, 'Goat', 'Goat', 'Goat', 'Goat', 'Goat'],
    })
  })

  it('parses reusable land, permanent, graveyard, and counter-based output scaling', () => {
    const examples = [
      {
        name: 'Forest scaling',
        text: '{T}: Add {G} for each Forest you control.',
        produced: ['G'],
        expected: { kind: 'subtype', subtype: 'Forest', scope: 'controllerBattlefield' },
      },
      {
        name: 'permanent scaling',
        text: '{T}: Add {C} for each artifact you control.',
        produced: ['C'],
        expected: { kind: 'cardType', cardType: 'artifact', scope: 'controllerBattlefield' },
      },
      {
        name: 'land scaling',
        text: '{T}: Add {G} for each land you control.',
        produced: ['G'],
        expected: { kind: 'cardType', cardType: 'land', scope: 'controllerBattlefield' },
      },
      {
        name: 'graveyard scaling',
        text: '{T}: Add {B} for each creature card in your graveyard.',
        produced: ['B'],
        expected: { kind: 'graveyardCard', cardType: 'creature', scope: 'controllerGraveyard' },
      },
      {
        name: 'storage-counter scaling',
        text: '{T}, Remove X storage counters from this land: Add {C} for each storage counter removed this way.',
        produced: ['C'],
        expected: { kind: 'removedCounters' },
      },
      {
        name: 'current storage-counter scaling',
        text: '{T}: Add {C} for each storage counter on this land.',
        produced: ['C'],
        expected: { kind: 'currentCounters', counterType: 'storage' },
      },
    ]

    for (const example of examples) {
      const land: any = createRulesLandCard(
        `scaling-${example.name}`,
        example.name,
        'Land',
        example.produced,
        example.text,
      )
      expect(land.landRulesDefinition?.manaProductionScalings)
        .toContainEqual(expect.objectContaining(example.expected))
    }
  })

  it('parses the selected spend-trigger conditions without broadening spending restrictions', () => {
    const examples = [
      {
        name: 'Hall of the Bandit Lord',
        produced: ['C'],
        text: 'Hall of the Bandit Lord enters tapped.\n{T}, Pay 3 life: Add {C}. If that mana is spent on a creature spell, it gains haste.',
        expected: 'hasteSpellCreature',
      },
      {
        name: 'Guildmages\' Forum',
        produced: ['W', 'U', 'B', 'R', 'G', 'C'],
        text: '{T}: Add {C}.\n{1}, {T}: Add one mana of any color. If that mana is spent on a multicolored creature spell, that creature enters with an additional +1/+1 counter on it.',
        expected: 'plusOneCounterOnCreature',
      },
      {
        name: 'Opal Palace',
        produced: ['W', 'U', 'B', 'R', 'G', 'C'],
        text: '{T}: Add {C}.\n{1}, {T}: Add one mana of any color in your commander\'s color identity. If you spend this mana to cast your commander, it enters with a number of additional +1/+1 counters on it equal to the number of times it\'s been cast from the command zone this game.',
        expected: 'commanderCastCounters',
      },
      {
        name: 'Path of Ancestry',
        produced: ['W', 'U', 'B', 'R', 'G'],
        text: 'This land enters tapped.\n{T}: Add one mana of any color in your commander\'s color identity. When that mana is spent to cast a creature spell that shares a creature type with your commander, scry 1. (Look at the top card of your library. You may put that card on the bottom.)',
        expected: 'creatureSpellScry',
      },
      {
        name: 'Study Hall',
        produced: ['W', 'U', 'B', 'R', 'G', 'C'],
        text: '{T}: Add {C}.\n{1}, {T}: Add one mana of any color. When you spend this mana to cast your commander, scry X, where X is the number of times it\'s been cast from the command zone this game.',
        expected: 'commanderCastScry',
      },
      {
        name: 'The Goblin Sparring Grounds',
        produced: ['B', 'R'],
        text: 'The Goblin Sparring Grounds enters tapped.\n{T}: Add {B} or {R}. If this mana is spent to cast a Goblin spell, you get an experience counter.\n{B}{R}: Until end of turn, The Goblin Sparring Grounds becomes a Goblin creature in addition to its other types and gains "This creature\'s power and toughness are each equal to the number of experience counters you have."\nThe Goblin Sparring Grounds can be your commander.',
        expected: 'experienceCounter',
      },
      {
        name: 'The Magical City, New',
        produced: ['W', 'U', 'R'],
        text: 'The Magical City, New enters the battlefield tapped.\n{T}: Add {W}, {U}, or {R}. When this mana is spent to cast a legendary spell, put a +1/+1 counter on this land.\n{4}: The Magical City, New becomes a 1/1 white, blue, and red Human Artist creature until end of turn.\nThe Magical City, New can be your commander. (Commander tax still applies.)',
        expected: 'landCounter',
      },
    ]

    for (const example of examples) {
      const land: any = createRulesLandCard(
        `spend-${example.name}`,
        example.name,
        'Land',
        example.produced,
        example.text,
      )
      expect(land.landRulesDefinition?.manaProductionSpendEffects)
        .toContainEqual(expect.objectContaining({ type: example.expected }))
    }
  })

  it('restricts Second City mana to a player’s second spell and creates the printed token only when spent', () => {
    const seats = createSeats()
    const secondCityText = '{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast your second spell in a turn. When that mana is spent, create a Deep Dish Pizza token. (It\'s a Food artifact with "{3}, {T}, Sacrifice this token: You gain 3 life and draw a card.")'
    const firstCity = createRulesLandCard(
      'second-city-one',
      'Second City',
      'Land',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      secondCityText,
    )
    const secondCity = createRulesLandCard(
      'second-city-two',
      'Second City',
      'Land',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      secondCityText,
    )
    const spells = ['first-spell', 'second-spell', 'third-spell'].map((id) => ({
      id,
      name: id,
      type_line: 'Sorcery',
      mana_cost: '{R}',
      keywords: [],
      oracle_text: 'Draw a card.',
      card_faces: [],
    }))
    seats[0].battlefieldCards.push(firstCity, secondCity)
    seats[0].handCards.push(...spells)
    seats[0].handCount = spells.length
    const state = createTurnState()

    expect(firstCity.landRulesDefinition).toMatchObject({
      manaProductionSpellRestrictions: [null, 'second-spell', 'second-spell', 'second-spell', 'second-spell', 'second-spell'],
      manaProductionSpendEffects: [
        null,
        ...Array.from({ length: 5 }, () => ({ type: 'createDeepDishPizza', spellType: 'second-spell' })),
      ],
    })
    expect(tapBasicLandForMana(seats, state, 1, firstCity.id, undefined, 4).ok).toBe(true)
    expect(tapBasicLandForMana(seats, state, 1, secondCity.id, undefined, 4).ok).toBe(true)
    expect(seats[0].restrictedManaCounters['second-spell'].red).toBe(2)
    expect(seats[0].landManaProvenance).toHaveLength(2)
    expect(castSpell(seats, state, 1, spells[0].id, getCardSpellDefinition(spells[0])).ok).toBe(false)

    seats[0].manaCounters.red = 1
    expect(castSpell(seats, state, 1, spells[0].id, getCardSpellDefinition(spells[0])).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].restrictedManaCounters['second-spell'].red).toBe(2)

    const secondCast = castSpell(seats, state, 1, spells[1].id, getCardSpellDefinition(spells[1]))
    expect(secondCast.ok).toBe(true)
    expect(state.spellCastCountsBySeatThisTurn[1]).toBe(2)
    expect(seats[0].restrictedManaCounters['second-spell'].red).toBe(1)
    expect(seats[0].landManaProvenance).toHaveLength(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Deep Dish Pizza',
      type_line: 'Token Artifact — Food',
      oracle_text: '{3}, {T}, Sacrifice this token: You gain 3 life and draw a card.',
      isToken: true,
    }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(castSpell(seats, state, 1, spells[2].id, getCardSpellDefinition(spells[2])).ok).toBe(false)
  })

  it('counts only basic Swamps for Cabal Stronghold-style output', () => {
    const seats = createSeats()
    const stronghold = createRulesLandCard(
      'stronghold-scaling',
      'Cabal Stronghold',
      'Land',
      ['B'],
      '{3}, {T}: Add {B} for each basic Swamp you control.',
    )
    seats[0].battlefieldCards.push(
      stronghold,
      { id: 'basic-swamp-a', type_line: 'Basic Land — Swamp', rotation: 0 },
      { id: 'basic-swamp-b', type_line: 'Basic Land — Swamp', rotation: 0 },
      { id: 'nonbasic-swamp', type_line: 'Land — Swamp', rotation: 0 },
    )
    seats[0].manaCounters.colorless = 3

    expect(tapBasicLandForMana(
      seats,
      createTurnState(),
      1,
      stronghold.id,
      undefined,
      0,
    )).toMatchObject({ ok: true, manaColors: ['black', 'black'] })
    expect(seats[0].manaCounters.black).toBe(2)
  })

  it('scales output from the source land’s current storage counters', () => {
    const seats = createSeats()
    const land: any = createRulesLandCard(
      'current-storage-counter-land',
      'Test Counter Land',
      'Land',
      ['C'],
      '{T}: Add {C} for each storage counter on this land.',
    )
    land.storageCounters = 3
    seats[0].battlefieldCards.push(land)

    expect(tapBasicLandForMana(seats, createTurnState(), 1, land.id, undefined, 0))
      .toMatchObject({ ok: true, manaColors: ['colorless', 'colorless', 'colorless'] })
    expect(seats[0].manaCounters.colorless).toBe(3)
  })

  it('supports each storage-counter land’s optional untap, upkeep counter, and matching mana output', () => {
    const cases = [
      ['Bottomless Vault', 'B', 'black'],
      ['Dwarven Hold', 'R', 'red'],
      ['Hollow Trees', 'G', 'green'],
      ['Icatian Store', 'W', 'white'],
      ['Sand Silos', 'U', 'blue'],
    ] as const

    for (const [name, symbol, color] of cases) {
      const seats = createSeats()
      const id = name.toLocaleLowerCase('en').replaceAll(' ', '-')
      const land: any = createRulesLandCard(
        id,
        name,
        'Land',
        [symbol],
        `This land enters tapped.
You may choose not to untap this land during your untap step.
At the beginning of your upkeep, if this land is tapped, put a storage counter on it.
{T}, Remove any number of storage counters from this land: Add {${symbol}} for each storage counter removed this way.`,
      )
      expect(land.landRulesDefinition).toMatchObject({
        entry: { kind: 'tapped' },
        mayChooseNotToUntap: true,
        triggeredAbility: {
          eventType: 'upkeep-begins',
          requiresTappedSource: true,
          instructions: [expect.objectContaining({ type: 'effectProgram',
            program: [expect.objectContaining({ op: 'addCounters', counterType: 'storage' })] })],
        },
        manaProductionRemoveStorageCountersXs: [true],
      })

      land.rotation = 90
      seats[0].battlefieldCards.push(land)
      const untap = beginTurn(seats, createTurnState(), 1)
      expect(untap.optionalUntapCardIds).toEqual([land.id])
      expect(land.rotation).toBe(0)

      const upkeep = advanceCombatStep(
        seats,
        untap,
        getBattlefieldTriggeredAbilities,
        [land.id],
      )
      expect(upkeep).toMatchObject({ ok: true, turnState: { step: 'upkeep' }, queuedTriggerCount: 1 })
      expect(land.rotation).toBe(90)
      expect(resolveTopOfStack(seats, upkeep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(land.storageCounters).toBe(1)

      land.storageCounters = 3
      land.rotation = 0
      const mana = tapBasicLandForMana(
        seats,
        upkeep.turnState,
        1,
        land.id,
        undefined,
        0,
        2,
      )
      expect(mana).toMatchObject({ ok: true, manaColors: [color, color] })
      expect(land.storageCounters).toBe(1)
      expect(seats[0].manaCounters[color]).toBe(2)
    }
  })

  it('does not add a storage counter when the land is untapped at trigger or resolution', () => {
    const seats = createSeats()
    const land: any = createRulesLandCard(
      'bottomless-vault-tapped-condition',
      'Bottomless Vault',
      'Land',
      ['B'],
      `This land enters tapped.
You may choose not to untap this land during your untap step.
At the beginning of your upkeep, if this land is tapped, put a storage counter on it.
{T}, Remove any number of storage counters from this land: Add {B} for each storage counter removed this way.`,
    )
    land.rotation = 90
    seats[0].battlefieldCards.push(land)
    const untap = beginTurn(seats, createTurnState(), 1)
    const skippedChoice = advanceCombatStep(seats, untap, getBattlefieldTriggeredAbilities)
    expect(skippedChoice).toMatchObject({ ok: true, queuedTriggerCount: 0 })
    expect(land.rotation).toBe(0)
    expect(land.storageCounters).toBeUndefined()

    land.rotation = 90
    const event = { type: 'upkeep-begins', cardId: land.id, seatId: 1 }
    const definitions = flatBattlefieldTriggers(seats, [event], skippedChoice.turnState)
    expect(queueTriggeredAbilities(seats, skippedChoice.turnState, [event], definitions)).toBe(1)
    land.rotation = 0
    expect(resolveTopOfStack(seats, skippedChoice.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(land.storageCounters).toBeUndefined()
  })

  it('sacrifices X Goats, produces X chosen-color mana, and gains X life immediately', () => {
    const seats = createSeats()
    const pasture = createRulesLandCard(
      'springjack-pasture',
      'Springjack Pasture',
      'Land',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      '{T}: Add {C}.\n{T}, Sacrifice X Goats: Add X mana of any one color. You gain X life.',
    )
    const goats = [
      { id: 'goat-a', type_line: 'Creature — Goat' },
      { id: 'goat-b', type_line: 'Creature — Goat' },
    ]
    seats[0].battlefieldCards.push(pasture, ...goats)
    seats[0].lifeTotal = 31

    expect(tapBasicLandForMana(
      seats,
      createTurnState(),
      1,
      pasture.id,
      undefined,
      4,
      2,
    )).toMatchObject({ ok: true, manaColors: ['red', 'red'], lifeGained: 2 })
    expect(seats[0].lifeTotal).toBe(33)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toEqual([pasture.id])
    expect(seats[0].landManaProvenance ?? []).toEqual([])
  })

  it('accepts X=0 and rejects an X value exceeding the available Goats', () => {
    const seats = createSeats()
    const pasture = createRulesLandCard(
      'springjack-pasture-x-edge',
      'Springjack Pasture',
      'Land',
      ['C', 'W', 'U', 'B', 'R', 'G'],
      '{T}: Add {C}.\n{T}, Sacrifice X Goats: Add X mana of any one color. You gain X life.',
    )
    seats[0].battlefieldCards.push(pasture, { id: 'only-goat', type_line: 'Creature — Goat' })
    seats[0].lifeTotal = 40
    const state = createTurnState()

    expect(tapBasicLandForMana(seats, state, 1, pasture.id, undefined, 4, 2))
      .toMatchObject({ ok: false })
    expect(pasture.rotation).toBe(0)
    expect(seats[0].lifeTotal).toBe(40)
    expect(tapBasicLandForMana(seats, state, 1, pasture.id, undefined, 4, 0))
      .toMatchObject({ ok: true, manaColors: [] })
    expect(seats[0].lifeTotal).toBe(40)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toEqual([pasture.id, 'only-goat'])
  })

  it('applies Boseiju-style uncounterability only to a spell paid for with its mana', () => {
    const seats = createSeats()
    const boseiju = createRulesLandCard(
      'boseiju-source',
      'Boseiju, Who Shelters All',
      'Land',
      ['C'],
      '{T}, Pay 2 life: Add {C}. If that mana is spent on an instant or sorcery spell, that spell can\'t be countered.',
    )
    const instant = {
      id: 'protected-instant',
      name: 'Protected Instant',
      type_line: 'Instant',
      mana_cost: '{1}',
      keywords: [],
      oracle_text: 'Draw a card.',
      card_faces: [],
    }
    seats[0].battlefieldCards.push(boseiju)
    seats[0].handCards.push(instant)
    seats[0].handCount = 1
    const state = createTurnState()

    expect(tapBasicLandForMana(seats, state, 1, boseiju.id, undefined, 0).ok).toBe(true)
    const cast = castSpell(seats, state, 1, instant.id, getCardSpellDefinition(instant))
    expect(cast.ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(cast.stackObject.cardSnapshot.cantBeCountered).toBe(true)
  })

  it('grants Arena-style haste until end of turn when the exerted mana pays for a creature', () => {
    const seats = createSeats()
    const arena = createRulesLandCard(
      'arena-of-glory-source',
      'Arena of Glory',
      'Land',
      ['R'],
      '{T}: Add {R}.\n{R}, {T}, Exert this land: Add {R}{R}. If any of that mana is spent on a creature spell, it gains haste until end of turn.',
      ['Exert'],
    )
    const creature = {
      id: 'haste-creature',
      name: 'Haste Creature',
      type_line: 'Creature — Human',
      mana_cost: '{R}{R}',
      keywords: [],
      oracle_text: '',
      power: '2',
      toughness: '2',
      card_faces: [],
    }
    seats[0].battlefieldCards.push(arena)
    seats[0].handCards.push(creature)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    const state = createTurnState()

    expect(tapBasicLandForMana(seats, state, 1, arena.id, undefined, 1).ok).toBe(true)
    const cast = castSpell(seats, state, 1, creature.id, getCardSpellDefinition(creature))
    expect(cast.ok).toBe(true)
    // RV46R: "it gains haste" is no trigger, so it doesn't use the stack.
    expect(state.stack).toHaveLength(1)
    expect(cast.stackObject.landManaGrantedHasteUntilEndOfTurn).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const permanent = seats[0].battlefieldCards.find((card) => card.id === creature.id)
    expect(deriveCardCharacteristics(permanent, [], seats, state).keywords).toContain('Haste')
    expireEndOfTurnEffects(state, seats)
    expect(permanent.landManaGrantedHasteUntilEndOfTurn).toBeUndefined()
    expect(state.playerEffects).toEqual([])
    expect(deriveCardCharacteristics(permanent, [], seats, state).keywords).not.toContain('Haste')
  })
})

