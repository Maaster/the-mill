import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KT6: imported Blitz (702.152a) creatures.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Riveteers Requisitioner', 'Night Clubber', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (id: string, choices: any) => {
    const card = seats[0].handCards.find((entry: any) => entry.id === id)
    return castSpell(seats, state, 1, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, choices) as any
  }
  const endStep = () => advanceCombatStep(seats, { ...state, step: 'postcombatMain' }, getBattlefieldTriggeredAbilities) as any
  return { seats, state, copy, cast, endStep }
}

describe('imported Blitz', () => {
  it('is not cast for less than its blitz cost, and cast for its mana cost has no haste and stays', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Riveteers Requisitioner', 'requisitioner'))
    // {1}{R} is its mana cost but not its blitz cost {2}{R}.
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
    expect(game.cast('requisitioner', { blitz: true }).ok).toBe(false)
    expect(game.cast('requisitioner', {}).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const requisitioner = game.seats[0].battlefieldCards[0]
    expect(deriveCardCharacteristics(requisitioner, game.state.continuousEffects, game.seats).keywords).not.toContain('Haste')
    expect(game.endStep().queuedTriggerCount).toBe(0)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['requisitioner'])
  })

  it('casts Riveteers Requisitioner for {2}{R}: haste, sacrificed at the end step, a Treasure and a card', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Riveteers Requisitioner', 'requisitioner'))
    game.seats[0].mainDeck.push(game.copy('Island', 'island'))
    expect(getCardSpellDefinition(game.seats[0].handCards[0])).toMatchObject({ blitzCost: { generic: 2, red: 1 } })
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
    const cast = game.cast('requisitioner', { blitz: true })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const requisitioner = game.seats[0].battlefieldCards.find((card: any) => card.id === 'requisitioner')
    expect(deriveCardCharacteristics(requisitioner, game.state.continuousEffects, game.seats).keywords).toContain('Haste')
    const end = game.endStep()
    expect(end).toMatchObject({ ok: true, queuedTriggerCount: 1, turnState: { step: 'endStep' } })
    // The sacrifice, then its two dies triggers: the Treasure and the blitz draw.
    expect(resolveTopOfStack(game.seats, end.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['requisitioner'])
    expect(end.turnState.stack).toHaveLength(2)
    expect(resolveTopOfStack(game.seats, end.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, end.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Treasure'])
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['island'])
  })

  it('blitzes Night Clubber for {2}{B}: its enters trigger shrinks the opposing creatures, and it has haste', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Night Clubber', 'clubber'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }
    const cast = game.cast('clubber', { blitz: true })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.state.stack).toHaveLength(1)
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const bears = deriveCardCharacteristics(game.seats[1].battlefieldCards[0], game.state.continuousEffects, game.seats)
    expect([bears.power, bears.toughness]).toEqual([1, 1])
    const clubber = game.seats[0].battlefieldCards.find((card: any) => card.id === 'clubber')
    expect(deriveCardCharacteristics(clubber, game.state.continuousEffects, game.seats).keywords).toContain('Haste')
  })
})
