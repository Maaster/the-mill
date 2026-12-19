import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MZ6: "When this creature enters, you take the initiative" and "recruit"
// (draw a card, then discard a card; a nonland card discarded makes a 1/1
// white Human Soldier).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Aarakocra Sneak', 'Patient Instructor', 'Forest', 'Grizzly Bears'])
})

function table(library: string[] = ['Forest', 'Forest', 'Forest']) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: library.map((name, index) => copy(name, `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const enter = (name: string, id: string) => {
    seats[0].battlefieldCards.push(copy(name, id))
    const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, copy, enter }
}

describe('the initiative and recruit', () => {
  it('takes the initiative as it enters (Aarakocra Sneak)', () => {
    const game = table()
    expect(game.state.initiativeSeatId ?? null).toBeNull()
    game.enter('Aarakocra Sneak', 'sneak')
    expect(game.state.initiativeSeatId).toBe(1)
    // Taking the initiative ventures into Undercity (725.2).
    expect(game.state.stack.map((item: any) => item.label)).toEqual(['The Initiative'])
  })

  it('makes a Human Soldier when a nonland card is discarded (Patient Instructor)', () => {
    const game = table(['Grizzly Bears'])
    game.seats[0].handCards.push(game.copy('Forest', 'hand-forest'))
    game.enter('Patient Instructor', 'instructor')
    expect(game.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['deck-1-0', 'hand-forest'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'deck-1-0' }).ok).toBe(true)
    const tokens = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Human Soldier')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ power: 1, toughness: 1 })
  })

  it('makes no token when a land is discarded (Patient Instructor)', () => {
    const game = table(['Grizzly Bears'])
    game.seats[0].handCards.push(game.copy('Forest', 'hand-forest'))
    game.enter('Patient Instructor', 'instructor')
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'hand-forest' }).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Human Soldier')).toHaveLength(0)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['hand-forest'])
  })
})
