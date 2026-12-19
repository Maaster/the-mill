import { afterEach, describe, expect, it } from 'vitest'
import {
  activateKeywordAbility,
  castSpell,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { compiled } from './support/compiled'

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

function registerDefinition(name: string, definition: Record<string, unknown>) {
  const uri = `manual:${name}`
  registeredUris.push(uri)
  return uri
}

describe('Augment, Intensity, and Specialize', () => {
  it('augments a Host creature, adds its printed modifiers, and returns the card if the target leaves', () => {
    const seats = createSeats()
    const augment = {
      id: 'augment-card',
      ownerSeatId: 1,
      name: 'Host Booster',
      type_line: 'Creature — Augment',
      keywords: ['Augment', 'Flying'],
      keywordCosts: { Augment: { generic: 1 } },
      power: '+1',
      toughness: '+2',
    }
    const host: any = {
      id: 'host-card',
      ownerSeatId: 1,
      name: 'Host Creature',
      type_line: 'Creature — Host',
      keywords: [],
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(augment)
    seats[0].battlefieldCards.push(host)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(activateKeywordAbility(seats, state, 1, augment.id, 'augment', host.id).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(host.augmentStack?.map((card) => card.id)).toEqual([augment.id])
    expect(deriveCardCharacteristics(host).power).toBe(3)
    expect(deriveCardCharacteristics(host).toughness).toBe(4)
    expect(deriveCardCharacteristics(host).keywords).toContain('Flying')

    sacrificePermanentForRules(seats, state, host.id)
    expect(seats[0].graveyardCards.map((card) => card.id)).toEqual(['augment-card', 'host-card'])

    const secondAugment = { ...augment, id: 'augment-card-two' }
    const secondHost = { ...host, id: 'host-card-two' }
    seats[0].handCards.push(secondAugment)
    seats[0].battlefieldCards.push(secondHost)
    seats[0].manaCounters.colorless = 1
    state.prioritySeatId = 1
    expect(activateKeywordAbility(seats, state, 1, secondAugment.id, 'augment', secondHost.id).ok).toBe(true)
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(secondHost), 1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.some((card) => card.id === secondAugment.id)).toBe(true)
  })

  it('intensifies all owned cards with the source name across zones and uses the updated value', () => {
    const seats = createSeats()
    const spell = {
      id: 'pulse-on-stack',
      ownerSeatId: 1,
      name: 'Intensity Pulse',
      type_line: 'Sorcery',
      startingIntensity: 2,
    }
    const libraryCopy: any = { ...spell, id: 'pulse-library', startingIntensity: 1 }
    const handCopy: any = { ...spell, id: 'pulse-hand', startingIntensity: 0 }
    const battlefieldCopy: any = { ...spell, id: 'pulse-battlefield', startingIntensity: 0 }
    const graveyardCopy: any = { ...spell, id: 'pulse-graveyard', startingIntensity: 3 }
    const exileCopy: any = { ...spell, id: 'pulse-exile', startingIntensity: 0 }
    const opponentCopy: any = { ...spell, id: 'pulse-opponent', ownerSeatId: 2, startingIntensity: 7 }
    seats[0].handCards.push(spell, handCopy)
    seats[0].mainDeck.push(libraryCopy)
    seats[0].battlefieldCards.push(battlefieldCopy)
    seats[0].graveyardCards.push(graveyardCopy)
    seats[0].exileCards.push(exileCopy)
    seats[1].graveyardCards.push(opponentCopy)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(castSpell(seats, state, 1, spell.id, {
      speed: 'sorcery',
      manaCost: { generic: 1 },
      instructions: [
        // Intensify cards named like this spell, through the engine mark.
        { type: 'effectProgram', program: [{ op: 'mark', mark: 'cardsIntensified',
          data: { cardName: spell.name, ownerSeatId: 1 } }] },
        compiled({ type: 'dealDamage', amount: 'sourceIntensity', targetSeatId: 2 }),
      ],
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(17)
    expect(libraryCopy.intensity).toBe(2)
    expect(handCopy.intensity).toBe(1)
    expect(battlefieldCopy.intensity).toBe(1)
    expect(graveyardCopy.intensity).toBe(4)
    expect(exileCopy.intensity).toBe(1)
    expect(seats[0].graveyardCards.find((card) => card.id === spell.id)?.intensity).toBe(3)
    expect(opponentCopy.intensity).toBeUndefined()
  })

  it('pays Specialize by discarding a card, chooses its color face, and preserves that face across zones', () => {
    const seats = createSeats()
    const uri = registerDefinition('Specialist', {
      specializeFaceIndexes: { white: 2 },
    })
    const faces = Array.from({ length: 6 }, (_, index) => ({
      name: index === 2 ? 'Specialist, White' : `Specialist Face ${index}`,
      type_line: 'Creature — Wizard',
      colors: index === 2 ? ['W'] : ['B'],
      keywords: index === 2 ? ['Flying'] : [],
      power: index === 2 ? '4' : '2',
      toughness: index === 2 ? '4' : '2',
    }))
    const source: any = {
      id: 'specialist-card',
      ownerSeatId: 1,
      name: 'Specialist',
      scryfall_uri: uri,
      type_line: 'Creature — Wizard',
      keywords: ['Specialize'],
      keywordCosts: { Specialize: { generic: 2 } },
      card_faces: faces,
      power: '2',
      toughness: '2',
    }
    const discard = {
      id: 'two-color-discard',
      ownerSeatId: 1,
      name: 'Two-color card',
      type_line: 'Creature',
      colors: ['W', 'B'],
    }
    seats[0].battlefieldCards.push(source)
    seats[0].handCards.push(discard)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(activateKeywordAbility(
      seats, state, 1, source.id, 'specialize', undefined, [], [], undefined, [], discard.id, 'white',
    ).ok).toBe(true)
    expect(source.specializePending).toBe(true)
    expect(seats[0].graveyardCards).toContain(discard)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(source.specializeFaceIndex).toBe(2)
    expect(source.name).toBe('Specialist, White')
    expect(source.keywords).toEqual(['Flying'])
    expect(deriveCardCharacteristics(source).power).toBe(4)

    sacrificePermanentForRules(seats, state, source.id)
    expect(seats[0].graveyardCards.find((card) => card.id === source.id)?.specializeFaceIndex).toBe(2)
  })

  it('does not specialize a new battlefield object after the source leaves and returns', () => {
    const seats = createSeats()
    const source: any = {
      id: 'specialist-returned',
      ownerSeatId: 1,
      name: 'Returning Specialist',
      type_line: 'Creature — Wizard',
      keywords: ['Specialize'],
      keywordCosts: { Specialize: { generic: 2 } },
      card_faces: Array.from({ length: 6 }, (_, index) => ({
        name: `Returning Specialist ${index}`,
        type_line: 'Creature — Wizard',
        colors: ['W'],
        keywords: [],
        power: '2',
        toughness: '2',
      })),
      power: '2',
      toughness: '2',
    }
    const discard = {
      id: 'specialize-discard',
      ownerSeatId: 1,
      name: 'White Card',
      type_line: 'Creature',
      colors: ['W'],
    }
    seats[0].battlefieldCards.push(source)
    seats[0].handCards.push(discard)
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(activateKeywordAbility(
      seats, state, 1, source.id, 'specialize', undefined, [], [], undefined, [], discard.id, 'white',
    ).ok).toBe(true)

    sacrificePermanentForRules(seats, state, source.id)
    expect(source.specializePending).toBeUndefined()
    seats[0].graveyardCards.splice(seats[0].graveyardCards.indexOf(source), 1)
    seats[0].battlefieldCards.push(source)

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(source.specializeFaceIndex).toBeUndefined()
    expect(source.specializePending).toBeUndefined()
  })
})
