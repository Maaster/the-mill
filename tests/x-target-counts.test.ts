import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "X target creatures" and "up to X target creatures" (XT1): X is announced
// before targets are chosen (601.2b-c), and the number of targets must match.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Thrive', 'Dregs of Sorrow', 'Silkguard', 'Grizzly Bears',
    'Release the Gremlins', 'Ornithopter'])
})

function table(spellName: string) {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const spell = copy(spellName, 'spell', 1)
  seats[0].handCards.push(spell)
  seats[0].mainDeck.push(...['d1', 'd2', 'd3'].map((id) => copy('Grizzly Bears', id, 1)))
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'mine', 1), copy('Grizzly Bears', 'mine2', 1))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'theirs', 2), copy('Grizzly Bears', 'third', 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (targetCardIds: string[], xValue: number) => castSpell(seats, state, 1, spell.id,
    getCardSpellDefinition(spell), { targetCardIds }, [], { xValue })
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card) => card.id === id)
  return { seats, state, cast, permanent }
}

describe('X target counts', () => {
  it('puts a counter on each of exactly X targets (Thrive)', () => {
    const { seats, state, cast, permanent } = table('Thrive')
    const response = cast(['mine', 'theirs'], 2)
    expect(response.ok, response.error).toBe(true)
    expect(seats[0].manaCounters.green).toBe(9 - 1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(getCounterAmount(permanent('mine'), '+1/+1')).toBe(1)
    expect(getCounterAmount(permanent('theirs'), '+1/+1')).toBe(1)
    expect(getCounterAmount(permanent('third'), '+1/+1')).toBe(0)
  })

  it('needs exactly X targets (Thrive)', () => {
    expect(table('Thrive').cast(['mine'], 2).ok).toBe(false)
    expect(table('Thrive').cast(['mine', 'theirs', 'third'], 2).ok).toBe(false)
    expect(table('Thrive').cast([], 0).ok).toBe(true)
  })

  it('destroys X targets and draws X cards once, not once per target (Dregs of Sorrow)', () => {
    const { seats, state, cast, permanent } = table('Dregs of Sorrow')
    const response = cast(['theirs', 'third'], 2)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(permanent('theirs')).toBeUndefined()
    expect(permanent('third')).toBeUndefined()
    expect(seats[0].handCards).toHaveLength(2)
  })

  it('allows up to X targets (Silkguard)', () => {
    expect(table('Silkguard').cast(['mine', 'mine2'], 1).ok).toBe(false)
    const { seats, state, cast, permanent } = table('Silkguard')
    const response = cast(['mine'], 2)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(getCounterAmount(permanent('mine'), '+1/+1')).toBe(1)
    expect(getCounterAmount(permanent('mine2'), '+1/+1')).toBe(0)
  })

  it('pays {X}{X}, destroys X artifacts and creates X tokens once (Release the Gremlins)', () => {
    const { seats, state, cast, permanent } = table('Release the Gremlins')
    seats[1].battlefieldCards.push({ ...structuredClone(cards.get('Ornithopter')), id: 'thopter', ownerSeatId: 2,
      rotation: 0, damageMarked: 0, x: 0, y: 0 })
    const response = cast(['thopter'], 1)
    expect(response.ok, response.error).toBe(true)
    const pool = seats[0].manaCounters
    expect(Object.values(pool).reduce((sum: number, value: any) => sum + value, 0)).toBe(6 * 9 - 3)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(permanent('thopter')).toBeUndefined()
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Gremlin')).toHaveLength(1)
  })

  it('tells the client that X limits the count', () => {
    const summary: any = getCardSpellSummary(cards.get('Thrive'))
    expect(summary.targetCountX).toBe('exactly')
    expect((getCardSpellSummary(cards.get('Silkguard')) as any).targetCountX).toBe('upTo')
  })
})
