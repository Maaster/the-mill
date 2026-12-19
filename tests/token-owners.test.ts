import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TO1: tokens created for another player: "its controller creates ..." (the
// destroyed or countered target's controller, recorded before it left) and the
// triggered card's controller ("when this creature dies, create ...").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Beast Within', 'Swan Song', 'Penumbra Kavu', 'Grizzly Bears', 'Shock'])
})

const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
  rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
  }
  const cast = (name: string, targets: any) => {
    const card = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
  }
  const tokens = (seatIndex: number) => seats[seatIndex].battlefieldCards.filter((entry: any) => entry.isToken).map((entry: any) => entry.name)
  return { seats, state, resolveAll, cast, tokens }
}

describe('tokens created for another player', () => {
  it('gives the destroyed permanent\'s controller the token (Beast Within)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
    game.cast('Beast Within', { targetCardId: 'bears' })
    game.resolveAll()
    expect(game.tokens(1)).toEqual(['Beast'])
    expect(game.tokens(0)).toEqual([])
  })

  it('gives the countered spell\'s controller the token (Swan Song)', () => {
    const game = table()
    const shock = copy('Shock', 'their-shock', 2)
    game.state.stack.push({ id: 'their-shock', kind: 'spell', controllerSeatId: 2, sourceCardId: shock.id, cardSnapshot: shock,
      targets: [], instructions: [] })
    game.cast('Swan Song', { stackObjectId: 'their-shock' })
    while (game.state.stack.some((entry: any) => entry.id !== 'their-shock')) {
      const resolved: any = resolveTopOfStack(game.seats, game.state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    expect(game.state.stack.some((entry: any) => entry.id === 'their-shock')).toBe(false)
    expect(game.tokens(1)).toEqual(['Bird'])
  })

  it('creates the dying creature\'s token for its controller (Penumbra Kavu)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(copy('Penumbra Kavu', 'kavu', 1))
    game.cast('Beast Within', { targetCardId: 'kavu' })
    game.resolveAll()
    expect(game.tokens(0).sort()).toEqual(['Beast', 'Kavu'])
  })
})
