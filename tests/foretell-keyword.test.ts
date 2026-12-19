import { describe, expect, it } from 'vitest'
import {
  activateKeywordAbility,
  castSpell,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'

function createSeat(id: number): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 1, blue: 0, black: 0, red: 0, green: 2, colorless: 0 },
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

function createDoomskar() {
  return {
    id: 'doomskar',
    name: 'Doomskar',
    type_line: 'Sorcery',
    scryfall_uri: '',
    imageUrl: '/doomskar.webp',
    keywords: ['Foretell'],
    ownerSeatId: 1,
  }
}

function createCreature(id: string, ownerSeatId: number, keywords: string[] = []) {
  return {
    id,
    name: id,
    type_line: 'Creature — Beast',
    scryfall_uri: '',
    keywords,
    power: '2',
    toughness: '2',
    colors: ['G'],
    ownerSeatId,
    rotation: 0,
    x: 50,
    y: 50,
  }
}

describe('Foretell keyword', () => {
  it('exiles Doomskar face down and allows its Foretell cast on a later turn', () => {
    const caster = createSeat(1)
    const opponent = createSeat(2)
    const doomskar = createDoomskar()
    const creature = createCreature('creature', 2)
    const indestructible = createCreature('indestructible', 2, ['Indestructible'])
    caster.handCards.push(doomskar)
    opponent.battlefieldCards.push(creature, indestructible)
    const seats = [caster, opponent]
    const turnState = createTurnState()
    const definition = getCardSpellDefinition(doomskar)

    expect(activateKeywordAbility(seats, turnState, 1, doomskar.id, 'foretell').ok).toBe(true)
    expect(caster.handCards).toHaveLength(0)
    expect(caster.exileCards[0]).toMatchObject({
      id: doomskar.id,
      isForetoldFaceDown: true,
      foretoldTurnNumber: 1,
    })
    expect(caster.manaCounters).toMatchObject({ white: 0, green: 1 })

    turnState.turnNumber = 2
    caster.manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
    expect(castSpell(
      seats,
      turnState,
      1,
      doomskar.id,
      definition,
      {},
      [],
      { sourceZone: 'foretell' },
    ).ok).toBe(true)
    expect(caster.exileCards).toHaveLength(0)
    expect(turnState.stack[0].cardSnapshot.isForetoldFaceDown).toBeUndefined()
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(opponent.battlefieldCards).toEqual([indestructible])
    expect(caster.graveyardCards).toContainEqual(expect.objectContaining({ id: doomskar.id }))
  })

  it('does not allow a foretold card to be cast during the turn it was exiled', () => {
    const caster = createSeat(1)
    const doomskar = createDoomskar()
    caster.handCards.push(doomskar)
    const seats = [caster]
    const turnState = createTurnState()
    const definition = getCardSpellDefinition(doomskar)

    expect(activateKeywordAbility(seats, turnState, 1, doomskar.id, 'foretell').ok).toBe(true)
    const result = castSpell(
      seats,
      turnState,
      1,
      doomskar.id,
      definition,
      {},
      [],
      { sourceZone: 'foretell' },
    )
    expect(result.ok).toBe(false)
    expect(caster.exileCards[0].isForetoldFaceDown).toBe(true)
    expect(turnState.stack).toHaveLength(0)
  })
})
