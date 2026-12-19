import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TY1: instants and sorceries with typecycling ("Basic landcycling {1}{R}").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fiery Fall', 'Hill Giant', 'Mountain'])
})

function table(mana: number) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [copy('Mountain', `mountain-${id}`, id)],
    manaCounters: { white: 0, blue: 0, black: 0, red: mana, green: 0, colorless: mana } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const fall = copy('Fiery Fall', 'fall', 1)
  seats[0].handCards.push(fall)
  return { seats, state, copy, fall }
}

describe('instants and sorceries with typecycling', () => {
  it('casts the spell for its effect (Fiery Fall deals 5 damage)', () => {
    const { seats, state, copy, fall } = table(6)
    seats[1].battlefieldCards.push(copy('Hill Giant', 'giant', 2))
    const cast: any = castSpell(seats, state, 1, fall.id, getCardSpellDefinition(fall), { targetCardId: 'giant' },
      getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards.some((entry: any) => entry.id === 'giant')).toBe(true)
  })

  it('basic landcycles it from hand for {1}{R}', () => {
    const { seats, state, fall } = table(1)
    // The card catalog reads keyword costs from the Oracle text ("Basic landcycling {1}{R}",
    // server/card-catalog.mjs extractKeywordCosts); the test fixture's card has none.
    fall.keywordCosts = { 'Basic landcycling': { generic: 1, red: 1 } }
    // The hand ability that searches the library: basic landcycling.
    const [name, ability]: any = Object.entries(getCardKeywordAbilitySummary(fall, seats) ?? {})
      .find(([, entry]: any) => entry.sourceZone === 'hand' && entry.searchKind) ?? []
    expect(ability).toMatchObject({ searchKind: 'basic-land' })
    const cycled: any = cycleCard(seats, state, 1, fall.id, getBattlefieldTriggeredAbilities, name)
    expect(cycled.ok, cycled.error).toBe(true)
    expect(seats[0].graveyardCards.some((entry: any) => entry.id === 'fall')).toBe(true)
    expect(seats[0].manaCounters.red + seats[0].manaCounters.colorless).toBe(0)
  })
})
