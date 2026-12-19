import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC16: "Exile <this>. Return it to the battlefield [tapped] under its owner's
// control at the beginning of the next end step", with the card's name or
// "this creature" (Saltskitter) and tapped (Nezahal, Primal Tide).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Saltskitter', 'Nezahal, Primal Tide', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  return { seats, state, copy }
}

describe('a permanent exiling itself until the next end step', () => {
  it('exiles Saltskitter when another creature enters, to return under its owner\'s control', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Saltskitter', 'skitter'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    const event = { type: 'permanent-entered', cardId: 'bears', seatId: 2 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const exiled = game.seats[0].exileCards.find((card: any) => card.id === 'skitter')
    expect(exiled?.returnFromExileAtNextEndStep).toBe(true)
    expect(exiled?.returnFromExileTapped).not.toBe(true)
  })

  it('exiles Nezahal for three discarded cards, to return tapped', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Nezahal, Primal Tide', 'nezahal'))
    game.seats[0].handCards.push(game.copy('Island', 'a'), game.copy('Island', 'b'), game.copy('Island', 'c'))
    // Positional as in tests/activation-cost-parts.test.ts: the last argument is the cost payments.
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'nezahal', 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, [{ cardIds: ['a', 'b', 'c'] }])
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id).sort()).toEqual(['a', 'b', 'c'])
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const exiled = game.seats[0].exileCards.find((card: any) => card.id === 'nezahal')
    expect(exiled?.returnFromExileAtNextEndStep).toBe(true)
    expect(exiled?.returnFromExileTapped).toBe(true)
  })
})
