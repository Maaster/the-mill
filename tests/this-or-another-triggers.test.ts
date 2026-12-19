import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TV7: "whenever this or another <creature with a quality> enters (dies)",
// when this permanent isn't one anyway: the source itself (`isSource`) or
// another matching permanent (Ayara, First of Locthwain; Xathrid Necromancer;
// Archon of Redemption).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ayara, First of Locthwain', 'Xathrid Necromancer', 'Archon of Redemption',
    'Vampire Nighthawk', 'Grizzly Bears', 'Elite Vanguard', 'Serra Angel'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, card) => copy('Grizzly Bears', `deck-${id}-${card}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'main1',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const result: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities as any)
      expect(result.ok, result.error).toBe(true)
    }
  }
  const enters = (cardId: string, seatId = 1) => ({ type: 'permanent-entered', cardId, seatId, scryfallUri: `local:${cardId}` })
  const destroy = (cardId: string) => {
    const moved: any = destroyPermanentForRules(seats, state, cardId)
    expect(moved, `destroy ${cardId}`).toBeTruthy()
    return moved.event
  }
  return { seats, state, put, trigger, resolveAll, enters, destroy }
}

describe('this or another', () => {
  it('drains for itself and another black creature you control, not a green one or an opponent’s (Ayara, First of Locthwain)', () => {
    const game = table()
    game.put('Ayara, First of Locthwain', 'ayara')
    game.trigger([game.enters('ayara')])
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([21, 19])
    game.put('Grizzly Bears', 'bears')
    game.put('Vampire Nighthawk', 'their-nighthawk', 2)
    game.trigger([game.enters('bears'), game.enters('their-nighthawk', 2)])
    expect(game.state.stack).toHaveLength(0)
    game.put('Vampire Nighthawk', 'nighthawk')
    game.trigger([game.enters('nighthawk')])
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([22, 18])
  })

  it('makes a Zombie when it or another Human you control dies, not another creature (Xathrid Necromancer)', () => {
    const game = table()
    game.put('Xathrid Necromancer', 'necromancer')
    game.put('Elite Vanguard', 'vanguard')
    game.put('Grizzly Bears', 'bears')
    game.trigger([game.destroy('bears')])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.destroy('vanguard')])
    game.resolveAll()
    game.trigger([game.destroy('necromancer')])
    game.resolveAll()
    const zombies = game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Zombie')
    expect(zombies).toHaveLength(2)
    expect(zombies.every((zombie: any) => zombie.rotation === 90)).toBe(true)
  })

  it('offers life equal to the entering creature’s power for itself and another flyer, not a creature without flying (Archon of Redemption)', () => {
    const game = table()
    game.put('Archon of Redemption', 'archon')
    game.put('Grizzly Bears', 'bears')
    game.trigger([game.enters('bears')])
    expect(game.state.stack).toHaveLength(0)
    game.put('Serra Angel', 'angel')
    game.trigger([game.enters('archon'), game.enters('angel')])
    expect(game.state.stack).toHaveLength(2)
  })
})
