import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CH3: "Each player chooses a creature they control. Destroy the rest."
// (Divine Reckoning), "Choose up to one creature. Destroy the rest."
// (Duneblast), "Each player chooses three permanents they control, then
// sacrifices the rest." (Razia's Purification).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Divine Reckoning', 'Duneblast', "Razia's Purification", 'Archfiend of Depravity',
    'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string, seat: number) => {
    seats[seat - 1].battlefieldCards.push(copy(name, id, seat))
  }
  // Cast from seat 1's hand and resolve; each chooser keeps the listed cards
  // ({ [seatId]: cardIds }). Returns the decisions asked.
  const cast = (name: string, keep: Record<number, string[]>) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    let result: any = resolveTopOfStack(seats, state)
    const asked: any[] = []
    while (state.pendingKeywordChoice) {
      const decision = state.pendingKeywordChoice.decision
      asked.push(decision)
      result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { cardIds: keep[decision.chooserSeatId] ?? [] })
      expect(result.ok, result.error).toBe(true)
    }
    expect(result.ok, result.error).toBe(true)
    return asked
  }
  const ids = (seat: number) => seats[seat - 1].battlefieldCards.map((card: any) => card.id).sort()
  return { seats, state, permanent, cast, ids }
}

describe('choosing objects to keep (CH3)', () => {
  it('lets each player keep one creature they control and destroys the rest (Divine Reckoning)', () => {
    const game = table()
    game.permanent('Grizzly Bears', 'bears-1', 1)
    game.permanent('Hill Giant', 'giant-1', 1)
    game.permanent('Forest', 'forest-1', 1)
    game.permanent('Grizzly Bears', 'bears-2', 2)
    game.permanent('Llanowar Elves', 'elves-2', 2)
    const asked = game.cast('Divine Reckoning', { 1: ['giant-1'], 2: ['elves-2'] })
    // Each player chooses among the creatures they control only.
    expect(asked.map((decision) => [decision.chooserSeatId, decision.options.map((option: any) => option.id).sort()]))
      .toEqual([[1, ['bears-1', 'giant-1']], [2, ['bears-2', 'elves-2']]])
    expect(game.ids(1)).toEqual(['forest-1', 'giant-1'])
    expect(game.ids(2)).toEqual(['elves-2'])
  })

  it('may keep no creature at all (Duneblast)', () => {
    const game = table()
    game.permanent('Grizzly Bears', 'bears-1', 1)
    game.permanent('Hill Giant', 'giant-2', 2)
    const asked = game.cast('Duneblast', { 1: [] })
    expect(asked).toEqual([expect.objectContaining({ type: 'chooseObjects', chooserSeatId: 1, min: 0, max: 1 })])
    expect(game.ids(1)).toEqual([])
    expect(game.ids(2)).toEqual([])
  })

  it('lets each player keep three permanents and sacrifice the rest (Razia\'s Purification)', () => {
    const game = table()
    for (const id of ['forest-a', 'forest-b', 'forest-c', 'forest-d']) game.permanent('Forest', id, 1)
    game.permanent('Grizzly Bears', 'bears-1', 1)
    game.permanent('Hill Giant', 'giant-2', 2)
    game.permanent('Forest', 'forest-2', 2)
    game.cast("Razia's Purification", { 1: ['forest-a', 'forest-b', 'bears-1'], 2: ['giant-2', 'forest-2'] })
    expect(game.ids(1)).toEqual(['bears-1', 'forest-a', 'forest-b'])
    // A player with fewer than three permanents keeps them all.
    expect(game.ids(2)).toEqual(['forest-2', 'giant-2'])
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['forest-c', 'forest-d']))
  })

  it('makes the opponent whose end step it is keep up to two creatures and sacrifice the rest (Archfiend of Depravity)', () => {
    const game = table()
    game.permanent('Archfiend of Depravity', 'archfiend', 1)
    game.permanent('Grizzly Bears', 'bears-1', 1)
    for (const id of ['bears-2', 'giant-2', 'elves-2']) game.permanent(id.startsWith('bears') ? 'Grizzly Bears'
      : id.startsWith('giant') ? 'Hill Giant' : 'Llanowar Elves', id, 2)
    // Not at its controller's own end step.
    expect(queueTriggeredAbilities(game.seats, game.state, [{ type: 'turn-end-step-begins', seatId: 1 }],
      getBattlefieldTriggeredAbilities)).toBe(0)
    game.state.activeSeatId = 2
    expect(queueTriggeredAbilities(game.seats, game.state, [{ type: 'turn-end-step-begins', seatId: 2 }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    let result: any = resolveTopOfStack(game.seats, game.state)
    const decision = game.state.pendingKeywordChoice.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: 2, min: 0, max: 2 })
    expect(decision.options.map((option: any) => option.id).sort()).toEqual(['bears-2', 'elves-2', 'giant-2'])
    result = resolvePendingKeywordChoice(game.seats, game.state, 2, { cardIds: ['giant-2', 'elves-2'] })
    expect(result.ok, result.error).toBe(true)
    expect(game.ids(2)).toEqual(['elves-2', 'giant-2'])
    expect(game.ids(1)).toEqual(['archfiend', 'bears-1'])
  })
})
