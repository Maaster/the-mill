import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Enchanted / equipped creature has 'whenever this creature ...'" (GT1): the
// Aura's or Equipment's trigger about the attached creature, controlled by
// that creature's controller.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Staggering Insight', 'Power Fist', 'Candlestick', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  for (const seat of seats) {
    for (let index = 0; index < 5; index += 1) seat.mainDeck.push(copy('Forest', `deck-${seat.id}-${index}`, seat.id))
  }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'combatDamage',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const attach = (attachment: any, creature: any, seatIndex: number) => {
    attachment.attachedToCardId = creature.id
    seats[seatIndex].battlefieldCards.push(attachment)
  }
  const fire = (events: any[]) => {
    const queued = queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return queued
  }
  const combatDamage = (sourceCardId: string, sourceSeatId: number, targetSeatId: number, amount: number) =>
    ({ type: 'damage-dealt', sourceCardId, sourceControllerSeatId: sourceSeatId, targetSeatId, amount, combatDamage: true,
      sourceIsCreature: true, targetIsCreature: false })
  return { seats, state, copy, attach, fire, combatDamage }
}

describe('triggers granted to the attached creature', () => {
  it('the enchanted creature deals combat damage to a player: its controller draws (Staggering Insight)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    game.seats[0].battlefieldCards.push(bear)
    game.attach(game.copy('Staggering Insight', 'insight', 1), bear, 0)
    game.fire([game.combatDamage('bear', 1, 2, 3)])
    expect(game.seats[0].handCards).toHaveLength(1)
    // Another creature's damage doesn't trigger it.
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'other', 1))
    expect(game.fire([game.combatDamage('other', 1, 2, 2)])).toBe(0)
  })

  it("on an opponent's creature, the ability is that creature controller's (Staggering Insight)", () => {
    const game = table()
    const theirs = game.copy('Grizzly Bears', 'theirs', 2)
    game.seats[1].battlefieldCards.push(theirs)
    game.attach(game.copy('Staggering Insight', 'insight', 1), theirs, 0)
    game.fire([game.combatDamage('theirs', 2, 1, 3)])
    expect(game.seats[1].handCards).toHaveLength(1)
    expect(game.seats[0].handCards).toHaveLength(0)
  })

  it('puts that many +1/+1 counters on the equipped creature (Power Fist)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    game.seats[0].battlefieldCards.push(bear)
    game.attach(game.copy('Power Fist', 'fist', 1), bear, 0)
    game.fire([game.combatDamage('bear', 1, 2, 2)])
    expect(bear.plusOneCounters).toBe(2)
  })

  it('surveils 2 whenever the equipped creature attacks; nothing while unattached (Candlestick)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    game.seats[0].battlefieldCards.push(bear)
    const candlestick = game.copy('Candlestick', 'candlestick', 1)
    game.seats[0].battlefieldCards.push(candlestick)
    const attack = [{ type: 'creature-attacks', cardId: 'bear', seatId: 1, attackIndex: 0, attackCount: 1, defenderSeatId: 2, targetSeatId: 2 }]
    expect(game.fire(attack)).toBe(0)
    candlestick.attachedToCardId = 'bear'
    expect(queueTriggeredAbilities(game.seats, game.state, attack, getBattlefieldTriggeredAbilities(game.seats, attack, game.state))).toBe(1)
  })
})
