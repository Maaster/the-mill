import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TH4: "whenever a creature [you control] blocks" (Battle Strain, Carnage
// Gladiator, Noble Stand) and "whenever you draw your third card each turn"
// (Mindless Conscription, Sneaky Snacker from the graveyard).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Battle Strain', 'Carnage Gladiator', 'Noble Stand', 'Mindless Conscription',
    'Sneaky Snacker', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id)], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareBlockers',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const result: any = resolveTopOfStack(seats, state)
      expect(result.ok, result.error).toBe(true)
    }
  }
  const blocks = (seatId: number) => ({ type: 'creature-blocks', cardId: `bears-${seatId}`, seatId, combatCreatureCardIds: ['attacker'] })
  return { seats, state, copy, trigger, resolveAll, blocks }
}

describe('block triggers', () => {
  it("deals 1 damage to the blocking creature's controller (Battle Strain)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Battle Strain', 'strain', 2))
    game.trigger([game.blocks(1)])
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([19, 20])
  })

  it("makes the blocking creature's controller lose 1 life, for any player's creature (Carnage Gladiator)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Carnage Gladiator', 'gladiator', 1))
    game.trigger([game.blocks(1), game.blocks(2)])
    expect(game.state.stack).toHaveLength(2)
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([19, 19])
  })

  it('gains 2 life only for a creature you control (Noble Stand)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Noble Stand', 'stand', 1))
    game.trigger([game.blocks(2)])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.blocks(1)])
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(22)
  })
})

describe('third card drawn each turn', () => {
  const draw = (seatId: number, index: number) => ({ type: 'card-drawn', seatId, cardId: `drawn-${seatId}-${index}` })

  it('amasses on your third draw only (Mindless Conscription)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Mindless Conscription', 'conscription', 1))
    game.trigger([draw(1, 1), draw(1, 2)])
    game.trigger([draw(2, 1), draw(2, 2), draw(2, 3)])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([draw(1, 3)])
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    const army = game.seats[0].battlefieldCards.find((card: any) => /Army/.test(card.type_line ?? card.typeLine ?? ''))
    expect(army?.plusOneCounters).toBe(3)
    game.trigger([draw(1, 4)])
    expect(game.state.stack).toHaveLength(0)
  })

  it('returns from your graveyard to the battlefield tapped (Sneaky Snacker)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Sneaky Snacker', 'snacker', 1))
    game.trigger([draw(1, 1), draw(1, 2), draw(1, 3)])
    game.resolveAll()
    const snacker = game.seats[0].battlefieldCards.find((card: any) => card.id === 'snacker')
    expect(snacker?.rotation).toBe(90)
    expect(game.seats[0].graveyardCards).toHaveLength(0)
  })
})
