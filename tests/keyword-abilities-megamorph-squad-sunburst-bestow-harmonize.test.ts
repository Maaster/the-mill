import { describe, expect, it } from 'vitest'
import {
  getBattlefieldTriggeredAbilities,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell, resolveTopOfStack } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'

function createSeats(): any[] {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    mainDeck: [],
    handCards: [],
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

function registerSpell(cardName: string, spell: Record<string, unknown>) {
  const uri = `manual:${cardName}`
  return uri
}

describe('Megamorph, Squad, Sunburst, Bestow, and Harmonize', () => {
  it('turns a Megamorph creature face up and adds a +1/+1 counter', () => {
    const seats = createSeats()
    const name = 'Megamorph Test Creature'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 2 },
      instructions: [],
    })
    const card = {
      id: 'megamorph-creature',
      name,
      type_line: 'Creature — Insect',
      keywords: ['Megamorph'],
      keywordCosts: { Megamorph: { generic: 2 } },
      power: '3',
      toughness: '3',
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    seats[0].handCards.push(card)
    // CW6: {3} to cast it face down (702.37c), then {2} to turn it face up.
    seats[0].manaCounters.colorless = 5
    const state = createTurnState()

    try {
      expect(getCardSpellDefinition(card)?.morphCost).toEqual({ generic: 2 })
      expect(castSpell(seats, state, 1, card.id, getCardSpellDefinition(card)!, {}, [], {
        morph: true,
      }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      const permanent = seats[0].battlefieldCards[0]
      expect(permanent.isMegamorphFaceDown).toBe(true)
      expect(getCardKeywordAbilitySummary(permanent, seats)?.morph?.megamorph).toBe(true)

      expect(activateKeywordAbility(seats, state, 1, permanent.id, 'morph').ok).toBe(true)
      expect(permanent.isFlipped).toBe(false)
      expect(permanent.isMorphedFaceDown).toBeFalsy()
      expect(permanent.isMegamorphFaceDown).toBeFalsy()
      expect(permanent).toMatchObject({
        plusOneCounters: 1,
        showPlusOneCounters: true,
      })
      expect(deriveCardCharacteristics(permanent).power).toBe(4)
    } finally {
    }
  })

  it('pays Squad once per selected copy and creates exact creature copies on entry', () => {
    const seats = createSeats()
    const name = 'Squad Test Creature'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 1 },
      instructions: [],
    })
    const card = {
      id: 'squad-creature',
      name,
      type_line: 'Creature — Soldier',
      keywords: ['Squad'],
      keywordCosts: { Squad: { generic: 1 } },
      power: '2',
      toughness: '2',
      colors: ['W'],
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    try {
      expect(getCardSpellDefinition(card)?.squadCost).toEqual({ generic: 1 })
      expect(castSpell(seats, state, 1, card.id, getCardSpellDefinition(card)!, {}, [], {
        squadCount: 2,
      }).ok).toBe(true)
      expect(seats[0].manaCounters.colorless).toBe(0)
      // CW3: the creature enters, then its squad trigger (702.157a) creates the copies.
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].battlefieldCards).toHaveLength(1)
      expect(state.stack).toHaveLength(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].battlefieldCards).toHaveLength(3)
      expect(seats[0].battlefieldCards.filter((permanent) => permanent.isToken)).toHaveLength(2)
      expect(seats[0].battlefieldCards.slice(1)).toEqual([
        expect.objectContaining({
          name,
          type_line: 'Token Creature — Soldier',
          power: '2',
          toughness: '2',
          isToken: true,
        }),
        expect.objectContaining({
          name,
          type_line: 'Token Creature — Soldier',
          power: '2',
          toughness: '2',
          isToken: true,
        }),
      ])
    } finally {
    }
  })

  it('puts Sunburst counters on a permanent for distinct colors of mana actually spent', () => {
    const seats = createSeats()
    const name = 'Sunburst Test Creature'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 2 },
      instructions: [],
    })
    const card = {
      id: 'sunburst-creature',
      name,
      type_line: 'Artifact Creature — Construct',
      keywords: ['Sunburst'],
      power: '0',
      toughness: '0',
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    seats[0].handCards.push(card)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.blue = 1
    const state = createTurnState()

    try {
      expect(getCardSpellDefinition(card)?.sunburst).toBe(true)
      expect(castSpell(seats, state, 1, card.id, getCardSpellDefinition(card)!).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[0].battlefieldCards[0]).toMatchObject({
        plusOneCounters: 2,
        showPlusOneCounters: true,
      })
    } finally {
    }
  })

  it('casts Bestow as an Aura and falls back to a creature if its target becomes illegal', () => {
    const seats = createSeats()
    const name = 'Bestow Test Creature'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 1 },
      instructions: [],
    })
    const target = {
      id: 'bestow-target',
      name: 'Target Creature',
      type_line: 'Creature — Human',
      keywords: [],
      power: '2',
      toughness: '2',
    }
    const bestowed = {
      id: 'bestowed-creature',
      name,
      type_line: 'Creature Enchantment — Spirit',
      keywords: ['Bestow'],
      keywordCosts: { Bestow: { generic: 3 } },
      power: '3',
      toughness: '3',
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    seats[0].handCards.push(bestowed)
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    try {
      expect(castSpell(
        seats,
        state,
        1,
        bestowed.id,
        getCardSpellDefinition(bestowed)!,
        { targetCardId: target.id },
        [],
        { bestow: true },
      ).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[0].battlefieldCards.find((permanent) => permanent.id === bestowed.id)?.attachedToCardId)
        .toBe(target.id)
      expect(deriveCardCharacteristics(
        seats[0].battlefieldCards.find((permanent) => permanent.id === bestowed.id)!,
      ).typeLine).toBe('Enchantment — Aura')

      const secondBestow = {
        ...bestowed,
        id: 'bestow-illegal-target',
      }
      seats[0].handCards.push(secondBestow)
      seats[0].manaCounters.colorless = 3
      expect(castSpell(
        seats,
        state,
        1,
        secondBestow.id,
        getCardSpellDefinition(secondBestow)!,
        { targetCardId: target.id },
        [],
        { bestow: true },
      ).ok).toBe(true)
      seats[0].battlefieldCards = seats[0].battlefieldCards.filter((permanent) => permanent.id !== target.id)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      const creatureFallback = seats[0].battlefieldCards.find((permanent) =>
        permanent.id === secondBestow.id)
      expect(creatureFallback).toBeDefined()
      expect(deriveCardCharacteristics(creatureFallback!).typeLine).toBe('Creature Enchantment — Spirit')
    } finally {
    }
  })

  it('casts Harmonize from the graveyard and exiles the resolving spell', () => {
    const seats = createSeats()
    const name = 'Harmonize Test Spell'
    const uri = registerSpell(name, {
      speed: 'instant',
      manaCost: { generic: 5 },
      instructions: [{ type: 'gainLife', seatId: 'controller', amount: 2 }],
    })
    const card = {
      id: 'harmonize-spell',
      name,
      type_line: 'Instant',
      keywords: ['Harmonize'],
      keywordCosts: { Harmonize: { green: 1, generic: 2 } },
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    seats[0].graveyardCards.push(card)
    seats[0].manaCounters.green = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    try {
      expect(getCardSpellDefinition(card)?.harmonizeCost).toEqual({ green: 1, generic: 2 })
      expect(castSpell(seats, state, 1, card.id, getCardSpellDefinition(card)!, {}, [], {
        sourceZone: 'harmonize',
      }).ok).toBe(true)
      expect(seats[0].graveyardCards).toHaveLength(0)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[0].lifeTotal).toBe(22)
      expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: card.id }))
      expect(seats[0].graveyardCards).toHaveLength(0)
    } finally {
    }
  })
})
