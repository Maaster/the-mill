import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolveTopOfStack } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PZ5: "As an additional cost to cast this spell, you may tap / exile any
// number of ... This spell costs {N} less to cast for each ... this way."
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Explosive Singularity', 'March of Wretched Sorrow', 'Grizzly Bears', 'Duress',
    'Lightning Bolt', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const pool = (mana: Record<string, number>) => {
    seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }
  const cast = (name: string, id: string, targets: any, choices: any) => {
    const spell = seats[0].handCards.find((card: any) => card.id === id) ?? copy(name, id)
    if (!seats[0].handCards.includes(spell)) seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      choices) as any
  }
  return { seats, state, copy, pool, cast }
}

describe('"any number of" additional costs', () => {
  it('costs {1} less for each creature tapped this way (Explosive Singularity)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'b1'), game.copy('Grizzly Bears', 'b2'),
      game.copy('Grizzly Bears', 'b3'))
    const summary = getCardSpellSummary(game.copy('Explosive Singularity', 'look'), game.seats, game.state, 1)
    expect(summary?.additionalCosts).toEqual([expect.objectContaining({ kind: 'tapUntapped', anyNumber: true,
      label: 'Tap any number of untapped creatures you control' })])
    // {8}{R}{R} less three: {5}{R}{R}; seven mana is not enough without tapping.
    game.pool({ red: 7 })
    expect(game.cast('Explosive Singularity', 'singularity', { targetSeatId: 2 }, { costs: { payments: [{ cardIds: [] }] } }).ok)
      .toBe(false)
    const response = game.cast('Explosive Singularity', 'singularity', { targetSeatId: 2 },
      { costs: { payments: [{ cardIds: ['b1', 'b2', 'b3'] }] } })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].manaCounters.red).toBe(0)
    expect(game.seats[0].battlefieldCards.every((card: any) => card.rotation === 90)).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(30)
  })

  it('costs {2} less for each black card exiled from your hand (March of Wretched Sorrow)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Duress', 'd1'), game.copy('Duress', 'd2'), game.copy('Lightning Bolt', 'bolt'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    // A red card can't pay it.
    game.pool({ black: 1 })
    expect(game.cast('March of Wretched Sorrow', 'march', { targetCardId: 'their-bears' },
      { xValue: 4, costs: { payments: [{ cardIds: ['d1', 'bolt'] }] } }).ok).toBe(false)
    // X = 4: {4}{B} less {4} for two cards.
    const response = game.cast('March of Wretched Sorrow', 'march', { targetCardId: 'their-bears' },
      { xValue: 4, costs: { payments: [{ cardIds: ['d1', 'd2'] }] } })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].exileCards.map((card: any) => card.id).sort()).toEqual(['d1', 'd2'])
    expect(game.seats[0].manaCounters.black).toBe(0)
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(44)
    expect(game.seats[1].battlefieldCards).toEqual([])
  })
})
