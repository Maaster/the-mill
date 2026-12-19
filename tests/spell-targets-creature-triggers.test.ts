import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TG5: Repartee and "whenever you cast a spell that targets a creature"
// (spell-cast trigger checking battlefield creature targets):
// the trigger looks at the spell's targets as it is cast, and only a creature
// on the battlefield counts (a creature card in a graveyard is not a creature).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lecturing Scornmage', 'Melancholic Poet', 'Hawkeye, Bowslinger',
    'Rehearsed Debater', 'Lightning Bolt', 'Giant Growth', 'Grizzly Bears', 'Raise Dead', 'Pacifism', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string, seatId: number) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, id: string, targets: Record<string, unknown> = {}, seatId = 1) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(card)
    const cast: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    return cast.stackObject.id
  }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const triggers = () => state.stack.filter((item: any) => item.kind !== 'spell')
  return { seats, state, permanent, cast, resolveAll, triggers }
}

const counters = (card: any) => card.counters?.['+1/+1'] ?? card.plusOneCounters ?? 0

describe('a spell that targets a creature (TG5)', () => {
  it('triggers for an instant that targets a creature and puts the counter on (Lecturing Scornmage)', () => {
    const game = table()
    const scornmage = game.permanent('Lecturing Scornmage', 'scornmage', 1)
    game.permanent('Grizzly Bears', 'bears', 2)
    game.cast('Giant Growth', 'growth', { targetCardId: 'bears' })
    expect(game.triggers()).toHaveLength(1)
    game.resolveAll()
    expect(counters(scornmage)).toBe(1)
  })

  it('counts an opponent\'s creature as the target (Melancholic Poet)', () => {
    const game = table()
    game.permanent('Melancholic Poet', 'poet', 1)
    game.permanent('Grizzly Bears', 'bears', 2)
    game.cast('Lightning Bolt', 'bolt', { targetCardId: 'bears' })
    expect(game.triggers()).toHaveLength(1)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(21)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('bears')
  })

  it('does not trigger for a spell that targets a player, or for an untargeted creature spell', () => {
    const game = table()
    game.permanent('Melancholic Poet', 'poet', 1)
    game.cast('Lightning Bolt', 'bolt', { targetSeatId: 2 })
    expect(game.triggers()).toHaveLength(0)
    game.resolveAll()
    game.cast('Grizzly Bears', 'my-bears')
    expect(game.triggers()).toHaveLength(0)
  })

  it('does not count a creature card in a graveyard as a creature (Raise Dead)', () => {
    const game = table()
    game.permanent('Rehearsed Debater', 'debater', 1)
    const dead = { ...structuredClone(cards.get('Grizzly Bears')), id: 'dead-bears', ownerSeatId: 1 }
    game.seats[0].graveyardCards.push(dead)
    game.cast('Raise Dead', 'raise', { targetCardId: 'dead-bears' })
    expect(game.triggers()).toHaveLength(0)
  })

  it('does not trigger for an opponent\'s spell', () => {
    const game = table()
    game.permanent('Lecturing Scornmage', 'scornmage', 1)
    game.permanent('Grizzly Bears', 'bears', 1)
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.cast('Lightning Bolt', 'bolt', { targetCardId: 'bears' }, 2)
    expect(game.triggers()).toHaveLength(0)
  })

  it('counts any spell for Hawkeye, an Aura spell included, once per spell', () => {
    const game = table()
    const hawkeye = game.permanent('Hawkeye, Bowslinger', 'hawkeye', 1)
    game.permanent('Grizzly Bears', 'bears', 2)
    game.cast('Pacifism', 'pacifism', { targetCardId: 'bears' })
    expect(game.triggers()).toHaveLength(1)
    const resolved: any = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(counters(hawkeye)).toBe(1)
    // Then scry 1: a library decision for its controller.
    expect(game.state.pendingInspectionSeatId).toBe(1)
  })
})
