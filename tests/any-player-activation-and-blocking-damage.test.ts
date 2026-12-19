import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DX6: "Any player may activate this ability" (Squallmonger, Saproling
// Cluster, Flailing Manticore, Excavation): the activating player pays the
// costs and controls the ability (602.2). And damage to a creature blocking
// this creature (Flowstone Salamander, Battle-Scarred Goblin).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Squallmonger', 'Saproling Cluster', 'Flailing Manticore', 'Excavation', 'Flowstone Salamander',
    'Battle-Scarred Goblin', 'Birds of Paradise', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [copy('Island', `hand-${id}`, id)], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `library-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 3, green: 0, colorless: 3 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  // `args`: activateLandAbility's parameters after the ability index, from targetCardId on.
  const activate = (actorSeatId: number, cardId: string, abilityIndex = 0, args: any[] = []) => {
    state.prioritySeatId = actorSeatId
    return activateLandAbility(seats, state, actorSeatId, cardId, abilityIndex, ...args) as any
  }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const find = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
  return { seats, state, copy, put, activate, resolve, find }
}

describe('any player may activate this ability (DX6)', () => {
  it('lets an opponent activate it with their own mana and control it (Squallmonger)', () => {
    const game = table()
    game.put(1, 'Squallmonger', 'squall')
    game.put(1, 'Birds of Paradise', 'my-birds')
    game.put(2, 'Grizzly Bears', 'p2-bears')
    const activated = game.activate(2, 'squall')
    expect(activated.ok, activated.error).toBe(true)
    expect(game.state.stack.at(-1).controllerSeatId).toBe(2)
    // The opponent paid {2}; you paid nothing.
    expect(game.seats[1].manaCounters.colorless + game.seats[1].manaCounters.red).toBe(4)
    expect(game.seats[0].manaCounters.colorless + game.seats[0].manaCounters.red).toBe(6)
    game.resolve()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([19, 19])
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('my-birds')
    expect(game.find('p2-bears').damageMarked).toBe(0)
  })

  it('gives the token to the activating player, who discards from their own hand (Saproling Cluster)', () => {
    const game = table()
    game.put(1, 'Saproling Cluster', 'cluster')
    const activated = game.activate(2, 'cluster', 0, [undefined, undefined, undefined, 'hand-2'])
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[1].handCards).toHaveLength(0)
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[1].battlefieldCards.map((card: any) => card.name)).toEqual(['Saproling'])
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['cluster'])
  })

  it('lets an opponent shrink your creature (Flailing Manticore)', () => {
    const game = table()
    game.put(1, 'Flailing Manticore', 'manticore')
    const activated = game.activate(2, 'manticore', 1)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    const characteristics: any = deriveCardCharacteristics(game.find('manticore'), game.state.continuousEffects, game.seats, game.state)
    expect([characteristics.power, characteristics.toughness]).toEqual([2, 2])
  })

  it('has the activating player sacrifice one of their lands and draw (Excavation)', () => {
    const game = table()
    game.put(1, 'Excavation', 'excavation')
    game.put(1, 'Forest', 'my-forest')
    game.put(2, 'Forest', 'p2-forest')
    expect(game.activate(2, 'excavation', 0, [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      ['my-forest']]).ok).toBe(false)
    const activated = game.activate(2, 'excavation', 0, [undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, ['p2-forest']])
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['p2-forest'])
    expect(game.seats[1].handCards).toHaveLength(2)
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})

describe('damage to a creature blocking it (DX6)', () => {
  it('targets only a creature blocking it (Flowstone Salamander)', () => {
    const game = table()
    game.put(1, 'Flowstone Salamander', 'salamander')
    game.put(2, 'Grizzly Bears', 'blocker')
    game.put(2, 'Hill Giant', 'bystander')
    game.state.step = 'declareBlockers'
    game.state.attackers = [{ cardId: 'salamander', defenderSeatId: 2 }]
    game.state.blockers = [{ cardId: 'blocker', attackerId: 'salamander' }]
    expect(game.activate(1, 'salamander', 0, ['bystander']).ok).toBe(false)
    const activated = game.activate(1, 'salamander', 0, ['blocker'])
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.find('blocker').damageMarked).toBe(1)
  })

  it('damages each creature blocking it when it becomes blocked (Battle-Scarred Goblin)', () => {
    const game = table()
    game.put(1, 'Battle-Scarred Goblin', 'goblin')
    game.put(1, 'Grizzly Bears', 'other-attacker')
    game.put(2, 'Hill Giant', 'giant-1')
    game.put(2, 'Hill Giant', 'giant-2')
    game.put(2, 'Hill Giant', 'giant-3')
    game.state.step = 'declareBlockers'
    game.state.attackers = [{ cardId: 'goblin', defenderSeatId: 2 }, { cardId: 'other-attacker', defenderSeatId: 2 }]
    game.state.blockers = [{ cardId: 'giant-1', attackerId: 'goblin' }, { cardId: 'giant-2', attackerId: 'goblin' },
      { cardId: 'giant-3', attackerId: 'other-attacker' }]
    const event = { type: 'creature-becomes-blocked', cardId: 'goblin', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    expect(['giant-1', 'giant-2', 'giant-3'].map((id) => game.find(id).damageMarked)).toEqual([1, 1, 0])
  })
})
