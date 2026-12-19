import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { loadCommanderCardProfiles } from './support/game-fixtures'

// ED1: Encore (702.141a): "For each opponent, create a token that's a copy of
// this card that attacks that opponent this turn if able. The tokens gain
// haste." The tokens enter untapped and not attacking; when attackers are
// declared, each must attack its opponent (508.1d). Trove Tracker, imported.
let tracker: any

beforeAll(async () => {
  ;[tracker] = await loadCommanderCardProfiles(['Trove Tracker'])
})

function encoreTable() {
  const seats: any[] = [1, 2, 3].map((id) => ({ id, name: `Player ${id}`, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].graveyardCards.push({ ...structuredClone(tracker), id: 'tracker', ownerSeatId: 1 })
  seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 5 }
  const activated: any = activateKeywordAbility(seats, state, 1, 'tracker', 'encore')
  expect(activated.ok, activated.error).toBe(true)
  expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  const tokens = seats[0].battlefieldCards.filter((card: any) => card.isToken)
  state.step = 'declareAttackers'
  state.attackers = []
  return { seats, state, tokens }
}

describe('Encore tokens attack their opponents if able (ED1)', () => {
  it('creates one untapped, hasty copy per opponent, not yet attacking', () => {
    const { tokens, state } = encoreTable()
    expect(tokens).toHaveLength(2)
    expect(tokens.map((token: any) => token.mustAttackSeatId).sort()).toEqual([2, 3])
    expect(tokens.every((token: any) => (token.rotation ?? 0) === 0 && token.keywords.includes('Haste'))).toBe(true)
    expect(state.attackers ?? []).toEqual([])
  })

  it('refuses to finish attacks until each token attacks its own opponent', () => {
    const { seats, state, tokens } = encoreTable()
    const [toTwo, toThree] = [2, 3].map((seatId) => tokens.find((token: any) => token.mustAttackSeatId === seatId))
    // No attack at all, and each token swapped onto the other opponent.
    expect(advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: false })
    expect(declareAttacker(seats, state, 1, toTwo.id, 3).ok).toBe(true)
    expect(declareAttacker(seats, state, 1, toThree.id, 2).ok).toBe(true)
    expect(advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: false, error: expect.stringContaining('this turn if able') })
    // Each at its opponent (the earlier attack declaration undone).
    state.attackers = []
    for (const token of tokens) token.rotation = 0
    expect(declareAttacker(seats, state, 1, toTwo.id, 2).ok).toBe(true)
    expect(declareAttacker(seats, state, 1, toThree.id, 3).ok).toBe(true)
    expect(advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
  })
})
