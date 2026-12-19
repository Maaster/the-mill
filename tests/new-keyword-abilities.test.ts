import { describe, expect, it } from 'vitest'
import { castSpell, resolveTopOfStack } from '../server/rules-engine.mjs'
import {
  getCardSpellDefinition,
  getCardSpellSummary,
} from '../server/card-rules.mjs'
import { compiled } from './support/compiled'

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

function createSpell(id: string, keywords: string[], type_line = 'Sorcery') {
  return { id, name: id, type_line, keywords, ownerSeatId: 1 }
}

describe('Aftermath, Entwine, Escalate, Fuse, and Cleave', () => {
  it('casts Aftermath from the graveyard for its second-half effect and exiles it', () => {
    const seats = createSeats()
    const card = createSpell('aftermath', ['Aftermath'])
    seats[0].graveyardCards.push(card)
    seats[0].manaCounters.red = 1
    const state = createTurnState()

    expect(castSpell(seats, state, 1, card.id, {
      speed: 'sorcery',
      manaCost: { generic: 0 },
      aftermathCost: { red: 1 },
      instructions: [],
      aftermathInstructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 3 })],
    }, {}, [], { sourceZone: 'aftermath' }).ok).toBe(true)
    expect(seats[0].manaCounters.red).toBe(0)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(23)
    expect(seats[0].exileCards).toContainEqual(expect.objectContaining({ id: card.id }))
  })

  it('adds all selected modes when its Entwine cost is paid', () => {
    const seats = createSeats()
    const card = createSpell('entwine', ['Entwine'])
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(castSpell(seats, state, 1, card.id, {
      speed: 'sorcery',
      manaCost: { generic: 1 },
      entwineCost: { generic: 1 },
      instructions: [],
      modes: [
        { label: 'First mode', instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })] },
        { label: 'Second mode', instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 2 })] },
      ],
    }, {}, [], { entwine: true }).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(23)
  })

  it('pays Escalate per additional mode and applies only the selected modes', () => {
    const seats = createSeats()
    const card = createSpell('escalate', ['Escalate'])
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(castSpell(seats, state, 1, card.id, {
      speed: 'sorcery',
      manaCost: { generic: 1 },
      escalateCost: { generic: 1 },
      instructions: [],
      modes: [
        { label: 'First mode', instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })] },
        { label: 'Second mode', instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 2 })] },
        { label: 'Third mode', instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 3 })] },
      ],
    }, {}, [], { modeIndexes: [0, 2] }).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(24)
  })

  it('combines both halves of a Fuse split card when Fuse is chosen', () => {
    const seats = createSeats()
    const card = createSpell('fuse', ['Fuse'], 'Instant // Sorcery')
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(castSpell(seats, state, 1, card.id, {
      speed: 'instant',
      manaCost: { generic: 1 },
      fuseCost: { generic: 1 },
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
      fuseInstructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 2 })],
    }, {}, [], { fuse: true }).ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(23)
  })

  it('uses Cleave cost and replaces the spell instructions', () => {
    const seats = createSeats()
    const card = createSpell('cleave', ['Cleave'])
    seats[0].handCards.push(card)
    seats[0].manaCounters.red = 1
    const state = createTurnState()

    expect(castSpell(seats, state, 1, card.id, {
      speed: 'sorcery',
      manaCost: { generic: 0 },
      cleaveCost: { red: 1 },
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
      cleaveInstructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 4 })],
    }, {}, [], { cleave: true }).ok).toBe(true)
    expect(seats[0].manaCounters.red).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(24)
  })

  it('exposes structured mode labels and costs to the casting UI', () => {
    const cardName = 'Mode summary test'
    const definitionKey = `manual:${cardName}`
    const card = { id: 'mode-summary', name: cardName, type_line: 'Sorcery', keywords: ['Entwine'] }

    try {
      expect(getCardSpellDefinition(card)?.modes).toHaveLength(2)
      expect(getCardSpellSummary(card)).toMatchObject({
        entwineCost: { generic: 2 },
        aftermathCost: { blue: 1 },
        aftermathTargetKind: 'creature',
        modes: [{ label: 'First mode' }, { label: 'Second mode' }],
      })
    } finally {
    }
  })
})
