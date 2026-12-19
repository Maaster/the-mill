import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// The player named by the trigger event in a follow-up step (R3): "that
// player", "that creature's controller", "that source's controller".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Liliana's Caress", 'Scrawling Crawler', 'Dingus Staff', 'Retromancer', 'Shock', 'Ishi-Ishi, Akki Crackshot', 'Reach Through Mists',
    'Kambal, Consul of Allocation', 'Dictate of Kruphix', 'Silent Skimmer', 'Alley Grifters', 'Crosstown Courier', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (const seat of seats) {
    for (let index = 0; index < 8; index += 1) seat.mainDeck.push(copy('Forest', `deck-${seat.id}-${index}`, seat.id))
  }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const queue = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  // Casting and resolving queue the triggers they cause from these definitions, as the server does.
  const definitions = () => getBattlefieldTriggeredAbilities(seats, [], state)
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, definitions())
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (seatId: number, cardId: string, targets: Record<string, unknown>) => {
    const card = seats[seatId - 1].handCards.find((entry: any) => entry.id === cardId)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, cardId, getCardSpellDefinition(card), targets, definitions(), {})
    expect(result.ok, result.error).toBe(true)
  }
  const lives = () => seats.map((seat: any) => seat.lifeTotal)
  return { seats, state, copy, queue, resolve, cast, lives }
}

describe('players named by the trigger event', () => {
  it('the opponent who discarded loses 2 life (Liliana\'s Caress)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy("Liliana's Caress", 'caress', 1))
    game.queue([{ type: 'card-discarded', seatId: 3, cardId: 'deck-3-0', cardName: 'Forest' }])
    game.resolve()
    expect(game.lives()).toEqual([20, 20, 18])
  })

  it('the opponent who drew loses 1 life; your own draw does nothing (Scrawling Crawler)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Scrawling Crawler', 'crawler', 1))
    game.queue([{ type: 'card-drawn', seatId: 2, cardId: 'deck-2-0' }, { type: 'card-drawn', seatId: 1, cardId: 'deck-1-0' }])
    game.resolve()
    expect(game.lives()).toEqual([20, 19, 20])
  })

  it("deals 2 damage to the dying creature's controller (Dingus Staff)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Dingus Staff', 'staff', 1))
    game.seats[2].battlefieldCards.push(game.copy('Grizzly Bears', 'bear', 3))
    game.seats[0].handCards.push(game.copy('Shock', 'shock', 1))
    game.cast(1, 'shock', { targetCardId: 'bear' })
    game.resolve()
    expect(game.seats[2].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
    expect(game.lives()).toEqual([20, 20, 18])
  })

  it("deals 3 damage to the controller of a spell that targets it (Retromancer)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Retromancer', 'retromancer', 2))
    game.seats[2].handCards.push(game.copy('Shock', 'shock', 3))
    game.cast(3, 'shock', { targetCardId: 'retromancer' })
    // The trigger resolves first, then Shock.
    game.resolve()
    expect(game.lives()).toEqual([20, 20, 17])
  })

  it('deals 2 damage to the opponent who casts an Arcane spell (Ishi-Ishi, Akki Crackshot)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Ishi-Ishi, Akki Crackshot', 'ishi', 1))
    game.seats[1].handCards.push(game.copy('Reach Through Mists', 'ray', 2), game.copy('Shock', 'shock', 2))
    game.cast(2, 'ray', {})
    game.resolve()
    // A spell that is neither Spirit nor Arcane doesn't trigger it.
    game.cast(2, 'shock', { targetSeatId: 3 })
    game.resolve()
    expect(game.lives()).toEqual([20, 18, 18])
  })

  it('the opponent who casts a noncreature spell loses 2 life and you gain 2 (Kambal, Consul of Allocation)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Kambal, Consul of Allocation', 'kambal', 1))
    game.seats[2].handCards.push(game.copy('Shock', 'shock', 3))
    game.cast(3, 'shock', { targetSeatId: 2 })
    game.resolve()
    expect(game.lives()).toEqual([22, 18, 18])
  })

  it("the active player draws an additional card in their draw step (Dictate of Kruphix)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Dictate of Kruphix', 'dictate', 1))
    game.queue([{ type: 'draw-step-begins', seatId: 2 }])
    game.resolve()
    expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([0, 1, 0])
  })

  it('defending player loses 2 life when it attacks (Silent Skimmer)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Silent Skimmer', 'skimmer', 1))
    game.queue([{ type: 'creature-attacks', cardId: 'skimmer', seatId: 1, attackIndex: 0, attackCount: 1, defenderSeatId: 3, targetSeatId: 3 }])
    game.resolve()
    expect(game.lives()).toEqual([20, 20, 18])
  })

  it('defending player discards a card when it becomes blocked (Alley Grifters)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Alley Grifters', 'grifters', 1))
    game.seats[1].handCards.push(game.copy('Forest', 'hand-forest', 2))
    game.queue([{ type: 'creature-becomes-blocked', cardId: 'grifters', seatId: 1, defenderSeatId: 2, targetSeatId: 2,
      blockerCount: 1, blockerCardIds: ['blocker'], combatCreatureCardIds: ['blocker'] }])
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'hand-forest' }).ok).toBe(true)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['hand-forest'])
  })

  it('the player it dealt combat damage to mills that many cards (Crosstown Courier)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Crosstown Courier', 'courier', 1))
    game.queue([{ type: 'damage-dealt', sourceCardId: 'courier', sourceControllerSeatId: 1, targetSeatId: 3, amount: 2,
      combatDamage: true, sourceIsCreature: true, targetIsCreature: false }])
    game.resolve()
    expect(game.seats[2].graveyardCards).toHaveLength(2)
    expect(game.seats[1].graveyardCards).toHaveLength(0)
  })
})
