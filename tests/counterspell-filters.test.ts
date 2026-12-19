import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CS1: "counter target spell with mana value 4 or greater / red or green spell /
// multicolored spell": a filter on the spell's card, with X counted in its mana
// value on the stack (202.3e).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Disdainful Stroke', 'Flashfreeze', 'Neutralizing Blast', 'Hill Giant',
    'Grizzly Bears', 'Wind Drake', 'Fireball', 'Boros Guildmage'])
})

// Seat 2's spell `name` is on the stack (with X if given); seat 1 tries to counter it with `counter`.
function counter(counterName: string, name: string, xValue?: number) {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const spellCard = copy(name, 'their-spell', 2)
  state.stack.push({ id: 'their-spell', kind: 'spell', controllerSeatId: 2, sourceCardId: spellCard.id, cardSnapshot: spellCard,
    ...(xValue !== undefined ? { xValue } : {}), targets: [], instructions: [] })
  const counterCard = copy(counterName, `spell-${counterName}`, 1)
  seats[0].handCards.push(counterCard)
  const cast: any = castSpell(seats, state, 1, counterCard.id, getCardSpellDefinition(counterCard),
    { stackObjectId: 'their-spell' }, getBattlefieldTriggeredAbilities, {})
  if (cast.ok) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  return { ok: cast.ok, countered: cast.ok && !state.stack.some((entry: any) => entry.id === 'their-spell') }
}

describe('counterspells with a filter on the spell', () => {
  it('counters a spell with mana value 4 or greater, not 3, counting X (Disdainful Stroke)', () => {
    expect(counter('Disdainful Stroke', 'Hill Giant')).toEqual({ ok: true, countered: true })
    expect(counter('Disdainful Stroke', 'Wind Drake').ok).toBe(false)
    // Fireball with X = 3 has mana value 4 on the stack; with X = 2, 3.
    expect(counter('Disdainful Stroke', 'Fireball', 3)).toEqual({ ok: true, countered: true })
    expect(counter('Disdainful Stroke', 'Fireball', 2).ok).toBe(false)
  })

  it('counters only a red or green spell (Flashfreeze)', () => {
    expect(counter('Flashfreeze', 'Grizzly Bears')).toEqual({ ok: true, countered: true })
    expect(counter('Flashfreeze', 'Wind Drake').ok).toBe(false)
  })

  it('counters only a multicolored spell (Neutralizing Blast)', () => {
    expect(counter('Neutralizing Blast', 'Boros Guildmage')).toEqual({ ok: true, countered: true })
    expect(counter('Neutralizing Blast', 'Hill Giant').ok).toBe(false)
  })
})
