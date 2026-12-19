import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PV1: "prevent all [combat] damage ... this turn" for groups of sources, the
// next time only, and with a follow-up using the damage prevented, on real
// catalog cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gatta and Luzzu', 'Awe Strike', 'Encircling Fissure', 'Haze Frog', 'Terrifying Presence',
    'Lightning Bolt', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [], replacementEffects: [] }
  // A trigger's target: the one the test names (`wanted`), else the first offered.
  const wanted: { value?: string } = {}
  const resolve = () => {
    for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        const values = (choice.decision?.options ?? []).map((option: any) => option.value)
        const answered: any = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          { value: values.includes(wanted.value) ? wanted.value : values[0] })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = resolved.events ?? []
      if (events.length) queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  const put = (name: string, id: string, seatId = 1) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, id: string, target: Record<string, unknown>, seatId = 1) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, id, getCardSpellDefinition(card), target, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const bolt = (target: Record<string, unknown>, seatId = 2) => cast('Lightning Bolt', `bolt-${Math.random()}`, target, seatId)
  // Seat `attacker` attacks seat `defender` with these creatures, unblocked.
  const combat = (ids: string[], attacker = 2) => {
    state.activeSeatId = attacker
    state.attackers = ids.map((cardId) => ({ cardId, defenderSeatId: attacker === 1 ? 2 : 1 }))
    state.blockers = []
    state.step = 'combatDamage'
    const result: any = resolveCombatDamage(seats, state)
    expect(result.ok, result.error).toBe(true)
  }
  return { seats, state, put, cast, bolt, combat, wanted }
}

describe('damage prevention this turn (PV1)', () => {
  it('Gatta and Luzzu: damage to the target creature is prevented and becomes +1/+1 counters', () => {
    const game = table()
    const giant = game.put('Hill Giant', 'giant')
    // Its enters trigger targets the Giant.
    game.wanted.value = 'giant'
    game.cast('Gatta and Luzzu', 'gatta', {})
    game.bolt({ targetCardId: 'giant' })
    expect(giant.damageMarked).toBe(0)
    expect(getCounterAmount(giant, '+1/+1')).toBe(3)
  })

  it('Awe Strike: the next damage the creature would deal is prevented and you gain that much life', () => {
    const game = table()
    game.put('Hill Giant', 'giant', 2)
    game.cast('Awe Strike', 'awe', { targetCardId: 'giant' })
    game.combat(['giant'])
    expect(game.seats[0].lifeTotal).toBe(23)
    // Only the next time.
    game.combat(['giant'])
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('Encircling Fissure: combat damage by the target opponent\'s creatures is prevented, other damage is not', () => {
    const game = table()
    game.put('Hill Giant', 'giant', 2)
    game.cast('Encircling Fissure', 'fissure', { targetSeatId: 2 })
    game.combat(['giant'])
    expect(game.seats[0].lifeTotal).toBe(20)
    game.bolt({ targetSeatId: 1 })
    expect(game.seats[0].lifeTotal).toBe(17)
  })

  it('Haze Frog: other creatures\' combat damage is prevented, its own is not', () => {
    const game = table()
    game.put('Hill Giant', 'giant', 2)
    game.cast('Haze Frog', 'frog', {}, 2)
    game.state.activeSeatId = 1
    game.put('Grizzly Bears', 'bears', 2)
    game.combat(['giant', 'bears', 'frog'])
    // Haze Frog is a 2/1: only its 2 damage is dealt.
    expect(game.seats[0].lifeTotal).toBe(18)
  })

  it('Terrifying Presence: only the target creature deals combat damage', () => {
    const game = table()
    game.put('Hill Giant', 'giant', 2)
    game.put('Grizzly Bears', 'bears', 2)
    game.cast('Terrifying Presence', 'presence', { targetCardId: 'bears' })
    game.combat(['giant', 'bears'])
    expect(game.seats[0].lifeTotal).toBe(18)
  })
})
