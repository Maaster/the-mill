import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KE3: Entwine (702.42) on imported modal spells with at most one targeted mode,
// and removing counters of one kind from each permanent.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Abuna's Chant", 'Goblin War Party', 'Wail of the Nim', 'Grizzly Bears', 'Lightning Bolt',
    'Pestilent Haze', 'Ajani Goldmane'])
})

const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: { ...EMPTY } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any, choices: any) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    refreshBattlefieldRuleEffects(seats, state)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices)
    if (!response.ok) return response
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return response
  }
  return { seats, state, copy, cast }
}

describe('entwine', () => {
  it("does both modes for the entwine cost, the targeted one on its target (Abuna's Chant)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.seats[0].manaCounters = { ...EMPTY, white: 1, colorless: 4 }
    expect(game.cast("Abuna's Chant", 'chant', { targetCardId: 'bears' }, { entwine: true, modeIndexes: [0, 1] }).ok).toBe(false)
    game.seats[0].handCards = []
    game.seats[0].manaCounters = { ...EMPTY, white: 1, colorless: 5 }
    const cast = game.cast("Abuna's Chant", 'chant-2', { targetCardId: 'bears' }, { entwine: true, modeIndexes: [0, 1] })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    expect(game.seats[0].lifeTotal).toBe(25)
    // The next 5 damage to the Bears is prevented: a Lightning Bolt doesn't kill it.
    game.seats[0].manaCounters = { ...EMPTY, red: 1 }
    expect(game.cast('Lightning Bolt', 'bolt', { targetCardId: 'bears' }, {}).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears')?.damageMarked ?? 0).toBe(0)
  })

  it('does one mode without the entwine cost (Goblin War Party)', () => {
    const game = table()
    game.seats[0].manaCounters = { ...EMPTY, red: 1, colorless: 3 }
    expect(game.cast('Goblin War Party', 'party', {}, { modeIndexes: [0, 1] }).ok).toBe(false)
    game.seats[0].handCards = []
    expect(game.cast('Goblin War Party', 'party-2', {}, { modeIndexes: [0] }).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Goblin')).toHaveLength(3)
  })

  it('creates the tokens and pumps them when entwined (Goblin War Party)', () => {
    const game = table()
    game.seats[0].manaCounters = { ...EMPTY, red: 2, colorless: 5 }
    expect(game.cast('Goblin War Party', 'party', {}, { entwine: true, modeIndexes: [0, 1] }).ok).toBe(true)
    const goblins = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Goblin')
    expect(goblins).toHaveLength(3)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    expect(JSON.stringify(game.state.continuousEffects)).toMatch(/Haste/)
  })
})

describe('remove counters from each permanent', () => {
  it('removes two loyalty counters from each planeswalker (Pestilent Haze)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push({ ...game.copy('Ajani Goldmane', 'ajani', 2), numberCounter: 4, showNumberCounter: true })
    game.seats[0].manaCounters = { ...EMPTY, black: 2, colorless: 1 }
    expect(game.cast('Pestilent Haze', 'haze', {}, { modeIndexes: [1] }).ok).toBe(true)
    expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'ajani')?.numberCounter).toBe(2)
  })
})
