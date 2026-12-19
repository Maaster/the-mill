import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LT1: "Search your library for up to two basic land cards, reveal those
// cards, put one onto the battlefield tapped and the other into your hand,
// then shuffle" (Cultivate) and "... Put one into your hand and the other into
// your graveyard. Then shuffle" (Fork in the Road): the first card found goes
// to the first destination, the second to the other.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cultivate', 'Fork in the Road', 'Forest', 'Island', 'Plains', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const find = (cardId: string | null) => {
    const result: any = resolveLandcycling(seats[0], cardId, Math.random, false, state, seats)
    expect(result.ok, result.error).toBe(true)
    return result
  }
  const ids = (zone: string) => seats[0][zone].map((card: any) => card.id)
  return { seats, state, copy, cast, find, ids }
}

describe('split library searches', () => {
  it('puts one land onto the battlefield tapped and the other into your hand (Cultivate)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Forest', 'forest'), game.copy('Grizzly Bears', 'bears'), game.copy('Island', 'island'))
    game.cast('Cultivate', 'cultivate')
    expect(game.seats[0].pendingLandcycling).toMatchObject({ destination: 'battlefieldTapped', reveal: true })
    expect(game.seats[0].pendingLandcycling.candidateCardIds).toEqual(expect.arrayContaining(['forest', 'island']))
    expect(game.seats[0].pendingLandcycling.candidateCardIds).not.toContain('bears')
    expect(game.find('island').moreChoices).toBe(true)
    expect(game.seats[0].pendingLandcycling).toMatchObject({ destination: 'hand' })
    game.find('forest')
    expect(game.seats[0].pendingLandcycling).toBeNull()
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'island')?.rotation).toBe(90)
    expect(game.ids('handCards')).toEqual(['forest'])
    expect(game.ids('mainDeck')).toEqual(['bears'])
  })

  it('puts a single land found onto the battlefield tapped (Cultivate)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Plains', 'plains'), game.copy('Island', 'island'))
    game.cast('Cultivate', 'cultivate')
    game.find('plains')
    game.find(null)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['plains'])
    expect(game.ids('handCards')).toEqual([])
    expect(game.ids('mainDeck')).toEqual(['island'])
  })

  it('puts one land into your hand and the other into your graveyard (Fork in the Road)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Forest', 'forest'), game.copy('Island', 'island'), game.copy('Grizzly Bears', 'bears'))
    game.cast('Fork in the Road', 'fork')
    expect(game.seats[0].pendingLandcycling).toMatchObject({ destination: 'hand' })
    game.find('forest')
    expect(game.seats[0].pendingLandcycling).toMatchObject({ destination: 'graveyard' })
    game.find('island')
    expect(game.ids('handCards')).toEqual(['forest'])
    expect(game.ids('graveyardCards')).toEqual(['island'])
    expect(game.ids('mainDeck')).toEqual(['bears'])
    expect(game.seats[0].battlefieldCards).toEqual([])
  })
})
