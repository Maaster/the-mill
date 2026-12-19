import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  deriveCardCharacteristics,
  getLandManaOptions,
  playBasicLand,
  queueTriggeredAbilities,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
} from '../server/card-rules.mjs'
import { getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'

const urzasSagaOracleText = [
  '(As this Saga enters and after your draw step, add a lore counter.)',
  'I — This Saga gains "{T}: Add {C}."',
  'II — This Saga gains "{2}, {T}: Create a 0/0 colorless Construct artifact creature token with \'This creature gets +1/+1 for each artifact you control.\'"',
  'III — Search your library for an artifact card with mana value 0 or 1, put it onto the battlefield, then shuffle.',
  '(Then sacrifice this Saga.)',
].join('\n')

function createSaga() {
  const card = {
    id: 'urzas-saga',
    name: "Urza's Saga",
    type_line: "Enchantment Land — Urza's Saga",
    scryfall_uri: 'https://scryfall.com/card/mh2/259/urzas-saga',
    mana_cost: '',
    cmc: 0,
    produced_mana: ['C'],
    keywords: [],
    oracle_text: urzasSagaOracleText,
    card_faces: [],
    tokens: [{
      id: 'construct-token',
      name: 'Construct',
      type_line: 'Artifact Creature — Construct',
      scryfall_uri: 'https://scryfall.com/card/t/mh2/construct',
      power: '0',
      toughness: '0',
      colors: [],
      keywords: [],
      oracle_text: 'This creature gets +1/+1 for each artifact you control.',
    }],
    ownerSeatId: 1,
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function createSeats(): any {
  return [
    {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      mainDeck: [],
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
      mainDeck: [],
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

function queueSagaChapter(seats, state, saga, chapterNumber, eventType = 'saga-chapter') {
  const event = {
    type: eventType,
    cardId: saga.id,
    seatId: 1,
    chapterNumber,
    ...(eventType === 'permanent-entered' ? { scryfallUri: saga.scryfall_uri } : {}),
  }
  const abilities = getBattlefieldTriggeredAbilities(seats, [event], state)
  return queueTriggeredAbilities(seats, state, [event], abilities)
}

describe('Urza’s Saga', () => {
  it('grants chapter abilities on resolution, scales Constructs, and searches the exact chapter III range', () => {
    const seats = createSeats()
    const state = createTurnState()
    const saga: any = createSaga()
    expect(saga.landRulesDefinition).toMatchObject({
      manaProductions: [['C']],
      manaProductionRequiresSagaGrant: 'mana',
    })

    seats[0].handCards.push(saga)
    expect(playBasicLand(seats, state, 1, saga.id).ok).toBe(true)
    const permanent = seats[0].battlefieldCards.find((card) => card.id === saga.id)!
    expect(permanent.loreCounters).toBe(1)
    expect(getLandManaOptions(permanent, seats)).toEqual([])
    expect(getLandManaAbilityOptions(permanent, seats)).toEqual([])

    expect(queueSagaChapter(seats, state, permanent, 1, 'permanent-entered')).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(getLandManaOptions(permanent, seats)).toEqual(['colorless'])
    expect(tapBasicLandForMana(seats, state, 1, permanent.id, undefined, 0).ok).toBe(true)
    expect(activateLandAbility(seats, state, 1, permanent.id).ok).toBe(false)

    permanent.rotation = 0
    permanent.loreCounters = 2
    expect(queueSagaChapter(seats, state, permanent, 2)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(permanent.sagaGrantedLandAbilities).toContain('construct')

    seats[0].manaCounters.colorless = 2
    expect(activateLandAbility(seats, state, 1, permanent.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const construct = seats[0].battlefieldCards.find((card) => card.name === 'Construct')!
    expect(deriveCardCharacteristics(construct, [], seats, state)).toMatchObject({
      power: 1,
      toughness: 1,
    })
    seats[0].battlefieldCards.push({
      id: 'additional-artifact',
      name: 'Artifact',
      type_line: 'Artifact',
    })
    expect(deriveCardCharacteristics(construct, [], seats, state)).toMatchObject({
      power: 2,
      toughness: 2,
    })

    const zeroArtifact = {
      id: 'zero-artifact',
      name: 'Zero-Cost Artifact',
      type_line: 'Artifact Creature — Thopter',
      cmc: 0,
    }
    const oneArtifact = {
      id: 'one-artifact',
      name: 'One-Cost Artifact',
      type_line: 'Artifact',
      cmc: 1,
    }
    const nonArtifact = {
      id: 'one-cost-nonartifact',
      name: 'One-Cost Nonartifact',
      type_line: 'Sorcery',
      cmc: 1,
    }
    const expensiveArtifact = {
      id: 'two-cost-artifact',
      name: 'Two-Cost Artifact',
      type_line: 'Artifact',
      cmc: 2,
    }
    seats[0].mainDeck = [zeroArtifact, oneArtifact, nonArtifact, expensiveArtifact]
    permanent.loreCounters = 3
    permanent.rotation = 0
    expect(queueSagaChapter(seats, state, permanent, 3)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].pendingLandcycling?.candidateCardIds).toEqual([
      zeroArtifact.id,
      oneArtifact.id,
    ])
    expect(seats[0].battlefieldCards).toContain(permanent)
    const searched = resolveLandcycling(seats[0], zeroArtifact.id, () => 0.5, false, state, seats)
    expect(searched.found).toBe(true)
    expect(searched.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'permanent-entered',
        cardId: zeroArtifact.id,
      }),
    ]))
    expect(seats[0].graveyardCards).toContain(permanent)
    expect(searched.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'permanent-sacrificed',
        cardId: permanent.id,
      }),
    ]))
  })

  it('sacrifices after chapter III even when no eligible artifact is found', () => {
    const seats = createSeats()
    const state = createTurnState()
    const saga: any = createSaga()
    saga.loreCounters = 3
    seats[0].battlefieldCards.push(saga)
    seats[0].mainDeck.push({
      id: 'ineligible-artifact',
      name: 'Two-Cost Artifact',
      type_line: 'Artifact',
      cmc: 2,
    })

    expect(queueSagaChapter(seats, state, saga, 3)).toBe(1)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok).toBe(true)
    expect(seats[0].pendingLandcycling).toBeFalsy()
    expect(seats[0].graveyardCards).toContain(saga)
    expect(resolution.events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'permanent-sacrificed',
        cardId: saga.id,
      }),
    ]))
  })
})
