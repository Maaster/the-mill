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
  const card: any = {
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

describe('rules interaction infrastructure (part 1)', () => {
  it('pays a generic Cycling cost, discards as a cost, and draws when the ability resolves', () => {
    const seats = createSeats()
    const card: any = {
      id: 'cycling-card',
      name: 'Cycling Test Card',
      keywords: ['Cycling'],
      keywordValues: { Cycling: 2 },
    }
    seats[0].handCards.push(card)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 2
    const state = createTurnState()

    const cycled = cycleCard(seats, state, 1, card.id, getBattlefieldTriggeredAbilities)

    expect(cycled).toMatchObject({
      ok: true,
      cardName: card.name,
      stackObject: { kind: 'activatedAbility', label: `${card.name}'s cycling ability` },
    })
    expect(seats[0].handCards).toHaveLength(0)
    expect(seats[0].graveyardCards).toEqual([card])
    expect(seats[0].graveyardCount).toBe(1)
    expect(seats[0].manaCounters.green).toBe(0)

    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
    expect(seats[0].mainDeck).toHaveLength(1)
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].handCount).toBe(1)
  })

  it('rejects Cycling when its cost metadata or mana payment is unavailable', () => {
    const seats = createSeats()
    const card: {
      id: string
      name: string
      keywords: string[]
      keywordValues?: Record<string, number>
    } = { id: 'unsupported-cycle', name: 'Colored Cycler', keywords: ['Cycling'] }
    seats[0].handCards.push(card)
    seats[0].handCount = 1
    const state = createTurnState()
    expect(cycleCard(seats, state, 1, card.id)).toMatchObject({
      ok: false,
      error: 'Colored Cycler needs a supported generic Cycling cost.',
    })
    expect(seats[0].handCards).toEqual([card])

    card.keywordValues = { Cycling: 2 }
    expect(cycleCard(seats, state, 1, card.id)).toMatchObject({
      ok: false,
      error: 'You do not have enough mana to pay this Cycling cost.',
    })
    expect(seats[0].handCards).toEqual([card])
  })

  it('supports colored Cycling costs and cycling search abilities from card metadata', () => {
    const seats = createSeats()
    const source = {
      id: 'metadata-landcycler',
      name: 'Metadata Landcycler',
      keywords: ['Plainscycling'],
      keywordCosts: { Plainscycling: { generic: 1, white: 1 } },
    }
    const plains = { id: 'metadata-plains', name: 'Plains', type_line: 'Basic Land — Plains' }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].mainDeck = [plains]
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(cycleCard(seats, state, 1, source.id, getBattlefieldTriggeredAbilities, 'plainscycling'))
      .toMatchObject({ ok: true, ability: 'Plainscycling' })
    expect(seats[0].manaCounters.white).toBe(0)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling).toMatchObject({
      keyword: 'Plainscycling',
      searchKind: 'land-subtype',
      searchValue: 'Plains',
      candidateCardIds: [plains.id],
    })

    const cyclingSeats = createSeats()
    const coloredCycler = {
      id: 'colored-generic-cycler',
      name: 'Colored Generic Cycler',
      keywords: ['Cycling'],
      keywordCosts: { Cycling: { generic: 1, blue: 1 } },
    }
    cyclingSeats[0].handCards.push(coloredCycler)
    cyclingSeats[0].manaCounters.blue = 1
    cyclingSeats[0].manaCounters.colorless = 1
    const cyclingState = createTurnState()

    expect(cycleCard(cyclingSeats, cyclingState, 1, coloredCycler.id, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, ability: 'Cycling' })
    expect(cyclingSeats[0].manaCounters.blue).toBe(0)
    expect(cyclingSeats[0].manaCounters.colorless).toBe(0)
  })

  it('activates each basic landcycling variant and lets the player choose a matching land subtype', () => {
    const variants = [
      ['Eternal Dragon', 'plainscycling', 'Plainscycling', 'Plains'],
      ['Shoreline Ranger', 'islandcycling', 'Islandcycling', 'Island'],
      ['Twisted Abomination', 'swampcycling', 'Swampcycling', 'Swamp'],
      ['Ridge Rannet', 'mountaincycling', 'Mountaincycling', 'Mountain'],
      ['Krosan Tusker', 'forestcycling', 'Forestcycling', 'Forest'],
    ] as const

    for (const [index, [name, abilityName, keyword, landType]] of variants.entries()) {
      const seats = createSeats()
      const source = {
        id: `landcycler-${index}`,
        name,
        type_line: 'Creature',
        scryfall_uri: `manual:${name}`,
        keywords: [keyword],
      }
      const decoy = {
        id: `wrong-land-${index}`,
        name: 'Wrong Subtype',
        type_line: 'Land — Other',
      }
      const matchingLand = {
        id: `matching-land-${index}`,
        name: `${landType} Dual`,
        type_line: `Land — ${landType} Other`,
      }
      const alternateMatchingLand = {
        id: `alternate-matching-land-${index}`,
        name: `Another ${landType}`,
        type_line: `Basic Land — ${landType}`,
      }
      seats[0].handCards.push(source)
      seats[0].handCount = 1
      seats[0].mainDeck = [decoy, matchingLand, alternateMatchingLand]
      seats[0].manaCounters.colorless = 2
      const state = createTurnState()

      const activated = cycleCard(
        seats,
        state,
        1,
        source.id,
        getBattlefieldTriggeredAbilities,
        abilityName,
      )

      expect(activated).toMatchObject({ ok: true, ability: keyword })
      expect(seats[0].handCards).toHaveLength(0)
      expect(seats[0].graveyardCards).toEqual([source])
      expect(seats[0].manaCounters.colorless).toBe(0)
      const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolution.ok).toBe(true)
      expect(seats[0].pendingLandcycling).toMatchObject({
        landType,
        candidateCardIds: [matchingLand.id, alternateMatchingLand.id],
      })
      expect(seats[0].handCards).toHaveLength(0)
      expect(seats[0].mainDeck).toEqual([decoy, matchingLand, alternateMatchingLand])
      expect(resolution.events).toContainEqual(expect.objectContaining({
        type: 'landcycling-choice-created',
        seatId: 1,
        landType,
      }))
      expect(resolveLandcycling(seats[0], alternateMatchingLand.id)).toMatchObject({
        ok: true,
        found: true,
        landType,
        cardName: alternateMatchingLand.name,
      })
      expect(seats[0].handCards).toEqual([alternateMatchingLand])
      expect(seats[0].mainDeck).toHaveLength(2)
      expect(seats[0].mainDeck).toContainEqual(decoy)
      expect(seats[0].mainDeck).toContainEqual(matchingLand)
      expect(seats[0].pendingLandcycling).toBeNull()
    }
  })

  it('supports Basic landcycling, Landcycling, Slivercycling, Wizardcycling, and Halflingcycling', () => {
    const variants = [
      {
        name: 'Absorb Vis',
        ability: 'basiclandcycling',
        keyword: 'Basic landcycling',
        label: 'basic land',
        searchKind: 'basic-land',
        searchValue: 'Basic Land',
        cost: { black: 1, colorless: 1 },
        sourceType: 'Sorcery',
        sourceKeywords: ['Basic landcycling'],
        matchingType: 'Basic Land — Island',
        decoyType: 'Land — Plains Island',
      },
      {
        name: 'Landcycling',
        ability: 'landcycling',
        keyword: 'Landcycling',
        label: 'land',
        searchKind: 'card-type',
        searchValue: 'Land',
        cost: { colorless: 2 },
        sourceType: 'Instant',
        sourceKeywords: ['Landcycling'],
        matchingType: 'Land — Other',
        decoyType: 'Creature — Elf',
      },
      {
        name: 'Sliver cycling source',
        ability: 'slivercycling',
        keyword: 'Slivercycling',
        label: 'Sliver',
        searchKind: 'subtype',
        searchValue: 'Sliver',
        cost: { colorless: 3 },
        sourceType: 'Creature — Sliver',
        sourceKeywords: [],
        grantsSlivercycling: true,
        matchingType: 'Creature — Sliver',
        decoyType: 'Creature — Wizard',
      },
      {
        name: 'Step Through',
        ability: 'wizardcycling',
        keyword: 'Wizardcycling',
        label: 'Wizard',
        searchKind: 'subtype',
        searchValue: 'Wizard',
        cost: { colorless: 2 },
        sourceType: 'Sorcery',
        sourceKeywords: ['Wizardcycling'],
        matchingType: 'Creature — Human Wizard',
        decoyType: 'Creature — Elf',
      },
      {
        name: 'Hobbit Hole',
        ability: 'halflingcycling',
        keyword: 'Halflingcycling',
        label: 'Halfling',
        searchKind: 'subtype',
        searchValue: 'Halfling',
        cost: { colorless: 4 },
        sourceType: 'Land',
        sourceKeywords: ['Halflingcycling'],
        matchingType: 'Legendary Creature — Halfling',
        decoyType: 'Creature — Human',
      },
    ] as const

    for (const [index, variant] of variants.entries()) {
      const seats = createSeats()
      const source = {
        id: `typecycler-${index}`,
        name: variant.name,
        type_line: variant.sourceType,
        scryfall_uri: `manual:${variant.name}`,
        keywords: [...variant.sourceKeywords],
      }
      const matchingCard = {
        id: `type-match-${index}`,
        name: 'Matching card',
        type_line: variant.matchingType,
      }
      const decoy = {
        id: `type-decoy-${index}`,
        name: 'Nonmatching card',
        type_line: variant.decoyType,
      }
      if ('grantsSlivercycling' in variant && variant.grantsSlivercycling) {
        seats[0].battlefieldCards.push({
          id: 'homing-sliver-source',
          name: 'Homing Sliver',
          type_line: 'Creature — Sliver',
          keywords: [],
        })
      }
      seats[0].handCards.push(source)
      seats[0].handCount = 1
      seats[0].mainDeck = [decoy, matchingCard]
      seats[0].manaCounters = { ...seats[0].manaCounters, ...variant.cost }
      const state = createTurnState()

      const activated = cycleCard(
        seats,
        state,
        1,
        source.id,
        getBattlefieldTriggeredAbilities,
        variant.ability,
      )

      expect(activated).toMatchObject({ ok: true, ability: variant.keyword })
      expect(seats[0].manaCounters.colorless).toBe(0)
      if (variant.name === 'Absorb Vis') expect(seats[0].manaCounters.black).toBe(0)
      const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolution.ok).toBe(true)
      expect(seats[0].pendingLandcycling).toMatchObject({
        landType: variant.label,
        keyword: variant.keyword,
        searchKind: variant.searchKind,
        searchValue: variant.searchValue,
        candidateCardIds: [matchingCard.id],
      })
      expect(resolveLandcycling(seats[0], matchingCard.id)).toMatchObject({
        ok: true,
        found: true,
        landType: variant.label,
        cardName: matchingCard.name,
      })
      expect(seats[0].handCards).toContainEqual(matchingCard)
      expect(seats[0].mainDeck).toContainEqual(decoy)
    }
  })

  it('grants Slivercycling only while a face-up Homing Sliver is on the battlefield', () => {
    const sliver = {
      id: 'sliver-card',
      name: 'Sliver card',
      type_line: 'Creature — Sliver',
      keywords: [],
    }
    const seats = createSeats()

    expect(getCardKeywordAbilitySummary(sliver, seats)).toBeNull()
    seats[0].battlefieldCards.push({
      id: 'face-down-homing-sliver',
      name: 'Homing Sliver',
      type_line: 'Creature — Sliver',
      isFlipped: true,
      keywords: [],
    })
    expect(getCardKeywordAbilitySummary(sliver, seats)).toBeNull()
    seats[0].battlefieldCards[0].isFlipped = false
    expect(getCardKeywordAbilitySummary(sliver, seats)).toMatchObject({
      slivercycling: { keyword: 'Slivercycling', searchValue: 'Sliver' },
    })
  })

  describe('Dash, Boast, Spectacle, and Surge', () => {
    it('casts Mardu Scout with Dash, grants haste, and returns it to its owner at the end step', () => {
      const seats = createSeats()
      const scout = {
        id: 'mardu-scout',
        name: 'Mardu Scout',
        type_line: 'Creature — Goblin Scout',
        scryfall_uri: 'manual:Mardu Scout',
        keywords: ['Dash'],
        power: '3',
        toughness: '1',
      }
      seats[0].handCards.push(scout)
      seats[0].manaCounters.red = 1
      seats[0].manaCounters.green = 2
      const state = createTurnState()

      const cast = castSpell(
        seats,
        state,
        1,
        scout.id,
        getCardSpellDefinition(scout),
        {},
        getBattlefieldTriggeredAbilities,
        { dash: true },
      )

      expect(cast.ok).toBe(true)
      expect(seats[0].manaCounters).toMatchObject({ red: 0, green: 0 })
      expect(cast.stackObject.dashPaid).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].battlefieldCards[0]).toMatchObject({
        ownerSeatId: 1,
        dashHasteUntilTurnEnd: true,
        dashReturnTurnNumber: 1,
      })

      expect(queueTriggeredAbilities(seats, state, [{
        type: 'end-step-begins',
        cardId: scout.id,
        seatId: 1,
      }], getBattlefieldTriggeredAbilities)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].battlefieldCards).toHaveLength(0)
      expect(seats[0].handCards).toEqual([expect.objectContaining({ id: scout.id })])
    })

    it('allows Boast only after its creature attacked and only once that turn', () => {
      const seats = createSeats()
      const braggart: any = {
        id: 'axgard-braggart',
        name: 'Axgard Braggart',
        type_line: 'Creature — Dwarf Berserker',
        keywords: ['Boast'],
      }
      seats[0].battlefieldCards.push(braggart)
      seats[0].manaCounters.white = 1
      seats[0].manaCounters.green = 1
      const state = createTurnState()

      expect(activateKeywordAbility(seats, state, 1, braggart.id, 'boast')).toMatchObject({
        ok: false,
        error: expect.stringContaining('attacked this turn'),
      })

      state.attackedCardIdsThisTurn = [braggart.id]
      const activated = activateKeywordAbility(seats, state, 1, braggart.id, 'boast')
      expect(activated.ok).toBe(true)
      expect(state.boastedCardIdsThisTurn).toContain(braggart.id)
      expect(activateKeywordAbility(seats, state, 1, braggart.id, 'boast')).toMatchObject({
        ok: false,
        error: expect.stringContaining('already boasted'),
      })
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(braggart.plusOneCounters).toBe(1)
    })

    it('pays Spectacle only after an opponent lost life this turn', () => {
      const seats = createSeats()
      const shock = {
        id: 'shock-before-spectacle',
        name: 'Shock',
        type_line: 'Instant',
        scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
      }
      const skewer = {
        id: 'skewer-the-critics',
        name: 'Skewer the Critics',
        type_line: 'Sorcery',
        scryfall_uri: 'manual:Skewer the Critics',
        keywords: ['Spectacle'],
      }
      seats[0].handCards.push(shock, skewer)
      seats[0].manaCounters.red = 2
      const state = createTurnState()
      const definition = getCardSpellDefinition(skewer)

      expect(castSpell(seats, state, 1, skewer.id, definition, {
        targetSeatId: 2,
      }, [], { spectacle: true })).toMatchObject({
        ok: false,
        error: expect.stringContaining('opponent has lost life'),
      })
      const damageCast = castSpell(
        seats,
        state,
        1,
        shock.id,
        getCardSpellDefinition(shock),
        { targetSeatId: 2 },
      )
      expect(damageCast.ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.lifeLostSeatIdsThisTurn).toContain(2)
      const cast = castSpell(seats, state, 1, skewer.id, definition, {
        targetSeatId: 2,
      }, [], { spectacle: true })

      expect(cast.ok).toBe(true)
      expect(seats[0].manaCounters.red).toBe(0)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].lifeTotal).toBe(35)
      expect(state.lifeLostSeatIdsThisTurn).toContain(2)
    })

    it('pays Surge only after the caster cast another spell and keeps Overwhelming Denial uncounterable', () => {
      const seats = createSeats()
      const denial = {
        id: 'overwhelming-denial',
        name: 'Overwhelming Denial',
        type_line: 'Instant',
        scryfall_uri: 'manual:Overwhelming Denial',
        keywords: ['Surge'],
      }
      const shock = {
        id: 'shock-before-surge',
        name: 'Shock',
        type_line: 'Instant',
        scryfall_uri: 'https://scryfall.com/card/msc/809/shock',
      }
      seats[0].handCards.push(denial, shock)
      seats[0].manaCounters.blue = 2
      seats[0].manaCounters.red = 1
      const state = createTurnState()
      const definition = getCardSpellDefinition(denial)
      state.stack.push({
        id: 'target-spell',
        kind: 'spell',
        controllerSeatId: 2,
        ownerSeatId: 2,
        sourceCardId: 'target-card',
        label: 'Target spell',
        targets: [],
        instructions: [],
        cardSnapshot: { id: 'target-card', name: 'Target spell' },
      })

      expect(castSpell(seats, state, 1, denial.id, definition, {
        stackObjectId: 'target-spell',
      }, [], { surge: true })).toMatchObject({
        ok: false,
        error: expect.stringContaining('cast another spell'),
      })
      state.stack = []
      const priorCast = castSpell(
        seats,
        state,
        1,
        shock.id,
        getCardSpellDefinition(shock),
        { targetSeatId: 2 },
      )
      expect(priorCast.ok).toBe(true)
      expect(state.spellCastSeatIdsThisTurn).toContain(1)
      const cast = castSpell(seats, state, 1, denial.id, definition, {
        stackObjectId: priorCast.stackObject.id,
      }, [], { surge: true })

      expect(cast.ok).toBe(true)
      expect(seats[0].manaCounters.blue).toBe(0)
      expect(cast.stackObject.cardSnapshot.cantBeCountered).toBe(true)
      state.prioritySeatId = 2
      expect(putObjectOnStack(seats, state, 2, {
        kind: 'activatedAbility',
        controllerSeatId: 2,
        label: 'Attempt to counter Overwhelming Denial',
        instructions: [onStack({ type: 'counterStackObject', stackObjectId: 'targetSpell' },
          { stackObjectId: cast.stackObject.id })],
      }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.stack.some((item) => item.id === cast.stackObject.id)).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.stack).toHaveLength(0)
      expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: shock.id }))
    })
  })

  it('finishes landcycling immediately and shuffles when no matching subtype remains', () => {
    const seats = createSeats()
    const source = {
      id: 'no-plains-lander',
      name: 'Eternal Dragon',
      type_line: 'Creature',
      scryfall_uri: 'manual:Eternal Dragon',
      keywords: ['Plainscycling'],
    }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].mainDeck = [{ id: 'island', name: 'Island', type_line: 'Basic Land — Island' }]
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(cycleCard(
      seats,
      state,
      1,
      source.id,
      getBattlefieldTriggeredAbilities,
      'plainscycling',
    ).ok).toBe(true)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)

    expect(resolution.ok).toBe(true)
    expect(resolution.events).toContainEqual(expect.objectContaining({
      type: 'landcycling-search',
      landType: 'Plains',
      found: false,
    }))
    expect(seats[0].handCards).toHaveLength(0)
    expect(seats[0].mainDeck).toEqual([{ id: 'island', name: 'Island', type_line: 'Basic Land — Island' }])
    expect(seats[0].pendingLandcycling).toBeFalsy()
  })

  it('validates landcycling choices and allows the player to fail to find', () => {
    const seats = createSeats()
    const chosenLand = { id: 'plains', name: 'Plains', type_line: 'Basic Land — Plains' }
    seats[0].mainDeck = [chosenLand]
    seats[0].pendingLandcycling = {
      landType: 'Plains',
      sourceCardName: 'Eternal Dragon',
      candidateCardIds: [chosenLand.id],
    }

    expect(resolveLandcycling(seats[0], 'not-a-candidate')).toMatchObject({
      ok: false,
      error: 'That card was not one of the library search choices.',
    })
    expect(seats[0].pendingLandcycling).not.toBeNull()
    expect(seats[0].mainDeck).toEqual([chosenLand])
    expect(seats[0].handCards).toHaveLength(0)

    expect(resolveLandcycling(seats[0], null)).toMatchObject({
      ok: true,
      found: false,
      landType: 'Plains',
    })
    expect(seats[0].pendingLandcycling).toBeNull()
    expect(seats[0].mainDeck).toEqual([chosenLand])
    expect(seats[0].handCards).toHaveLength(0)
  })

    it('casts Flashback from the graveyard and exiles the spell after it resolves', () => {
      const seats = createSeats()
      const card: any = {
        id: 'think-twice',
        name: 'Think Twice',
        type_line: 'Instant',
        keywords: ['Flashback'],
        scryfall_uri: 'manual:Think Twice',
      }
      seats[0].graveyardCards.push(card)
      seats[0].manaCounters.blue = 1
      seats[0].manaCounters.green = 2
      const state = createTurnState()

      const cast = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, [], {
        sourceZone: 'graveyard',
      })
      expect(cast.ok).toBe(true)
      expect(seats[0].graveyardCards).toHaveLength(0)
      expect(cast.stackObject.exileOnResolve).toBe(true)

      const restoredState = { ...state, ...sanitizeRulesRuntimeState(state) }
      expect(restoredState.stack[0].exileOnResolve).toBe(true)
      expect(resolveTopOfStack(seats, restoredState)).toMatchObject({ ok: true })
      expect(seats[0].exileCards).toEqual([card])
      expect(seats[0].handCards).toHaveLength(1)
    })

    it('pays Kicker and resolves the additional effect', () => {
      const seats = createSeats()
      const card: any = {
        id: 'burst-lightning',
        name: 'Burst Lightning',
        type_line: 'Instant',
        keywords: ['Kicker'],
        scryfall_uri: 'manual:Burst Lightning',
      }
      seats[0].handCards.push(card)
      seats[0].manaCounters.red = 1
      seats[0].manaCounters.green = 4
      const state = createTurnState()

      const cast = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {
        targetSeatId: 2,
      }, [], { kicker: true })
      expect(cast.ok).toBe(true)
      expect(seats[0].manaCounters.red).toBe(0)
      expect(seats[0].manaCounters.green).toBe(0)
      expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
      expect(seats[1].lifeTotal).toBe(36)
    })

    it('queues Venerated Loxodon’s Convoke counter trigger for the creatures tapped to cast it', () => {
      const seats = createSeats()
      const loxodon = {
        id: 'venerated-loxodon',
        name: 'Venerated Loxodon',
        type_line: 'Creature — Elephant',
        keywords: ['Convoke'],
        scryfall_uri: 'manual:Venerated Loxodon',
      }
      const creatures: any = [
        { id: 'white', name: 'White', type_line: 'Creature', colors: ['W'], rotation: 0 },
        { id: 'one', name: 'One', type_line: 'Creature', colors: ['G'], rotation: 0 },
        { id: 'two', name: 'Two', type_line: 'Creature', colors: ['U'], rotation: 0 },
        { id: 'three', name: 'Three', type_line: 'Creature', colors: ['R'], rotation: 0 },
        { id: 'four', name: 'Four', type_line: 'Creature', colors: ['B'], rotation: 0 },
      ]
      seats[0].handCards.push(loxodon)
      seats[0].battlefieldCards.push(...creatures)
      const state = createTurnState()

      const cast = castSpell(seats, state, 1, loxodon.id, getCardSpellDefinition(loxodon), {}, [], {
        convokeCardIds: creatures.map((card) => card.id),
      })
      expect(cast.ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({
        ok: true,
        queuedTriggerCount: 1,
      })
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
      expect(creatures.map((card) => card.plusOneCounters)).toEqual([1, 1, 1, 1, 1])
    })

    it('offers a Madness card after discard and casts it from exile for its alternate cost', () => {
      const seats = createSeats()
      const card: any = {
        id: 'fiery-temper',
        name: 'Fiery Temper',
        type_line: 'Instant',
        keywords: ['Madness'],
        scryfall_uri: 'manual:Fiery Temper',
      }
      seats[0].handCards.push(card)
      seats[0].handCount = 1
      seats[0].manaCounters.red = 1
      const state = createTurnState()

      expect(discardMadnessCard(seats[0], card.id)).toMatchObject({ ok: true })
      expect(seats[0].handCards).toHaveLength(0)
      expect(seats[0].pendingMadness.card).toEqual(card)
      const cast = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {
        targetSeatId: 2,
      }, [], { sourceZone: 'madness' })
      expect(cast.ok).toBe(true)
      expect(seats[0].pendingMadness).toBeNull()
      expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
      expect(seats[1].lifeTotal).toBe(37)
      expect(seats[0].graveyardCards).toEqual([card])
    })

    it('puts a declined Madness card into its owner’s graveyard', () => {
      const seats = createSeats()
      const card: any = { id: 'madness-card', name: 'Madness Card', keywords: ['Madness'] }
      seats[0].pendingMadness = { card }

      expect(resolveMadness(seats[0], 'graveyard')).toEqual({ ok: true, destination: 'graveyard' })
      expect(seats[0].pendingMadness).toBeNull()
      expect(seats[0].graveyardCards).toEqual([card])
    })

    it('casts a Cascade hit for free and returns skipped cards to the bottom of the library', () => {
      const seats = createSeats()
      const cascadeSpell = {
        id: 'shardless-agent',
        name: 'Shardless Agent',
        type_line: 'Creature — Human Rogue',
        keywords: ['Cascade'],
        cmc: 3,
        scryfall_uri: 'manual:Shardless Agent',
      }
      const hit = {
        id: 'revitalize',
        name: 'Revitalize',
        type_line: 'Instant',
        cmc: 2,
        scryfall_uri: 'https://scryfall.com/card/m19/35/revitalize',
      }
      seats[0].handCards.push(cascadeSpell)
      seats[0].manaCounters.green = 1
      seats[0].manaCounters.blue = 1
      seats[0].manaCounters.red = 1
      seats[0].mainDeck = [hit, { id: 'skipped', name: 'Skipped', type_line: 'Instant', cmc: 3 }]
      const state = createTurnState()

      const cast = castSpell(seats, state, 1, cascadeSpell.id, getCardSpellDefinition(cascadeSpell))
      expect(cast.ok).toBe(true)
      expect(state.stack).toHaveLength(2)
      const cascadeResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(cascadeResolution.ok).toBe(true)
      expect(seats[0].pendingCascade).toMatchObject({ keywordCascade: true, card: { id: hit.id } })

      const freeCast = castSpell(seats, state, 1, hit.id, getCardSpellDefinition(hit), {}, [], {
        sourceZone: 'cascade',
      })
      expect(freeCast.ok).toBe(true)
      expect(seats[0].pendingCascade).toBeNull()
      expect(seats[0].mainDeck[0].id).toBe('skipped')
      expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
      expect(seats[0].lifeTotal).toBe(43)
    })

    it('queues one Cascade trigger for each repeated Cascade instance', () => {
      const seats = createSeats()
      const cascadeCreature = {
        id: 'cascade-creature',
        name: 'Cascade Creature',
        type_line: 'Creature — Beast',
        mana_cost: '{1}{G}',
        keywords: ['Cascade'],
        keywordValues: {},
        keywordCosts: {},
        oracle_text: 'Cascade, cascade, cascade',
        card_faces: [],
        power: '3',
        toughness: '3',
        cmc: 3,
      }
      seats[0].handCards.push(cascadeCreature)
      seats[0].handCount = 1
      seats[0].manaCounters.green = 1
      seats[0].manaCounters.colorless = 1

      const cast = castSpell(
        seats,
        createTurnState(),
        1,
        cascadeCreature.id,
        getCardSpellDefinition(cascadeCreature),
      )

      expect(cast.ok).toBe(true)
      expect(cast.queuedTriggerCount).toBe(3)
    })

  it('prevents casting spells while a spell with split second is on the stack', () => {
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
    const state = createTurnState()
    state.stack.push({
      id: 'split-second-spell',
      kind: 'spell',
      cardSnapshot: { keywords: ['Split second'] },
    })

    expect(castSpell(seats, state, 1, shock.id, getCardSpellDefinition(shock))).toEqual({
      ok: false,
      error: 'A spell cannot be cast while a spell with split second is on the stack.',
    })
    expect(seats[0].handCards).toEqual([shock])
  })

  it('resolves stack objects in last-in-first-out order after a full pass cycle', () => {
    const seats = createSeats()
    const state = createTurnState()
    const first = putObjectOnStack(seats, state, 1, {
      kind: 'spell',
      controllerSeatId: 1,
      label: 'First spell',
      instructions: [compiled({ type: 'drawCards', seatId: 1, count: 1 })],
    })
    expect(first.ok).toBe(true)

    const firstPass = passPriority(seats, state, 1)
    expect(firstPass.turnState.prioritySeatId).toBe(2)
    const secondPass = passPriority(seats, firstPass.turnState, 2)
    expect(secondPass.stackObject.label).toBe('First spell')
    expect(secondPass.turnState.step).toBe('precombatMain')
    expect(secondPass.turnState.stack).toHaveLength(0)
    expect(seats[0].handCount).toBe(1)
    expect(secondPass.turnState.prioritySeatId).toBe(1)
  })

  it('allows a response to counter a spell without advancing the turn step', () => {
    const seats = createSeats()
    const state = createTurnState()
    const spell = putObjectOnStack(seats, state, 1, {
      kind: 'spell',
      controllerSeatId: 1,
      label: 'Target spell',
      instructions: [],
    })
    const responsePriority = passPriority(seats, state, 1)
    const response = putObjectOnStack(seats, responsePriority.turnState, 2, {
      kind: 'spell',
      controllerSeatId: 2,
      label: 'Counter',
      instructions: [onStack({ type: 'counterStackObject', stackObjectId: 'targetSpell' },
        { stackObjectId: spell.stackObject.id })],
    })

    const passToActive = passPriority(seats, responsePriority.turnState, 2)
    const resolveCounter = passPriority(seats, passToActive.turnState, 1)

    expect(response.ok).toBe(true)
    expect(resolveCounter.stackObject.label).toBe('Counter')
    expect(resolveCounter.turnState.stack).toHaveLength(0)
    expect(resolveCounter.turnState.step).toBe('precombatMain')
    expect(resolveCounter.turnState.prioritySeatId).toBe(1)
  })

  it('casts a supported sorcery at sorcery speed, pays its cost, then moves it to the graveyard', () => {
    const seats = createSeats()
    const card: any = { id: 'draw-spell', name: 'Test Draw', type_line: 'Sorcery', imageUrl: '' }
    seats[0].handCards.push(card)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 2
    const state = createTurnState()

    const cast = castSpell(seats, state, 1, card.id, {
      speed: 'sorcery',
      manaCost: { generic: 2 },
      instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })],
    })
    const resolved = passPriority(seats, passPriority(seats, state, 1).turnState, 2)

    expect(cast.ok).toBe(true)
    expect(seats[0].manaCounters.green).toBe(0)
    expect(seats[0].handCards).toHaveLength(1)
    expect(resolved.stackObject.label).toBe('Test Draw')
    expect(seats[0].handCount).toBe(1)
    expect(seats[0].graveyardCards[0]).toEqual(card)
  })

  it('recognizes only single-type basic lands for automatic mana', () => {
    expect(getBasicLandManaColor({ type_line: 'Basic Land — Plains' })).toBe('white')
    expect(getBasicLandManaColor({ type_line: 'Basic Land — Island' })).toBe('blue')
    expect(getBasicLandManaColor({ type_line: 'Basic Land — Swamp' })).toBe('black')
    expect(getBasicLandManaColor({ type_line: 'Basic Land — Mountain' })).toBe('red')
    expect(getBasicLandManaColor({ type_line: 'Basic Snow Land — Snow-Covered Forest' })).toBe('green')
    expect(getBasicLandManaColor({ type_line: 'Basic Land — Wastes' })).toBe('colorless')
    expect(getBasicLandManaColor({ type_line: 'Land — Forest' })).toBeNull()
    expect(getBasicLandManaColor({ type_line: 'Basic Land — Forest Island' })).toBeNull()
  })

  it('recognizes Wastes as a colorless land and preserves snow mana', () => {
    const wastes = createRulesLandCard(
      'snow-wastes',
      'Snow-Covered Wastes',
      'Basic Snow Land — Wastes',
      ['C'],
      '({T}: Add {C}.)',
    )
    expect(getLandManaOptions(wastes)).toEqual(['colorless'])

    const seats = createSeats()
    seats[0].battlefieldCards.push(wastes)
    const activation = tapBasicLandForMana(seats, createTurnState(), 1, wastes.id)

    expect(activation).toMatchObject({ ok: true, manaColor: 'colorless' })
    expect(seats[0].manaCounters.colorless).toBe(1)
    expect(seats[0].snowManaCounters.colorless).toBe(1)
  })

  it('evaluates supported land-entry predicates and enters tapped when a predicate fails', () => {
    const cases = [
      {
        condition: 'you control a basic land',
        setup: (seats: ReturnType<typeof createSeats>) =>
          seats[0].battlefieldCards.push({ type_line: 'Basic Land — Island' }),
      },
      {
        condition: 'you control two or more basic lands',
        setup: (seats: ReturnType<typeof createSeats>) => seats[0].battlefieldCards.push(
          { type_line: 'Basic Land — Island' },
          { type_line: 'Basic Land — Forest' },
        ),
      },
      {
        condition: 'you control two or more other lands',
        setup: (seats: ReturnType<typeof createSeats>) => seats[0].battlefieldCards.push(
          { type_line: 'Land' },
          { type_line: 'Land' },
        ),
      },
      { condition: 'you control two or fewer other lands', setup: () => {} },
      {
        condition: 'you control a planeswalker',
        setup: (seats: ReturnType<typeof createSeats>) =>
          seats[0].battlefieldCards.push({ type_line: 'Planeswalker — Test' }),
      },
      {
        condition: 'a player has 13 or less life',
        setup: (seats: ReturnType<typeof createSeats>) => { seats[1].lifeTotal = 13 },
      },
      {
        condition: 'you have two or more opponents',
        setup: (seats: ReturnType<typeof createSeats>) =>
          seats.push({ ...createSeats()[1], id: 3, resumeToken: 'three' }),
      },
      {
        condition: 'your opponents control eight or more lands',
        setup: (seats: ReturnType<typeof createSeats>) => seats[1].battlefieldCards.push(
          ...Array.from({ length: 8 }, () => ({ type_line: 'Land' })),
        ),
      },
      {
        condition: 'you control a Mount or Vehicle',
        setup: (seats: ReturnType<typeof createSeats>) =>
          seats[0].battlefieldCards.push({ type_line: 'Creature — Horse Mount' }),
      },
      {
        condition: 'you control an Island or a Mountain',
        setup: (seats: ReturnType<typeof createSeats>) =>
          seats[0].battlefieldCards.push({ type_line: 'Basic Land — Island' }),
      },
    ]

    for (const [index, scenario] of cases.entries()) {
      const seats = createSeats()
      scenario.setup(seats)
      const land = createRulesLandCard(
        `conditional-land-${index}`,
        'Test Conditional Land',
        'Land',
        ['U', 'G'],
        `This land enters tapped unless ${scenario.condition}.\n{T}: Add {U} or {G}.`,
      )
      seats[0].handCards.push(land)
      seats[0].handCount = 1

      const result = playBasicLand(seats, createTurnState(), 1, land.id)

      expect(land.landRulesDefinition).not.toBeNull()
      expect(result).toMatchObject({ ok: true, entersTapped: false })
      expect(seats[0].battlefieldCards.at(-1).rotation).toBe(0)
    }

    const seats = createSeats()
    const land = createRulesLandCard(
      'conditional-land-failed',
      'Test Conditional Land',
      'Land',
      ['W'],
      'This land enters tapped unless you control two or more other lands.\n{T}: Add {W}.',
    )
    seats[0].handCards.push(land)
    seats[0].handCount = 1

    expect(playBasicLand(seats, createTurnState(), 1, land.id)).toMatchObject({
      ok: true,
      entersTapped: true,
    })
    expect(seats[0].battlefieldCards[0].rotation).toBe(90)
  })

  it('recognizes the Bond, Check, Slow, Fast, and Battle land entry conditions', () => {
    const conditions = [
      'you have two or more opponents',
      'you control a Forest or a Plains',
      'you control two or more other lands',
      'you control two or fewer other lands',
      'you control two or more basic lands',
    ]

    for (const [index, condition] of conditions.entries()) {
      const land = createRulesLandCard(
        `land-cycle-${index}`,
        'Test Land',
        'Land',
        ['W'],
        `This land enters tapped unless ${condition}.\n{T}: Add {W}.`,
      )
      expect(land.landRulesDefinition).not.toBeNull()
    }
  })

  it('applies Pain-land damage only for the selected mana ability', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'pain-land',
      'Test Pain Land',
      'Land',
      ['C', 'W', 'U'],
      '{T}: Add {C}.\n{T}: Add {W} or {U}. This land deals 1 damage to you.',
    )
    seats[0].battlefieldCards.push(land)
    const state = createTurnState()

    expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 0)).toMatchObject({
      ok: true,
      manaColor: 'colorless',
    })
    expect(seats[0].lifeTotal).toBe(40)
    land.rotation = 0
    expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 1)).toMatchObject({
      ok: true,
      manaColor: 'white',
      damageAmount: 1,
      events: expect.arrayContaining([
        expect.objectContaining({ type: 'damage-dealt', targetSeatId: 1, amount: 1 }),
      ]),
    })
    expect(seats[0].lifeTotal).toBe(39)
    expect(state.damagedSeatIdsThisTurn).toContain(1)
  })

  it('does not report Pain-land damage prevented by a replacement effect', () => {
    const seats = createSeats()
    const shield = { id: 'shield-source', type_line: 'Enchantment' }
    const land = createRulesLandCard(
      'prevented-pain-land',
      'Test Pain Land',
      'Land',
      ['W'],
      '{T}: Add {W}. This land deals 1 damage to you.',
    )
    seats[0].battlefieldCards.push(shield, land)
    const state = createTurnState()
    state.replacementEffects = [{
      id: 'prevent-pain-damage',
      sourceCardId: shield.id,
      eventType: 'damage',
      targetSeatId: 1,
      remainingUses: 1,
      operation: { type: 'prevent' },
    }]

    const response = tapBasicLandForMana(seats, state, 1, land.id)

    expect(response).toMatchObject({ ok: true, manaColor: 'white' })
    expect(response).not.toHaveProperty('damageAmount')
    expect(seats[0].lifeTotal).toBe(40)
    expect(state.damagedSeatIdsThisTurn).toBeUndefined()
  })

  it('checks Verge-land subtype requirements before producing conditional mana', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'verge-land',
      'Test Verge Land',
      'Land',
      ['R', 'U'],
      '{T}: Add {R}.\n{T}: Add {U}. Activate only if you control an Island or a Mountain.',
    )
    seats[0].battlefieldCards.push(land)
    const state = createTurnState()

    expect(land.landRulesDefinition).toMatchObject({
      manaProductionRequiresSubtypes: [null, ['Island', 'Mountain']],
    })
    expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 1)).toMatchObject({
      ok: false,
    })
    seats[0].battlefieldCards.push({ type_line: 'Basic Land — Island' })
    expect(tapBasicLandForMana(seats, state, 1, land.id, undefined, 1)).toMatchObject({
      ok: true,
      manaColor: 'blue',
    })
  })

  it('validates Reveal-land choices and enters tapped when no card is revealed', () => {
    const land = createRulesLandCard(
      'reveal-land',
      'Test Reveal Land',
      'Land',
      ['W', 'U'],
      "As this land enters, you may reveal a Plains or Island card from your hand. If you don't, this land enters tapped.\n{T}: Add {W} or {U}.",
    )
    const eligible = { id: 'plains-card', name: 'Plains Card', type_line: 'Basic Land — Plains' }
    const seats = createSeats()
    seats[0].handCards.push(land, eligible)
    seats[0].handCount = 2
    const state = createTurnState()

    expect(land.landRulesDefinition).toMatchObject({
      entry: { kind: 'revealOrTapped', subtypes: ['Plains', 'Island'] },
    })
    expect(playBasicLand(seats, state, 1, land.id, { revealCardId: 'invalid-card' })).toMatchObject({
      ok: false,
    })
    expect(playBasicLand(seats, state, 1, land.id, { revealCardId: eligible.id })).toMatchObject({
      ok: true,
      entersTapped: false,
      revealedCardName: eligible.name,
    })
    expect(seats[0].battlefieldCards[0].rotation).toBe(0)

    const declineSeats = createSeats()
    const declinedLand = { ...land, id: 'declined-reveal-land' }
    declineSeats[0].handCards.push(declinedLand)
    declineSeats[0].handCount = 1
    expect(playBasicLand(
      declineSeats,
      createTurnState(),
      1,
      declinedLand.id,
      { revealCardId: null },
    )).toMatchObject({ ok: true, entersTapped: true })
    expect(declineSeats[0].battlefieldCards[0].rotation).toBe(90)
  })

  it('uses the active Pathway face for land entry and mana production', () => {
    const pathway = {
      id: 'pathway',
      name: 'Test Pathway // Test Channel',
      type_line: 'Land // Land',
      mana_cost: '',
      keywords: [],
      produced_mana: ['B', 'R'],
      oracle_text: '',
      card_faces: [
        {
          name: 'Test Pathway',
          type_line: 'Land',
          mana_cost: '',
          keywords: [],
          produced_mana: [],
          oracle_text: '{T}: Add {B}.',
        },
        {
          name: 'Test Channel',
          type_line: 'Land',
          mana_cost: '',
          keywords: [],
          produced_mana: [],
          oracle_text: '{T}: Add {R}.',
        },
      ],
      isTransformed: true,
      rotation: 0,
      landRulesDefinitions: [] as ReturnType<typeof getCardLandRulesDefinitions>,
    }
    pathway.landRulesDefinitions = getCardLandRulesDefinitions(pathway)
    const seats = createSeats()
    seats[0].handCards.push(pathway)
    seats[0].handCount = 1

    expect(getLandRulesDefinition(pathway)).toMatchObject({ manaProductions: [['R']] })
    expect(playBasicLand(seats, createTurnState(), 1, pathway.id)).toMatchObject({
      ok: true,
      entersTapped: false,
    })
    expect(tapBasicLandForMana(seats, createTurnState(), 1, pathway.id)).toMatchObject({
      ok: true,
      manaColor: 'red',
    })
  })

  it('requires an explicit supported color when a land can produce more than one color', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'dual-land',
      'Test Dual Land',
      'Land',
      ['U', 'G'],
      '{T}: Add {U} or {G}.',
    )
    seats[0].battlefieldCards.push(land)
    const state = createTurnState()

    expect(tapBasicLandForMana(seats, state, 1, land.id)).toMatchObject({ ok: false })
    expect(tapBasicLandForMana(seats, state, 1, land.id, 'red')).toMatchObject({ ok: false })
    expect(tapBasicLandForMana(seats, state, 1, land.id, 'green')).toMatchObject({
      ok: true,
      manaColor: 'green',
    })
    expect(seats[0].manaCounters.green).toBe(1)
    expect(land.rotation).toBe(90)
  })

  it('recognizes land entry rules that refer to the land by name', () => {
    const tappedLand = createRulesLandCard(
      'named-tapped-land',
      'Hall of the Bandit Lord',
      'Legendary Land',
      ['C'],
      'Hall of the Bandit Lord enters tapped.\n{T}: Add {C}.',
    )
    const triggeredLand = createRulesLandCard(
      'named-trigger-land',
      'River Shrine',
      'Land',
      ['U'],
      'When River Shrine enters, you gain 1 life.\n{T}: Add {U}.',
    )

    expect(tappedLand.landRulesDefinition).toMatchObject({ entry: { kind: 'tapped' } })
    expect(triggeredLand.landRulesDefinition?.triggeredAbility?.instructions).toEqual([
      compiled({ type: 'gainLife', amount: 1, seatId: 'controller' }),
    ])
  })

  it('recognizes comma-separated mana choices with a final or', () => {
    const land = createRulesLandCard(
      'jungle-shrine',
      'Jungle Shrine',
      'Land — Mountain Forest Plains',
      ['R', 'G', 'W'],
      'Jungle Shrine enters tapped.\n{T}: Add {R}, {G}, or {W}.',
    )

    expect(land.landRulesDefinition).toMatchObject({
      entry: { kind: 'tapped' },
      manaProductions: [['R'], ['G'], ['W']],
    })
  })

  it('offers a life payment for an untapped shock land', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'test-shock-land',
      'Test Shock Land',
      'Land — Island Mountain',
      ['U', 'R'],
      "As this land enters, you may pay 2 life. If you don't, it enters tapped.\n{T}: Add {U} or {R}.",
    )
    seats[0].handCards.push(land)
    seats[0].handCount = 1
    const state = createTurnState()

    expect(land.landRulesDefinition).toMatchObject({ entry: { kind: 'payLifeOrTapped', amount: 2 } })
    expect(playBasicLand(seats, state, 1, land.id)).toMatchObject({ ok: false })
    expect(playBasicLand(seats, state, 1, land.id, { payLifeForUntapped: true })).toMatchObject({
      ok: true,
      entersTapped: false,
      lifePaid: 2,
    })
    expect(seats[0].lifeTotal).toBe(38)
    expect(seats[0].battlefieldCards[0].rotation).toBe(0)
  })

  it('queues the bounce land return choice and returns the selected land to its owner', () => {
    const seats = createSeats()
    const existingLand = {
      id: 'existing-land',
      name: 'Existing Land',
      type_line: 'Basic Land — Island',
      ownerSeatId: 1,
    }
    const land = createRulesLandCard(
      'test-bounce-land',
      'Test Bounce Land',
      'Land — Island',
      ['U', 'B'],
      "When this land enters, return a land you control to its owner's hand.\n{T}: Add {U} or {B}.",
    )
    seats[0].battlefieldCards.push(existingLand)
    seats[0].handCards.push(land)
    seats[0].handCount = 1
    const state = createTurnState()
    expect(playBasicLand(seats, state, 1, land.id).ok).toBe(true)
    const event = {
      type: 'permanent-entered',
      cardId: land.id,
      seatId: 1,
      ownerSeatId: 1,
      name: land.name,
      typeLine: land.type_line,
      keywords: [],
    }

    expect(queueTriggeredAbilities(
      seats,
      state,
      [event],
      flatBattlefieldTriggers(seats, [event], state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: {
        type: 'chooseObjects',
        options: expect.arrayContaining([
          expect.objectContaining({ id: existingLand.id }),
          expect.objectContaining({ id: land.id }),
        ]),
      },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { values: [existingLand.id] }).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toEqual([land.id])
    expect(seats[0].handCards.map((card) => card.id)).toContain(existingLand.id)
  })

  it('activates a costed fetch ability and puts the chosen basic land onto the battlefield tapped', () => {
    const seats = createSeats()
    const fetchLand = createRulesLandCard(
      'test-fetch-land',
      'Test Fetch Land',
      'Land',
      [],
      '{1}, {T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.',
    )
    const basicLand = {
      id: 'fetched-basic',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(fetchLand)
    seats[0].mainDeck = [basicLand]
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(fetchLand.landRulesDefinition).toMatchObject({
      activatedAbilities: [{
        kind: 'ruleSequence',
        manaCost: { generic: 1 },
        instructions: [expect.objectContaining({
          type: 'effectProgram',
          destination: 'battlefieldTapped',
          program: [expect.objectContaining({ op: 'searchLibrary' })],
        })],
      }],
    })
    expect(activateLandAbility(seats, state, 1, fetchLand.id)).toMatchObject({
      ok: true,
      event: expect.objectContaining({ type: 'permanent-sacrificed' }),
    })
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: fetchLand.id }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling).toMatchObject({
      destination: 'battlefieldTapped',
      candidateCardIds: [basicLand.id],
    })
    expect(resolveLandcycling(seats[0], basicLand.id)).toMatchObject({
      ok: true,
      found: true,
      cardName: 'Forest',
    })
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: basicLand.id,
      rotation: 90,
    }))
  })

  it('animates a manland until end of turn without tapping or sacrificing it', () => {
    const seats = createSeats()
    const land = createRulesLandCard(
      'treetop-village',
      'Treetop Village',
      'Land',
      ['G'],
      '{T}: Add {G}.\n{1}{G}: This land becomes a 3/3 green Ape creature with trample until end of turn. It\'s still a land.',
    )
    seats[0].battlefieldCards.push(land)
    seats[0].manaCounters.colorless = 1
    seats[0].manaCounters.green = 1
    const state = createTurnState()

    expect(land.landRulesDefinition?.activatedAbilities).toMatchObject([{
      kind: 'ruleSequence',
      manaCost: { generic: 1, green: 1 },
      tapCost: false,
      sacrificeSource: false,
      instructions: [expect.objectContaining({
        type: 'effectProgram',
        program: [expect.objectContaining({
          op: 'animate',
          power: 3,
          toughness: 3,
          colors: ['green'],
          subtypes: ['Ape'],
          addKeywords: ['Trample'],
          duration: 'untilEndOfTurn',
        })],
      })],
    }])
    expect(activateLandAbility(seats, state, 1, land.id)).toMatchObject({
      ok: true,
    })
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: land.id,
      rotation: 0,
    }))
    expect(seats[0].graveyardCards).not.toContainEqual(expect.objectContaining({ id: land.id }))
    const resolved = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok).toBe(true)
    expect(deriveCardCharacteristics(land, resolved.turnState.continuousEffects, seats)).toMatchObject({
      typeLine: 'Land Creature — Ape',
      power: 3,
      toughness: 3,
      colors: ['green'],
      keywords: ['Trample'],
    })
  })

  it('supports manlands with all creature types and conditional activation costs', () => {
    const seats = createSeats()
    const mutavault = createRulesLandCard(
      'mutavault',
      'Mutavault',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{1}: This land becomes a 2/2 creature with all creature types until end of turn. It\'s still a land.',
    )
    seats[0].battlefieldCards.push(mutavault)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, mutavault.id).ok).toBe(true)
    const resolved = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    const characteristics = deriveCardCharacteristics(
      mutavault,
      resolved.turnState.continuousEffects,
      seats,
    )
    expect(characteristics.allCreatureTypes).toBe(true)
    expect(hasCreatureSubtype(mutavault, 'Goblin', characteristics)).toBe(true)

    const mobilizedDistrict = createRulesLandCard(
      'mobilized-district',
      'Mobilized District',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{4}: This land becomes a 3/3 Citizen creature with vigilance until end of turn. It\'s still a land. This ability costs {1} less to activate for each legendary creature and planeswalker you control.',
    )
    seats[0].battlefieldCards.push(mobilizedDistrict, {
      id: 'legendary-creature',
      type_line: 'Legendary Creature — Human',
    }, {
      id: 'legendary-planeswalker',
      type_line: 'Legendary Planeswalker — Test',
    })
    seats[0].manaCounters.colorless = 2
    expect(activateLandAbility(seats, resolved.turnState, 1, mobilizedDistrict.id)).toMatchObject({
      ok: true,
    })
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('supports an X-paid manland with X/X power and toughness', () => {
    const seats = createSeats()
    const lair = createRulesLandCard(
      'lair-of-the-hydra',
      'Lair of the Hydra',
      'Land',
      ['G'],
      '{T}: Add {G}.\n{X}{G}: Until end of turn, this land becomes an X/X green Hydra creature. It\'s still a land. X can\'t be 0.',
    )
    seats[0].battlefieldCards.push(lair)
    seats[0].manaCounters.colorless = 2
    seats[0].manaCounters.green = 1
    const state = createTurnState()

    expect(lair.landRulesDefinition?.activatedAbilities).toMatchObject([{
      kind: 'ruleSequence',
      manaCost: { generic: 0, green: 1 },
      manaCostX: true,
      minimumX: 1,
      instructions: [expect.objectContaining({
        type: 'effectProgram',
        program: [expect.objectContaining({
          op: 'animate',
          power: { stackX: { max: 999 } },
          toughness: { stackX: { max: 999 } },
        })],
      })],
    }])
    expect(activateLandAbility(seats, state, 1, lair.id, 0, undefined, 0).ok).toBe(false)
    expect(activateLandAbility(seats, state, 1, lair.id, 0, undefined, 2).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(seats[0].manaCounters.green).toBe(0)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(lair, state.continuousEffects, seats)).toMatchObject({
      power: 2,
      toughness: 2,
    })
  })

  it('sets a dynamic manland P/T from the controller’s commander mana value', () => {
    const seats = createSeats()
    const preserve = createRulesLandCard(
      'cactus-preserve',
      'Cactus Preserve',
      'Land',
      ['G'],
      '{T}: Add {G}.\n{3}: Until end of turn, this land becomes an X/X green Plant creature with reach, where X is the greatest mana value among your commanders. It\'s still a land.',
    )
    preserve.rotation = 0
    seats[0].battlefieldCards.push(preserve)
    seats[0].commanderCard = { id: 'commander', mana_cost: '{4}{G}' } as never
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(preserve.landRulesDefinition?.activatedAbilities).toMatchObject([{
      kind: 'ruleSequence',
      instructions: [expect.objectContaining({
        type: 'effectProgram',
        program: [expect.objectContaining({
          op: 'animate',
          power: { greatestCommanderManaValue: 'you' },
          toughness: { greatestCommanderManaValue: 'you' },
        })],
      })],
    }])
    expect(activateLandAbility(seats, state, 1, preserve.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(preserve, state.continuousEffects, seats)).toMatchObject({
      power: 5,
      toughness: 5,
      keywords: ['Reach'],
    })
  })

  it('creates attacking tokens from a nested manland attack ability', () => {
    const seats = createSeats()
    const den = createRulesLandCard(
      'den-of-the-bugbear',
      'Den of the Bugbear',
      'Land',
      ['R'],
      'If you control two or more other lands, this land enters tapped.\n{T}: Add {R}.\n{3}{R}: Until end of turn, this land becomes a 3/2 red Goblin creature with "Whenever this creature attacks, create a 1/1 red Goblin creature token that\'s tapped and attacking." It\'s still a land.',
    )
    seats[0].battlefieldCards.push(den)
    seats[0].manaCounters.colorless = 3
    seats[0].manaCounters.red = 1
    const state = createTurnState()
    expect(activateLandAbility(seats, state, 1, den.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const attackEvent = {
      type: 'creature-attacks',
      cardId: den.id,
      seatId: 1,
      targetSeatId: 2,
    }

    expect(den.landRulesDefinition?.triggeredAbilities).toMatchObject([{
      eventType: 'creature-attacks',
      instructions: [expect.objectContaining({ type: 'effectProgram',
        program: [expect.objectContaining({ mark: 'attackingTokenCreated' })] })],
    }])
    expect(queueTriggeredAbilities(
      seats,
      state,
      [attackEvent],
      flatBattlefieldTriggers(seats, [attackEvent], state),
    )).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Goblin',
      type_line: 'Creature — Goblin',
      rotation: 90,
    }))
    expect(state.attackers).toContainEqual(expect.objectContaining({
      defenderSeatId: 2,
    }))
  })

})
