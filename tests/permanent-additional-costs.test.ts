import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PA1: a creature spell's "As an additional cost to cast this spell, discard a
// card / tap two untapped artifacts, creatures, and/or lands you control".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Mardu Outrider', "Warlord's Elite", 'Headless Skaab', 'Grizzly Bears', 'Plains'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, payments?: { cardIds: string[] }[]) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities,
      payments ? { costs: { payments } } : {}) as any
  }
  return { seats, state, copy, cast }
}

describe('additional costs of creature spells', () => {
  it('discards the chosen card as it is cast (Mardu Outrider)', () => {
    const unpaid = table()
    expect(unpaid.cast('Mardu Outrider').ok).toBe(false)

    const game = table()
    game.seats[0].handCards.push(game.copy('Grizzly Bears', 'fodder'))
    const response = game.cast('Mardu Outrider', [{ cardIds: ['fodder'] }])
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['fodder'])
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['spell'])
  })

  it('taps two untapped permanents you control as it is cast (Warlord\'s Elite)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Plains', 'land-1'), game.copy('Grizzly Bears', 'bears'))
    const response = game.cast("Warlord's Elite", [{ cardIds: ['land-1', 'bears'] }])
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.rotation === 90).map((card: any) => card.id).sort())
      .toEqual(['bears', 'land-1'])
  })

  it('exiles a creature card from your graveyard and enters tapped (Headless Skaab)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'dead'))
    const response = game.cast('Headless Skaab', [{ cardIds: ['dead'] }])
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(['dead'])
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'spell').rotation).toBe(90)
  })
})
