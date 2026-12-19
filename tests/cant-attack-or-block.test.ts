import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AB1: "can't attack or block" (an Aura's enchanted creature, or the creature
// itself unless a condition holds) is both restrictions.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blind-Spot Giant', 'Bound in Silence', 'Hill Giant', 'Grizzly Bears'])
})

const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
  rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

// Seat 1 controls `mine`; seat 2 controls a Grizzly Bears. Returns whether `creature` can attack
// on seat 1's turn and block seat 2's attacking Bears on seat 2's turn.
function attackAndBlock(mine: any[], creature: string) {
  const make = (step: string, activeSeatId: number) => {
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(...mine.map((card) => structuredClone(card)))
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'their-bears', 2))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step, activeSeatId,
      prioritySeatId: activeSeatId, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      attackers: activeSeatId === 2 ? [{ cardId: 'their-bears', defenderSeatId: 1 }] : [], blockers: [] }
    refreshBattlefieldRuleEffects(seats, state)
    return { seats, state }
  }
  const attack = make('declareAttackers', 1)
  const block = make('declareBlockers', 2)
  return { attacks: declareAttacker(attack.seats, attack.state, 1, creature, 2).ok,
    blocks: declareBlocker(block.seats, block.state, 1, creature, 'their-bears').ok }
}

describe('creatures that can\'t attack or block', () => {
  it('stops the enchanted creature attacking and blocking (Bound in Silence)', () => {
    const aura = { ...copy('Bound in Silence', 'aura', 1), attachedToCardId: 'bears' }
    expect(attackAndBlock([copy('Grizzly Bears', 'bears', 1), aura], 'bears')).toEqual({ attacks: false, blocks: false })
    expect(attackAndBlock([copy('Grizzly Bears', 'bears', 1)], 'bears')).toEqual({ attacks: true, blocks: true })
  })

  it('attacks and blocks only while its controller controls another Giant (Blind-Spot Giant)', () => {
    expect(attackAndBlock([copy('Blind-Spot Giant', 'giant', 1)], 'giant')).toEqual({ attacks: false, blocks: false })
    expect(attackAndBlock([copy('Blind-Spot Giant', 'giant', 1), copy('Hill Giant', 'other', 1)], 'giant'))
      .toEqual({ attacks: true, blocks: true })
  })
})
