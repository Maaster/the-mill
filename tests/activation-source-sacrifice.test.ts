import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// A legacy activated ability without `sacrificeSource` used to sacrifice its
// nonland source when activated (the land default). Only abilities whose cost
// says "Sacrifice this" sacrifice it.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Grindclock', 'Shadowspear', 'Myr Turbine', 'Obelisk of Alara',
    'Mnemonic Sphere', 'Forest'])
})

function table(name: string) {
  const copy = (cardName: string, id: string) =>
    ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (const seat of seats) {
    for (let index = 0; index < 4; index += 1) seat.mainDeck.push({ ...copy('Forest', `deck-${seat.id}-${index}`), ownerSeatId: seat.id })
  }
  const source = copy(name, 'source')
  seats[0].battlefieldCards.push(source)
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const activate = (index: number, targetSeatId?: number) => {
    source.rotation = 0
    const activated: any = activateLandAbility(seats, state, 1, 'source', index, undefined, undefined, targetSeatId)
    expect(activated.ok, activated.error).toBe(true)
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, source, activate }
}

describe('activating a nonland permanent keeps it unless the cost sacrifices it', () => {
  it('puts charge counters on Grindclock and mills that many', () => {
    const game = table('Grindclock')
    game.activate(0)
    game.activate(0)
    expect(game.seats[0].battlefieldCards).toEqual([game.source])
    expect(getCounterAmount(game.source, 'charge')).toBe(2)
    game.activate(1, 2)
    expect(game.seats[0].battlefieldCards).toEqual([game.source])
    expect(game.seats[1].graveyardCards).toHaveLength(2)
  })

  it.each(['Shadowspear', 'Myr Turbine', 'Obelisk of Alara'])('keeps %s on the battlefield', (name) => {
    const game = table(name)
    game.activate(0)
    expect(game.seats[0].battlefieldCards[0]).toBe(game.source)
    expect(game.seats[0].graveyardCards).toHaveLength(0)
  })

  it('still sacrifices a source whose cost says so (Mnemonic Sphere)', () => {
    const game = table('Mnemonic Sphere')
    game.activate(0)
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['source'])
    expect(game.seats[0].handCards).toHaveLength(2)
  })
})
