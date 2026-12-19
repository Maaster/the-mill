import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CO2: "Each player chooses from among the permanents they control an
// artifact, a creature, an enchantment, and a land, then sacrifices the rest"
// (Cataclysm), the same among nonland permanents with a planeswalker
// (Cataclysmic Gearhulk), and "For each player, you choose ..." (Tragic
// Arrogance). One permanent per card type; a permanent of two of those types
// stands for one of them only.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cataclysm', 'Cataclysmic Gearhulk', 'Tragic Arrogance', 'Ornithopter', 'Sol Ring',
    'Grizzly Bears', 'Hill Giant', 'Glorious Anthem', 'Forest', 'Plains', 'Jace Beleren'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...(name === 'Jace Beleren' ? { loyalty: 3, loyaltyCounters: 3 } : {}) })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string, seat: number) => {
    seats[seat - 1].battlefieldCards.push(copy(name, id, seat))
  }
  const answerAll = (picks: Record<number, string[][]>) => {
    const asked: any[] = []
    while (state.pendingKeywordChoice) {
      const decision = state.pendingKeywordChoice.decision
      asked.push(decision)
      const result: any = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId,
        { cardIds: picks[decision.chooserSeatId]?.shift() ?? [] })
      expect(result.ok, result.error).toBe(true)
    }
    return asked
  }
  const cast = (name: string, picks: Record<number, string[][]>) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const result: any = resolveTopOfStack(seats, state)
    expect(result.ok, result.error).toBe(true)
    return answerAll(picks)
  }
  const ids = (seat: number) => seats[seat - 1].battlefieldCards.map((card: any) => card.id).sort()
  const options = (decision: any) => decision.options.map((option: any) => option.id).sort()
  return { seats, state, permanent, cast, answerAll, ids, options }
}

describe('one permanent of each card type (CO2)', () => {
  it('lets each player keep an artifact, a creature, an enchantment and a land they control (Cataclysm)', () => {
    const game = table()
    game.permanent('Ornithopter', 'thopter-1', 1)
    game.permanent('Sol Ring', 'ring-1', 1)
    game.permanent('Grizzly Bears', 'bears-1', 1)
    game.permanent('Glorious Anthem', 'anthem-1', 1)
    game.permanent('Forest', 'forest-1', 1)
    game.permanent('Plains', 'plains-1', 1)
    game.permanent('Ornithopter', 'thopter-2', 2)
    game.permanent('Sol Ring', 'ring-2', 2)
    game.permanent('Hill Giant', 'giant-2', 2)
    game.permanent('Forest', 'forest-2', 2)
    // Seat 1 keeps its Ornithopter as its artifact, so its creature can only
    // be the bears; seat 2 keeps its Sol Ring, then its Ornithopter as its
    // creature.
    const asked = game.cast('Cataclysm', { 1: [['thopter-1'], ['plains-1']], 2: [['ring-2'], ['thopter-2']] })
    // In turn order; a type with one permanent left needs no choice.
    expect(asked.map((decision) => [decision.chooserSeatId, game.options(decision)])).toEqual([
      [1, ['ring-1', 'thopter-1']],
      [1, ['forest-1', 'plains-1']],
      [2, ['ring-2', 'thopter-2']],
      [2, ['giant-2', 'thopter-2']],
    ])
    expect(game.ids(1)).toEqual(['anthem-1', 'bears-1', 'plains-1', 'thopter-1'])
    expect(game.ids(2)).toEqual(['forest-2', 'ring-2', 'thopter-2'])
  })

  it('lets you choose for each player, then each sacrifices its other nonland permanents (Tragic Arrogance)', () => {
    const game = table()
    game.permanent('Sol Ring', 'ring-1', 1)
    game.permanent('Forest', 'forest-1', 1)
    game.permanent('Grizzly Bears', 'bears-2', 2)
    game.permanent('Hill Giant', 'giant-2', 2)
    game.permanent('Sol Ring', 'ring-2', 2)
    game.permanent('Jace Beleren', 'jace-2', 2)
    const asked = game.cast('Tragic Arrogance', { 1: [['bears-2']] })
    expect(asked.map((decision) => [decision.chooserSeatId, game.options(decision)])).toEqual([[1, ['bears-2', 'giant-2']]])
    // Lands aren't sacrificed.
    expect(game.ids(1)).toEqual(['forest-1', 'ring-1'])
    expect(game.ids(2)).toEqual(['bears-2', 'jace-2', 'ring-2'])
  })

  it('makes each player keep one nonland permanent of each type as it enters (Cataclysmic Gearhulk)', () => {
    const game = table()
    game.permanent('Grizzly Bears', 'bears-1', 1)
    game.permanent('Forest', 'forest-1', 1)
    game.permanent('Ornithopter', 'thopter-2', 2)
    game.permanent('Sol Ring', 'ring-2', 2)
    game.permanent('Grizzly Bears', 'bears-2', 2)
    game.seats[0].battlefieldCards.push({ ...structuredClone(cards.get('Cataclysmic Gearhulk')), id: 'gearhulk', ownerSeatId: 1,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 2 })
    const event = { type: 'permanent-entered', cardId: 'gearhulk', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    const result: any = resolveTopOfStack(game.seats, game.state)
    expect(result.ok, result.error).toBe(true)
    // Seat 1: the Gearhulk is its only artifact and the bears its only other
    // creature (no choice); seat 2 keeps the Sol Ring and the Ornithopter.
    const asked = game.answerAll({ 2: [['ring-2'], ['thopter-2']] })
    expect(asked.map((decision) => [decision.chooserSeatId, game.options(decision)])).toEqual([
      [2, ['ring-2', 'thopter-2']],
      [2, ['bears-2', 'thopter-2']],
    ])
    expect(game.ids(1)).toEqual(['bears-1', 'forest-1', 'gearhulk'])
    expect(game.ids(2)).toEqual(['ring-2', 'thopter-2'])
  })
})
