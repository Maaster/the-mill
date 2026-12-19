import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Destroy that creature" for the creature a trigger event names (DS2): the
// creature dealt damage, or the creature that dealt damage to you.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dinosaur Hunter', 'Dripping Dead', 'No Mercy', 'Teysa, Envoy of Ghosts',
    'Toxin Sliver', 'Venomous Fangs', 'Grizzly Bears', 'Hill Giant', 'Raging Swordtooth'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'combatDamage',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatId: number, name: string, id: string, extra: object = {}) => {
    const card = Object.assign(copy(name, id, seatId), extra)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const fire = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const damage = (sourceCardId: string, sourceSeatId: number, target: { seatId?: number, cardId?: string, controller?: number },
    amount: number, combatDamage = true) => ({ type: 'damage-dealt', sourceCardId, sourceControllerSeatId: sourceSeatId, amount,
    combatDamage, sourceIsCreature: true, ...(target.cardId
      ? { targetCardId: target.cardId, targetIsCreature: true, targetControllerSeatId: target.controller }
      : { targetSeatId: target.seatId, targetIsCreature: false }) })
  const ids = (seatId: number, zone: string) => seats[seatId - 1][zone].map((card: any) => card.id)
  return { seats, state, put, fire, damage, ids }
}

describe('destroy the creature the trigger event names', () => {
  it('destroys a Dinosaur it dealt damage to, but not another creature (Dinosaur Hunter)', () => {
    const game = table()
    game.put(1, 'Dinosaur Hunter', 'hunter')
    game.put(2, 'Raging Swordtooth', 'dino')
    game.put(2, 'Grizzly Bears', 'bear')
    game.fire([game.damage('hunter', 1, { cardId: 'bear', controller: 2 }, 2, false)])
    expect(game.ids(2, 'battlefieldCards')).toEqual(['dino', 'bear'])
    game.fire([game.damage('hunter', 1, { cardId: 'dino', controller: 2 }, 2, false)])
    expect(game.ids(2, 'graveyardCards')).toEqual(['dino'])
  })

  it('destroys a creature it dealt combat damage to (Dripping Dead)', () => {
    const game = table()
    game.put(1, 'Dripping Dead', 'dead')
    game.put(2, 'Hill Giant', 'giant')
    game.fire([game.damage('dead', 1, { cardId: 'giant', controller: 2 }, 4)])
    expect(game.ids(2, 'graveyardCards')).toEqual(['giant'])
  })

  it('destroys a creature that deals damage to you, not to another player (No Mercy)', () => {
    const game = table()
    game.put(1, 'No Mercy', 'mercy')
    game.put(2, 'Grizzly Bears', 'bear')
    game.put(2, 'Hill Giant', 'giant')
    game.fire([game.damage('bear', 2, { seatId: 1 }, 2, false)])
    expect(game.ids(2, 'graveyardCards')).toEqual(['bear'])
    expect(game.ids(2, 'battlefieldCards')).toEqual(['giant'])
  })

  it('destroys a creature that deals combat damage to you and creates a Spirit (Teysa, Envoy of Ghosts)', () => {
    const game = table()
    game.put(1, 'Teysa, Envoy of Ghosts', 'teysa')
    game.put(2, 'Grizzly Bears', 'bear')
    game.fire([game.damage('bear', 2, { seatId: 1 }, 2, false)])
    expect(game.ids(2, 'battlefieldCards')).toEqual(['bear'])
    game.fire([game.damage('bear', 2, { seatId: 1 }, 2)])
    expect(game.ids(2, 'graveyardCards')).toEqual(['bear'])
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Teysa, Envoy of Ghosts', 'Spirit'])
  })

  it('destroys a creature a Sliver dealt combat damage to (Toxin Sliver)', () => {
    const game = table()
    game.put(1, 'Toxin Sliver', 'sliver')
    game.put(2, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bear')
    game.put(1, 'Grizzly Bears', 'my-bear')
    game.fire([game.damage('my-bear', 1, { cardId: 'bear', controller: 2 }, 2)])
    expect(game.ids(2, 'battlefieldCards')).toEqual(['giant', 'bear'])
    game.fire([game.damage('sliver', 1, { cardId: 'giant', controller: 2 }, 3)])
    expect(game.ids(2, 'graveyardCards')).toEqual(['giant'])
  })

  it('destroys a creature the enchanted creature dealt damage to (Venomous Fangs)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(1, 'Venomous Fangs', 'fangs', { attachedToCardId: 'bear' })
    game.put(1, 'Grizzly Bears', 'other-bear')
    game.put(2, 'Hill Giant', 'giant')
    game.fire([game.damage('other-bear', 1, { cardId: 'giant', controller: 2 }, 2)])
    expect(game.ids(2, 'battlefieldCards')).toEqual(['giant'])
    game.fire([game.damage('bear', 1, { cardId: 'giant', controller: 2 }, 2, false)])
    expect(game.ids(2, 'graveyardCards')).toEqual(['giant'])
  })
})
