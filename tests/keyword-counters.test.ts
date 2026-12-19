import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Imported effects that put keyword counters (KC1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Heightened Reflexes', 'Spontaneous Flight', 'Grizzly Bears'])
})

function cast(name: string) {
  const copy = (cardName: string, id: string) =>
    ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const bear = copy('Grizzly Bears', 'bear')
  seats[0].battlefieldCards.push(bear)
  const spell = copy(name, 'spell')
  seats[0].handCards.push(spell)
  const result: any = castSpell(seats, state, 1, 'spell', getCardSpellDefinition(spell), { targetCardId: 'bear' },
    getBattlefieldTriggeredAbilities, {})
  expect(result.ok, result.error).toBe(true)
  while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  return { bear, keywords: deriveCardCharacteristics(bear, state.continuousEffects ?? [], seats, state).keywords }
}

describe('keyword counters', () => {
  it('puts a first strike counter, which grants first strike (Heightened Reflexes)', () => {
    const { bear, keywords } = cast('Heightened Reflexes')
    expect(getCounterAmount(bear, 'first strike')).toBe(1)
    expect(keywords).toContain('First strike')
  })

  it('puts a flying counter, which grants flying (Spontaneous Flight)', () => {
    const { bear, keywords } = cast('Spontaneous Flight')
    expect(getCounterAmount(bear, 'flying')).toBe(1)
    expect(keywords).toContain('Flying')
  })
})
