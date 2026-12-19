import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LT4: "When this creature enters, target opponent creates three 2/2 white
// Knight creature tokens with first strike" (Hunted Dragon), "you and target
// opponent each create a tapped Powerstone token" (Thran Spider), and "add one
// mana of any color" as a trigger resolves (Lotus Cobra, Quirion Sentinel).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hunted Dragon', 'Thran Spider', 'Lotus Cobra', 'Quirion Sentinel', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const enter = (name: string, id: string) => {
    seats[0].battlefieldCards.push(copy(name, id))
    const events = [{ type: 'permanent-entered', cardId: id, seatId: 1, typeLine: cards.get(name).type_line }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  }
  const options = () => state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value) ?? []
  const answer = (value: string) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value })
    expect(answered.ok, answered.error).toBe(true)
  }
  const tokens = (seat: any, name: string) => seat.battlefieldCards.filter((card: any) => card.name === name)
  return { seats, state, copy, resolve, enter, options, answer, tokens }
}

describe('tokens another player creates, and mana of any color', () => {
  it('has the target opponent create three Knights (Hunted Dragon)', () => {
    const game = table()
    game.enter('Hunted Dragon', 'dragon')
    const opponent = game.options().find((value: string) => value.includes('3'))
    expect(game.options()).toHaveLength(2)
    game.answer(opponent)
    game.resolve()
    const knights = game.tokens(game.seats[2], 'Knight')
    expect(knights).toHaveLength(3)
    expect(knights[0]).toMatchObject({ isToken: true, power: 2, toughness: 2 })
    expect(knights[0].keywords).toEqual(['First Strike'])
    expect(game.tokens(game.seats[0], 'Knight')).toHaveLength(0)
    expect(game.tokens(game.seats[1], 'Knight')).toHaveLength(0)
  })

  it('has you and the target opponent each create a tapped Powerstone (Thran Spider)', () => {
    const game = table()
    game.enter('Thran Spider', 'spider')
    game.answer(game.options().find((value: string) => value.includes('2')))
    game.resolve()
    for (const seat of [game.seats[0], game.seats[1]]) {
      const [powerstone] = game.tokens(seat, 'Powerstone')
      expect(powerstone).toMatchObject({ isToken: true, rotation: 90 })
    }
    expect(game.tokens(game.seats[2], 'Powerstone')).toHaveLength(0)
  })

  it('adds one mana of the color chosen when a land enters (Lotus Cobra) or it enters (Quirion Sentinel)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Lotus Cobra', 'cobra'))
    game.enter('Forest', 'forest')
    game.resolve()
    expect(game.options()).toEqual(['W', 'U', 'B', 'R', 'G'])
    game.answer('U')
    game.resolve()
    expect(game.seats[0].manaCounters).toMatchObject({ blue: 1, green: 0 })
    game.enter('Quirion Sentinel', 'sentinel')
    game.resolve()
    game.answer('B')
    game.resolve()
    expect(game.seats[0].manaCounters).toMatchObject({ blue: 1, black: 1 })
  })
})
