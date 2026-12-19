import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TS2: a spell with two independent targets, one per step. Each step needs
// only its own target (608.2b); without "another", both may be the same
// object (115.3).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Agony Warp', 'Steal Strength', 'Into the Maw of Hell', 'Hill Giant',
    'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Hill Giant', 'giant'))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2), copy('Forest', 'forest', 2))
  const cast = (name: string, targets: Record<string, unknown>) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets) as any
  }
  const stats = (id: string) => {
    const card = seats.flatMap((seat) => seat.battlefieldCards).find((item: any) => item.id === id)
    const characteristics = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [characteristics.power, characteristics.toughness]
  }
  return { seats, state, cast, stats }
}

describe('spells with two independent targets', () => {
  it('gives each target its own change (Agony Warp)', () => {
    const game = table()
    expect(game.cast('Agony Warp', { targetCardId: 'giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.stats('giant')).toEqual([0, 3])
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['forest'])
  })

  it('may choose the same creature for both targets (Agony Warp)', () => {
    const game = table()
    expect(game.cast('Agony Warp', { targetCardId: 'giant', secondTargetCardId: 'giant' }).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
  })

  it('requires a different creature for "another target" (Steal Strength)', () => {
    expect(table().cast('Steal Strength', { targetCardId: 'giant', secondTargetCardId: 'giant' }).ok).toBe(false)
    const game = table()
    expect(game.cast('Steal Strength', { targetCardId: 'giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.stats('giant')).toEqual([4, 4])
    expect(game.stats('bears')).toEqual([1, 1])
  })

  it('still does the part whose target is legal (Into the Maw of Hell)', () => {
    const game = table()
    expect(game.cast('Into the Maw of Hell', { targetCardId: 'forest', secondTargetCardId: 'bears' }).ok).toBe(true)
    game.seats[1].graveyardCards.push(game.seats[1].battlefieldCards.shift())
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id).sort()).toEqual(['bears', 'forest'])
  })
})
