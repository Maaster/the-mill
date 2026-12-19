import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareBlocker, passPriority } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MB1: "can't be blocked by more than one creature" and "can't be blocked except
// by three or more creatures".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Bristling Boar', 'Rampaging Ceratops', 'Grizzly Bears'])
})

// Seat 1 attacks with `attackerName`; seat 2 has `blockers` Grizzly Bears.
function table(attackerName: string, blockers: number) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].battlefieldCards.push(copy(attackerName, 'attacker', 1))
  for (let index = 0; index < blockers; index += 1) seats[1].battlefieldCards.push(copy('Grizzly Bears', `bears-${index}`, 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareBlockers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    attackers: [{ cardId: 'attacker', defenderSeatId: 2 }], blockers: [] }
  refreshBattlefieldRuleEffects(seats, state)
  return { seats, state }
}

describe('limits on the number of blockers', () => {
  it('can\'t be blocked by more than one creature (Bristling Boar)', () => {
    const { seats, state } = table('Bristling Boar', 2)
    expect(declareBlocker(seats, state, 2, 'bears-0', 'attacker')).toMatchObject({ ok: true })
    expect(declareBlocker(seats, state, 2, 'bears-1', 'attacker'))
      .toMatchObject({ ok: false, error: expect.stringContaining('more than one creature') })
  })

  it('can\'t be blocked except by three or more creatures (Rampaging Ceratops)', () => {
    const two = table('Rampaging Ceratops', 3)
    for (const id of ['bears-0', 'bears-1']) expect(declareBlocker(two.seats, two.state, 2, id, 'attacker').ok).toBe(true)
    const firstPass: any = passPriority(two.seats, two.state, 1)
    expect(passPriority(two.seats, firstPass.turnState ?? two.state, 2))
      .toMatchObject({ blockerCorrectionRequired: true, warning: expect.stringContaining('3 or more creatures') })

    const three = table('Rampaging Ceratops', 3)
    for (const id of ['bears-0', 'bears-1', 'bears-2']) expect(declareBlocker(three.seats, three.state, 2, id, 'attacker').ok).toBe(true)
    const pass: any = passPriority(three.seats, three.state, 1)
    expect(passPriority(three.seats, pass.turnState ?? three.state, 2)).not.toMatchObject({ blockerCorrectionRequired: true })
  })
})
