import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { loadCommanderCardMap } from './support/game-fixtures'

// TH1: a target permanent the trigger event's player controls: "whenever this
// creature attacks, tap target creature defending player controls" (Fiend
// Binder), "whenever Kogla attacks, destroy target artifact or enchantment
// defending player controls" (Kogla, the Titan Ape) and "whenever this
// creature deals combat damage to a player, destroy target artifact or
// enchantment that player controls" (Sunder Shaman); and "deals 1 damage to
// the player or planeswalker it's attacking" (Hellrider, Raid Bombardment).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fiend Binder', 'Kogla, the Titan Ape', 'Sunder Shaman', 'Grizzly Bears', 'Ornithopter', 'Pacifism',
    'Hellrider', 'Raid Bombardment', 'Ajani Goldmane'])
})

function table(source: string) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy(source, 'source'), copy('Grizzly Bears', 'my-bears'))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'p2-bears', 2), copy('Ornithopter', 'p2-thopter', 2), copy('Pacifism', 'p2-pacifism', 2))
  seats[2].battlefieldCards.push(copy('Grizzly Bears', 'p3-bears', 3), copy('Ornithopter', 'p3-thopter', 3), copy('Pacifism', 'p3-pacifism', 3))
  const trigger = (event: any) => queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  const offered = () => (triggerTargetView(state)?.candidateCards ?? []).map((card: any) => card.id).sort()
  const choose = (id: string) => {
    const response: any = resolvePendingKeywordChoice(seats, state, 1, { value: id })
    expect(response.ok, response.error).toBe(true)
  }
  const ids = (seatIndex: number) => seats[seatIndex].battlefieldCards.map((card: any) => card.id)
  return { seats, state, trigger, offered, choose, ids }
}

describe('a target permanent the event player controls', () => {
  it('taps only a creature the defending player controls (Fiend Binder)', () => {
    const game = table('Fiend Binder')
    game.trigger({ type: 'creature-attacks', cardId: 'source', seatId: 1, defenderSeatId: 3 })
    expect(game.offered()).toEqual(['p3-bears', 'p3-thopter'])
    game.choose('p3-bears')
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[2].battlefieldCards.find((card: any) => card.id === 'p3-bears').rotation).not.toBe(0)
    expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'p2-bears').rotation).toBe(0)
  })

  it('destroys an artifact or enchantment the defending player controls (Kogla, the Titan Ape)', () => {
    const game = table('Kogla, the Titan Ape')
    game.trigger({ type: 'creature-attacks', cardId: 'source', seatId: 1, defenderSeatId: 2 })
    expect(game.offered()).toEqual(['p2-pacifism', 'p2-thopter'])
    game.choose('p2-thopter')
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.ids(1)).toEqual(['p2-bears', 'p2-pacifism'])
    expect(game.ids(2)).toHaveLength(3)
  })

  it('destroys an artifact or enchantment the damaged player controls (Sunder Shaman)', () => {
    const game = table('Sunder Shaman')
    game.state.step = 'combatDamage'
    game.trigger({ type: 'damage-dealt', sourceCardId: 'source', targetSeatId: 2, amount: 5, combatDamage: true })
    expect(game.offered()).toEqual(['p2-pacifism', 'p2-thopter'])
    game.choose('p2-pacifism')
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.ids(1)).toEqual(['p2-bears', 'p2-thopter'])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['p2-pacifism'])
    expect(game.ids(2)).toHaveLength(3)
  })

  it("deals 1 damage to the player or planeswalker the creature is attacking (Hellrider)", () => {
    const game = table('Hellrider')
    game.seats[2].battlefieldCards.push({ ...structuredClone(cards.get('Ajani Goldmane')), id: 'p3-ajani', ownerSeatId: 3,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, numberCounter: 4 })
    game.trigger({ type: 'creature-attacks', cardId: 'my-bears', seatId: 1, defenderSeatId: 2, targetSeatId: 2 })
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 19, 20])
    game.trigger({ type: 'creature-attacks', cardId: 'my-bears', seatId: 1, defenderSeatId: 3, targetCardId: 'p3-ajani' })
    { const r: any = resolveTopOfStack(game.seats, game.state); expect(r.ok, r.error).toBe(true) }
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 19, 20])
    expect(getCounterAmount(game.seats[2].battlefieldCards.find((card: any) => card.id === 'p3-ajani'), 'loyalty')).toBe(3)
    // An opponent's creature attacking doesn't trigger it.
    game.trigger({ type: 'creature-attacks', cardId: 'p2-bears', seatId: 2, defenderSeatId: 1, targetSeatId: 1 })
    expect(game.state.stack).toHaveLength(0)
  })

  it('triggers only for a creature with power 2 or less (Raid Bombardment)', () => {
    const game = table('Raid Bombardment')
    game.seats[0].battlefieldCards.push({ ...structuredClone(cards.get('Hellrider')), id: 'my-hellrider', ownerSeatId: 1,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    game.trigger({ type: 'creature-attacks', cardId: 'my-hellrider', seatId: 1, defenderSeatId: 3, targetSeatId: 3 })
    // Hellrider's own trigger only: 3 power is more than 2.
    expect(game.state.stack).toHaveLength(1)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    game.trigger({ type: 'creature-attacks', cardId: 'my-bears', seatId: 1, defenderSeatId: 3, targetSeatId: 3 })
    expect(game.state.stack).toHaveLength(2)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20, 17])
  })
})
