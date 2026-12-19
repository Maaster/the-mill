import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CX6: Turnabout ("Choose artifact, creature, or land. Tap all untapped
// permanents of the chosen type target player controls, or untap all tapped
// permanents of that type that player controls.") and Darigaaz, the Igniter
// (the cards of the chosen color revealed this way).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Turnabout', 'Darigaaz, the Igniter', 'Grizzly Bears', 'Hill Giant', 'Forest',
    'Lightning Bolt', 'Shock', 'Giant Growth'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string, extra: any = {}) => {
    const permanent = { ...copy(name, id, seat), ...extra }
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = (answers: any[]) => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const response = resolvePendingKeywordChoice(seats, state, state.pendingKeywordChoice.chooserSeatId, answers.shift())
        expect(response.ok, response.error).toBe(true)
        continue
      }
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    expect(answers).toEqual([])
  }
  return { seats, state, copy, put, resolveAll }
}

describe('a chosen card type before a target (Turnabout)', () => {
  const cast = (game: ReturnType<typeof table>, answers: any[]) => {
    const spell = game.copy('Turnabout', 'turnabout', 1)
    game.seats[0].handCards.push(spell)
    const response: any = castSpell(game.seats, game.state, 1, 'turnabout', getCardSpellDefinition(spell), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    game.resolveAll(answers)
  }

  it('taps all untapped creatures the target player controls', () => {
    const game = table()
    const bears = game.put(2, 'Grizzly Bears', 'bears-2')
    const forest = game.put(2, 'Forest', 'forest-2')
    const mine = game.put(1, 'Hill Giant', 'giant-1')
    cast(game, [{ value: 'Creature' }, { values: ['0'] }])
    expect([bears.rotation, forest.rotation, mine.rotation]).toEqual([90, 0, 0])
  })

  it('untaps all tapped lands the target player controls', () => {
    const game = table()
    const forest = game.put(2, 'Forest', 'forest-2', { rotation: 90 })
    const bears = game.put(2, 'Grizzly Bears', 'bears-2', { rotation: 90 })
    cast(game, [{ value: 'Land' }, { values: ['1'] }])
    expect([forest.rotation, bears.rotation]).toEqual([0, 90])
  })
})

describe('the cards of the chosen color revealed this way (Darigaaz, the Igniter)', () => {
  it('deals damage equal to the revealed cards of that color, after paying', () => {
    const game = table()
    game.put(1, 'Darigaaz, the Igniter', 'darigaaz')
    for (const [name, id] of [['Lightning Bolt', 'bolt'], ['Shock', 'shock'], ['Giant Growth', 'growth']]) {
      game.seats[1].handCards.push(game.copy(name, id, 2))
    }
    const event = { type: 'damage-dealt', sourceCardId: 'darigaaz', targetSeatId: 2, amount: 6, combatDamage: true }
    expect(queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    game.resolveAll([{ value: 'pay' }, { value: 'red' }])
    expect(game.seats[1].lifeTotal).toBe(18)
    // The hand stays: it was only revealed.
    expect(game.seats[1].handCards).toHaveLength(3)
  })
})
