import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { applyReplacementEffects } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CH1: "The next time a <color> source of your choice would deal damage to you
// this turn, prevent that damage" (Circle of Protection: Red) and "Prevent all
// damage a (red) source of your choice would deal this turn" (Burrenton
// Forge-Tender, Pay No Heed): the source is chosen as the ability resolves,
// among the sources of that quality only.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Circle of Protection: Red', 'Burrenton Forge-Tender', 'Pay No Heed',
    'Lightning Bolt', 'Raging Goblin', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
  const permanent = (name: string, id: string, seat: number) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  // Seat 2 casts Lightning Bolt at a player or a creature; it stays on the stack.
  const bolt = (id: string, target: { targetSeatId?: number, targetCardId?: string }) => {
    const spell = copy('Lightning Bolt', id, 2)
    seats[1].handCards.push(spell)
    state.prioritySeatId = 2
    const response: any = castSpell(seats, state, 2, spell.id, getCardSpellDefinition(spell), target, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  // Resolve the top object; the source choice is answered with `choose`, and
  // the offered values are returned.
  const resolve = (choose?: string) => {
    let offered: string[] = []
    let result: any = resolveTopOfStack(seats, state)
    while (state.pendingKeywordChoice) {
      const decision = state.pendingKeywordChoice.decision ?? state.pendingKeywordChoice
      offered = decision.options.map((option: any) => option.value)
      result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { value: choose ?? offered[0] })
      expect(result.ok, result.error).toBe(true)
    }
    expect(result.ok, result.error).toBe(true)
    return offered
  }
  const activate = (cardId: string) => {
    state.prioritySeatId = 1
    const response: any = activateLandAbility(seats, state, 1, cardId, 0)
    expect(response.ok, response.error).toBe(true)
  }
  return { seats, state, permanent, bolt, resolve, activate }
}

describe('preventing damage from a source of your choice (CH1)', () => {
  it('prevents only the next damage the chosen red source would deal to you (Circle of Protection: Red)', () => {
    const game = table()
    game.permanent('Circle of Protection: Red', 'circle', 1)
    const goblin = game.permanent('Raging Goblin', 'goblin', 2)
    const bears = game.permanent('Grizzly Bears', 'bears', 2)
    game.bolt('bolt-1', { targetSeatId: 1 })
    game.activate('circle')
    const offered = game.resolve('bolt-1')
    // Red sources only: the Bolt on the stack and the red creature, not the green one.
    expect(offered).toEqual(expect.arrayContaining(['bolt-1', goblin.id]))
    expect(offered).not.toContain(bears.id)
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(20)
    // The shield is used up: the same source's next damage is dealt.
    expect(applyReplacementEffects(game.seats, game.state, { type: 'damage', sourceCardId: 'bolt-1',
      targetSeatId: 1, amount: 3 }).event.amount).toBe(3)
  })

  it('does not prevent damage from a source that was not chosen', () => {
    const game = table()
    game.permanent('Circle of Protection: Red', 'circle', 1)
    game.permanent('Raging Goblin', 'goblin', 2)
    game.bolt('bolt-1', { targetSeatId: 1 })
    game.activate('circle')
    game.resolve('goblin')
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(17)
  })

  it('prevents all damage the chosen red source would deal this turn, to creatures too (Burrenton Forge-Tender)', () => {
    const game = table()
    game.permanent('Burrenton Forge-Tender', 'tender', 1)
    const goblin = game.permanent('Raging Goblin', 'goblin', 2)
    game.permanent('Grizzly Bears', 'bears', 1)
    game.activate('tender')
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).not.toContain('tender')
    // The goblin is the only red source: it is chosen without asking.
    expect(game.resolve()).toEqual([])
    expect(game.state.replacementEffects).toEqual([expect.objectContaining({ damageSourceCardId: goblin.id })])
    for (const target of [{ targetSeatId: 1 }, { targetCardId: 'bears' }]) {
      expect(applyReplacementEffects(game.seats, game.state, { type: 'damage', sourceCardId: goblin.id, amount: 1,
        ...target }).event.amount).toBe(0)
    }
    expect(applyReplacementEffects(game.seats, game.state, { type: 'damage', sourceCardId: 'bears', amount: 2,
      targetSeatId: 2 }).event.amount).toBe(2)
  })

  it('prevents all damage a chosen source would deal this turn (Pay No Heed)', () => {
    const game = table()
    const bears = game.permanent('Grizzly Bears', 'bears', 1)
    game.bolt('bolt-1', { targetCardId: bears.id })
    const heed = { ...structuredClone(cards.get('Pay No Heed')), id: 'heed', ownerSeatId: 1, rotation: 0 }
    game.seats[0].handCards.push(heed)
    game.state.prioritySeatId = 1
    const response: any = castSpell(game.seats, game.state, 1, heed.id, getCardSpellDefinition(heed), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    game.resolve('bolt-1')
    game.resolve()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain(bears.id)
    expect(bears.damageMarked ?? 0).toBe(0)
  })
})
