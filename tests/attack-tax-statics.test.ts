import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AT1: "Creatures can't attack you [or planeswalkers you control] unless their
// controller pays {N} for each ..." (508.1h-j), paid from the attacking
// player's mana pool as each creature is declared.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ghostly Prison', 'Baird, Steward of Argive', 'Onakke Oathkeeper',
    'Grizzly Bears', 'Hill Giant', 'Ajani Goldmane'])
})

// Seat 1 attacks; seat 2 has the tax and a planeswalker; seat 3 has nothing.
function table(taxName: string, startingPool: Record<string, number>) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears', 1), copy('Hill Giant', 'giant', 1))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...startingPool }
  seats[1].battlefieldCards.push(copy(taxName, 'tax', 2), { ...copy('Ajani Goldmane', 'ajani', 2), counters: { loyalty: 4 } })
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const attack = (cardId: string, defenderSeatId: number, defenderCardId?: string) =>
    declareAttacker(seats, state, 1, cardId, defenderSeatId, undefined, undefined, defenderCardId) as any
  const pool = () => Object.values(seats[0].manaCounters).reduce((total: number, amount: any) => total + amount, 0)
  return { seats, state, attack, pool }
}

describe('attack taxes', () => {
  it('makes each creature attacking you cost {2} (Ghostly Prison)', () => {
    const game = table('Ghostly Prison', { green: 3 })
    const first = game.attack('bears', 2)
    expect(first.ok, first.error).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(1)
    // One mana left: the second creature can't attack that player.
    expect(game.attack('giant', 2).ok).toBe(false)
    expect(game.seats[0].manaCounters.green).toBe(1)
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'giant').rotation).toBe(0)
  })

  it("doesn't tax attacks on another player or on your planeswalkers (Ghostly Prison)", () => {
    const game = table('Ghostly Prison', {})
    expect(game.attack('bears', 3).ok).toBe(true)
    const walker = game.attack('giant', 2, 'ajani')
    expect(walker.ok, walker.error).toBe(true)
  })

  it('taxes attacks on you and on planeswalkers you control (Baird, Steward of Argive)', () => {
    const game = table('Baird, Steward of Argive', { white: 1, red: 1 })
    const walker = game.attack('bears', 2, 'ajani')
    expect(walker.ok, walker.error).toBe(true)
    const player = game.attack('giant', 2)
    expect(player.ok, player.error).toBe(true)
    expect(game.pool()).toBe(0)
  })

  it('taxes only attacks on planeswalkers you control (Onakke Oathkeeper)', () => {
    const game = table('Onakke Oathkeeper', {})
    expect(game.attack('bears', 2).ok).toBe(true)
    expect(game.attack('giant', 2, 'ajani').ok).toBe(false)
  })
})
