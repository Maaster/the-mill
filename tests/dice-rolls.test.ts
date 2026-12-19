import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LR1: rolling dice (rule 706): results tables, the result as a number, the
// result minus 1, "choose one result" of two dice, and different results.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Swarming Goblins', 'Six-Sided Die', 'Reckless Endeavor', 'Velukan Dragon',
    'Circuits Act', 'Grizzly Bears', 'Hill Giant'])
})

afterEach(() => {
  vi.restoreAllMocks()
})

// The dice come up with these results, in order (Math.random drives rollDie).
function rolls(sides: number, results: number[]) {
  const queue = [...results]
  vi.spyOn(Math, 'random').mockImplementation(() => {
    const next = queue.shift()
    if (next === undefined) throw new Error('more dice rolled than expected')
    return (next - 0.5) / sides
  })
}

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const put = (name: string, id: string, seatIndex = 0) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const trigger = (events: any[]) => {
    expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))).toBe(1)
    resolve()
  }
  const cast = (name: string, targets: any = {}) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const tokens = (seatIndex = 0) => seats[seatIndex].battlefieldCards.filter((card: any) => card.isToken)
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, put, trigger, cast, resolve, tokens, characteristics }
}

describe('dice rolls', () => {
  it('follows the row of the results table that holds the result (Swarming Goblins)', () => {
    for (const [result, count] of [[5, 1], [10, 2], [19, 2], [20, 3]]) {
      const game = table()
      rolls(20, [result])
      game.put('Swarming Goblins', 'goblins')
      game.trigger([{ type: 'permanent-entered', cardId: 'goblins', seatId: 1 }])
      const goblins = game.tokens()
      expect(goblins, `a roll of ${result}`).toHaveLength(count)
      expect(goblins.every((token: any) => token.name === 'Goblin')).toBe(true)
    }
  })

  it('does to the target what the single result says (Six-Sided Die)', () => {
    const destroyed = table()
    destroyed.put('Hill Giant', 'giant', 1)
    rolls(6, [5])
    destroyed.cast('Six-Sided Die', { targetCardId: 'giant' })
    expect(destroyed.seats[1].battlefieldCards).toEqual([])
    expect(destroyed.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])

    const countered = table()
    const giant = countered.put('Hill Giant', 'giant', 1)
    rolls(6, [2])
    countered.cast('Six-Sided Die', { targetCardId: 'giant' })
    expect(getCounterAmount(giant, '-1/-1')).toBe(2)
    expect(countered.seats[0].lifeTotal).toBe(20)

    const drained = table()
    drained.put('Hill Giant', 'giant', 1)
    rolls(6, [3])
    drained.cast('Six-Sided Die', { targetCardId: 'giant' })
    expect(drained.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
    expect(drained.seats[0].lifeTotal).toBe(23)
  })

  it('lets you choose which of two results is "that result" (Reckless Endeavor)', () => {
    const game = table()
    game.put('Grizzly Bears', 'bears', 1)
    game.put('Hill Giant', 'giant', 1)
    rolls(12, [2, 5])
    game.cast('Reckless Endeavor')
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1, yesLabel: 'Choose 2', noLabel: 'Choose 5' })
    expect(decision.prompt).toContain('you rolled 2 and 5')
    const response: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'no' })
    expect(response.ok, response.error).toBe(true)
    // 5 damage to each creature, then two Treasures.
    expect(game.seats[1].battlefieldCards).toEqual([])
    expect(game.tokens().map((token: any) => token.name)).toEqual(['Treasure', 'Treasure'])
  })

  it('asks nothing when both dice show the same result (Reckless Endeavor)', () => {
    const game = table()
    game.put('Grizzly Bears', 'bears', 1)
    rolls(12, [1, 1])
    game.cast('Reckless Endeavor')
    expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual([])
    expect(game.tokens().map((token: any) => token.name)).toEqual(['Treasure'])
  })

  it('pumps by the result minus 1 (Velukan Dragon)', () => {
    const game = table()
    const dragon = game.put('Velukan Dragon', 'dragon')
    rolls(6, [4])
    game.trigger([{ type: 'creature-attacks', cardId: 'dragon', seatId: 1, attackIndex: 0, attackCount: 1,
      defenderSeatId: 2, targetSeatId: 2 }])
    expect(game.characteristics(dragon).power).toBe(Number(cards.get('Velukan Dragon').power) + 3)
  })

  it('counts the different results among three dice (Circuits Act)', () => {
    const game = table()
    rolls(6, [2, 5, 2])
    game.cast('Circuits Act')
    expect(game.tokens().map((token: any) => token.name)).toEqual(['Clown Robot', 'Clown Robot'])
  })
})
