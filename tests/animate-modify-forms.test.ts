import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AN2: Animate without a type change: base power and toughness (layer 7b),
// colors (layer 5) and keywords until end of turn.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Diminish', 'Cerulean Wisps', 'Hill Giant', 'Forest', 'Ancient Kavu', 'Singe'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0,
    damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [copy('Forest', `forest-${id}`)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const giant = copy('Hill Giant', 'giant')
  seats[0].battlefieldCards.push(giant)
  const cast = (name: string) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'giant' })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const characteristics = () => deriveCardCharacteristics(giant, state.continuousEffects, seats, state)
  return { seats, state, giant, cast, characteristics, copy }
}

describe('animate without a type change', () => {
  it('sets base power and toughness; counters still apply (Diminish)', () => {
    const game = table()
    game.giant.plusOneCounters = 1
    game.cast('Diminish')
    expect(game.characteristics()).toMatchObject({ power: 2, toughness: 2 })
  })

  it('makes the creature blue until end of turn (Cerulean Wisps)', () => {
    const game = table()
    game.cast('Cerulean Wisps')
    expect(game.characteristics().colors).toEqual(['U'])
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('makes the target of a later step black (Singe)', () => {
    const game = table()
    game.cast('Singe')
    expect(game.characteristics().colors).toEqual(['B'])
    expect(game.giant.damageMarked).toBe(1)
  })

  it('makes the source colorless until end of turn (Ancient Kavu)', () => {
    const game = table()
    const kavu = game.copy('Ancient Kavu', 'kavu')
    game.seats[0].battlefieldCards.push(kavu)
    const response: any = activateLandAbility(game.seats, game.state, 1, 'kavu', 0)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(deriveCardCharacteristics(kavu, game.state.continuousEffects, game.seats, game.state).colors).toEqual([])
  })
})
