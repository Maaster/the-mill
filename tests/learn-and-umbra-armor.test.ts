import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EB5: Learn as "you may discard a card. If you do, draw a card" (701.48a; no
// cards outside the game), and Umbra armor on imported Auras (702.89a).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Pop Quiz', 'Eyetwitch', 'Boar Umbra', 'Murder', 'Grizzly Bears', 'Island', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-a-${id}`, id), copy('Island', `deck-b-${id}`, id), copy('Island', `deck-c-${id}`, id)],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const choose = (answer: Record<string, unknown>) => resolvePendingKeywordChoice(seats, state, 1, answer) as any
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, cast, resolve, choose, ids }
}

describe('learn', () => {
  it('draws a card, then may discard a card to draw a card (Pop Quiz)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Forest', 'forest'))
    game.cast('Pop Quiz', 'quiz')
    game.resolve()
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    const answered = game.choose({ value: 'forest' })
    expect(answered.ok, answered.error).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['forest', 'quiz'])
    // One card drawn by the spell, one for the discard.
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[0].mainDeck).toHaveLength(1)
  })

  it('may do nothing (Pop Quiz)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Forest', 'forest'))
    game.cast('Pop Quiz', 'quiz')
    game.resolve()
    expect(game.choose({ value: 'decline' }).ok).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['quiz'])
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[0].mainDeck).toHaveLength(2)
  })

  it('learns when the creature dies (Eyetwitch)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Eyetwitch', 'eyetwitch'))
    game.seats[0].handCards.push(game.copy('Forest', 'forest'))
    game.cast('Murder', 'murder', { targetCardId: 'eyetwitch' })
    game.resolve()
    game.resolve()
    expect(game.choose({ value: 'forest' }).ok).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['eyetwitch', 'forest', 'murder'])
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})

describe('Umbra armor', () => {
  const enchanted = () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.cast('Boar Umbra', 'umbra', { targetCardId: 'bears' })
    game.resolve()
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'umbra')?.attachedToCardId).toBe('bears')
    return game
  }

  it('destroys the Aura instead when the enchanted creature would be destroyed (Boar Umbra)', () => {
    const game = enchanted()
    game.cast('Murder', 'murder', { targetCardId: 'bears' })
    game.resolve()
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bears'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['murder', 'umbra'])
  })

  it('removes lethal damage and destroys the Aura instead (Boar Umbra)', () => {
    const game = enchanted()
    const bears = game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears')
    bears.damageMarked = 6
    performStateBasedActions(game.seats, game.state)
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bears'])
    expect(bears.damageMarked).toBe(0)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['umbra'])
  })
})
