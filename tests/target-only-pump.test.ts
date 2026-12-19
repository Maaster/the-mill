import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TP1: an empty Pump that only declares the target its later steps use, and
// bites at "another target creature".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Soul's Grace", 'Fall of the Hammer', 'Hill Giant', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Hill Giant', 'giant'))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
  const cast = (name: string, targets: Record<string, unknown>) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets)
    if (response.ok) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    return response
  }
  return { seats, state, cast }
}

describe('target-only pumps', () => {
  it('gains life equal to the target creature\'s power (Soul\'s Grace)', () => {
    const game = table()
    expect(game.cast("Soul's Grace", { targetCardId: 'giant' }).ok).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(23)
  })

  it('deals damage equal to its power to another target creature (Fall of the Hammer)', () => {
    expect(table().cast('Fall of the Hammer', { targetCardId: 'giant', secondTargetCardId: 'giant' }).ok).toBe(false)
    const game = table()
    expect(game.cast('Fall of the Hammer', { targetCardId: 'giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].battlefieldCards[0].damageMarked ?? 0).toBe(0)
  })
})
