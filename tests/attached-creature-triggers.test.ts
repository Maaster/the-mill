import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TF1: "Whenever enchanted creature becomes tapped / blocks / becomes blocked"
// (attachedCreatureBecomesTapped, attachedCreatureBlocks, attachedCreatureBecomesBlocked).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Insolence', 'Favor of the Woods', 'Primal Cocoon', 'Bestial Fury',
    'Hill Giant', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number, extra: any = {}) => ({ ...structuredClone(cards.get(name)), id,
    ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareBlockers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const fire = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const tapped = (cardId: string, seatId: number) => fire([{ type: 'permanent-became-tapped', cardId, seatId }])
  // Seat 2 blocks seat 1's attacker.
  const block = (attackerId: string, blockerId: string) => fire([
    { type: 'creature-blocks', cardId: blockerId, seatId: 2, combatCreatureCardIds: [attackerId, blockerId] },
    { type: 'creature-blocks-creature', cardId: blockerId, targetCardId: attackerId, seatId: 2 },
    { type: 'creature-becomes-blocked', cardId: attackerId, seatId: 1, defenderSeatId: 2, targetSeatId: 2,
      blockerCount: 1, blockerCardIds: [blockerId] }])
  const stats = (card: any) => {
    const characteristics = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [characteristics.power, characteristics.toughness, characteristics.keywords]
  }
  return { seats, state, copy, tapped, block, stats }
}

describe('enchanted creature triggers', () => {
  it("deals 2 damage to the enchanted creature's controller when it becomes tapped (Insolence)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Grizzly Bears', 'bears', 2))
    game.seats[0].battlefieldCards.push(game.copy('Insolence', 'insolence', 1, { attachedToCardId: 'giant' }))
    game.tapped('bears', 2)
    expect(game.seats[1].lifeTotal).toBe(20)
    game.tapped('giant', 2)
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('gains 3 life when the enchanted creature blocks, not another (Favor of the Woods)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Hill Giant', 'attacker', 1))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2), game.copy('Hill Giant', 'giant', 2),
      game.copy('Favor of the Woods', 'favor', 2, { attachedToCardId: 'bears' }))
    game.block('attacker', 'giant')
    expect(game.seats[1].lifeTotal).toBe(20)
    game.block('attacker', 'bears')
    expect(game.seats[1].lifeTotal).toBe(23)
  })

  it('sacrifices the Aura when the enchanted creature blocks (Primal Cocoon)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Hill Giant', 'attacker', 1))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2),
      game.copy('Primal Cocoon', 'cocoon', 2, { attachedToCardId: 'bears' }))
    game.block('attacker', 'bears')
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['cocoon'])
  })

  it('gives the enchanted creature +4/+0 and trample when it becomes blocked (Bestial Fury)', () => {
    const game = table()
    const giant = game.copy('Hill Giant', 'giant', 1)
    const bears = game.copy('Grizzly Bears', 'bears', 1)
    game.seats[0].battlefieldCards.push(giant, bears, game.copy('Bestial Fury', 'fury', 1, { attachedToCardId: 'giant' }))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'blocker', 2))
    game.block('bears', 'blocker')
    expect(game.stats(bears).slice(0, 2)).toEqual([2, 2])
    game.block('giant', 'blocker')
    const [power, toughness, keywords] = game.stats(giant) as [number, number, string[]]
    expect([power, toughness]).toEqual([7, 3])
    expect(keywords).toContain('Trample')
  })
})
