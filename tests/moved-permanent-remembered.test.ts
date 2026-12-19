import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZP3: "return up to one other target creature you control to its owner's
// hand. If it was a Soldier, ..." (remembered moved permanent / LKI): the
// moved permanent, read as it last existed on the battlefield.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Zephyr Sentinel', 'Sunpearl Kirin', 'Hotshot Investigators', 'Nurturing Pixie',
    'Elite Vanguard', 'Grizzly Bears', 'Sol Ring', 'Forest'])
})

// You (seat 1) control an Elite Vanguard (a Soldier) and a Grizzly Bears; the
// opponent (seat 2) controls a Grizzly Bears.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: id === 1 ? [copy('Elite Vanguard', 'vanguard', 1), copy('Grizzly Bears', 'bears-1', 1)]
      : [copy('Grizzly Bears', 'bears-2', 2)],
    graveyardCards: [], exileCards: [], mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // The creature enters under your control; its enters trigger asks for its target.
  const enter = (name: string, id: string, targetIds: string[]) => {
    const source = copy(name, id, 1)
    seats[0].battlefieldCards.push(source)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects' })
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { cardIds: targetIds })
    expect(answered.ok, answered.error).toBe(true)
    resolve()
    return seats[0].battlefieldCards.find((card: any) => card.id === id)
  }
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id)
  return { seats, state, copy, enter, ids }
}

describe('the moved permanent, as it last existed', () => {
  it('puts a counter on Zephyr Sentinel only when the returned creature was a Soldier', () => {
    const soldier = table()
    const sentinel = soldier.enter('Zephyr Sentinel', 'sentinel', ['vanguard'])
    expect(soldier.ids(soldier.seats[0], 'handCards')).toEqual(['vanguard'])
    expect(sentinel.plusOneCounters ?? 0).toBe(1)
    const bear = table()
    const other = bear.enter('Zephyr Sentinel', 'sentinel', ['bears-1'])
    expect(bear.ids(bear.seats[0], 'handCards')).toEqual(['bears-1'])
    expect(other.plusOneCounters ?? 0).toBe(0)
  })

  it('draws for Sunpearl Kirin only when the returned permanent was a token, which ceases to exist', () => {
    const game = table()
    game.seats[0].battlefieldCards.push({ ...game.copy('Sol Ring', 'token-ring', 1), isToken: true })
    game.enter('Sunpearl Kirin', 'kirin', ['token-ring'])
    expect(game.ids(game.seats[0], 'handCards')).toEqual(['deck-1-3'])
    expect(game.ids(game.seats[0])).not.toContain('token-ring')
    const nontoken = table()
    nontoken.enter('Sunpearl Kirin', 'kirin', ['bears-1'])
    expect(nontoken.ids(nontoken.seats[0], 'handCards')).toEqual(['bears-1'])
  })

  it('investigates for Hotshot Investigators only when you controlled the returned creature', () => {
    const yours = table()
    yours.enter('Hotshot Investigators', 'hotshot', ['bears-1'])
    expect(yours.ids(yours.seats[0], 'handCards')).toEqual(['bears-1'])
    expect(yours.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')).toHaveLength(1)
    const theirs = table()
    theirs.enter('Hotshot Investigators', 'hotshot', ['bears-2'])
    expect(theirs.ids(theirs.seats[1], 'handCards')).toEqual(['bears-2'])
    expect(theirs.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')).toHaveLength(0)
  })

  it('puts a counter on Nurturing Pixie when a permanent was returned, and not with no target', () => {
    const game = table()
    const pixie = game.enter('Nurturing Pixie', 'pixie', ['bears-1'])
    expect(game.ids(game.seats[0], 'handCards')).toEqual(['bears-1'])
    expect(pixie.plusOneCounters ?? 0).toBe(1)
    const none = table()
    const alone = none.enter('Nurturing Pixie', 'pixie', [])
    expect(none.ids(none.seats[0], 'handCards')).toEqual([])
    expect(alone.plusOneCounters ?? 0).toBe(0)
  })
})
