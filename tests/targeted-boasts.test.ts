import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { activateKeywordAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EK6: imported Boasts with a target (702.142): the target is chosen as the
// Boast is activated and checked again as it resolves (608.2b).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hagi Mob', 'Draugr Recruiter', 'Duskwielder', 'Grizzly Bears'])
})

function table(name: string) {
  const copy = (cardName: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'postcombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    attackedCardIdsThisTurn: ['source'] }
  seats[0].battlefieldCards.push(copy(name, 'source'))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'their-bears', 2))
  // Boast with a card target, or a player target (activateKeywordAbility's targetSeatId).
  const activate = (targetCardId?: string, targetSeatId?: number) => activateKeywordAbility(seats, state, 1, 'source', 'boast',
    targetCardId, [], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, targetSeatId) as any
  const resolve = () => {
    while (state.stack.length) {
      const result: any = resolveTopOfStack(seats, state)
      expect(result.ok, result.error).toBe(true)
    }
    state.prioritySeatId = 1
  }
  return { seats, state, copy, activate, resolve }
}

describe('Boasts with a target', () => {
  it('deals 1 damage to a player or a creature (Hagi Mob)', () => {
    const game = table('Hagi Mob')
    expect(game.activate()).toMatchObject({ ok: false, error: 'Choose a legal target for this Boast ability.' })
    const activated = game.activate(undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(19)
    const other = table('Hagi Mob')
    expect(other.activate('their-bears').ok).toBe(true)
    other.resolve()
    expect(other.seats[1].battlefieldCards[0].damageMarked).toBe(1)
  })

  it('returns a creature card from your graveyard, and refuses one from another graveyard (Draugr Recruiter)', () => {
    const game = table('Draugr Recruiter')
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'mine'))
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'theirs', 2))
    expect(game.activate('theirs').ok).toBe(false)
    const activated = game.activate('mine')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['mine'])
  })

  it('targets only an opponent, and does nothing if the target is gone (Duskwielder)', () => {
    const game = table('Duskwielder')
    expect(game.activate(undefined, 1).ok).toBe(false)
    expect(game.activate(undefined, 2).ok).toBe(true)
    game.seats[1].isEliminated = true
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(20)
  })
})
