import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PS2: "<player> gets N poison counters" as a step.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Prologue to Phyresis', 'Caress of Phyrexia', 'Island'])
})

function castAndResolve(spell: string, targets: any = {}) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const card = copy(spell, 'spell')
  seats[0].handCards.push(card)
  const cast: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {})
  expect(cast.ok, cast.error).toBe(true)
  expect(resolveTopOfStack(seats, state).ok).toBe(true)
  return seats
}

describe('poison counters as a step', () => {
  it('gives each opponent a poison counter, then draws (Prologue to Phyresis)', () => {
    const seats = castAndResolve('Prologue to Phyresis')
    expect(seats[1].poisonCounters).toBe(1)
    expect(seats[0].poisonCounters ?? 0).toBe(0)
    expect(seats[0].handCards).toHaveLength(1)
  })

  it('gives the target player three poison counters after drawing and losing life (Caress of Phyrexia)', () => {
    const seats = castAndResolve('Caress of Phyrexia', { targetSeatId: 2 })
    expect(seats[1]).toMatchObject({ poisonCounters: 3, lifeTotal: 17 })
    expect(seats[1].handCards).toHaveLength(3)
  })
})
