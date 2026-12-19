import { flatBattlefieldTriggers } from './support/trigger-view'
import { afterEach, describe, expect, it } from 'vitest'
import { compiled } from './support/compiled'
import {
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell, resolveTopOfStack } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../server/rules-characteristics.mjs'

const registeredUris: string[] = []

afterEach(() => {
  registeredUris.length = 0
})

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    handCards: [],
    mainDeck: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }))
}

function createTurnState(overrides: Record<string, unknown> = {}): any {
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
    ...overrides,
  }
}

function registerSpell(name: string, spell: Record<string, unknown>) {
  const uri = `manual:${name}`
  registeredUris.push(uri)
  return uri
}

function doubleFacedCreature(name: string, keyword: string, costName: string, cost: Record<string, number>) {
  return {
    id: name,
    name,
    type_line: 'Creature — Human // Enchantment Creature — Spirit',
    card_faces: [
      { name, type_line: 'Creature — Human', power: '2', toughness: '2', keywords: [keyword] },
      { name: `${name} Back`, type_line: 'Enchantment Creature — Spirit', power: '3', toughness: '3', keywords: [] },
    ],
    keywords: [keyword],
    keywordCosts: { [costName]: cost },
    power: '2',
    toughness: '2',
    ownerSeatId: 1,
    scryfall_uri: `manual:${name}`,
  }
}

describe('Disturb, More Than Meets the Eye, Spree, Daybound and Nightbound, and Recover', () => {
  it('casts a Disturb back face from the graveyard and exiles it when it leaves the stack', () => {
    const seats = createSeats()
    const name = 'Disturb Test Creature'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 2 },
      instructions: [],
    })
    const card = doubleFacedCreature(name, 'Disturb', 'Disturb', { generic: 1 })
    card.scryfall_uri = uri
    seats[0].graveyardCards.push(card)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(getCardSpellDefinition(card)?.disturbCost).toEqual({ generic: 1 })
    const cast = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card)!, {}, [], {
      sourceZone: 'disturb',
    })
    expect(cast.ok).toBe(true)
    expect(state.stack[0]).toMatchObject({
      permanentType: 'creature',
      exileOnResolve: true,
      cardSnapshot: { isTransformed: true },
    })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards[0].isTransformed).toBe(true)
    expect(deriveCardCharacteristics(seats[0].battlefieldCards[0]).typeLine)
      .toBe('Enchantment Creature — Spirit')
  })

  it('casts a More Than Meets the Eye back face for its alternate cost', () => {
    const seats = createSeats()
    const name = 'Mtmte Test Creature'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 2 },
      instructions: [],
    })
    const card = doubleFacedCreature(name, 'More Than Meets the Eye', 'More Than Meets the Eye', { generic: 1 })
    card.scryfall_uri = uri
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(getCardSpellDefinition(card)?.moreThanMeetsTheEyeCost).toEqual({ generic: 1 })
    expect(castSpell(seats, state, 1, card.id, getCardSpellDefinition(card)!, {}, [], {
      moreThanMeetsTheEye: true,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards[0].isTransformed).toBe(true)
  })

  it('charges each selected Spree mode and resolves all selected mode effects', () => {
    const seats = createSeats()
    const name = 'Spree Test Sorcery'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      manaCost: { generic: 1 },
      spree: true,
      modes: [
        {
          label: 'Gain life',
          cost: { generic: 1 },
          instructions: [{ type: 'gainLife', seatId: 'controller', amount: 2 }],
        },
        {
          label: 'Draw a card',
          cost: { generic: 1 },
          instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })],
        },
      ],
      instructions: [],
    })
    const card = {
      id: 'spree-sorcery',
      name,
      type_line: 'Sorcery',
      keywords: ['Spree'],
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 3
    seats[0].mainDeck.push({ id: 'drawn-card', name: 'Drawn Card' })
    const state = createTurnState()

    expect(castSpell(seats, state, 1, card.id, getCardSpellDefinition(card)!, {}, [], {
      modeIndexes: [0, 1],
    }).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(22)
    expect(seats[0].handCards).toHaveLength(1)
  })

  it('starts day when a Daybound permanent enters and transforms permanents as day changes', () => {
    const seats = createSeats()
    const name = 'Daybound Test Creature'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: {},
      instructions: [],
    })
    const permanent = doubleFacedCreature(name, 'Daybound', 'Daybound', { generic: 1 })
    permanent.card_faces![1].keywords = ['Nightbound']
    permanent.keywords = ['Daybound', 'Nightbound']
    permanent.scryfall_uri = uri
    seats[0].handCards.push(permanent)
    const state = createTurnState()

    expect(castSpell(seats, state, 1, permanent.id, getCardSpellDefinition(permanent)!).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.dayNight).toBe('day')
    const enteredPermanent = seats[0].battlefieldCards[0]
    expect(enteredPermanent.isTransformed).toBe(false)

    const secondTurn = advanceTurnWithCombat(seats, {
      ...state,
      // 731.2a: player 1 cast no spell during the turn that ends (player 2 did).
      spellCastCountsBySeatThisTurn: { 2: 1 },
    })
    expect(secondTurn.dayNight).toBe('day')
    const secondUpkeep = advanceCombatStep(seats, secondTurn).turnState!
    const nightState = secondUpkeep
    expect(nightState.dayNight).toBe('night')
    expect(enteredPermanent.isTransformed).toBe(true)
    expect(deriveCardCharacteristics(enteredPermanent).typeLine).toBe('Enchantment Creature — Spirit')

    const thirdTurn = advanceTurnWithCombat(seats, {
      ...nightState,
      // Player 2 cast two spells during their own turn.
      spellCastCountsBySeatThisTurn: { 2: 2 },
    })
    expect(thirdTurn.dayNight).toBe('night')
    const dayState = advanceCombatStep(seats, thirdTurn).turnState!
    expect(dayState.dayNight).toBe('day')
    expect(enteredPermanent.isTransformed).toBe(false)
    expect(findBattlefieldCard(seats, permanent.id)?.card).toBe(enteredPermanent)
  })

  it('extracts Recover cost metadata into the shared keyword trigger definition', () => {
    const name = 'Recover Test Instant'
    const uri = registerSpell(name, {
      speed: 'instant',
      manaCost: { generic: 1 },
      instructions: [],
    })
    const card = {
      id: 'recover-card',
      name,
      type_line: 'Instant',
      keywords: ['Recover'],
      keywordCosts: { Recover: { generic: 2, black: 1 } },
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    const seats = createSeats()
    seats[0].graveyardCards.push(card)

    expect(getCardSpellDefinition(card)?.recoverCost).toEqual({ generic: 2, black: 1 })
    const abilities = flatBattlefieldTriggers(seats, [{
      type: 'creature-died',
      cardId: 'another-card',
      seatId: 1,
    }])
    expect(abilities).toContainEqual(expect.objectContaining({
      eventType: 'creature-died',
      sourceCardId: card.id,
      // The Recover cost is part of the trigger's program.
      instructions: [expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({
        then: [expect.objectContaining({ do: 'payCost', mana: { generic: 2, black: 1 } })] })] })],
    }))
  })
})
