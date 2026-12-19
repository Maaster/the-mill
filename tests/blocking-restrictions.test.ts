import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CB1: "This creature can block only creatures with flying", "can't block
// creatures with power 2 or greater" (restrictions on the blocker), and an
// Aura making the enchanted creature unblockable (except by Walls).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cloud Djinn', 'Brassclaw Orcs', 'Cloak of Mists', 'Invisibility', 'Grizzly Bears',
    'Wind Drake', 'Raging Goblin', 'Wall of Stone'])
})

// Seat 1 attacks with `attacker`; seat 2 tries to block with `blocker`.
function block(attackerName: string, blockerName: string, setup: (seats: any[], copy: Function) => void = () => {}) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const attacker = copy(attackerName, 'attacker', 1)
  const blocker = copy(blockerName, 'blocker', 2)
  seats[0].battlefieldCards.push(attacker)
  seats[1].battlefieldCards.push(blocker)
  setup(seats, copy)
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareBlockers',
    activeSeatId: 1, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    attackers: [{ cardId: 'attacker', defenderSeatId: 2 }], blockers: [] }
  refreshBattlefieldRuleEffects(seats, state)
  return declareBlocker(seats, state, 2, 'blocker', 'attacker')
}

describe('blocking restrictions', () => {
  it('blocks only creatures with flying (Cloud Djinn)', () => {
    expect(block('Grizzly Bears', 'Cloud Djinn')).toMatchObject({ ok: false, error: expect.stringContaining('cannot block') })
    expect(block('Wind Drake', 'Cloud Djinn')).toMatchObject({ ok: true })
  })

  it('can\'t block creatures with power 2 or greater (Brassclaw Orcs)', () => {
    expect(block('Grizzly Bears', 'Brassclaw Orcs')).toMatchObject({ ok: false })
    expect(block('Raging Goblin', 'Brassclaw Orcs')).toMatchObject({ ok: true })
  })

  it('makes the enchanted creature unblockable (Cloak of Mists)', () => {
    expect(block('Raging Goblin', 'Grizzly Bears')).toMatchObject({ ok: true })
    expect(block('Raging Goblin', 'Grizzly Bears', (seats, copy) => {
      seats[0].battlefieldCards.push({ ...copy('Cloak of Mists', 'cloak', 1), attachedToCardId: 'attacker' })
    })).toMatchObject({ ok: false })
  })

  it('lets only Walls block the enchanted creature (Invisibility)', () => {
    const enchant = (seats: any[], copy: Function) => {
      seats[0].battlefieldCards.push({ ...copy('Invisibility', 'invisibility', 1), attachedToCardId: 'attacker' })
    }
    expect(block('Raging Goblin', 'Grizzly Bears', enchant)).toMatchObject({ ok: false })
    expect(block('Raging Goblin', 'Wall of Stone', enchant)).toMatchObject({ ok: true })
  })
})
