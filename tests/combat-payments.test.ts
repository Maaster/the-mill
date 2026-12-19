import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MY4: costs to attack or block in generic mana (508.1g-h, 509.1d): a
// creature's own ("can't attack or block unless you pay {2}", "{1} for each
// +1/+1 counter on it"), an Aura's on the enchanted creature, and player
// attack taxes with a counted X or on attackers of a color.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Collective Restraint', 'Sphere of Safety', 'Elephant Grass', 'Brainwash',
    'Cowed by Wisdom', 'Phyrexian Marauder', 'Myr Prototype', 'Qal Sisma Behemoth', 'Grizzly Bears', 'Hill Giant',
    'Walking Corpse', 'Plains', 'Island'])
})

const NO_MANA = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
function table() {
  const copy = (name: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) => ({
    ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: { ...NO_MANA } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const attack = (cardId: string, defenderSeatId: number) => {
    refreshBattlefieldRuleEffects(seats, state)
    return declareAttacker(seats, state, 1, cardId, defenderSeatId) as any
  }
  const block = (blockerId: string, attackerId: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    return declareBlocker(seats, state, 2, blockerId, attackerId) as any
  }
  const add = (seat: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const card = copy(name, id, seat, extra)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  const pool = (seat: number) => Object.values(seats[seat - 1].manaCounters).reduce((total: number, amount: any) => total + amount, 0)
  return { seats, state, attack, block, add, pool }
}

describe('player attack taxes with a counted X or on some attackers', () => {
  it('taxes each attacker {X}, the basic land types among its controller’s lands (Collective Restraint)', () => {
    const game = table()
    game.add(1, 'Grizzly Bears', 'bears')
    game.add(1, 'Hill Giant', 'giant')
    game.add(2, 'Collective Restraint', 'restraint')
    game.add(2, 'Plains', 'plains')
    game.add(2, 'Island', 'island')
    game.seats[0].manaCounters.green = 3
    const first = game.attack('bears', 2)
    expect(first.ok, first.error).toBe(true)
    expect(game.pool(1)).toBe(1)
    expect(game.attack('giant', 2).ok).toBe(false)
    expect(game.pool(1)).toBe(1)
    // Another player isn't protected.
    expect(game.attack('giant', 3).ok).toBe(true)
  })

  it('taxes each attacker {X}, the enchantments its controller controls (Sphere of Safety)', () => {
    const game = table()
    game.add(1, 'Grizzly Bears', 'bears')
    game.add(1, 'Hill Giant', 'giant')
    game.add(2, 'Sphere of Safety', 'sphere')
    game.add(2, 'Collective Restraint', 'restraint')
    game.seats[0].manaCounters.green = 2
    // Two enchantments: {2} for Sphere of Safety; Collective Restraint counts no basic land types.
    const first = game.attack('bears', 2)
    expect(first.ok, first.error).toBe(true)
    expect(game.pool(1)).toBe(0)
    expect(game.attack('giant', 2).ok).toBe(false)
  })

  it('keeps black creatures out and taxes nonblack attackers {2} (Elephant Grass)', () => {
    const game = table()
    game.add(1, 'Grizzly Bears', 'bears')
    game.add(1, 'Walking Corpse', 'corpse')
    game.add(2, 'Elephant Grass', 'grass')
    game.seats[0].manaCounters.black = 3
    expect(game.attack('corpse', 2).ok).toBe(false)
    expect(game.pool(1)).toBe(3)
    const bears = game.attack('bears', 2)
    expect(bears.ok, bears.error).toBe(true)
    expect(game.pool(1)).toBe(1)
    // The black creature can attack another player, untaxed.
    expect(game.attack('corpse', 3).ok).toBe(true)
    expect(game.pool(1)).toBe(1)
  })
})

describe("a creature's own cost to attack or block", () => {
  it('makes the enchanted creature pay {3} to attack any player (Brainwash)', () => {
    const game = table()
    game.add(1, 'Grizzly Bears', 'bears')
    game.add(2, 'Brainwash', 'brainwash', { attachedToCardId: 'bears' })
    game.seats[0].manaCounters.green = 2
    expect(game.attack('bears', 3).ok).toBe(false)
    expect(game.seats[0].battlefieldCards[0].rotation).toBe(0)
    game.seats[0].manaCounters.green = 3
    const result = game.attack('bears', 3)
    expect(result.ok, result.error).toBe(true)
    expect(game.pool(1)).toBe(0)
  })

  it('pays {1} for each +1/+1 counter on it (Phyrexian Marauder)', () => {
    const game = table()
    game.add(1, 'Phyrexian Marauder', 'marauder', { plusOneCounters: 2 })
    game.add(1, 'Phyrexian Marauder', 'bare', { plusOneCounters: 0 })
    game.seats[0].manaCounters.colorless = 1
    expect(game.attack('marauder', 2).ok).toBe(false)
    game.seats[0].manaCounters.colorless = 2
    const result = game.attack('marauder', 2)
    expect(result.ok, result.error).toBe(true)
    expect(game.pool(1)).toBe(0)
    // Counted as it is declared.
    game.seats[0].battlefieldCards[1].plusOneCounters = 1
    game.seats[0].manaCounters.colorless = 1
    expect(game.attack('bare', 2).ok).toBe(true)
    expect(game.pool(1)).toBe(0)
  })

  it("counts the cards in the Aura controller's hand (Cowed by Wisdom)", () => {
    const game = table()
    game.add(1, 'Grizzly Bears', 'bears')
    game.add(2, 'Cowed by Wisdom', 'cowed', { attachedToCardId: 'bears' })
    game.seats[1].handCards.push(structuredClone(cards.get('Plains')), structuredClone(cards.get('Island')))
    game.seats[0].handCards.push(structuredClone(cards.get('Plains')))
    game.seats[0].manaCounters.green = 1
    expect(game.attack('bears', 2).ok).toBe(false)
    game.seats[0].manaCounters.green = 2
    expect(game.attack('bears', 2).ok).toBe(true)
    expect(game.pool(1)).toBe(0)
  })

  it('pays {2} to block (Qal Sisma Behemoth)', () => {
    const game = table()
    game.add(1, 'Grizzly Bears', 'bears')
    game.add(1, 'Hill Giant', 'giant')
    game.add(2, 'Qal Sisma Behemoth', 'behemoth')
    Object.assign(game.state, { step: 'declareBlockers', prioritySeatId: 2,
      attackers: [{ cardId: 'bears', defenderSeatId: 2 }, { cardId: 'giant', defenderSeatId: 2 }] })
    game.seats[1].manaCounters.red = 1
    expect(game.block('behemoth', 'bears').error).toBe('Pay {2} from your mana pool before blocking with this creature.')
    expect(game.state.blockers ?? []).toEqual([])
    game.seats[1].manaCounters.red = 2
    const result = game.block('behemoth', 'bears')
    expect(result.ok, result.error).toBe(true)
    expect(game.pool(2)).toBe(0)
  })

  it('pays {1} for each +1/+1 counter to attack and to block (Myr Prototype)', () => {
    const game = table()
    game.add(1, 'Myr Prototype', 'myr', { plusOneCounters: 1 })
    game.add(2, 'Myr Prototype', 'blocker', { plusOneCounters: 3 })
    game.seats[0].manaCounters.colorless = 1
    const attack = game.attack('myr', 2)
    expect(attack.ok, attack.error).toBe(true)
    Object.assign(game.state, { step: 'declareBlockers', prioritySeatId: 2, attackers: [{ cardId: 'myr', defenderSeatId: 2 }] })
    game.seats[1].manaCounters.colorless = 2
    expect(game.block('blocker', 'myr').error).toBe('Pay {3} from your mana pool before blocking with this creature.')
    game.seats[1].manaCounters.colorless = 3
    const blocked = game.block('blocker', 'myr')
    expect(blocked.ok, blocked.error).toBe(true)
    expect(game.pool(2)).toBe(0)
  })
})
