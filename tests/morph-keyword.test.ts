import { describe, expect, it } from 'vitest'
import {
  activateKeywordAbility,
  castSpell,
  deriveCardCharacteristics,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'

function createSeat(): any {
  return {
    id: 1,
    resumeToken: 'one',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 1, green: 4, colorless: 0 },
  }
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

function createMorphCard() {
  return {
    id: 'battering-craghorn',
    name: 'Battering Craghorn',
    type_line: 'Creature — Beast',
    scryfall_uri: '',
    imageUrl: '/battering-craghorn.webp',
    keywords: ['First strike', 'Morph'],
    power: '3',
    toughness: '1',
    colors: ['R'],
    ownerSeatId: 1,
    rotation: 0,
    x: 50,
    y: 50,
  }
}

describe('Morph keyword', () => {
  it('casts Battering Craghorn face down for {3}, not its structured Morph cost', () => {
    const seat = createSeat()
    const card = createMorphCard()
    seat.handCards.push(card)
    const seats = [seat]
    const turnState = createTurnState()
    const definition = getCardSpellDefinition(card)

    expect(definition?.morphCost).toEqual({ red: 1, generic: 4 })
    expect(castSpell(seats, turnState, 1, card.id, definition, {}, [], { morph: true }).ok).toBe(true)
    // CW6: a face-down spell costs {3} (702.37c): two of the five mana are left.
    expect((Object.values(seat.manaCounters) as number[]).reduce((total, amount) => total + amount, 0)).toBe(2)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)

    const morphed = seat.battlefieldCards[0]
    expect(morphed).toMatchObject({ isFlipped: true, isMorphedFaceDown: true })
    expect(deriveCardCharacteristics(morphed, [], seats, turnState)).toMatchObject({
      power: 2,
      toughness: 2,
      typeLine: 'Creature',
      colors: [],
      keywords: [],
    })
  })

  it('pays the Morph cost to turn the creature face up and restore its printed characteristics', () => {
    const seat = createSeat()
    const card = {
      ...createMorphCard(),
      isFlipped: true,
      isMorphedFaceDown: true,
    }
    seat.battlefieldCards.push(card)
    const seats = [seat]
    const turnState = createTurnState()

    expect(getCardKeywordAbilitySummary(card, seats)).toEqual({
      morph: { keyword: 'Morph', sourceZone: 'battlefield', manaCost: { red: 1, generic: 4 } },
    })
    expect(activateKeywordAbility(seats, turnState, 1, card.id, 'morph').ok).toBe(true)
    expect(turnState.stack).toHaveLength(0)
    expect(seat.manaCounters).toMatchObject({ red: 0, green: 0 })

    expect(card.isFlipped).toBe(false)
    expect(card.isMorphedFaceDown).toBeUndefined()
    expect(deriveCardCharacteristics(card, [], seats, turnState)).toMatchObject({
      power: 3,
      toughness: 1,
      typeLine: 'Creature — Beast',
      colors: ['R'],
      keywords: ['First strike', 'Morph'],
    })
  })

  it('rejects unsupported Morph costs without moving the card or spending mana', () => {
    const seat = createSeat()
    const card = createMorphCard()
    seat.handCards.push(card)
    const seats = [seat]
    const turnState = createTurnState()
    const definition = { ...getCardSpellDefinition(card), morphCost: undefined }
    const initialMana = { ...seat.manaCounters }

    expect(castSpell(seats, turnState, 1, card.id, definition, {}, [], { morph: true }).ok).toBe(false)
    expect(seat.handCards).toContain(card)
    expect(seat.manaCounters).toEqual(initialMana)
    expect(turnState.stack).toHaveLength(0)
  })

  it('does not turn a face-down creature up when its Morph cost cannot be paid', () => {
    const seat = createSeat()
    const card = {
      ...createMorphCard(),
      isFlipped: true,
      isMorphedFaceDown: true,
    }
    seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    seat.battlefieldCards.push(card)
    const seats = [seat]
    const turnState = createTurnState()

    expect(activateKeywordAbility(seats, turnState, 1, card.id, 'morph').ok).toBe(false)
    expect(card.isMorphedFaceDown).toBe(true)
    expect(card.isFlipped).toBe(true)
    expect(turnState.stack).toHaveLength(0)
  })
})
