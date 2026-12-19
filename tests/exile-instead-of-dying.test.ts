import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// XD1: "<damage> to target creature. If that creature would die this turn,
// exile it instead": the damaged creature is exiled however it would die that
// turn (700.4), not only from the damage.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Magma Spray', 'Flame-Blessed Bolt', 'Grizzly Bears', 'Hill Giant', 'Ajani Goldmane'])
})

// Seat 1 casts `spell` (Magma Spray) on seat 2's `creature`.
function spray(creature: string, spell = 'Magma Spray', setup: (card: any) => void = () => {}) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const target = copy(creature, 'creature', 2)
  setup(target)
  seats[1].battlefieldCards.push(target)
  const card = copy(spell, 'spell', 1)
  seats[0].handCards.push(card)
  const cast: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), { targetCardId: 'creature' },
    getBattlefieldTriggeredAbilities, {})
  expect(cast.ok, cast.error).toBe(true)
  while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  const zone = () => seats[1].exileCards.some((entry: any) => entry.id === 'creature') ? 'exile'
    : seats[1].graveyardCards.some((entry: any) => entry.id === 'creature') ? 'graveyard' : 'battlefield'
  return { seats, state, zone }
}

describe('exiling a damaged creature instead of letting it die', () => {
  it('exiles the creature its damage kills (Magma Spray on Grizzly Bears)', () => {
    expect(spray('Grizzly Bears').zone()).toBe('exile')
  })

  it('exiles a creature that survives the damage if it dies another way that turn (sacrificed Hill Giant)', () => {
    const { seats, state, zone } = spray('Hill Giant')
    expect(zone()).toBe('battlefield')
    sacrificePermanentForRules(seats, state, 'creature')
    expect(zone()).toBe('exile')
  })

  it('exiles a planeswalker the damage leaves with no loyalty (Flame-Blessed Bolt)', () => {
    expect(spray('Ajani Goldmane', 'Flame-Blessed Bolt', (card) => { card.numberCounter = 2 }).zone()).toBe('exile')
  })

  it('no longer applies on a later turn', () => {
    const { seats, state, zone } = spray('Hill Giant')
    state.turnNumber += 1
    sacrificePermanentForRules(seats, state, 'creature')
    expect(zone()).toBe('graveyard')
  })
})
