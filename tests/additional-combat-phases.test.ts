import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC10: "after this (combat) phase, there is an additional combat phase" in a
// combat trigger: the engine's extra combat (turnStructure extraCombat, taken
// after this end of combat step); "if it's the first combat phase of the turn"
// is a condition.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Raiyuu, Storm's Edge", 'Hellkite Charger', 'Island'])
})

function table(combatPhaseNumber = 1) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 9, green: 0, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
    combatPhaseNumber, activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].battlefieldCards.push(card)
    return card
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      if (state.pendingKeywordChoice) return
    }
  }
  return { seats, state, put, trigger }
}

describe('additional combat phases', () => {
  it('untaps the lone attacker and adds a combat phase in the first combat only (Raiyuu)', () => {
    const first = table(1)
    const raiyuu = first.put("Raiyuu, Storm's Edge", 'raiyuu')
    raiyuu.rotation = 90
    first.trigger([{ type: 'creature-attacks-alone', cardId: 'raiyuu', seatId: 1 }])
    expect(raiyuu.rotation).toBe(0)
    expect(first.state.additionalCombatPhasesPending).toBe(1)
    const second = table(2)
    second.put("Raiyuu, Storm's Edge", 'raiyuu')
    second.trigger([{ type: 'creature-attacks-alone', cardId: 'raiyuu', seatId: 1 }])
    expect(second.state.additionalCombatPhasesPending ?? 0).toBe(0)
  })

  it('adds a combat phase only if {5}{R}{R} is paid (Hellkite Charger)', () => {
    const paid = table()
    paid.put('Hellkite Charger', 'hellkite')
    paid.trigger([{ type: 'creature-attacks', cardId: 'hellkite', seatId: 1, defenderSeatId: 2 }])
    expect(resolvePendingKeywordChoice(paid.seats, paid.state, 1, { value: 'pay' }).ok).toBe(true)
    expect(paid.state.additionalCombatPhasesPending).toBe(1)
    const declined = table()
    declined.put('Hellkite Charger', 'hellkite')
    declined.trigger([{ type: 'creature-attacks', cardId: 'hellkite', seatId: 1, defenderSeatId: 2 }])
    expect(resolvePendingKeywordChoice(declined.seats, declined.state, 1, { value: 'decline' }).ok).toBe(true)
    expect(declined.state.additionalCombatPhasesPending ?? 0).toBe(0)
  })
})
