import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SV6: a spell on the stack paired with a card target (Lost in the Mist,
// Suffocating Blast, Essence Capture, Trap Essence, Sokka's Haiku): both chosen
// as the spell is cast (601.2c), each part checked on its own as it resolves
// (608.2b).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lost in the Mist', 'Suffocating Blast', 'Essence Capture', 'Trap Essence',
    "Sokka's Haiku", 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[0].mainDeck.push(...['a', 'b', 'c', 'd'].map((suffix) => copy('Island', `island-${suffix}`, 1)))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  let count = 0
  const cast = (seatId: number, name: string, targets: Record<string, unknown>) => {
    const spell = copy(name, `spell-${seatId}-${count += 1}`, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const put = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const resolveTop = () => expect((resolveTopOfStack(seats, state) as any).ok).toBe(true)
  const zoneOf = (id: string) => seats.flatMap((seat) => ['battlefieldCards', 'graveyardCards', 'exileCards', 'handCards']
    .filter((zone) => seat[zone].some((entry: any) => entry.id === id)).map((zone) => `${seat.id}:${zone}`))[0]
  return { seats, state, copy, cast, put, resolveTop, zoneOf }
}

describe('a spell target paired with a card target (SV6)', () => {
  it('counters the spell and returns the permanent (Lost in the Mist)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(1, 'Grizzly Bears', 'my-bears')
    expect(game.cast(2, 'Lightning Bolt', { targetCardId: 'my-bears' }).ok).toBe(true)
    const bolt = game.state.stack[0]
    expect(game.cast(1, 'Lost in the Mist', { targetCardId: 'bears' }).ok).toBe(false)
    const cast = game.cast(1, 'Lost in the Mist', { stackObjectId: bolt.id, secondTargetCardId: 'bears' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.state.stack.at(-1).targets).toMatchObject([{ stackObjectId: bolt.id }, { cardId: 'bears' }])
    game.resolveTop()
    expect(game.state.stack).toHaveLength(0)
    expect(game.zoneOf('bears')).toBe('2:handCards')
    expect(game.zoneOf('my-bears')).toBe('1:battlefieldCards')
  })

  it('still deals the damage when the spell has left the stack (Suffocating Blast, 608.2b)', () => {
    const game = table()
    game.put(2, 'Hill Giant', 'giant')
    game.put(1, 'Grizzly Bears', 'my-bears')
    expect(game.cast(2, 'Lightning Bolt', { targetCardId: 'my-bears' }).ok).toBe(true)
    const bolt = game.state.stack[0]
    expect(game.cast(1, 'Suffocating Blast', { stackObjectId: bolt.id, secondTargetCardId: 'giant' }).ok).toBe(true)
    // The Bolt leaves the stack first.
    game.state.stack.splice(0, 1)
    game.resolveTop()
    expect(game.zoneOf('giant')).toBe('2:graveyardCards')
  })

  it('counters only a creature spell, with or without the optional counter target (Essence Capture, Trap Essence)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'my-bears')
    expect(game.cast(2, 'Hill Giant', {}).ok).toBe(true)
    const giant = game.state.stack.at(-1)
    expect(game.cast(2, 'Lightning Bolt', { targetCardId: 'my-bears' }).ok).toBe(true)
    const bolt = game.state.stack.at(-1)
    expect(game.cast(1, 'Essence Capture', { stackObjectId: bolt.id }).ok).toBe(false)
    game.state.stack.pop()
    const cast = game.cast(1, 'Essence Capture', { stackObjectId: giant.id, secondTargetCardId: 'my-bears' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveTop()
    expect(game.state.stack.some((item: any) => item.id === giant.id)).toBe(false)
    expect(game.seats[0].battlefieldCards[0].plusOneCounters).toBe(1)
    const trap = table()
    expect(trap.cast(2, 'Hill Giant', {}).ok).toBe(true)
    const other = trap.state.stack.at(-1)
    expect(trap.cast(1, 'Trap Essence', { stackObjectId: other.id }).ok).toBe(true)
    trap.resolveTop()
    expect(trap.state.stack).toHaveLength(0)
  })

  it('counters, draws and mills, and untaps the land (Sokka\'s Haiku)', () => {
    const game = table()
    const forest = game.put(1, 'Forest', 'forest')
    forest.rotation = 90
    expect(game.cast(2, 'Hill Giant', {}).ok).toBe(true)
    const giant = game.state.stack.at(-1)
    expect(game.cast(1, "Sokka's Haiku", { stackObjectId: giant.id, secondTargetCardId: 'forest' }).ok).toBe(true)
    game.resolveTop()
    expect(game.state.stack).toHaveLength(0)
    expect(game.seats[1].graveyardCards).toHaveLength(1)
    expect(game.seats[0].handCards.filter((card: any) => card.id.startsWith('island'))).toHaveLength(1)
    expect(game.seats[0].graveyardCards.filter((card: any) => card.id.startsWith('island'))).toHaveLength(3)
    expect(forest.rotation).toBe(0)
  })

  it('tells the client the first target is a spell', () => {
    const game = table()
    const summary = getCardSpellSummary(game.copy('Lost in the Mist', 'mist'), game.seats, game.state, 1)
    expect(summary.pairedTargetRequirements).toEqual([{ stackSpell: true }, { requirePermanent: true }])
  })
})
