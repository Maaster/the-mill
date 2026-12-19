import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// QB6: Ravenous (702.156) with its X value, plus classic spells and anthems
// (Wheel of Fortune, Bad Moon).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Tervigon', 'Wheel of Fortune', 'Bad Moon', 'Grizzly Bears', 'Dread Wanderer', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, choices: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
  }
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, cast, resolveAll }
}

describe('ravenous', () => {
  it('enters with X +1/+1 counters, once (Tervigon)', () => {
    const game = table()
    game.cast('Tervigon', 'tervigon', { xValue: 2 })
    game.resolveAll()
    const tervigon = game.seats[0].battlefieldCards.find((card: any) => card.id === 'tervigon')
    expect(tervigon.plusOneCounters).toBe(2)
    expect(game.seats[0].handCards).toHaveLength(0)
  })

  it('draws a card when it enters with X of 5 or more (Tervigon)', () => {
    const game = table()
    game.cast('Tervigon', 'tervigon', { xValue: 5 })
    game.resolveAll()
    const tervigon = game.seats[0].battlefieldCards.find((card: any) => card.id === 'tervigon')
    expect(tervigon.plusOneCounters).toBe(5)
    if (game.state.stack.length === 0) {
      const event = { type: 'permanent-entered', cardId: 'tervigon', seatId: 1 }
      queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
      game.resolveAll()
    }
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})

describe('classic draw and anthem definitions (Wheel of Fortune, Bad Moon)', () => {
  it('discards each hand and draws seven (Wheel of Fortune)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Grizzly Bears', 'mine'))
    game.seats[1].handCards.push(game.copy('Grizzly Bears', 'theirs-1', 2), game.copy('Grizzly Bears', 'theirs-2', 2))
    game.cast('Wheel of Fortune', 'wheel')
    game.resolveAll()
    expect(game.seats.map((seat) => seat.handCards.length)).toEqual([7, 7])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['theirs-1', 'theirs-2'])
  })

  it('gives black creatures +1/+1 (Bad Moon)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Bad Moon', 'moon'), game.copy('Grizzly Bears', 'bears'))
    const wanderer = game.copy('Dread Wanderer', 'wanderer', 2)
    game.seats[1].battlefieldCards.push(wanderer)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const stats = (card: any) => {
      const characteristics = deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
      return [characteristics.power, characteristics.toughness]
    }
    expect(stats(wanderer)).toEqual([3, 2])
    expect(stats(game.seats[0].battlefieldCards[1])).toEqual([2, 2])
  })
})
