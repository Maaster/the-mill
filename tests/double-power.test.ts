import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// QB5: doubling a creature's power (701.10e): it gets +X/+0, where X is its
// power as the spell or ability resolves; a negative power gets lower.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Bulk Up', 'Unnatural Growth', 'Reckless Amplimancer', 'Grizzly Bears', 'Craw Wurm', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const resolve = () => {
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const stats = (card: any) => {
    const characteristics = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [characteristics.power, characteristics.toughness]
  }
  const bulkUp = (targetCardId: string) => {
    const spell = copy('Bulk Up', `bulk-${state.stack.length}-${seats[0].graveyardCards.length}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId }, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  return { seats, state, put, resolve, stats, bulkUp }
}

describe('doubling power', () => {
  it('doubles target creature\'s power, and again from the new value (Bulk Up)', () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears')
    game.bulkUp('bears')
    expect(game.stats(bears)).toEqual([4, 2])
    game.bulkUp('bears')
    expect(game.stats(bears)).toEqual([8, 2])
  })

  it('makes a negative power lower (Bulk Up)', () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears')
    game.state.continuousEffects.push({ id: 'shrink', timestamp: 0, layer: '7c', targetCardId: 'bears', duration: 'untilEndOfTurn',
      operation: { type: 'modifyPowerToughness', power: -3, toughness: 0 } })
    expect(game.stats(bears)).toEqual([-1, 2])
    game.bulkUp('bears')
    expect(game.stats(bears)).toEqual([-2, 2])
  })

  it('doubles each creature you control by its own power and toughness (Unnatural Growth)', () => {
    const game = table()
    game.put('Unnatural Growth', 'growth')
    const bears = game.put('Grizzly Bears', 'bears')
    const wurm = game.put('Craw Wurm', 'wurm')
    const theirs = game.put('Grizzly Bears', 'their-bears', 2)
    const event = { type: 'beginning-of-combat', seatId: 1 }
    game.state.step = 'beginCombat'
    const abilities = getBattlefieldTriggeredAbilities(game.seats, [event], game.state)
    expect(queueTriggeredAbilities(game.seats, game.state, [event], abilities)).toBe(1)
    game.resolve()
    expect(game.stats(bears)).toEqual([4, 4])
    expect(game.stats(wurm)).toEqual([12, 8])
    expect(game.stats(theirs)).toEqual([2, 2])
  })

  it('doubles its own power and toughness (Reckless Amplimancer)', () => {
    const game = table()
    const amplimancer = game.put('Reckless Amplimancer', 'amplimancer')
    const args: any[] = new Array(25).fill(undefined)
    const response: any = activateLandAbility(game.seats, game.state, 1, 'amplimancer', 0, ...args)
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.stats(amplimancer)).toEqual([4, 4])
  })
})
