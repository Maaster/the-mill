import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DP3: removing counters from a target permanent: one named kind (Chainbreaker), a kind of your choice (Thrull
// Parasite), optionally (Medicine Runner), and up to N of your choice (Render Inert).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Chainbreaker', 'Thrull Parasite', 'Medicine Runner', 'Render Inert',
    'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((n) => copy('Forest', `library-${id}-${n}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string, counters: Record<string, number> = {}) => {
    const permanent = copy(name, id, seat)
    for (const [type, amount] of Object.entries(counters)) adjustPermanentCounter(permanent, type, amount)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  // Answers the pending kind-of-counter choice with `value`; returns the offered values.
  const pick = (value: string) => {
    const decision = state.pendingKeywordChoice?.decision
    expect(decision?.type).toBe('chooseOption')
    const offered = decision.options.map((option: any) => option.value)
    const option = decision.options.find((entry: any) => entry.value === value || entry.label === value)
    expect(option, `option ${value} in ${offered.join(', ')}`).toBeTruthy()
    const answered = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { value: option.value },
      getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    return decision.options.map((entry: any) => entry.label)
  }
  return { seats, state, copy, put, resolve, pick }
}

describe('removing counters from a target permanent', () => {
  it('removes a -1/-1 counter from the target creature (Chainbreaker)', () => {
    const game = table()
    game.put(1, 'Chainbreaker', 'chainbreaker')
    const bears = game.put(2, 'Grizzly Bears', 'bears', { '-1/-1': 2, stun: 1 })
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'chainbreaker', 0, 'bears')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(getCounterAmount(bears, '-1/-1')).toBe(1)
    expect(getCounterAmount(bears, 'stun')).toBe(1)
  })

  it('removes one counter of the chosen kind, asking only when there is a choice (Thrull Parasite)', () => {
    const game = table()
    game.put(1, 'Thrull Parasite', 'parasite')
    const bears = game.put(2, 'Grizzly Bears', 'bears', { '+1/+1': 2, stun: 1 })
    expect(activateLandAbility(game.seats, game.state, 1, 'parasite', 0, 'bears').ok).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(18)
    game.resolve()
    expect(game.pick('stun')).not.toContain('Remove no counter')
    expect(getCounterAmount(bears, 'stun')).toBe(0)
    expect(getCounterAmount(bears, '+1/+1')).toBe(2)
  })

  it('may remove no counter (Medicine Runner)', () => {
    const game = table()
    const runner = game.put(1, 'Medicine Runner', 'runner')
    const bears = game.put(2, 'Grizzly Bears', 'bears', { '+1/+1': 1 })
    expect(queueTriggeredAbilities(game.seats, game.state, [{ type: 'permanent-entered', cardId: runner.id, seatId: 1,
      typeLine: runner.type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
    const target = game.state.pendingKeywordChoice?.decision
    if (target) resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'bears' }, getBattlefieldTriggeredAbilities)
    game.resolve()
    expect(game.pick('Remove no counter')).toContain('Remove no counter')
    expect(getCounterAmount(bears, '+1/+1')).toBe(1)
  })

  it('removes up to five counters of your choice, stopping when you say so (Render Inert)', () => {
    const game = table()
    const bears = game.put(2, 'Grizzly Bears', 'bears', { '+1/+1': 3, stun: 2 })
    const spell = game.copy('Render Inert', 'render')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' },
      getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    game.pick('stun')
    game.pick('stun')
    // No stun counters are left to offer; stop after one +1/+1 counter.
    expect(game.pick('+1/+1')).not.toContain('stun')
    game.pick('Stop removing counters')
    expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    expect(getCounterAmount(bears, 'stun')).toBe(0)
    expect(getCounterAmount(bears, '+1/+1')).toBe(2)
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})
