import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Imported effects that grant shroud, fear and landwalk (PK1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Mage's Guile", 'Shriek of Dread', 'Nighthaze', 'Shock', 'Grizzly Bears',
    'Typhoid Rats', 'Swamp'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (name: string, targetCardId: string, seatId = 1) => {
    const id = `${name}-${targetCardId}`
    const card = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, id, getCardSpellDefinition(card), { targetCardId },
      getBattlefieldTriggeredAbilities, {})
    if (result.ok) {
      while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    return result
  }
  return { seats, state, copy, cast }
}

describe('granted evasion and protection keywords', () => {
  it('a creature given shroud can\'t be targeted (Mage\'s Guile)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bear', 1))
    expect(game.cast("Mage's Guile", 'bear').ok).toBe(true)
    expect(game.cast('Shock', 'bear', 2).ok).toBe(false)
  })

  it('a creature given fear can be blocked only by black or artifact creatures (Shriek of Dread)', () => {
    const game = table()
    const attacker = game.copy('Grizzly Bears', 'attacker', 1)
    game.seats[0].battlefieldCards.push(attacker)
    const greenBlocker = game.copy('Grizzly Bears', 'green', 2)
    const blackBlocker = game.copy('Typhoid Rats', 'black', 2)
    game.seats[1].battlefieldCards.push(greenBlocker, blackBlocker)
    expect(game.cast('Shriek of Dread', 'attacker').ok).toBe(true)
    expect(canBlockAttacker(game.seats, game.state, greenBlocker, attacker, game.seats[1])).toBe(false)
    expect(canBlockAttacker(game.seats, game.state, blackBlocker, attacker, game.seats[1])).toBe(true)
  })

  it('a creature given swampwalk can\'t be blocked while the defender controls a Swamp (Nighthaze)', () => {
    const game = table()
    const attacker = game.copy('Grizzly Bears', 'attacker', 1)
    game.seats[0].battlefieldCards.push(attacker)
    const blocker = game.copy('Grizzly Bears', 'blocker', 2)
    game.seats[1].battlefieldCards.push(blocker)
    expect(game.cast('Nighthaze', 'attacker').ok).toBe(true)
    expect(canBlockAttacker(game.seats, game.state, blocker, attacker, game.seats[1])).toBe(true)
    game.seats[1].battlefieldCards.push(game.copy('Swamp', 'swamp', 2))
    expect(canBlockAttacker(game.seats, game.state, blocker, attacker, game.seats[1])).toBe(false)
  })
})
