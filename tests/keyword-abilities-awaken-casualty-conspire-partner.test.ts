import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  arePartnerCommanders,
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { resolveTopOfStack } from '../server/rules-engine.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'

function createSeats(): any {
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

describe('Awaken, Casualty, Conspire, Doctor’s companion, and Friends forever', () => {
  it('pairs Friends forever commanders together and Doctor’s companion with a Doctor', () => {
    expect(arePartnerCommanders(
      { name: 'First Friend', keywords: ['Friends forever'] },
      { name: 'Second Friend', keywords: ['Friends forever'] },
    )).toBe(true)
    expect(arePartnerCommanders(
      { name: 'The Doctor', keywords: ["Doctor's companion"] },
      { name: 'Companion', type_line: 'Legendary Creature — Time Lord Doctor' },
    )).toBe(true)
    expect(arePartnerCommanders(
      { name: 'The Doctor', keywords: ["Doctor's companion"] },
      { name: 'Not a Doctor', type_line: 'Legendary Creature — Time Lord' },
    )).toBe(false)
  })

  it('pays Awaken, targets a land, and permanently animates it; the copy keeps the paid Awaken and its target (707.10)', () => {
    const seats = createSeats()
    const name = 'Awaken and Conspire Spell'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      manaCost: { generic: 3 },
      instructions: [{ type: 'gainLife', seatId: 'controller', amount: 1 }],
    })
    const spell = {
      id: 'awaken-spell',
      name,
      type_line: 'Sorcery',
      keywords: ['Awaken', 'Conspire'],
      keywordValues: { Awaken: 2 },
      keywordCosts: { Awaken: { generic: 1, blue: 1 } },
      colors: ['blue'],
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    const land: any = {
      id: 'awaken-land',
      name: 'Island',
      type_line: 'Basic Land — Island',
      keywords: [],
      plusOneCounters: 0,
      ownerSeatId: 1,
      rotation: 0,
    }
    const firstCreature = {
      id: 'conspire-one',
      name: 'Blue Creature One',
      type_line: 'Creature — Wizard',
      colors: ['blue'],
      power: '1',
      toughness: '1',
      rotation: 0,
    }
    const secondCreature = {
      id: 'conspire-two',
      name: 'Blue Creature Two',
      type_line: 'Creature — Wizard',
      colors: ['blue'],
      power: '1',
      toughness: '1',
      rotation: 0,
    }
    seats[0].handCards.push(spell)
    seats[0].battlefieldCards.push(land, firstCreature, secondCreature)
    seats[0].manaCounters.colorless = 1
    seats[0].manaCounters.blue = 1
    const state = createTurnState()

    try {
      expect(getCardSpellDefinition(spell)).toMatchObject({
        awakenCost: { generic: 1, blue: 1 },
        awakenAmount: 2,
        conspire: true,
      })
      const cast = castSpell(
        seats,
        state,
        1,
        spell.id,
        getCardSpellDefinition(spell)!,
        { targetCardId: land.id },
        [],
        { awaken: true, conspireCardIds: [firstCreature.id, secondCreature.id] },
      )
      expect(cast.ok).toBe(true)
      // ED2: "target land you control" (702.113a).
      expect(cast.stackObject?.targets).toEqual([{ cardId: land.id, requireLand: true, requireController: true }])
      expect(firstCreature.rotation).toBe(90)
      expect(secondCreature.rotation).toBe(90)

      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      const copy = state.stack.find((item) => item.spellCopy)
      expect(copy?.targets).toEqual([{ cardId: land.id, requireLand: true, requireController: true }])

      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].lifeTotal).toBe(21)
      expect(state.stack.some((item) => item.kind === 'spell' && !item.spellCopy)).toBe(true)
      const originalResolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(originalResolution).toMatchObject({ ok: true })
      expect(land).toMatchObject({
        type_line: 'Basic Land Creature — Island Elemental',
        power: '0',
        toughness: '0',
        plusOneCounters: 4,
        showPowerToughness: true,
      })
      expect(land.keywords).toContain('Haste')
      expect(seats[0].lifeTotal).toBe(22)

      expect(sacrificePermanentForRules(seats, state, land.id)?.event.type).toBe('creature-died')
      expect(land).toMatchObject({
        type_line: 'Basic Land — Island',
        keywords: [],
      })
    } finally {
    }
  })

  it('rejects an illegal Awaken target when the spell resolves', () => {
    const seats = createSeats()
    const name = 'Illegal Awaken Target'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      manaCost: { generic: 0 },
      instructions: [],
    })
    const spell = {
      id: 'illegal-awaken-spell',
      name,
      type_line: 'Sorcery',
      keywords: ['Awaken'],
      keywordValues: { Awaken: 1 },
      keywordCosts: { Awaken: { generic: 0 } },
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    const land: any = { id: 'illegal-land', name: 'Target Land', type_line: 'Land', keywords: [] }
    seats[0].handCards.push(spell)
    seats[0].battlefieldCards.push(land)
    const state = createTurnState()

    try {
      expect(castSpell(
        seats,
        state,
        1,
        spell.id,
        getCardSpellDefinition(spell)!,
        { targetCardId: land.id },
        [],
        { awaken: true },
      ).ok).toBe(true)
      land.type_line = 'Creature — Elemental'
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(land.type_line).toBe('Creature — Elemental')
      expect(land.plusOneCounters).toBeUndefined()
      expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: spell.id }))
    } finally {
    }
  })

  it('checks Casualty power, sacrifices the creature, and creates one spell copy', () => {
    const seats = createSeats()
    const name = 'Casualty Test Spell'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      manaCost: { generic: 0 },
      instructions: [{ type: 'gainLife', seatId: 'controller', amount: 2 }],
    })
    const spell = {
      id: 'casualty-spell',
      name,
      type_line: 'Sorcery',
      keywords: ['Casualty'],
      keywordValues: { Casualty: 2 },
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    const creature = {
      id: 'casualty-creature',
      name: 'Casualty Creature',
      type_line: 'Creature — Human',
      power: '1',
      toughness: '1',
      ownerSeatId: 1,
      rotation: 0,
    }
    seats[0].handCards.push(spell)
    seats[0].battlefieldCards.push(creature)
    const state = createTurnState()

    try {
      expect(castSpell(
        seats,
        state,
        1,
        spell.id,
        getCardSpellDefinition(spell)!,
        {},
        [],
        { casualtySacrificeCardId: creature.id },
      )).toMatchObject({ ok: false })
      expect(seats[0].battlefieldCards).toContain(creature)

      creature.power = '2'
      expect(castSpell(
        seats,
        state,
        1,
        spell.id,
        getCardSpellDefinition(spell)!,
        {},
        [],
        { casualtySacrificeCardId: creature.id },
      ).ok).toBe(true)
      expect(seats[0].graveyardCards).toContain(creature)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.stack.some((item) => item.spellCopy)).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].lifeTotal).toBe(24)
    } finally {
    }
  })

  it('requires exactly two eligible Conspire creatures and taps them to copy the spell', () => {
    const seats = createSeats()
    const name = 'Conspire Test Spell'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      manaCost: { generic: 0 },
      instructions: [{ type: 'gainLife', seatId: 'controller', amount: 1 }],
    })
    const spell = {
      id: 'conspire-spell',
      name,
      type_line: 'Sorcery',
      keywords: ['Conspire'],
      colors: ['blue'],
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    const blueOne = {
      id: 'blue-one', name: 'Blue One', type_line: 'Creature — Wizard',
      colors: ['blue'], power: '1', toughness: '1', rotation: 0,
    }
    const blueTwo = {
      id: 'blue-two', name: 'Blue Two', type_line: 'Creature — Wizard',
      colors: ['blue'], power: '1', toughness: '1', rotation: 0,
    }
    const white = {
      id: 'white-one', name: 'White One', type_line: 'Creature — Soldier',
      colors: ['white'], power: '1', toughness: '1', rotation: 0,
    }
    seats[0].handCards.push(spell)
    seats[0].battlefieldCards.push(blueOne, blueTwo, white)
    const state = createTurnState()

    try {
      expect(castSpell(
        seats,
        state,
        1,
        spell.id,
        getCardSpellDefinition(spell)!,
        {},
        [],
        { conspireCardIds: [blueOne.id, white.id] },
      )).toMatchObject({ ok: false })
      expect(blueOne.rotation).toBe(0)
      expect(white.rotation).toBe(0)

      expect(castSpell(
        seats,
        state,
        1,
        spell.id,
        getCardSpellDefinition(spell)!,
        {},
        [],
        { conspireCardIds: [blueOne.id, blueTwo.id] },
      ).ok).toBe(true)
      expect(blueOne.rotation).toBe(90)
      expect(blueTwo.rotation).toBe(90)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.stack.some((item) => item.spellCopy)).toBe(true)
    } finally {
    }
  })
})
