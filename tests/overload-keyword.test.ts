import { describe, expect, it } from 'vitest'
import { castSpell, resolveTopOfStack } from '../server/rules-engine.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 3, green: 3, colorless: 0 },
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

function createMortarsCard() {
  return {
    id: 'mizzium-mortars',
    name: 'Mizzium Mortars',
    type_line: 'Sorcery',
    scryfall_uri: 'https://scryfall.com/card/rtr/122/mizzium-mortars',
    imageUrl: '/mizzium-mortars.webp',
    keywords: ['Overload'],
    ownerSeatId: 1,
  }
}

function createCreature(id: string, ownerSeatId: number): any {
  return {
    id,
    name: id,
    type_line: 'Creature — Beast',
    scryfall_uri: '',
    keywords: [],
    power: '2',
    toughness: '5',
    colors: ['G'],
    ownerSeatId,
    rotation: 0,
    x: 50,
    y: 50,
  }
}

describe('Overload keyword', () => {
  it('casts Mizzium Mortars for its Overload cost without selecting a target', () => {
    const caster = createSeat(1)
    const opponent = createSeat(2)
    const card = createMortarsCard()
    const firstCreature = createCreature('first-creature', 2)
    const secondCreature = createCreature('second-creature', 2)
    caster.handCards.push(card)
    opponent.battlefieldCards.push(firstCreature, secondCreature)
    const seats = [caster, opponent]
    const turnState = createTurnState()
    const definition = getCardSpellDefinition(card)

    expect(definition?.overloadCost).toEqual({ red: 3, generic: 3 })
    expect(castSpell(seats, turnState, 1, card.id, definition, {}, [], { overload: true }).ok).toBe(true)
    expect(caster.manaCounters).toMatchObject({ red: 0, green: 0 })
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(firstCreature.damageMarked).toBe(4)
    expect(secondCreature.damageMarked).toBe(4)
  })

  it('retains the normal targeted effect when Overload is not chosen', () => {
    const caster = createSeat(1)
    const opponent = createSeat(2)
    const card = createMortarsCard()
    const ownCreature = createCreature('own-creature', 1)
    const firstCreature = createCreature('first-creature', 2)
    const secondCreature = createCreature('second-creature', 2)
    caster.handCards.push(card)
    caster.battlefieldCards.push(ownCreature)
    opponent.battlefieldCards.push(firstCreature, secondCreature)
    const seats = [caster, opponent]
    const turnState = createTurnState()
    const definition = getCardSpellDefinition(card)

    expect(castSpell(
      seats,
      turnState,
      1,
      card.id,
      definition,
      { targetCardId: firstCreature.id },
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(firstCreature.damageMarked).toBe(4)
    expect(secondCreature.damageMarked).toBeUndefined()
  })

  it('requires the normal mode to target an opponent-controlled creature', () => {
    const caster = createSeat(1)
    const ownCreature = createCreature('own-creature', 1)
    const card = createMortarsCard()
    caster.handCards.push(card)
    caster.battlefieldCards.push(ownCreature)
    const seats = [caster, createSeat(2)]
    const turnState = createTurnState()

    expect(castSpell(
      seats,
      turnState,
      1,
      card.id,
      getCardSpellDefinition(card),
      { targetCardId: ownCreature.id },
    )).toMatchObject({ ok: false })
    expect(caster.manaCounters).toMatchObject({ red: 3, green: 3 })
    expect(turnState.stack).toHaveLength(0)
  })
})
