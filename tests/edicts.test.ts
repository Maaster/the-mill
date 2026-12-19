import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Edicts (SC1): "target player sacrifices a creature of their choice", "each
// player / each opponent sacrifices N permanents". Each player chooses what
// they sacrifice; fewer when they have fewer.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Diabolic Edict', 'Innocent Blood', 'Barter in Blood', 'Yawning Fissure',
    'Grizzly Bears', 'Forest', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const definitions = () => getBattlefieldTriggeredAbilities(seats, [], state)
  const resolve = () => {
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, definitions())
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const put = (seatId: number, name: string, id: string) => seats[seatId - 1].battlefieldCards.push(copy(name, id, seatId))
  const cast = (name: string, targets: Record<string, unknown>) => {
    const card = copy(name, 'spell', 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, 'spell', getCardSpellDefinition(card), targets, definitions(), {})
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const choose = (seatId: number, cardIds: string[]) => {
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(seatId)
    const answered = resolvePendingKeywordChoice(seats, state, seatId, { cardIds })
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const ids = (seatId: number) => seats[seatId - 1].battlefieldCards.map((card: any) => card.id)
  return { seats, state, put, cast, choose, ids }
}

describe('edicts', () => {
  it('target player sacrifices a creature of their choice (Diabolic Edict)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bear-a')
    game.put(2, 'Grizzly Bears', 'bear-b')
    game.put(2, 'Sol Ring', 'ring')
    game.cast('Diabolic Edict', { targetSeatId: 2 })
    game.choose(2, ['bear-b'])
    expect(game.ids(2)).toEqual(['bear-a', 'ring'])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear-b'])
  })

  it('each player, you included, sacrifices a creature; a player without one sacrifices nothing (Innocent Blood)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'mine')
    game.put(2, 'Grizzly Bears', 'theirs')
    game.put(3, 'Sol Ring', 'ring')
    game.cast('Innocent Blood', {})
    // Each player with a single creature has no real choice.
    expect(game.ids(1)).toEqual([])
    expect(game.ids(2)).toEqual([])
    expect(game.ids(3)).toEqual(['ring'])
  })

  it('each player sacrifices two creatures (Barter in Blood)', () => {
    const game = table()
    for (const id of ['a', 'b', 'c']) game.put(2, 'Grizzly Bears', id)
    game.put(3, 'Grizzly Bears', 'lone')
    game.cast('Barter in Blood', {})
    game.choose(2, ['a', 'c'])
    // With fewer creatures than asked, the player still confirms the one they have.
    game.choose(3, ['lone'])
    expect(game.ids(2)).toEqual(['b'])
    expect(game.ids(3)).toEqual([])
  })

  it('only opponents sacrifice a land (Yawning Fissure)', () => {
    const game = table()
    game.put(1, 'Forest', 'my-land')
    game.put(2, 'Forest', 'land-2')
    game.put(3, 'Forest', 'land-3')
    game.cast('Yawning Fissure', {})
    expect(game.ids(1)).toEqual(['my-land'])
    expect(game.ids(2)).toEqual([])
    expect(game.ids(3)).toEqual([])
  })
})
