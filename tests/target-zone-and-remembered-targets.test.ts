import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC8: remembering a card returned from your graveyard ("If it's a Zombie
// card, draw a card"), and explicit graveyard target-zone declarations.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cemetery Recruitment', 'Keeper of the Cadence', 'Gravedigger', 'Grizzly Bears',
    'Lightning Bolt', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-${id}-a`, id), copy('Island', `deck-${id}-b`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, ids }
}

function recruit(creature: string) {
  const game = table()
  game.seats[0].graveyardCards.push(game.copy(creature, 'returned'))
  const spell = game.copy('Cemetery Recruitment', 'recruitment')
  game.seats[0].handCards.push(spell)
  const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'returned' },
    getBattlefieldTriggeredAbilities)
  expect(cast.ok, cast.error).toBe(true)
  expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
  return game
}

describe('a returned target read later; a target zone restating the origin', () => {
  it('draws a card only when the returned card is a Zombie (Cemetery Recruitment)', () => {
    expect(recruit('Gravedigger').seats[0].handCards).toHaveLength(2)
    expect(recruit('Grizzly Bears').seats[0].handCards).toHaveLength(1)
  })

  it('puts a card from any graveyard on the bottom of its owner\'s library (Keeper of the Cadence)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Keeper of the Cadence', 'keeper'))
    game.seats[1].graveyardCards.push(game.copy('Lightning Bolt', 'their-bolt', 2))
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'keeper', 0, 'their-bolt')
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].graveyardCards).toHaveLength(0)
    expect(game.seats[1].mainDeck.map((card: any) => card.id)).toContain('their-bolt')
  })
})
