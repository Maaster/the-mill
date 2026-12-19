import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AT1: "Whenever <a creature matching a filter> attacks (you / you or a
// planeswalker you control / one of your opponents)"; "it" is the attacker.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Glory Bearers', 'Thantis, the Warweaver', 'Genestealer Locus', 'Grizzly Bears',
    'Hill Giant', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // A creature attacks a player; its attack triggers resolve.
  const attack = (cardId: string, seatId: number, defenderSeatId: number) => {
    const event = { type: 'creature-attacks', cardId, seatId, attackIndex: 0, attackCount: 1, defenderSeatId,
      targetSeatId: defenderSeatId }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const stats = (card: any) => {
    const characteristics = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [characteristics.power, characteristics.toughness]
  }
  return { seats, state, copy, attack, stats }
}

describe('filtered attack triggers', () => {
  it('gives another attacking creature you control +0/+1, not itself (Glory Bearers)', () => {
    const game = table()
    const bearers = game.copy('Glory Bearers', 'bearers')
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.push(bearers, bears)
    game.attack('bears', 1, 2)
    expect(game.stats(bears)).toEqual([2, 3])
    const before = game.stats(bearers)
    game.attack('bearers', 1, 2)
    expect(game.stats(bearers)).toEqual(before)
  })

  it('counts creatures attacking you, not another player (Thantis, the Warweaver)', () => {
    const game = table()
    const thantis = game.copy('Thantis, the Warweaver', 'thantis', 2)
    game.seats[1].battlefieldCards.push(thantis)
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Hill Giant', 'giant'))
    game.attack('bears', 1, 2)
    expect(thantis.plusOneCounters).toBe(1)
    game.attack('giant', 1, 3)
    expect(thantis.plusOneCounters).toBe(1)
  })

  it('shrinks creatures attacking you and grows those attacking your opponents (Genestealer Locus)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Genestealer Locus', 'locus', 2))
    const bears = game.copy('Grizzly Bears', 'bears')
    const giant = game.copy('Hill Giant', 'giant')
    game.seats[0].battlefieldCards.push(bears, giant)
    game.attack('bears', 1, 2)
    expect(game.stats(bears)).toEqual([1, 2])
    game.attack('giant', 1, 3)
    expect(game.stats(giant)).toEqual([3, 4])
  })
})
