import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LT7: loyalty counters put by an effect ("Put two loyalty counters on a
// planeswalker you control", Settle the Score), and tokens with prowess
// (Monastery Mentor), "This creature can't be blocked." (Sleep with the
// Fishes's Fish) and the Pilot's crew bonus (Defend the Rider).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Settle the Score', 'Monastery Mentor', 'Defend the Rider', 'Expendable Lackey',
    'Ajani Goldmane', 'Grizzly Bears', 'Lightning Bolt', 'Shock'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, id: string, targets: any = {}, choices: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const tokens = (name: string) => seats[0].battlefieldCards.filter((card: any) => card.name === name)
  const traits = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  return { seats, state, copy, resolve, cast, tokens, traits }
}

describe('loyalty counters, and Monk, Fish and Pilot tokens', () => {
  it('puts two loyalty counters on the planeswalker you control (Settle the Score)', () => {
    const game = table()
    const ajani = game.copy('Ajani Goldmane', 'ajani')
    ajani.numberCounter = 4
    game.seats[0].battlefieldCards.push(ajani)
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.cast('Settle the Score', 'settle', { targetCardId: 'bears' })
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(ajani.numberCounter).toBe(6)
    // Removing loyalty counters takes them from its loyalty too.
    expect(adjustPermanentCounter(ajani, 'loyalty', -2)).toBe(-2)
    expect(getCounterAmount(ajani, 'loyalty')).toBe(4)
    expect(ajani.loyaltyCounters).toBeUndefined()
  })

  it('creates Monks with prowess that get +1/+1 when you cast a noncreature spell (Monastery Mentor)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Monastery Mentor', 'mentor'))
    game.cast('Lightning Bolt', 'bolt', { targetSeatId: 2 })
    const [monk] = game.tokens('Monk')
    expect(game.traits(monk)).toMatchObject({ power: 1, toughness: 1 })
    expect(game.traits(monk).keywords).toContain('Prowess')
    game.cast('Shock', 'shock', { targetSeatId: 2 })
    expect(game.tokens('Monk')).toHaveLength(2)
    expect(game.traits(monk)).toMatchObject({ power: 2, toughness: 2 })
  })

  it('creates a Pilot that crews as though its power were 2 greater (Defend the Rider)', () => {
    const game = table()
    game.cast('Defend the Rider', 'defend', {}, { modeIndexes: [1] })
    const [pilot] = game.tokens('Pilot')
    expect(pilot).toMatchObject({ isToken: true, crewPowerBonus: 2 })
    expect(game.traits(pilot)).toMatchObject({ power: 1, toughness: 1 })
  })
})
