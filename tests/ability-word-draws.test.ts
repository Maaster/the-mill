import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DX2: draws on abilities labelled by an ability word ("Sleight of Hand —
// {8}: Draw two cards", "Ferocious — ...: Draw a card for each creature you
// control with power 4 or greater").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Tymora's Invoker", 'Shaman of the Great Hunt', 'Hill Giant', 'Craw Wurm', 'Island'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seat: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [],
    graveyardCards: [], exileCards: [], mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${index}`)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const activate = (cardId: string, hybridManaPayments?: string[]) => {
    const args: any[] = new Array(25).fill(undefined)
    args[13] = hybridManaPayments
    const activated: any = activateLandAbility([seat], state, 1, cardId, 0, ...args)
    expect(activated.ok, activated.error).toBe(true)
    const resolved: any = resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seat, copy, activate }
}

describe('draws labelled by an ability word (DX2)', () => {
  it('draws two cards (Tymora\'s Invoker)', () => {
    const game = table()
    game.seat.battlefieldCards.push(game.copy("Tymora's Invoker", 'invoker'))
    game.activate('invoker')
    expect(game.seat.handCards).toHaveLength(2)
  })

  it('draws a card for each creature you control with power 4 or greater (Shaman of the Great Hunt)', () => {
    const game = table()
    game.seat.battlefieldCards.push(game.copy('Shaman of the Great Hunt', 'shaman'), game.copy('Craw Wurm', 'wurm'),
      game.copy('Hill Giant', 'giant'))
    game.activate('shaman', ['green', 'blue'])
    // The Shaman (4/2) and the Craw Wurm (6/4); not the Hill Giant (3/3).
    expect(game.seat.handCards).toHaveLength(2)
  })
})
