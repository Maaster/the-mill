import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// A spell being cast is on the stack: its "whenever you cast a creature spell"
// ability doesn't trigger on its own cast (113.6; found by package C6 with
// Eshki, Temur's Roar). A copy of it on the battlefield still triggers.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Beast Whisperer', 'Island'])
})

function cast(onBattlefield: boolean) {
  const copy = (id: string) => ({ ...structuredClone(cards.get('Beast Whisperer')), id, ownerSeatId: 1, rotation: 0,
    damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: id === 1 && onBattlefield ? [copy('whisperer-on-battlefield')] : [], graveyardCards: [], exileCards: [],
    mainDeck: [{ ...structuredClone(cards.get('Island')), id: `deck-${id}`, ownerSeatId: id }],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const card = copy('whisperer-cast')
  seats[0].handCards.push(card)
  const result = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, {}) as any
  expect(result.ok, result.error).toBe(true)
  return state.stack.filter((item: any) => item.kind === 'triggeredAbility').map((item: any) => item.sourceCardId)
}

describe('a spell\'s own cast triggers', () => {
  it('doesn\'t trigger "whenever you cast a creature spell" on the spell itself (Beast Whisperer)', () => {
    expect(cast(false)).toEqual([])
  })

  it('still triggers the one on the battlefield', () => {
    expect(cast(true)).toEqual(['whisperer-on-battlefield'])
  })
})
