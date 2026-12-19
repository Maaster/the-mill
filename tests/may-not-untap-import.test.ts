import { beforeAll, describe, expect, it } from 'vitest'
import { advanceCombatStep, beginTurn } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Imported "You may choose not to untap this creature during your untap step"
// (MU1): the untap step offers to keep it tapped.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Mana Leech', 'Grizzly Bears'])
})

describe('may choose not to untap', () => {
  it('stays tapped when its controller chooses, and untaps otherwise (Mana Leech)', () => {
    const run = (keepTapped: boolean) => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: {} }))
      const leech = { ...structuredClone(cards.get('Mana Leech')), id: 'leech', ownerSeatId: 1, rotation: 90 }
      const bear = { ...structuredClone(cards.get('Grizzly Bears')), id: 'bear', ownerSeatId: 1, rotation: 90 }
      seats[0].battlefieldCards.push(leech, bear)
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'untap',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      const untap: any = beginTurn(seats, state, 1)
      expect(untap.optionalUntapCardIds).toEqual(['leech'])
      expect(advanceCombatStep(seats, untap, [], keepTapped ? ['leech'] : []).ok).toBe(true)
      return { leech, bear }
    }
    const kept = run(true)
    expect(kept.leech.rotation).toBe(90)
    expect(kept.bear.rotation).toBe(0)
    expect(run(false).leech.rotation).toBe(0)
  })
})
