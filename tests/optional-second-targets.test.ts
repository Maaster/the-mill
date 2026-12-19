import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TQ1: an optional ("up to one") second target (601.2c). It may be left
// unchosen; its parts then do nothing, and the rest of the spell still
// happens. A chosen one is checked as the spell resolves like any target
// (608.2b). And a counter lead before a fight (Hunt the Weak, Troll Negotiations).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Assert Perfection', 'Chelonian Tackle', 'Hunt the Weak', 'Troll Negotiations',
    "Mabel's Mettle", "River Heralds' Boon", 'Combat Tutorial', 'Venom Blast', 'Grizzly Bears', 'Hill Giant',
    'Merfolk of the Pearl Trident', 'Island'])
})

function board() {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'my-bears', 1), copy('Merfolk of the Pearl Trident', 'merfolk', 1))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2), copy('Hill Giant', 'giant', 2))
  seats[0].mainDeck.push(copy('Island', 'island-1', 1), copy('Island', 'island-2', 1))
  const cast = (spell: string, targets: Record<string, unknown>) => {
    const card = copy(spell, `${spell}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
  const died = (id: string) => seats.some((seat) => seat.graveyardCards.some((entry: any) => entry.id === id))
  const counters = (id: string) => permanent(id)?.plusOneCounters ?? 0
  return { seats, state, copy, cast, resolve, permanent, died, counters }
}

describe('optional second targets (TQ1)', () => {
  it('deals the bite damage to a chosen second target (Assert Perfection)', () => {
    const game = board()
    const cast = game.cast('Assert Perfection', { targetCardId: 'my-bears', secondTargetCardId: 'bears' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.state.stack[0].targets).toMatchObject([{ cardId: 'my-bears' }, { cardId: 'bears' }])
    game.resolve()
    // 3/2 until end of turn: 3 damage kills the 2/2.
    expect(game.died('bears')).toBe(true)
    expect(game.died('my-bears')).toBe(false)
  })

  it('casts with no second target: the pump happens, the damage does not', () => {
    const game = board()
    const cast = game.cast('Assert Perfection', { targetCardId: 'my-bears' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.state.stack[0].targets).toHaveLength(1)
    game.resolve()
    expect(game.died('bears')).toBe(false)
    expect(game.died('giant')).toBe(false)
    expect(game.state.continuousEffects.some((effect: any) => JSON.stringify(effect).includes('my-bears'))).toBe(true)
  })

  it('does nothing when its only target became illegal (608.2b)', () => {
    const game = board()
    const cast = game.cast('Chelonian Tackle', { targetCardId: 'my-bears' })
    expect(cast.ok, cast.error).toBe(true)
    game.seats[0].graveyardCards.push(game.seats[0].battlefieldCards.shift())
    game.resolve()
    expect(game.state.continuousEffects.some((effect: any) => JSON.stringify(effect).includes('my-bears'))).toBe(false)
  })

  it('fights a chosen second target after the pump (Chelonian Tackle)', () => {
    const game = board()
    expect(game.cast('Chelonian Tackle', { targetCardId: 'my-bears', secondTargetCardId: 'giant' }).ok).toBe(true)
    game.resolve()
    // 2/12 against a 3/3: the Bears survive, the Giant takes 2.
    expect(game.died('my-bears')).toBe(false)
    expect(game.permanent('giant').damageMarked).toBe(2)
  })

  it('pumps only the first target when none is chosen for "up to one other" (Mabel\'s Mettle)', () => {
    const game = board()
    expect(game.cast("Mabel's Mettle", { targetCardId: 'my-bears' }).ok).toBe(true)
    game.resolve()
    const both = board()
    expect(both.cast("Mabel's Mettle", { targetCardId: 'my-bears', secondTargetCardId: 'my-bears' }).ok).toBe(false)
    expect(both.cast("Mabel's Mettle", { targetCardId: 'my-bears', secondTargetCardId: 'merfolk' }).ok).toBe(true)
  })

  it('puts counters on the creature and on a chosen Merfolk, and refuses a non-Merfolk (River Heralds\' Boon)', () => {
    const game = board()
    expect(game.cast("River Heralds' Boon", { targetCardId: 'my-bears', secondTargetCardId: 'bears' }).ok).toBe(false)
    expect(game.cast("River Heralds' Boon", { targetCardId: 'my-bears', secondTargetCardId: 'merfolk' }).ok).toBe(true)
    game.resolve()
    expect(game.counters('my-bears')).toBe(1)
    expect(game.counters('merfolk')).toBe(1)
  })

  it('draws for the target player with no creature target (Combat Tutorial)', () => {
    const game = board()
    const cast = game.cast('Combat Tutorial', { targetSeatId: 1 })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.seats[0].handCards.map((entry: any) => entry.id).sort()).toEqual(['island-1', 'island-2'])
    expect(game.counters('my-bears')).toBe(0)
  })

  it('refuses the same creature as "up to one other" target (Venom Blast)', () => {
    const game = board()
    expect(game.cast('Venom Blast', { targetCardId: 'my-bears', secondTargetCardId: 'my-bears' }).ok).toBe(false)
    expect(game.cast('Venom Blast', { targetCardId: 'my-bears', secondTargetCardId: 'giant' }).ok).toBe(true)
    game.resolve()
    // 4/4 after two counters: the Giant dies.
    expect(game.counters('my-bears')).toBe(2)
    expect(game.died('giant')).toBe(true)
  })

  it('tells the client the second target is optional', () => {
    const game = board()
    const summary = getCardSpellSummary(game.copy('Assert Perfection', 'assert', 1), game.seats, game.state, 1)
    expect(summary.pairedTargetRequirements).toEqual([{ requireCreature: true, requireController: true },
      { requireCreature: true, requireOpponentControlled: true, optional: true }])
    expect(summary.targetCount).toBeUndefined()
  })
})

describe('counter-lead fights (TQ1)', () => {
  it('puts the counter on, then fights (Hunt the Weak)', () => {
    const game = board()
    expect(game.cast('Hunt the Weak', { targetCardId: 'my-bears', secondTargetCardId: 'giant' }).ok).toBe(true)
    game.resolve()
    // 3/3 against 3/3: both die.
    expect(game.died('my-bears')).toBe(true)
    expect(game.died('giant')).toBe(true)
  })

  it('still puts the counters on when the second target is gone (Troll Negotiations)', () => {
    const game = board()
    expect(game.cast('Troll Negotiations', { targetCardId: 'my-bears', secondTargetCardId: 'giant' }).ok).toBe(true)
    game.seats[1].graveyardCards.push(game.seats[1].battlefieldCards.pop())
    game.resolve()
    expect(game.counters('my-bears')).toBe(2)
    expect(game.permanent('my-bears').damageMarked).toBe(0)
  })
})
