import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// The creature an imported Aura or Equipment is attached to (AU1): "tap /
// untap enchanted creature", "put a +1/+1 counter on enchanted creature", and
// "enchanted creature doesn't untap during its controller's untap step".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Claustrophobia', 'Freed from the Real', 'Daily Regimen', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (const seat of seats) {
    for (let index = 0; index < 5; index += 1) seat.mainDeck.push(copy('Forest', `deck-${seat.id}-${index}`, seat.id))
  }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      // The table queues the triggers the resolution caused, as the server does.
      const events = resolved.events ?? []
      if (events.length) queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  const enchant = (name: string, id: string, targetCardId: string) => {
    const aura = copy(name, id, 1)
    seats[0].handCards.push(aura)
    const cast = castSpell(seats, state, 1, id, getCardSpellDefinition(aura), { targetCardId }, [], {})
    expect(cast.ok, cast.error).toBe(true)
    resolve()
    return seats[0].battlefieldCards.find((card: any) => card.id === id)
  }
  return { seats, state, copy, resolve, enchant }
}

describe('effects on the attached creature', () => {
  it('taps the enchanted creature as it enters, and it stays tapped in its untap step (Claustrophobia)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 2)
    const forest = game.copy('Forest', 'forest', 2)
    game.seats[1].battlefieldCards.push(bear, forest)
    expect(game.enchant('Claustrophobia', 'claustrophobia', 'bear').attachedToCardId).toBe('bear')
    expect(bear.rotation).toBe(90)
    forest.rotation = 90
    const next = advanceTurnWithCombat(game.seats, game.state)
    expect(next.activeSeatId).toBe(2)
    // The enchanted creature doesn't untap; the controller's other permanents do.
    expect(bear.rotation).toBe(90)
    expect(forest.rotation).toBe(0)
  })

  it('untaps normally once the Aura is gone (Claustrophobia)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 2)
    game.seats[1].battlefieldCards.push(bear)
    game.enchant('Claustrophobia', 'claustrophobia', 'bear')
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'claustrophobia')
    advanceTurnWithCombat(game.seats, game.state)
    expect(bear.rotation).toBe(0)
  })

  it('{U}: tap / untap enchanted creature (Freed from the Real)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    game.seats[0].battlefieldCards.push(bear)
    game.enchant('Freed from the Real', 'freed', 'bear')
    expect(activateLandAbility(game.seats, game.state, 1, 'freed', 0).ok).toBe(true)
    game.resolve()
    expect(bear.rotation).toBe(90)
    expect(activateLandAbility(game.seats, game.state, 1, 'freed', 1).ok).toBe(true)
    game.resolve()
    expect(bear.rotation).toBe(0)
  })

  it('puts a +1/+1 counter on the enchanted creature (Daily Regimen)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 2)
    game.seats[1].battlefieldCards.push(bear)
    game.enchant('Daily Regimen', 'regimen', 'bear')
    expect(activateLandAbility(game.seats, game.state, 1, 'regimen', 0).ok).toBe(true)
    game.resolve()
    expect(bear.plusOneCounters ?? bear.counters?.['+1/+1']).toBe(1)
  })
})
