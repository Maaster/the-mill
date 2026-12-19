import { beforeAll, describe, expect, it } from 'vitest'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Imported activated abilities with {X} and two-color hybrid mana in their
// cost (C1): the activation names X and the color each hybrid symbol is paid
// with; the effect reads X.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ballista Squad', 'Blistering Dieflyn', 'Sands of Delirium', 'Grizzly Bears', 'Forest'])
})

function table(mana: Record<string, number>) {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...(id === 1 ? mana : {}) } }))
  for (let index = 0; index < 5; index += 1) seats[1].mainDeck.push(copy('Forest', `library-${index}`, 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const activate = (cardId: string, options: { targetCardId?: string, targetSeatId?: number, xValue?: number,
    hybridManaPayments?: string[] } = {}) => {
    const args: any[] = new Array(25).fill(undefined)
    args[0] = options.targetCardId
    args[1] = options.xValue
    args[2] = options.targetSeatId
    args[13] = options.hybridManaPayments
    return activateLandAbility(seats, state, 1, cardId, 0, ...args)
  }
  const resolve = () => {
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, put, activate, resolve }
}

describe('{X} in an activation cost', () => {
  it('deals X damage to an attacking creature, paying X (Ballista Squad)', () => {
    const game = table({ white: 1, colorless: 3 })
    game.put(0, 'Ballista Squad', 'squad')
    game.put(1, 'Grizzly Bears', 'bear')
    game.state.attackers = [{ cardId: 'bear', attackerSeatId: 2, defenderSeatId: 1 }]
    game.state.step = 'declareBlockers'
    // X = 4 needs more mana than there is.
    expect(game.activate('squad', { targetCardId: 'bear', xValue: 4 }).ok).toBe(false)
    const activated = game.activate('squad', { targetCardId: 'bear', xValue: 2 })
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
  })

  it('mills X cards (Sands of Delirium)', () => {
    const game = table({ colorless: 3 })
    game.put(0, 'Sands of Delirium', 'sands')
    const activated = game.activate('sands', { targetSeatId: 2, xValue: 3 })
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[1].graveyardCards).toHaveLength(3)
    expect(game.seats[0].manaCounters.colorless).toBe(0)
  })
})

describe('two-color hybrid mana in an activation cost', () => {
  it('is paid with either color (Blistering Dieflyn)', () => {
    const game = table({ red: 1, black: 1 })
    const dieflyn = game.put(0, 'Blistering Dieflyn', 'dieflyn')
    expect(game.activate('dieflyn', { hybridManaPayments: ['green'] }).ok).toBe(false)
    const first = game.activate('dieflyn', { hybridManaPayments: ['red'] })
    expect(first.ok, first.error).toBe(true)
    game.resolve()
    const second = game.activate('dieflyn', { hybridManaPayments: ['black'] })
    expect(second.ok, second.error).toBe(true)
    game.resolve()
    expect(game.seats[0].manaCounters).toMatchObject({ red: 0, black: 0 })
    expect(game.activate('dieflyn', { hybridManaPayments: ['red'] }).ok).toBe(false)
    expect(dieflyn.id).toBe('dieflyn')
  })
})
