import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KA6: "If this creature was kicked, it enters with N +1/+1 counters on it."
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Academy Drake', 'Phyrexian Scuta', 'Pincer Spider', 'Forest'])
})

function cast(name: string, kicked: boolean) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const spell = { ...structuredClone(cards.get(name)), id: 'spell', ownerSeatId: 1 }
  seats[0].handCards.push(spell)
  const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities,
    kicked ? { costs: { optional: ['kicker'] } } : {})
  expect(response.ok, response.error).toBe(true)
  while (state.stack.length) expect((resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
  const permanent = seats[0].battlefieldCards.find((card: any) => card.id === 'spell')
  return { seats, state, permanent, power: Number(deriveCardCharacteristics(permanent, state.continuousEffects, seats, state).power) }
}

describe('kicked entry counters', () => {
  it('Academy Drake enters with two +1/+1 counters only when kicked', () => {
    const kicked = cast('Academy Drake', true)
    expect(kicked.permanent.plusOneCounters).toBe(2)
    expect(kicked.power).toBe(Number(cards.get('Academy Drake').power) + 2)
    expect(cast('Academy Drake', false).permanent.plusOneCounters ?? 0).toBe(0)
  })

  it('Phyrexian Scuta\'s kicker is 3 life; Pincer Spider\'s gives one counter', () => {
    const scuta = cast('Phyrexian Scuta', true)
    expect(scuta.seats[0].lifeTotal).toBe(17)
    expect(scuta.permanent.plusOneCounters).toBe(2)
    expect(cast('Pincer Spider', true).permanent.plusOneCounters).toBe(1)
    expect(cast('Pincer Spider', false).permanent.plusOneCounters ?? 0).toBe(0)
  })
})
