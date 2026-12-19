import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CN1: "put a <kind> counter on ...": default single-counter placement.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Boon of Safety', 'Ruins Recluse', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 3 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  return { seats, state, copy }
}

describe('one counter by default', () => {
  it('puts one shield counter on the target (Boon of Safety)', () => {
    const game = table()
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.push(bears)
    const spell = game.copy('Boon of Safety', 'boon')
    game.seats[0].handCards.push(spell)
    expect((castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' }) as any).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(getCounterAmount(bears, 'shield')).toBe(1)
  })

  it('puts one +1/+1 counter on itself per activation (Ruins Recluse)', () => {
    const game = table()
    const recluse = game.copy('Ruins Recluse', 'recluse')
    game.seats[0].battlefieldCards.push(recluse)
    for (const expected of [1, 2]) {
      expect(activateLandAbility(game.seats, game.state, 1, 'recluse', 0).ok).toBe(true)
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      expect(recluse.plusOneCounters).toBe(expected)
    }
  })
})
