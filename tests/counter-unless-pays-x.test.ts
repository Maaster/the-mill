import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CU1: "counter target spell unless its controller pays {X}": X announced as
// the counterspell is cast, or counted as it resolves; the decision shows the amount.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Clash of Wills', 'Rethink', 'Rakshasa\'s Disdain', 'Lilting Refrain', 'Mindswipe',
    'Hill Giant', 'Island'])
})

// Seat 2's Hill Giant is on the stack; seat 1 answers it. Seat 2 has `pool` mana.
function table(pool: number) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
  seats[1].manaCounters.colorless = pool
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const giant = copy('Hill Giant', 'their-spell', 2)
  state.stack.push({ id: 'their-spell', kind: 'spell', controllerSeatId: 2, sourceCardId: giant.id, cardSnapshot: giant,
    targets: [], instructions: [] })
  const cast = (name: string, xValue?: number) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { stackObjectId: 'their-spell' },
      getBattlefieldTriggeredAbilities, xValue !== undefined ? { xValue } : {})
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  // The pending payment decision, then seat 2's answer.
  const decision = () => state.pendingKeywordChoice?.decision
  const answer = (value: 'pay' | 'decline') => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 2, { value }, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
  }
  const countered = () => !state.stack.some((entry: any) => entry.id === 'their-spell')
  return { seats, state, copy, cast, decision, answer, countered }
}

describe('counter target spell unless its controller pays {X}', () => {
  it('asks for the announced X and keeps the spell when it is paid (Clash of Wills)', () => {
    const game = table(3)
    game.cast('Clash of Wills', 3)
    expect(game.decision()).toMatchObject({ type: 'payCost', chooserSeatId: 2, mana: { generic: 3 }, canPay: true,
      prompt: 'Pay {3} to keep your spell from being countered?', payLabel: 'Pay {3}' })
    game.answer('pay')
    expect(game.countered()).toBe(false)
    expect(game.seats[1].manaCounters.colorless).toBe(0)
  })

  it('counters the spell when its controller can\'t pay (Clash of Wills)', () => {
    const game = table(2)
    game.cast('Clash of Wills', 3)
    expect(game.decision()).toMatchObject({ mana: { generic: 3 }, canPay: false })
    game.answer('decline')
    expect(game.countered()).toBe(true)
    expect(game.seats[1].manaCounters.colorless).toBe(2)
  })

  it('asks for the target\'s mana value (Rethink)', () => {
    const game = table(9)
    game.cast('Rethink')
    // Hill Giant's mana value is 4.
    expect(game.decision()).toMatchObject({ mana: { generic: 4 }, payLabel: 'Pay {4}' })
    game.answer('decline')
    expect(game.countered()).toBe(true)
  })

  it('counts the cards in your graveyard as it resolves (Rakshasa\'s Disdain)', () => {
    const game = table(9)
    game.seats[0].graveyardCards.push(game.copy('Island', 'g1', 1), game.copy('Island', 'g2', 1))
    game.cast('Rakshasa\'s Disdain')
    expect(game.decision()).toMatchObject({ mana: { generic: 2 } })
    game.answer('pay')
    expect(game.countered()).toBe(false)
    expect(game.seats[1].manaCounters.colorless).toBe(7)
  })

  it('counts the verse counters on the sacrificed source (Lilting Refrain)', () => {
    const game = table(9)
    const refrain = { ...game.copy('Lilting Refrain', 'refrain', 1), counters: { verse: 3 } }
    game.seats[0].battlefieldCards.push(refrain)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'refrain', 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'their-spell')
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['refrain'])
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(game.decision()).toMatchObject({ mana: { generic: 3 } })
    game.answer('decline')
    expect(game.countered()).toBe(true)
  })

  it('deals X damage to that spell\'s controller either way (Mindswipe)', () => {
    const game = table(9)
    game.cast('Mindswipe', 2)
    game.answer('pay')
    expect(game.countered()).toBe(false)
    expect(game.seats[1].lifeTotal).toBe(18)
  })
})
