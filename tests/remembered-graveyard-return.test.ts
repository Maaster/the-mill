import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC5: a card returned from your graveyard, read by a later step ("damage
// equal to that card's mana value"), and "put target enchantment on the
// bottom of its owner's library".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Volcanic Vision', 'Mystic Repeal', 'Lava Axe', 'Grizzly Bears', 'Colossal Dreadmaw',
    'Pacifism', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, state, copy, cast }
}

describe('a card returned from your graveyard, read by a later step', () => {
  it('deals damage equal to the returned card\'s mana value to each opponent\'s creature (Volcanic Vision)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Lava Axe', 'axe'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2), game.copy('Colossal Dreadmaw', 'dreadmaw', 2))
    game.cast('Volcanic Vision', 'vision', { targetCardId: 'axe' })
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['axe'])
    // Lava Axe's mana value is 5: the Bears die, the 6/6 Dreadmaw has 5 damage.
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'dreadmaw').damageMarked).toBe(5)
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(['vision'])
  })

  it('puts the target enchantment on the bottom of its owner\'s library (Mystic Repeal)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Pacifism', 'pacifism', 2))
    game.cast('Mystic Repeal', 'repeal', { targetCardId: 'pacifism' })
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    expect(game.seats[1].mainDeck.map((card: any) => card.id)).toContain('pacifism')
  })
})
