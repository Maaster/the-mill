import { describe, expect, it } from 'vitest'
import { activateKeywordAbility } from '../server/rules-engine.mjs'
import { getCardKeywordAbilitySummary } from '../server/card-rules.mjs'
import { resolveTopOfStack } from '../server/rules-engine.mjs'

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
    manaCounters: { white: 0, blue: 1, black: 0, red: 0, green: 1, colorless: 0 },
  }
}

function createAttacker() {
  return {
    id: 'attacker',
    name: 'Attacking creature',
    type_line: 'Creature — Beast',
    scryfall_uri: '',
    keywords: [],
    power: '2',
    toughness: '2',
    colors: ['G'],
    ownerSeatId: 1,
    rotation: 0,
    x: 50,
    y: 50,
  }
}

function createNinjaCard() {
  return {
    id: 'ninja-of-the-deep-hours',
    name: 'Ninja of the Deep Hours',
    type_line: 'Creature — Human Ninja',
    scryfall_uri: '',
    keywords: ['Ninjutsu'],
    power: '2',
    toughness: '2',
    colors: ['U'],
    ownerSeatId: 1,
    rotation: 0,
    x: 50,
    y: 50,
  }
}

function createTurnState(blockersFinalized = true): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    prioritySeatId: 1,
    rulesEnabled: true,
    step: 'declareBlockers',
    attackersFinalized: true,
    blockersFinalized,
    attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
    blockers: [],
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
  }
}

describe('Ninjutsu keyword', () => {
  it('returns an unblocked attacker and puts the Ninja tapped and attacking', () => {
    const caster = createSeat(1)
    const opponent = createSeat(2)
    const attacker = createAttacker()
    const ninja = createNinjaCard()
    caster.handCards.push(ninja)
    caster.battlefieldCards.push(attacker)
    const seats = [caster, opponent]
    const turnState = createTurnState()

    expect(getCardKeywordAbilitySummary(ninja, seats)?.ninjutsu).toMatchObject({
      keyword: 'Ninjutsu',
      sourceZone: 'hand',
      manaCost: { blue: 1, generic: 1 },
    })
    expect(activateKeywordAbility(seats, turnState, 1, ninja.id, 'ninjutsu', attacker.id).ok).toBe(true)
    expect(caster.handCards).toContain(attacker)
    expect(caster.handCards).toContain(ninja)
    expect(caster.battlefieldCards).not.toContain(attacker)
    expect(turnState.stack).toHaveLength(1)
    expect(turnState.attackers).toHaveLength(0)
    expect(resolveTopOfStack(seats, turnState).ok).toBe(true)
    expect(caster.battlefieldCards).toContainEqual(expect.objectContaining({
      id: ninja.id,
      rotation: 90,
    }))
    expect(turnState.attackers).toEqual([{ cardId: ninja.id, defenderSeatId: 2 }])
    expect(turnState.stack).toHaveLength(0)
    expect(caster.manaCounters).toMatchObject({ blue: 0, green: 0 })
  })

  it('rejects Ninjutsu before blockers are finalized without spending mana', () => {
    const caster = createSeat(1)
    const opponent = createSeat(2)
    const attacker = createAttacker()
    const ninja = createNinjaCard()
    caster.handCards.push(ninja)
    caster.battlefieldCards.push(attacker)
    const seats = [caster, opponent]
    const turnState = createTurnState(false)
    const initialMana = { ...caster.manaCounters }

    expect(activateKeywordAbility(seats, turnState, 1, ninja.id, 'ninjutsu', attacker.id).ok).toBe(false)
    expect(caster.handCards).toContain(ninja)
    expect(caster.battlefieldCards).toContain(attacker)
    expect(caster.manaCounters).toEqual(initialMana)
  })
})
