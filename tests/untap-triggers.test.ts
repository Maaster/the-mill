import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { beginTurn } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Whenever this becomes untapped" (UT1): every untap of a tapped permanent is
// reported, in the untap step and from effects.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Oreskos Sun Guide', 'Burst of Energy', 'Dramatic Reversal'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const guide = { ...structuredClone(cards.get('Oreskos Sun Guide')), id: 'guide', ownerSeatId: 1, rotation: 90,
    damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 }
  seats[0].battlefieldCards.push(guide)
  const resolveAll = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const more = resolved.events ?? []
      queueTriggeredAbilities(seats, state, more, getBattlefieldTriggeredAbilities(seats, more, state))
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = { ...structuredClone(cards.get(name)), id: name, ownerSeatId: 1 }
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets)
    expect(response.ok, response.error).toBe(true)
    resolveAll([])
  }
  return { seats, state, guide, resolveAll, cast }
}

describe('becomes untapped triggers', () => {
  it('triggers when it untaps in its controller\'s untap step (Oreskos Sun Guide)', () => {
    const game = table()
    const turn: any = beginTurn(game.seats, game.state, 1)
    expect(game.guide.rotation).toBe(0)
    // The untap step's events are kept until triggers are put on the stack.
    const untapEvents = turn.pendingUntapEvents ?? []
    expect(untapEvents.map((event: any) => event.cardId)).toEqual(['guide'])
    Object.assign(game.state, turn, { step: 'precombatMain', prioritySeatId: 1, pendingUntapEvents: [] })
    game.resolveAll(untapEvents)
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it('triggers when an effect untaps it, and not when it was already untapped (Burst of Energy, Dramatic Reversal)', () => {
    const game = table()
    game.cast('Burst of Energy', { targetCardId: 'guide' })
    expect(game.guide.rotation).toBe(0)
    expect(game.seats[0].lifeTotal).toBe(22)
    game.cast('Dramatic Reversal')
    expect(game.seats[0].lifeTotal).toBe(22)
  })
})
