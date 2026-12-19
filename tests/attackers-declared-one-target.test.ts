import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { passPriority } from '../server/combat-rules.mjs'
import { createRulesRuntimeState, resolveTopOfStack } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TR1: "Whenever you attack a player [or planeswalker] (with one or more /
// two or more <creatures>)": one trigger for each player (or planeswalker)
// attacked, counting the creatures attacking it.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Attuma, Atlantean Warlord', 'Landroval, Horizon Witness', 'Rigo, Streetwise Mentor',
    'Merfolk of the Pearl Trident', 'Grizzly Bears', 'Hill Giant', 'Ajani Goldmane', 'Forest'])
})

// Seat 1 attacks; seats 2 and 3 defend; seat 2 controls Ajani Goldmane.
function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[1].battlefieldCards.push({ ...copy('Ajani Goldmane', 'ajani', 2), counters: { loyalty: 4 } })
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Declare the attacks ([cardId, defenderSeatId, defenderCardId?]) and pass
  // priority: the attack triggers go on the stack.
  const attackWith = (attacks: [string, number, string?][]) => {
    const declared = structuredClone(state)
    declared.attackers = attacks.map(([cardId, defenderSeatId, defenderCardId]) => ({ cardId, defenderSeatId,
      ...(defenderCardId ? { defenderCardId } : {}) }))
    declared.passedPrioritySeatIds = [2, 3]
    const result: any = passPriority(seats, declared, 1, getBattlefieldTriggeredAbilities as any)
    expect(result.ok, result.error).toBe(true)
    lastState = result.turnState
    return result.turnState.stack.map((item: any) => item.sourceCardId)
  }
  let lastState: any = null
  // Resolve the stack of the last attack; the number of cards drawn by seat 1.
  const resolveAll = () => {
    const before = seats[0].handCards.length
    while (lastState.stack.length) {
      const resolved: any = resolveTopOfStack(seats, lastState)
      expect(resolved.ok, resolved.error).toBe(true)
      lastState = resolved.turnState ?? lastState
    }
    return seats[0].handCards.length - before
  }
  const count = (stack: string[], id: string) => stack.filter((sourceCardId) => sourceCardId === id).length
  return { seats, copy, attackWith, count, resolveAll }
}

describe('attacks on one player triggers', () => {
  it('triggers once for each player Merfolk attack (Attuma, Atlantean Warlord)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Attuma, Atlantean Warlord', 'attuma'),
      game.copy('Merfolk of the Pearl Trident', 'merfolk-1'), game.copy('Merfolk of the Pearl Trident', 'merfolk-2'),
      game.copy('Grizzly Bears', 'bears'))
    expect(game.count(game.attackWith([['bears', 2]]), 'attuma')).toBe(0)
    expect(game.count(game.attackWith([['merfolk-1', 2], ['merfolk-2', 2]]), 'attuma')).toBe(1)
    expect(game.count(game.attackWith([['merfolk-1', 2], ['merfolk-2', 3]]), 'attuma')).toBe(2)
    expect(game.resolveAll()).toBe(2)
    // A planeswalker isn't a player.
    expect(game.count(game.attackWith([['merfolk-1', 2, 'ajani']]), 'attuma')).toBe(0)
  })

  it('counts the creatures attacking each player (Landroval, Horizon Witness)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Landroval, Horizon Witness', 'landroval'),
      game.copy('Grizzly Bears', 'bears'), game.copy('Hill Giant', 'giant'))
    expect(game.count(game.attackWith([['bears', 2], ['giant', 3]]), 'landroval')).toBe(0)
    expect(game.count(game.attackWith([['bears', 2], ['giant', 2]]), 'landroval')).toBe(1)
  })

  it('triggers for a player or a planeswalker attacked (Rigo, Streetwise Mentor)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Rigo, Streetwise Mentor', 'rigo'),
      game.copy('Merfolk of the Pearl Trident', 'merfolk'), game.copy('Grizzly Bears', 'bears'))
    expect(game.count(game.attackWith([['merfolk', 2, 'ajani']]), 'rigo')).toBe(1)
    expect(game.count(game.attackWith([['merfolk', 3], ['bears', 2]]), 'rigo')).toBe(1)
    expect(game.count(game.attackWith([['bears', 2]]), 'rigo')).toBe(0)
  })
})
