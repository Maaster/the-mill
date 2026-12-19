import { afterEach, describe, expect, it } from 'vitest'
import { compiled } from './support/compiled'
import {
  activateKeywordAbility,
  castSpell,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { declareAttacker, declareBlocker, resolveCombatDamage } from '../server/combat-rules.mjs'
import {
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'

const registeredUris: string[] = []

afterEach(() => {
  registeredUris.length = 0
})

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    mainDeck: [],
    handCards: [],
    graveyardCards: [],
    exileCards: [],
    battlefieldCards: [],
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

function registerDefinition(name: string, definition: Record<string, unknown>) {
  const uri = `manual:${name}`
  registeredUris.push(uri)
  return uri
}

function cardWithDefinition(
  id: string,
  name: string,
  uri: string,
  overrides: Record<string, unknown> = {},
) {
  return { id, name, scryfall_uri: uri, ownerSeatId: 1, ...overrides }
}

describe('Banding, Tiered, Power-up, and Teamwork', () => {
  it('joins attackers into a band and shares blockers across the band', () => {
    const seats = createSeats()
    const bandingCreature = {
      id: 'bander',
      name: 'Bander',
      type_line: 'Creature — Test',
      power: '2',
      toughness: '2',
      keywords: ['Banding'],
      rotation: 0,
    }
    const ordinaryCreature = {
      ...bandingCreature,
      id: 'ordinary',
      name: 'Ordinary',
      keywords: [],
    }
    const thirdOrdinaryCreature = {
      ...ordinaryCreature,
      id: 'third-ordinary',
      name: 'Third Ordinary',
    }
    const blocker = {
      ...bandingCreature,
      id: 'blocker',
      name: 'Blocker',
      power: '3',
      toughness: '3',
      keywords: [],
    }
    seats[0].battlefieldCards.push(bandingCreature, ordinaryCreature, thirdOrdinaryCreature)
    seats[1].battlefieldCards.push(blocker)
    const state = createTurnState({
      step: 'declareAttackers',
      attackers: [],
      blockers: [],
    })

    expect(declareAttacker(seats, state, 1, 'bander', 2).ok).toBe(true)
    expect(declareAttacker(seats, state, 1, 'ordinary', 2, undefined, 'bander').ok).toBe(true)
    expect(state.attackers.map((attack) => attack.bandId)).toEqual(['bander', 'bander'])
    expect(declareAttacker(seats, state, 1, 'third-ordinary', 2, undefined, 'bander')).toMatchObject({
      ok: false,
      error: 'An attacking band needs one or more creatures with Banding and at most one without.',
    })

    state.step = 'declareBlockers'
    expect(declareBlocker(seats, state, 2, 'blocker', 'ordinary')).toEqual({ ok: true })
    state.step = 'combatDamage'
    const damage = resolveCombatDamage(seats, state)

    expect(damage.ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(20)
  })

  it('adds only the selected Tiered mode cost and rejects multiple modes', () => {
    const seats = createSeats()
    const name = 'Tiered Test Spell'
    const uri = registerDefinition(name, {
      spell: {
        speed: 'sorcery',
        instructions: [],
        manaCost: { generic: 1 },
        modes: [
          { label: 'First mode', cost: { red: 1 }, instructions: [] },
          { label: 'Second mode', cost: { blue: 1, generic: 2 }, instructions: [] },
        ],
      },
    })
    const card = cardWithDefinition('tiered-spell', name, uri, {
      type_line: 'Sorcery',
      keywords: ['Tiered'],
    })
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 3
    seats[0].manaCounters.blue = 1
    const state = createTurnState()
    const definition = getCardSpellDefinition(card)

    expect(definition?.tiered).toBe(true)
    const cast = castSpell(seats, state, 1, card.id, definition, {}, [], {
      sourceZone: 'hand',
      modeIndexes: [1],
    })
    expect(cast.error).toBeUndefined()
    expect(cast.ok).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ colorless: 0, blue: 0 })

    const invalidSeats = createSeats()
    const invalidCard = cardWithDefinition('tiered-invalid', name, uri, {
      type_line: 'Sorcery',
      keywords: ['Tiered'],
    })
    invalidSeats[0].handCards.push(invalidCard)
    const invalidState = createTurnState()
    expect(castSpell(invalidSeats, invalidState, 1, invalidCard.id, definition, {}, [], {
      sourceZone: 'hand',
      modeIndexes: [0, 1],
    })).toMatchObject({ ok: false })
  })

  it('taps the chosen Teamwork creatures and gates conditional spell effects', () => {
    const seats = createSeats()
    const name = 'Teamwork Test Spell'
    const uri = registerDefinition(name, {
      spell: {
        speed: 'sorcery',
        // "If this spell's Teamwork cost was paid" through the engine fact.
        instructions: [{ type: 'effectProgram', program: [{ do: 'if', condition: { fact: 'teamworkPaid' },
          then: [{ op: 'draw', players: 'you', amount: 1 }] }] }],
        manaCost: { generic: 1 },
      },
    })
    const card = cardWithDefinition('teamwork-spell', name, uri, {
      type_line: 'Sorcery',
      keywords: ['Teamwork'],
      keywordValues: { Teamwork: 3 },
    })
    const creature = {
      id: 'teamwork-creature',
      name: 'Teamwork Creature',
      type_line: 'Creature — Test',
      power: '3',
      toughness: '3',
      keywords: [],
      rotation: 0,
    }
    seats[0].handCards.push(card)
    seats[0].battlefieldCards.push(creature)
    seats[0].mainDeck.push({ id: 'teamwork-draw', name: 'Drawn card' })
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    const definition = getCardSpellDefinition(card)

    expect(definition?.teamwork).toBe(3)
    const cast = castSpell(seats, state, 1, card.id, definition, {}, [], {
      sourceZone: 'hand',
      teamworkCardIds: [creature.id],
    })
    expect(cast.error).toBeUndefined()
    expect(cast.ok).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(cast.stackObject.cardSnapshot.teamworkPaid).toBe(true)

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.some((handCard) => handCard.id === 'teamwork-draw')).toBe(true)
  })

  it('reduces Power-up cost by the permanent mana cost and allows one activation', () => {
    const seats = createSeats()
    const name = 'Power-up Test Creature'
    const sourceId = 'power-up-source'
    const uri = registerDefinition(name, {
      spell: {
        speed: 'sorcery',
        permanentType: 'creature',
        manaCost: { generic: 1, red: 1 },
        instructions: [],
      },
      keywordAbilities: {
        powerUp: {
          keyword: 'Power-up',
          sourceZone: 'battlefield',
          manaCost: { generic: 3, red: 2 },
          instructions: [{
            type: 'addPlusOneCounters',
            targetCardId: sourceId,
            amount: 1,
          }],
        },
      },
    })
    const source: any = cardWithDefinition(sourceId, name, uri, {
      type_line: 'Creature — Test',
      power: '2',
      toughness: '2',
      keywords: ['Power-up'],
      enteredTurnNumber: 1,
      rotation: 0,
      plusOneCounters: 0,
    })
    seats[0].battlefieldCards.push(source)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(getCardKeywordAbilitySummary(source)?.powerUp?.used).toBe(false)
    const activation = activateKeywordAbility(seats, state, 1, sourceId, 'powerUp')
    expect(activation.ok).toBe(true)
    expect(source.powerUpUsed).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(source.plusOneCounters).toBe(1)

    state.prioritySeatId = 1
    expect(activateKeywordAbility(seats, state, 1, sourceId, 'powerUp')).toMatchObject({
      ok: false,
      error: 'This permanent has already activated Power-up.',
    })
  })
})
