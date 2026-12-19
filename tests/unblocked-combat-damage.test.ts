import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SC4: "You may have this creature assign its combat damage as though it
// weren't blocked" (510.1c): its controller chooses in the combat damage step.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Thorn Elemental', 'Siege Behemoth', 'Grizzly Bears', 'Hill Giant'])
})

// Seat 1 attacks seat 2 with each attacker; seat 2 blocks each with a Grizzly Bears.
function table(attackers: string[]) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'combatDamage',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  attackers.forEach((name, index) => {
    seats[0].battlefieldCards.push(copy(name, `attacker-${index}`, 1))
    seats[1].battlefieldCards.push(copy('Grizzly Bears', `blocker-${index}`, 2))
    state.attackers.push({ cardId: `attacker-${index}`, defenderSeatId: 2 })
    state.blockers.push({ cardId: `blocker-${index}`, attackerId: `attacker-${index}` })
  })
  refreshBattlefieldRuleEffects(seats, state)
  const card = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
  return { seats, state, card }
}

function answer(game: ReturnType<typeof table>, value: 'yes' | 'no') {
  const decision = game.state.pendingKeywordChoice.decision
  expect(decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
  const response: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value })
  expect(response.ok, response.error).toBe(true)
}

describe('assigning combat damage as though unblocked', () => {
  it('deals its damage to the defending player when its controller chooses to (Thorn Elemental)', () => {
    const game = table(['Thorn Elemental'])
    const started: any = resolveCombatDamage(game.seats, game.state)
    expect(started.ok, started.error).toBe(true)
    answer(game, 'yes')
    expect(game.seats[1].lifeTotal).toBe(33)
    // The blocker takes none, but still deals its damage.
    expect(game.card('blocker-0')?.damageMarked ?? 0).toBe(0)
    expect(game.card('attacker-0').damageMarked).toBe(2)
  })

  it('assigns its damage to the blocker when its controller declines (Thorn Elemental)', () => {
    const game = table(['Thorn Elemental'])
    expect((resolveCombatDamage(game.seats, game.state) as any).ok).toBe(true)
    answer(game, 'no')
    expect(game.seats[1].lifeTotal).toBe(40)
    expect(game.card('blocker-0')).toBeUndefined()
  })

  it('offers it for each creature you control while Siege Behemoth attacks, and never for an unblocked one', () => {
    const game = table(['Siege Behemoth', 'Hill Giant'])
    expect((resolveCombatDamage(game.seats, game.state) as any).ok).toBe(true)
    answer(game, 'no')
    answer(game, 'yes')
    expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    // Hill Giant's 3 to the player; Siege Behemoth's 7 to its blocker.
    expect(game.seats[1].lifeTotal).toBe(37)

    const alone = table(['Hill Giant'])
    expect((resolveCombatDamage(alone.seats, alone.state) as any).ok).toBe(true)
    expect(alone.state.pendingKeywordChoice ?? null).toBeNull()
    expect(alone.seats[1].lifeTotal).toBe(40)
  })
})
