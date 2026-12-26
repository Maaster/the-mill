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

describe('land search and landcycling cohort', () => {
  it('parses all eight catalog Oracle profiles and their special keyword metadata', () => {
    const axgard = createRulesLandCard(
      'axgard-parser',
      'Axgard Armory',
      'Land',
      ['W'],
      'This land enters tapped.\n{T}: Add {W}.\n{1}{R}{R}{W}, {T}, Sacrifice this land: Search your library for an Aura card and/or an Equipment card, reveal them, put them into your hand, then shuffle.',
    )
    const boseiju = createRulesLandCard(
      'boseiju-parser',
      'Boseiju, Who Endures',
      'Legendary Land',
      ['G'],
      '{T}: Add {G}.\nChannel — {1}{G}, Discard this card: Destroy target artifact, enchantment, or nonbasic land an opponent controls. That player may search their library for a land card with a basic land type, put it onto the battlefield, then shuffle. This ability costs {1} less to activate for each legendary creature you control.',
      ['Channel'],
    )
    const ghostQuarter = createRulesLandCard(
      'ghost-quarter-parser',
      'Ghost Quarter',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{T}, Sacrifice this land: Destroy target land. Its controller may search their library for a basic land card, put it onto the battlefield, then shuffle.',
    )
    const maelstrom = createRulesLandCard(
      'maelstrom-parser',
      'Maelstrom of the Spirit Dragon',
      'Land',
      ['C'],
      '{T}: Add {C}.\n{4}, {T}, Sacrifice this land: Search your library for a Dragon card, reveal it, put it into your hand, then shuffle.',
    )
    const sanctum = createRulesLandCard(
      'sanctum-parser',
      'Sanctum of Ugin',
      'Land',
      ['C'],
      '{T}: Add {C}.\nWhenever you cast a colorless spell with mana value 7 or greater, you may sacrifice this land. If you do, search your library for a colorless creature card, reveal it, put it into your hand, then shuffle.',
    )
    const worldTree = createRulesLandCard(
      'world-tree-parser',
      'The World Tree',
      'Land',
      ['B', 'G', 'R', 'U', 'W'],
      'This land enters tapped.\n{T}: Add {G}.\nAs long as you control six or more lands, lands you control have "{T}: Add one mana of any color."\n{W}{W}{U}{U}{B}{B}{R}{R}{G}{G}, {T}, Sacrifice this land: Search your library for any number of God cards, put them onto the battlefield, then shuffle.',
    )
    const tolariaWest = createRulesLandCard(
      'tolaria-parser',
      'Tolaria West',
      'Land',
      ['U'],
      'This land enters tapped.\n{T}: Add {U}.\nTransmute {1}{U}{U} ({1}{U}{U}, Discard this card: Search your library for a card with mana value 0, reveal it, put it into your hand, then shuffle. Transmute only as a sorcery.)',
      ['Transmute'],
    )
    tolariaWest.cmc = 0
    tolariaWest.keywordCosts = {
      Transmute: { generic: 1, blue: 2, white: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }
    const volatileFault = createRulesLandCard(
      'volatile-parser',
      'Volatile Fault',
      'Land — Cave',
      ['C'],
      '{T}: Add {C}.\n{1}, {T}, Sacrifice this land: Destroy target nonbasic land an opponent controls. That player may search their library for a basic land card, put it onto the battlefield, then shuffle. You create a Treasure token.',
      ['Treasure'],
    )
    volatileFault.tokens = [{
      name: 'Treasure',
      type_line: 'Token Artifact — Treasure',
      scryfall_uri: 'manual:Treasure',
    }]

    expect([
      getCardLandRulesDefinition(axgard),
      getCardLandRulesDefinition(boseiju),
      getCardLandRulesDefinition(ghostQuarter),
      getCardLandRulesDefinition(maelstrom),
      getCardLandRulesDefinition(sanctum),
      getCardLandRulesDefinition(worldTree),
      getCardLandRulesDefinition(tolariaWest),
      getCardLandRulesDefinition(volatileFault),
    ].every(Boolean)).toBe(true)
    expect(getCardLandRulesDefinition(axgard)?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      instructions: [expect.objectContaining({
        searchKind: 'subtypes',
        searchValue: 'Aura|Equipment',
        searchCount: 2,
        uniqueSearchTypes: true,
        destination: 'hand',
      })],
    })
    expect(getCardKeywordAbilitySummary(boseiju)?.channel).toMatchObject({
      sourceZone: 'hand',
      manaCost: { green: 1, generic: 1 },
      genericCostReductionPerLegendary: 1,
    })
    expect(getCardLandRulesDefinition(sanctum)?.triggeredAbilities?.[0]).toMatchObject({
      eventType: 'spell-cast',
      filterSpellColorless: true,
      filterSpellManaValueAtLeast: 7,
    })
    expect(getCardLandRulesDefinition(worldTree)).toMatchObject({
      entry: { kind: 'tapped' },
      grantsAnyColorManaToControlledLandsAtSix: true,
      activatedAbilities: [{
        kind: 'ruleSequence',
        instructions: [expect.objectContaining({ searchCount: 100, optionalSearch: true, searchValue: 'God' })],
      }],
    })
    expect(getCardKeywordAbilitySummary(tolariaWest)?.transmute).toMatchObject({
      sourceZone: 'hand',
      manaCost: { generic: 1, blue: 2 },
      sorcerySpeed: true,
    })
    expect(getCardLandRulesDefinition(volatileFault)?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      targetFilter: 'nonbasic-land',
      instructions: [expect.objectContaining({ createTokenName: 'Treasure' })],
    })
  })

  it('searches Axgard Armory for one Aura and one Equipment, without duplicates', () => {
    const seats = createSeats()
    const axgard = createRulesLandCard(
      'axgard-live',
      'Axgard Armory',
      'Land',
      ['W'],
      'This land enters tapped.\n{T}: Add {W}.\n{1}{R}{R}{W}, {T}, Sacrifice this land: Search your library for an Aura card and/or an Equipment card, reveal them, put them into your hand, then shuffle.',
    )
    const equipment = { id: 'searched-equipment', name: 'Equipment', type_line: 'Artifact — Equipment' }
    const aura = { id: 'searched-aura', name: 'Aura', type_line: 'Enchantment — Aura' }
    const extraAura = { id: 'extra-aura', name: 'Extra Aura', type_line: 'Enchantment — Aura' }
    seats[0].battlefieldCards.push(axgard)
    seats[0].mainDeck = [equipment, aura, extraAura]
    seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 2, green: 0, colorless: 1 }
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, axgard.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveLandcycling(seats[0], equipment.id).moreChoices).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toEqual([aura.id, extraAura.id])
    expect(resolveLandcycling(seats[0], aura.id)).toMatchObject({ ok: true, found: true })
    expect(seats[0].handCards.map((card) => card.id)).toEqual([equipment.id, aura.id])
    expect(seats[0].mainDeck.map((card) => card.id)).toEqual([extraAura.id])
  })

  it('activates Boseiju Channel with its legendary-creature reduction and searches for a land type', () => {
    const seats = createSeats()
    const boseiju = createRulesLandCard(
      'boseiju-live',
      'Boseiju, Who Endures',
      'Legendary Land',
      ['G'],
      '{T}: Add {G}.\nChannel — {1}{G}, Discard this card: Destroy target artifact, enchantment, or nonbasic land an opponent controls. That player may search their library for a land card with a basic land type, put it onto the battlefield, then shuffle. This ability costs {1} less to activate for each legendary creature you control.',
      ['Channel'],
    )
    const basicLand = { id: 'illegal-basic-land', name: 'Forest', type_line: 'Basic Land — Forest' }
    const target: any = { id: 'channel-target', name: 'Target Artifact', type_line: 'Artifact' }
    const foundLand = { id: 'channel-found-land', name: 'Tropical Island', type_line: 'Land — Forest Island' }
    seats[0].handCards.push(boseiju)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 1
    seats[1].battlefieldCards.push(basicLand, target)
    seats[1].mainDeck = [foundLand]
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, boseiju.id, 'channel', basicLand.id).ok).toBe(false)
    expect(activateKeywordAbility(seats, state, 1, boseiju.id, 'channel', target.id).ok).toBe(false)
    seats[0].battlefieldCards.push({
      id: 'legendary-channel-reducer',
      type_line: 'Legendary Creature — Human',
      keywords: [],
    })
    const activation = activateKeywordAbility(seats, state, 1, boseiju.id, 'channel', target.id)

    expect(activation).toMatchObject({
      ok: true,
      stackObject: {
        instructions: [expect.objectContaining({
          type: 'effectProgram',
          program: [expect.objectContaining({ body: expect.arrayContaining([expect.objectContaining({
            mark: 'landSearchOffered', data: expect.objectContaining({ searchKind: 'land-subtypes' }) })]) })],
        })],
      },
      additionalCostMove: { source: 'hand', destination: 'graveyard' },
    })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].pendingLandcycling?.candidateCardIds).toEqual([foundLand.id])
    expect(resolveLandcycling(seats[1], foundLand.id, Math.random, false, state, seats))
      .toMatchObject({ ok: true, found: true, destination: 'battlefield' })
    expect(seats[1].battlefieldCards.map((card) => card.id)).toContain(foundLand.id)
  })

  it.each([
    {
      name: 'Ghost Quarter',
      typeLine: 'Land',
      mana: 0,
      oracle: '{T}: Add {C}.\n{T}, Sacrifice this land: Destroy target land. Its controller may search their library for a basic land card, put it onto the battlefield, then shuffle.',
      filter: 'land',
      treasure: false,
    },
    {
      name: 'Volatile Fault',
      typeLine: 'Land — Cave',
      mana: 1,
      oracle: '{T}: Add {C}.\n{1}, {T}, Sacrifice this land: Destroy target nonbasic land an opponent controls. That player may search their library for a basic land card, put it onto the battlefield, then shuffle. You create a Treasure token.',
      filter: 'nonbasic-land',
      treasure: true,
    },
  ])('$name destroys and searches, and creates its Treasure when applicable', ({
    name, typeLine, mana, oracle, filter, treasure,
  }) => {
    const seats = createSeats()
    const land = createRulesLandCard(`${name}-live`, name, typeLine, ['C'], oracle, treasure ? ['Treasure'] : [])
    if (treasure) {
      land.tokens = [{
        name: 'Treasure',
        type_line: 'Token Artifact — Treasure',
        scryfall_uri: 'manual:Treasure',
      }]
      land.landRulesDefinition = getCardLandRulesDefinition(land)
      expect(land.landRulesDefinition?.activatedAbilities?.[0]?.instructions?.[0]?.createTokenName).toBe('Treasure')
    }
    const target: any = { id: `${name}-target`, name: 'Nonbasic Land', type_line: 'Land — Island' }
    const basic = { id: `${name}-basic`, name: 'Forest', type_line: 'Basic Land — Forest' }
    seats[0].battlefieldCards.push(land)
    seats[0].manaCounters.colorless = mana
    seats[1].battlefieldCards.push(target)
    seats[1].mainDeck = [basic]
    const state = createTurnState()

    expect(activateLandAbility(seats, state, 1, land.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].pendingLandcycling?.candidateCardIds).toContain(basic.id)
    if (treasure) expect(seats[0].battlefieldCards.some((card) => card.name === 'Treasure')).toBe(true)
    expect(resolveLandcycling(seats[1], basic.id, Math.random, false, state, seats).found).toBe(true)
    const suspendedSearch = state.stack?.find((item) => item.pendingLibrarySearchSeatId === seats[1].id)
    if (suspendedSearch) delete suspendedSearch.pendingLibrarySearchSeatId
    if (state.stack?.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    if (state.stack?.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].battlefieldCards.map((card) => card.id)).toContain(basic.id)
    expect(seats[1].battlefieldCards.map((card) => card.id)).not.toContain(target.id)
    expect(getCardLandRulesDefinition(land)?.activatedAbilities?.[0]?.targetFilter).toBe(filter)
  })

  it('sacrifices Sanctum of Ugin only when its colorless-spell search is accepted', () => {
    const seats = createSeats()
    const sanctum = createRulesLandCard(
      'sanctum-live',
      'Sanctum of Ugin',
      'Land',
      ['C'],
      '{T}: Add {C}.\nWhenever you cast a colorless spell with mana value 7 or greater, you may sacrifice this land. If you do, search your library for a colorless creature card, reveal it, put it into your hand, then shuffle.',
    )
    const creature: any = {
      id: 'sanctum-creature',
      name: 'Colorless Creature',
      type_line: 'Creature — Eldrazi',
      cmc: 4,
      colors: [],
    }
    const spell = {
      id: 'sanctum-trigger-spell',
      name: 'Colorless Seven',
      type_line: 'Artifact',
      mana_cost: '{7}',
      cmc: 7,
      colors: [],
      keywords: [],
      oracle_text: '',
      card_faces: [],
    }
    seats[0].battlefieldCards.push(sanctum)
    seats[0].handCards.push(spell)
    seats[0].handCount = 1
    seats[0].mainDeck = [creature]
    seats[0].manaCounters.colorless = 7
    const state = createTurnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'spell-cast',
      cardId: 'small-colorless-spell',
      seatId: 1,
      manaValue: 6,
      spellIsColorless: true,
    }], getBattlefieldTriggeredAbilities)).toBe(0)
    const cast = castSpell(
      seats,
      state,
      1,
      spell.id,
      { speed: 'sorcery', permanentType: 'artifact', manaCost: { generic: 7 }, instructions: [] },
      {},
      getBattlefieldTriggeredAbilities,
    )

    expect(cast).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling).toMatchObject({
      optionalSearch: true,
      sacrificeSourceOnSearch: true,
      searchKind: 'colorless-creature',
    })
    const search = resolveLandcycling(seats[0], creature.id, Math.random, false, state, seats)
    expect(search).toMatchObject({ ok: true, found: true })
    expect(search.events?.[0]).toMatchObject({ landSearchTriggerSacrifice: true })
    expect(seats[0].battlefieldCards.map((card) => card.id)).not.toContain(sanctum.id)
    expect(seats[0].handCards.map((card) => card.id)).toContain(creature.id)
  })

  it('grants five-color mana at six lands and searches for any number of Gods', () => {
    const seats = createSeats()
    const worldTree = createRulesLandCard(
      'world-tree-live',
      'The World Tree',
      'Land',
      ['B', 'G', 'R', 'U', 'W'],
      'This land enters tapped.\n{T}: Add {G}.\nAs long as you control six or more lands, lands you control have "{T}: Add one mana of any color."\n{W}{W}{U}{U}{B}{B}{R}{R}{G}{G}, {T}, Sacrifice this land: Search your library for any number of God cards, put them onto the battlefield, then shuffle.',
    )
    const otherLands = Array.from({ length: 5 }, (_, index) => ({
      id: `world-tree-other-land-${index}`,
      name: `Land ${index}`,
      type_line: 'Land',
      produced_mana: ['C'],
      keywords: [],
      oracle_text: '{T}: Add {C}.',
      card_faces: [],
    }))
    const godOne = { id: 'world-tree-god-one', name: 'God One', type_line: 'Legendary Creature — God' }
    const godTwo = { id: 'world-tree-god-two', name: 'God Two', type_line: 'Legendary Creature — God' }
    const gods = [godOne, godTwo]
    seats[0].battlefieldCards.push(worldTree, ...otherLands)
    seats[0].mainDeck = gods
    seats[0].manaCounters = { white: 2, blue: 2, black: 2, red: 2, green: 2, colorless: 0 }
    const state = createTurnState()

    expect(getLandManaOptions(otherLands[0], seats)).toEqual(
      expect.arrayContaining(['colorless', 'white', 'blue', 'black', 'red', 'green']),
    )
    expect(activateLandAbility(seats, state, 1, worldTree.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling).toMatchObject({
      searchRemaining: 100,
      optionalSearch: true,
      searchKind: 'subtype',
      searchValue: 'God',
    })
    expect(resolveLandcycling(seats[0], godOne.id).moreChoices).toBe(true)
    expect(resolveLandcycling(seats[0], godTwo.id).found).toBe(true)
    expect(seats[0].battlefieldCards.map((card) => card.id)).toEqual(
      expect.arrayContaining(gods.map((god) => god.id)),
    )
  })

  it('uses Tolaria West Transmute from hand to find a zero-mana-value card', () => {
    const seats = createSeats()
    const tolariaWest = createRulesLandCard(
      'tolaria-live',
      'Tolaria West',
      'Land',
      ['U'],
      'This land enters tapped.\n{T}: Add {U}.\nTransmute {1}{U}{U} ({1}{U}{U}, Discard this card: Search your library for a card with mana value 0, reveal it, put it into your hand, then shuffle. Transmute only as a sorcery.)',
      ['Transmute'],
    )
    tolariaWest.cmc = 0
    tolariaWest.keywordCosts = {
      Transmute: { generic: 1, blue: 2, white: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }
    const freeCard = { id: 'tolaria-zero-card', name: 'Free Spell', type_line: 'Instant', cmc: 0 }
    seats[0].handCards.push(tolariaWest)
    seats[0].handCount = 1
    seats[0].mainDeck = [freeCard]
    seats[0].manaCounters.blue = 2
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(getCardLandRulesDefinition(tolariaWest)).not.toBeNull()
    expect(activateKeywordAbility(seats, state, 1, tolariaWest.id, 'transmute').ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.searchValue).toBe('0')
    expect(resolveLandcycling(seats[0], freeCard.id).found).toBe(true)
    expect(seats[0].handCards.map((card) => card.id)).toContain(freeCard.id)
    expect(seats[0].graveyardCards.map((card) => card.id)).toContain(tolariaWest.id)
  })
})

describe('additional keyword mechanics', () => {
  it('prevents a creature with the temporary cant-block effect from blocking', () => {
    const seats = createSeats()
    const attacker = {
      id: 'attacker',
      type_line: 'Creature — Bear',
      keywords: [],
      power: '2',
      toughness: '2',
    }
    const blocker = {
      id: 'blocked-creature',
      type_line: 'Creature — Bear',
      keywords: [],
      power: '2',
      toughness: '2',
    }
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(blocker)
    const state = createTurnState()
    state.step = 'declareBlockers'
    state.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
    state.continuousEffects.push({
      targetCardId: blocker.id,
      layer: 'ability',
      duration: 'untilEndOfTurn',
      operation: { type: 'addKeyword', keyword: "Can't block" },
    })

    expect(declareBlocker(seats, state, 2, blocker.id, attacker.id).ok).toBe(false)
  })

  it('makes a Living metal Vehicle a creature only during its controller’s turn', () => {
    const seats = createSeats()
    const vehicle = {
      id: 'living-metal-vehicle',
      type_line: 'Artifact — Vehicle',
      keywords: ['Living metal'],
      power: '5',
      toughness: '5',
    }
    seats[0].battlefieldCards.push(vehicle)

    expect(deriveCardCharacteristics(vehicle, [], seats, { activeSeatId: 1 }).typeLine)
      .toBe('Artifact Creature — Vehicle')
    expect(deriveCardCharacteristics(vehicle, [], seats, { activeSeatId: 2 }).typeLine)
      .toBe('Artifact — Vehicle')
  })

  it('casts Prototype for its alternate cost and uses its prototype stats', () => {
    const seats = createSeats()
    const fleshgorger = {
      id: 'fleshgorger',
      name: 'Phyrexian Fleshgorger',
      type_line: 'Artifact Creature — Phyrexian Wurm',
      scryfall_uri: 'manual:Phyrexian Fleshgorger',
      keywords: ['Prototype', 'Menace'],
      keywordCosts: {
        Prototype: { generic: 1, black: 2 },
      },
      power: '7',
      toughness: '5',
      colors: [],
    }
    seats[0].handCards.push(fleshgorger)
    seats[0].handCount = 1
    seats[0].manaCounters.black = 2
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      fleshgorger.id,
      getCardSpellDefinition(fleshgorger),
      {},
      [],
      { prototype: true },
    )
    const resolved = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    const permanent = seats[0].battlefieldCards.find((card) => card.id === fleshgorger.id)

    expect(cast.ok).toBe(true)
    expect(resolved.ok).toBe(true)
    expect(permanent).toMatchObject({ power: '3', toughness: '3', colors: ['B'], cmc: 3 })
  })

  it('pays Ravenous X, enters with X counters, and draws at X five or greater', () => {
    const seats = createSeats()
    const ravenous = {
      id: 'ravenous-creature',
      name: 'Ravenous Creature',
      type_line: 'Creature — Hydra',
      mana_cost: '{X}{G}',
      keywords: ['Ravenous'],
      power: '0',
      toughness: '0',
    }
    seats[0].handCards.push(ravenous)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      ravenous.id,
      getCardSpellDefinition(ravenous),
      {},
      [],
      { xValue: 5 },
    )
    const entered = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    const drew = resolveTopOfStack(seats, entered.turnState, getBattlefieldTriggeredAbilities)
    const permanent = seats[0].battlefieldCards.find((card) => card.id === ravenous.id)

    expect(cast.ok).toBe(true)
    expect(entered.queuedTriggerCount).toBe(1)
    expect(drew.ok).toBe(true)
    expect(permanent).toMatchObject({ plusOneCounters: 5, showPlusOneCounters: true })
    expect(seats[0].handCount).toBe(1)
  })

  it('treats Changeling creatures as every creature type for subtype interactions', () => {
    const changeling = {
      id: 'changeling',
      type_line: 'Creature — Shapeshifter',
      keywords: ['Changeling'],
    }
    const human = {
      id: 'human',
      type_line: 'Creature — Human Soldier',
      keywords: [],
    }

    expect(hasCreatureSubtype(changeling, 'Sliver')).toBe(true)
    expect(sharesCreatureType(changeling, human)).toBe(true)
    expect(matchesCyclingSearch(changeling, 'subtype', 'Sliver')).toBe(true)
  })

  it('reduces a spell with Undaunted by the number of opponents', () => {
    const seats = createSeats()
    const undaunted = {
      id: 'undaunted-creature',
      name: 'Undaunted Creature',
      type_line: 'Creature — Test',
      keywords: ['Undaunted'],
    }
    seats[0].handCards.push(undaunted)
    seats[0].handCount = 1
    seats[0].manaCounters.colorless = 3

    const result = castSpell(seats, createTurnState(), 1, undaunted.id, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 4 },
      instructions: [],
    })

    expect(result.ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('pays Offspring as an additional cost and creates a 1/1 token copy on entry', () => {
    const seats = createSeats()
    const hare = {
      id: 'hare-apparent',
      name: 'Hare Apparent',
      type_line: 'Creature — Rabbit',
      scryfall_uri: 'https://scryfall.com/card/blb/13/hare-apparent',
      keywords: ['Offspring'],
      keywordCosts: {
        Offspring: { generic: 1, white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      },
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(hare)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 2
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      hare.id,
      getCardSpellDefinition(hare),
      {},
      [],
      { offspring: true },
    )
    const entered = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    const copied = resolveTopOfStack(seats, entered.turnState, getBattlefieldTriggeredAbilities)

    expect(cast.ok).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ white: 0, colorless: 1 })
    expect(copied.ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card) => card.name === 'Hare Apparent')).toHaveLength(2)
    expect(seats[0].battlefieldCards.find((card) => card.isToken === true)).toMatchObject({
      power: '1',
      toughness: '1',
      isToken: true,
    })
  })

  it('reduces Thoughtcast generic cost by controlled artifacts for Affinity', () => {
    const seats = createSeats()
    const thoughtcast = {
      id: 'thoughtcast',
      name: 'Thoughtcast',
      type_line: 'Sorcery',
      scryfall_uri: 'manual:Thoughtcast',
      keywords: ['Affinity'],
    }
    seats[0].handCards.push(thoughtcast)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].battlefieldCards.push(
      ...Array.from({ length: 4 }, (_, index) => ({
        id: `artifact-${index}`,
        name: `Artifact ${index}`,
        type_line: 'Artifact',
        rotation: 90,
      })),
    )

    const result = castSpell(
      seats,
      createTurnState(),
      1,
      thoughtcast.id,
      getCardSpellDefinition(thoughtcast),
    )

    expect(result.ok).toBe(true)
    expect(seats[0].manaCounters.blue).toBe(0)
    expect(seats[0].handCards).toHaveLength(0)
    expect(seats[0].battlefieldCards.every((card) => card.rotation === 90)).toBe(true)
  })

  it('lets Gurmag Angler exile selected graveyard cards to pay Delve', () => {
    const seats = createSeats()
    const angler = {
      id: 'angler',
      name: 'Gurmag Angler',
      type_line: 'Creature — Zombie Fish',
      scryfall_uri: 'manual:Gurmag Angler',
      keywords: ['Delve'],
    }
    seats[0].handCards.push(angler)
    seats[0].handCount = 1
    seats[0].manaCounters.black = 1
    seats[0].graveyardCards.push(...Array.from({ length: 6 }, (_, index) => ({
      id: `graveyard-${index}`,
      name: `Graveyard card ${index}`,
    })))
    seats[0].graveyardCount = seats[0].graveyardCards.length
    const delveCardIds = seats[0].graveyardCards.map((card) => card.id)

    const result = castSpell(
      seats,
      createTurnState(),
      1,
      angler.id,
      getCardSpellDefinition(angler),
      {},
      [],
      { delveCardIds },
    )

    expect(result.ok).toBe(true)
    expect(seats[0].manaCounters.black).toBe(0)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(seats[0].exileCards.map((card) => card.id)).toEqual(delveCardIds)
    expect(seats[0].exileCount).toBe(6)
  })

  it('lets Reverse Engineer tap artifacts for generic mana through Improvise', () => {
    const seats = createSeats()
    const reverseEngineer = {
      id: 'reverse-engineer',
      name: 'Reverse Engineer',
      type_line: 'Sorcery',
      scryfall_uri: 'manual:Reverse Engineer',
      keywords: ['Improvise'],
    }
    const artifacts = Array.from({ length: 3 }, (_, index) => ({
      id: `artifact-${index}`,
      name: `Artifact ${index}`,
      type_line: 'Artifact',
      rotation: 0,
    }))
    seats[0].handCards.push(reverseEngineer)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 2
    seats[0].battlefieldCards.push(...artifacts)

    const result = castSpell(
      seats,
      createTurnState(),
      1,
      reverseEngineer.id,
      getCardSpellDefinition(reverseEngineer),
      {},
      [],
      { improviseCardIds: artifacts.map((artifact) => artifact.id) },
    )

    expect(result.ok).toBe(true)
    expect(seats[0].manaCounters.blue).toBe(0)
    expect(artifacts.every((artifact) => artifact.rotation === 90)).toBe(true)
  })

  it('creates an associated Spirit token when a creature with Afterlife dies', () => {
    const seats = createSeats()
    const spirit = {
      id: 'spirit-token',
      name: 'Spirit',
      type_line: 'Token Creature — Spirit',
      scryfall_uri: 'https://scryfall.com/card/t/token/spirit',
      imageUrl: 'https://cards.scryfall.io/token/spirit.jpg',
      power: '1',
      toughness: '1',
      keywords: ['Flying'],
      colors: ['W'],
    }
    seats[0].battlefieldCards.push({
      id: 'afterlife-creature',
      name: 'Orzhov Enforcer',
      type_line: 'Creature — Human Rogue',
      scryfall_uri: 'manual:Orzhov Enforcer',
      keywords: ['Afterlife'],
      keywordValues: { Afterlife: 1 },
      tokens: [spirit],
      power: '1',
      toughness: '2',
      damageMarked: 2,
    })
    const state = createTurnState()

    const stateBasedActions = performStateBasedActions(seats, state)
    const triggerCount = queueTriggeredAbilities(
      seats,
      state,
      stateBasedActions.events,
      getBattlefieldTriggeredAbilities,
    )
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)

    expect(triggerCount).toBe(1)
    expect(resolution.ok).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Orzhov Enforcer'])
    expect(seats[0].battlefieldCards).toHaveLength(1)
    expect(seats[0].battlefieldCards[0]).toMatchObject({
      name: 'Spirit',
      isToken: true,
      keywords: ['Flying'],
    })
  })

  it('makes Devoid cards colorless in their derived characteristics', () => {
    const sentinel = {
      id: 'kozi-sentinel',
      name: "Kozilek's Sentinel",
      type_line: 'Creature — Eldrazi Drone',
      scryfall_uri: "manual:Kozilek's Sentinel",
      colors: ['R'],
      keywords: ['Devoid'],
    }

    expect(deriveCardCharacteristics(sentinel).colors).toEqual([])
    expect(getCardSpellSummary(sentinel)?.devoid).toBe(true)
  })
})

describe('additional casting keywords', () => {
  it('exposes the new optional and graveyard casting choices in spell summaries', () => {
    expect(getCardSpellSummary({ name: 'Mulldrifter' })?.evokeCost)
      .toEqual({ blue: 1, generic: 2 })
    expect(getCardSpellSummary({ name: 'Wretched Gryff' })?.emergeCost)
      .toEqual({ blue: 1, generic: 5 })
    expect(getCardSpellSummary({ name: 'Underworld Rage-Hound' }))
      .toMatchObject({ escapeCost: { red: 1, generic: 3 }, escapeExileCount: 5 })
    expect(getCardSpellSummary({ name: "Chemister's Insight" })?.jumpStart).toBe(true)
    expect(getCardSpellSummary({ name: "Cenn's Enlistment" })?.retrace).toBe(true)
  })

  it('rejects Emerge when the sacrificed creature is also selected for Convoke', () => {
    const seats = createSeats()
    const gryff = {
      id: 'wretched-gryff',
      name: 'Wretched Gryff',
      type_line: 'Creature — Eldrazi Hippogriff',
      scryfall_uri: 'manual:Wretched Gryff',
      keywords: ['Emerge', 'Convoke'],
      cmc: 7,
    }
    const creature: any = {
      id: 'shared-cost-creature',
      name: 'Shared cost creature',
      type_line: 'Creature',
      cmc: 2,
    }
    seats[0].handCards.push(gryff)
    seats[0].handCount = 1
    seats[0].battlefieldCards.push(creature)

    const result = castSpell(
      seats,
      createTurnState(),
      1,
      gryff.id,
      getCardSpellDefinition(gryff),
      {},
      getBattlefieldTriggeredAbilities,
      { emergeSacrificeCardId: creature.id, convokeCardIds: [creature.id] },
    )

    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('cannot also pay another cost') })
    expect(seats[0].handCards).toEqual([gryff])
    expect(seats[0].battlefieldCards).toEqual([creature])
  })

  it('resolves Mulldrifter with Evoke, queues its draw and sacrifice triggers, and sacrifices it', () => {
    const seats = createSeats()
    const mulldrifter = {
      id: 'mulldrifter',
      name: 'Mulldrifter',
      type_line: 'Creature — Elemental',
      scryfall_uri: 'manual:Mulldrifter',
      keywords: ['Evoke', 'Flying'],
      cmc: 5,
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(mulldrifter)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.red = 2
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      mulldrifter.id,
      getCardSpellDefinition(mulldrifter),
      {},
      getBattlefieldTriggeredAbilities,
      { evoke: true },
    )

    expect(cast.ok).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ blue: 0, red: 0 })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards[0]).not.toHaveProperty('evokePaid')
    expect(state.stack).toHaveLength(2)
    expect(state.stack.at(-1)?.label).toBe("Mulldrifter's evoke")
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Mulldrifter'])
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(2)
  })

  it('pays Wretched Gryff Emerge by sacrificing a creature and reducing generic mana by its mana value', () => {
    const seats = createSeats()
    const gryff = {
      id: 'wretched-gryff',
      name: 'Wretched Gryff',
      type_line: 'Creature — Eldrazi Hippogriff',
      scryfall_uri: 'manual:Wretched Gryff',
      keywords: ['Emerge', 'Devoid', 'Flying'],
      cmc: 7,
      power: '3',
      toughness: '4',
    }
    const sacrifice = {
      id: 'sacrifice-creature',
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      scryfall_uri: 'manual:Grizzly Bears',
      keywords: ['Undying'],
      cmc: 2,
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(gryff)
    seats[0].handCount = 1
    seats[0].battlefieldCards.push(sacrifice)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.red = 3
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      gryff.id,
      getCardSpellDefinition(gryff),
      {},
      getBattlefieldTriggeredAbilities,
      { emergeSacrificeCardId: sacrifice.id },
    )

    expect(cast.ok).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ blue: 0, red: 0 })
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Grizzly Bears'])
    expect(state.stack).toHaveLength(2)
    expect(state.stack.at(-1)?.label).toBe("Grizzly Bears's undying")
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards[0]).toMatchObject({
      name: 'Grizzly Bears',
      plusOneCounters: 1,
    })
    expect(state.stack.at(-1)?.kind).toBe('spell')
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.stack.at(-1)?.label).toBe('Wretched Gryff enters')
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
  })

  it('casts Underworld Rage-Hound with Escape and exiles exactly five other graveyard cards', () => {
    const seats = createSeats()
    const rageHound = {
      id: 'rage-hound',
      name: 'Underworld Rage-Hound',
      type_line: 'Creature — Hound',
      scryfall_uri: 'manual:Underworld Rage-Hound',
      keywords: ['Escape', 'Haste'],
      cmc: 2,
      power: '3',
      toughness: '1',
    }
    const exileCards = Array.from({ length: 5 }, (_, index) => ({
      id: `escape-card-${index}`,
      name: `Escape card ${index}`,
    }))
    seats[0].graveyardCards.push(rageHound, ...exileCards)
    seats[0].graveyardCount = seats[0].graveyardCards.length
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.green = 3
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      rageHound.id,
      getCardSpellDefinition(rageHound),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'escape', escapeCardIds: exileCards.map((card) => card.id) },
    )

    expect(cast.ok).toBe(true)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(seats[0].exileCards.map((card) => card.id)).toEqual(exileCards.map((card) => card.id))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card) => card.name)).toEqual(['Underworld Rage-Hound'])
  })

  it('casts Chemister’s Insight with Jump-start, discarding a card and exiling the spell', () => {
    const seats = createSeats()
    const insight = {
      id: 'chemisters-insight',
      name: "Chemister's Insight",
      type_line: 'Instant',
      scryfall_uri: "manual:Chemister's Insight",
      keywords: ['Jump-start'],
      cmc: 4,
    }
    const discard = { id: 'discard-card', name: 'Discard card', type_line: 'Sorcery' }
    seats[0].graveyardCards.push(insight)
    seats[0].graveyardCount = 1
    seats[0].handCards.push(discard)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.red = 3
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      insight.id,
      getCardSpellDefinition(insight),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'jumpStart', discardCardId: discard.id },
    )

    expect(cast.ok).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Discard card'])
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].exileCards.map((card) => card.name)).toEqual(["Chemister's Insight"])
    expect(seats[0].handCards).toHaveLength(2)
  })

  it('puts a Jump-start discard with Madness into the pending exile choice, not the graveyard', () => {
    const seats = createSeats()
    const insight = {
      id: 'chemisters-insight',
      name: "Chemister's Insight",
      type_line: 'Instant',
      scryfall_uri: "manual:Chemister's Insight",
      keywords: ['Jump-start'],
      cmc: 4,
    }
    const madnessCard = {
      id: 'madness-discard',
      name: 'Madness card',
      keywords: ['Madness'],
    }
    seats[0].graveyardCards.push(insight)
    seats[0].graveyardCount = 1
    seats[0].handCards.push(madnessCard)
    seats[0].handCount = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.red = 3

    const state = createTurnState()
    const cast = castSpell(
      seats,
      state,
      1,
      insight.id,
      getCardSpellDefinition(insight),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'jumpStart', discardCardId: madnessCard.id },
    )

    expect(cast.ok).toBe(true)
    expect(seats[0].exileCards.map((card) => card.id)).toEqual([madnessCard.id])
    expect(state.stack.at(-1)?.madnessTrigger).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].pendingMadness?.card.id).toBe(madnessCard.id)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(resolveMadness(seats[0], 'graveyard').ok).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.id)).toEqual([madnessCard.id])
  })

  it('casts Cenn’s Enlistment with Retrace, discarding a land and returning the spell to the graveyard', () => {
    const seats = createSeats()
    const soldier = {
      id: 'soldier-token',
      name: 'Soldier',
      type_line: 'Token Creature — Soldier',
      scryfall_uri: 'https://scryfall.com/card/t/token/soldier',
      imageUrl: '/soldier.jpg',
      power: '1',
      toughness: '1',
      colors: ['W'],
    }
    const enlistment = {
      id: 'cenns-enlistment',
      name: "Cenn's Enlistment",
      type_line: 'Sorcery',
      scryfall_uri: "manual:Cenn's Enlistment",
      keywords: ['Retrace'],
      cmc: 4,
      tokens: [soldier],
    }
    const land = { id: 'discard-land', name: 'Plains', type_line: 'Basic Land — Plains' }
    seats[0].graveyardCards.push(enlistment)
    seats[0].graveyardCount = 1
    seats[0].handCards.push(land)
    seats[0].handCount = 1
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.red = 3
    const state = createTurnState()

    const cast = castSpell(
      seats,
      state,
      1,
      enlistment.id,
      getCardSpellDefinition(enlistment),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'retrace', discardCardId: land.id },
    )

    expect(cast.ok).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Plains'])
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].graveyardCards.map((card) => card.name)).toEqual(['Plains', "Cenn's Enlistment"])
    expect(seats[0].battlefieldCards).toHaveLength(2)
  })
})

describe('additional keyword abilities', () => {
  it('uses Affinitycycling to search for an artifact from hand', () => {
    const seats = createSeats()
    const card = {
      id: 'affinitycycler',
      name: 'Artifact Seeker',
      type_line: 'Creature — Human',
      keywords: ['Affinitycycling'],
    }
    seats[0].handCards.push(card)
    seats[0].handCount = 1
    seats[0].manaCounters.colorless = 1

    const activation = cycleCard(seats, createTurnState(), 1, card.id)

    expect(activation).toMatchObject({
      ok: true,
      ability: 'Affinitycycling',
      stackObject: {
        instructions: [legacy({
          type: 'searchLibraryForCard',
          searchKind: 'card-type',
          searchValue: 'Artifact',
        })],
      },
    })
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: card.id }))
  })

  it.each([
    {
      ability: 'embalm',
      keyword: 'Embalm',
      cost: { white: 1, generic: 2 },
      payment: { white: 1, colorless: 2 },
      expectedPower: '3',
      expectedToughness: '3',
      expectedColor: 'W',
    },
    {
      ability: 'eternalize',
      keyword: 'Eternalize',
      cost: { blue: 2, generic: 2 },
      payment: { blue: 2, colorless: 2 },
      expectedPower: '4',
      expectedToughness: '4',
      expectedColor: 'B',
    },
  ])('activates $keyword from the graveyard and creates the correct Zombie token', ({
    ability,
    keyword,
    cost,
    payment,
    expectedPower,
    expectedToughness,
    expectedColor,
  }) => {
    const seats = createSeats()
    const card = {
      id: `${ability}-creature`,
      ownerSeatId: 1,
      name: 'Graveyard Creature',
      type_line: 'Creature — Human Cleric',
      scryfall_uri: 'manual:graveyard-creature',
      keywords: [keyword],
      keywordCosts: { [keyword]: cost },
      power: '3',
      toughness: '3',
    }
    seats[0].graveyardCards.push(card)
    seats[0].graveyardCount = 1
    Object.assign(seats[0].manaCounters, payment)
    const state = createTurnState()

    const activation = activateKeywordAbility(seats, state, 1, card.id, ability)

    expect(activation).toMatchObject({
      ok: true,
      ability: keyword,
      additionalCostMove: { source: 'graveyard', destination: 'exile' },
    })
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: card.id }))
    expect(seats[0].graveyardCount).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      isToken: true,
      type_line: 'Token Creature — Human Cleric Zombie',
      power: expectedPower,
      toughness: expectedToughness,
      colors: [expectedColor],
      mana_cost: '',
      cmc: 0,
    }))
  })

  it('creates and attaches a 2/2 Rebel for For Mirrodin!', () => {
    const seats = createSeats()
    const equipment = {
      id: 'hexgold-halberd',
      name: 'Hexgold Halberd',
      type_line: 'Artifact — Equipment',
      scryfall_uri: 'https://scryfall.com/card/one/135/hexgold-halberd',
      keywords: ['For Mirrodin!'],
    }
    seats[0].handCards.push(equipment)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(castSpell(seats, state, 1, equipment.id, getCardSpellDefinition(equipment)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const rebel = seats[0].battlefieldCards.find((card) => card.name === 'Rebel')
    const resolvedEquipment = seats[0].battlefieldCards.find((card) => card.id === equipment.id)
    expect(rebel).toMatchObject({
      isToken: true,
      type_line: 'Token Creature — Rebel',
      power: '2',
      toughness: '2',
      colors: ['R'],
    })
    expect(resolvedEquipment?.attachedToCardId).toBe(rebel?.id)
  })

  it('grants and persists Ascend status when its spell resolves with ten permanents', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(...Array.from({ length: 10 }, (_, index) => ({
      id: `permanent-${index}`,
      name: `Permanent ${index}`,
      type_line: 'Land',
      scryfall_uri: 'manual:land',
    })))
    const state = createTurnState()
    expect(putObjectOnStack(seats, state, 1, {
      kind: 'spell',
      controllerSeatId: 1,
      ownerSeatId: 1,
      cardSnapshot: {
        id: 'ascend-spell',
        name: 'Ascend Spell',
        type_line: 'Sorcery',
        scryfall_uri: 'manual:ascend-spell',
        keywords: ['Ascend'],
      },
      instructions: [],
    }).ok).toBe(true)

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].hasCityBlessing).toBe(true)
  })

  it('grants Ascend from a permanent when its controller reaches ten permanents', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(...Array.from({ length: 8 }, (_, index) => ({
      id: `permanent-${index}`,
      name: `Permanent ${index}`,
      type_line: 'Land',
      scryfall_uri: 'manual:land',
    })))
    seats[0].battlefieldCards.push({
      id: 'ascend-permanent',
      name: 'Ascend Permanent',
      type_line: 'Creature — Human',
      scryfall_uri: 'manual:ascend-permanent',
      keywords: ['Ascend'],
    })
    seats[0].battlefieldCards.push({
      id: 'tenth-permanent',
      name: 'Tenth Permanent',
      type_line: 'Land',
      scryfall_uri: 'manual:land',
    })

    const result = performStateBasedActions(seats, createTurnState())

    expect(seats[0].hasCityBlessing).toBe(true)
    expect(result.events).toContainEqual({ type: 'city-blessing-gained', seatId: 1 })
  })

  it('grants Ascend when a permanent with the ability enters as the tenth permanent', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(...Array.from({ length: 9 }, (_, index) => ({
      id: `permanent-${index}`,
      name: `Permanent ${index}`,
      type_line: 'Land',
      scryfall_uri: 'manual:land',
    })))
    const dryad = {
      id: 'tendershoot-dryad',
      name: 'Tendershoot Dryad',
      type_line: 'Creature — Dryad',
      scryfall_uri: 'https://scryfall.com/card/rix/147/tendershoot-dryad',
      keywords: ['Ascend'],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(dryad)
    seats[0].handCount = 1
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    expect(castSpell(seats, state, 1, dryad.id, getCardSpellDefinition(dryad)).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: dryad.id }))
    expect(seats[0].hasCityBlessing).toBe(true)
  })
})

describe('counter keyword abilities', () => {
  it('applies Adapt only if the creature has no +1/+1 counters when it resolves', () => {
    const seats = createSeats()
    const creature: any = {
      id: 'sauroform-hybrid',
      name: 'Sauroform Hybrid',
      type_line: 'Creature — Dinosaur',
      scryfall_uri: 'manual:Sauroform Hybrid',
      keywords: ['Adapt'],
      keywordValues: { Adapt: 2 },
    }
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.green = 2
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, creature.id, 'adapt').ok).toBe(true)
    creature.plusOneCounters = 1
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(1)

    creature.plusOneCounters = 0
    seats[0].manaCounters.green = 2
    seats[0].manaCounters.colorless = 4
    expect(activateKeywordAbility(seats, state, 1, creature.id, 'adapt').ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(2)
  })

  it('marks a creature monstrous once and resets that status when it leaves the battlefield', () => {
    const seats = createSeats()
    const creature: any = {
      id: 'nessian-asp',
      name: 'Nessian Asp',
      type_line: 'Creature — Snake',
      scryfall_uri: 'manual:Nessian Asp',
      keywords: ['Monstrosity'],
      keywordValues: { Monstrosity: 4 },
    }
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 6
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, creature.id, 'monstrosity').ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature).toMatchObject({ isMonstrous: true, plusOneCounters: 4 })
    expect(activateKeywordAbility(seats, state, 1, creature.id, 'monstrosity').ok).toBe(false)

    expect(moveCardToHand(seats, { id: creature.id, targetSeatId: 1 }).ok).toBe(true)
    expect(moveCardToBattlefield(seats, { id: creature.id, targetSeatId: 1, x: 50, y: 50 }).ok).toBe(true)
    expect(seats[0].battlefieldCards[0].isMonstrous).toBe(false)
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 6
    expect(activateKeywordAbility(seats, state, 1, creature.id, 'monstrosity').ok).toBe(true)
  })

  it('requires Outlast to be activated at sorcery speed and taps its source', () => {
    const seats = createSeats()
    const creature: any = {
      id: 'ainok-bond-kin',
      name: 'Ainok Bond-Kin',
      type_line: 'Creature — Dog Soldier',
      scryfall_uri: 'manual:Ainok Bond-Kin',
      keywords: ['Outlast'],
      enteredTurnNumber: 1,
    }
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.white = 1
    const state = createTurnState()
    state.step = 'combatDamage'

    expect(activateKeywordAbility(seats, state, 1, creature.id, 'outlast')).toMatchObject({
      ok: false,
      error: 'Outlast can only be activated as a sorcery.',
    })
    state.step = 'precombatMain'
    expect(activateKeywordAbility(seats, state, 1, creature.id, 'outlast')).toMatchObject({
      ok: false,
      error: "Outlast can't be activated while this creature has summoning sickness.",
    })
    creature.enteredTurnNumber = 0
    expect(activateKeywordAbility(seats, state, 1, creature.id, 'outlast').ok).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(1)
  })

  it('exiles a Scavenge card as a cost and puts counters on its target when it resolves', () => {
    const seats = createSeats()
    const source = {
      id: 'sewer-shambler',
      name: 'Sewer Shambler',
      type_line: 'Creature — Zombie',
      scryfall_uri: 'manual:Sewer Shambler',
      keywords: ['Scavenge'],
      power: '2',
    }
    const target: any = { id: 'scavenge-target', name: 'Target', type_line: 'Creature', power: '1', toughness: '1' }
    seats[0].graveyardCards.push(source)
    seats[0].graveyardCount = 1
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, source.id, 'scavenge', target.id).ok).toBe(true)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(seats[0].exileCards).toEqual([source])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target.plusOneCounters).toBe(2)
  })

  it('discards a Reinforce card as a cost and targets a creature for its counters', () => {
    const seats = createSeats()
    const source = {
      id: 'ridge-rannet',
      name: 'Ridge Rannet',
      type_line: 'Creature — Beast',
      scryfall_uri: 'manual:Ridge Rannet',
      keywords: ['Reinforce'],
      keywordValues: { Reinforce: 2 },
    }
    const target: any = { id: 'reinforce-target', name: 'Target', type_line: 'Creature', power: '1', toughness: '1' }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, source.id, 'reinforce', target.id).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(0)
    expect(seats[0].graveyardCards).toEqual([source])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target.plusOneCounters).toBe(2)
  })

  it('lets Ward counter an activated keyword ability when its controller declines to pay', () => {
    const seats = createSeats()
    const source = {
      id: 'ward-reinforce',
      name: 'Ridge Rannet',
      type_line: 'Creature — Beast',
      scryfall_uri: 'manual:Ridge Rannet',
      keywords: ['Reinforce'],
      keywordValues: { Reinforce: 2 },
    }
    const wardCreature: any = {
      id: 'ward-target',
      name: 'Ward Creature',
      type_line: 'Creature',
      keywords: ['Ward'],
      keywordValues: { Ward: 2 },
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(source)
    seats[0].handCount = 1
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 2
    seats[1].battlefieldCards.push(wardCreature)
    const state = createTurnState()

    expect(activateKeywordAbility(
      seats,
      state,
      1,
      source.id,
      'reinforce',
      wardCreature.id,
      getBattlefieldTriggeredAbilities,
    )).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingWardPayment).toMatchObject({ payerSeatId: 1, amount: 2 })
    expect(resolveWardPayment(seats, state, 1, false)).toMatchObject({
      ok: true,
      paid: false,
      counteredKind: 'activatedAbility',
    })
    expect(state.stack).toHaveLength(0)
    expect(wardCreature.plusOneCounters).toBeUndefined()
    expect(seats[0].graveyardCards).toEqual([source])
  })
})

