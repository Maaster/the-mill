import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Spells with a target count: "up to two target creatures", "two target
// artifacts". The effect happens once per chosen target.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dual Shot', 'Jagged Lightning', 'Gird for Battle', "Death's Duet",
    'Grizzly Bears', 'Silhana Ledgewalker', 'Shock', 'Calamitous Tide', 'Chilling Grasp'])
})

function table(spellName: string) {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const spell = copy(spellName, 'spell', 1)
  seats[0].handCards.push(spell)
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'mine', 1))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'theirs', 2), copy('Grizzly Bears', 'third', 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (targetCardIds?: unknown, extra: Record<string, unknown> = {}) => castSpell(seats, state, 1, spell.id,
    getCardSpellDefinition(spell), { ...(targetCardIds !== undefined ? { targetCardIds } : {}), ...extra })
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card) => card.id === id)
  return { seats, state, spell, cast, copy, permanent }
}

describe('spells with a target count', () => {
  it('deals damage to each chosen target of an "up to two" spell (Dual Shot)', () => {
    const { seats, state, cast, permanent } = table('Dual Shot')
    const response = cast(['mine', 'theirs'])
    expect(response.ok, response.error).toBe(true)
    expect(state.stack[0].targets.map((target: any) => target.cardId)).toEqual(['mine', 'theirs'])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(permanent('mine').damageMarked).toBe(1)
    expect(permanent('theirs').damageMarked).toBe(1)
    expect(permanent('third').damageMarked).toBe(0)
  })

  it('reports each chosen target as targeted (Dual Shot)', () => {
    const { seats, state, spell, permanent } = table('Dual Shot')
    const watcher = { eventType: 'spell-targeted', sourceCardId: 'mine', sourceCardSnapshot: permanent('mine'),
      controllerSeatId: 1, label: 'Targeted', instructions: [{ type: 'effectProgram',
        program: [{ op: 'gainLife', players: 'you', amount: 1 }] }] }
    const response = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell),
      { targetCardIds: ['mine', 'theirs'] }, [watcher])
    expect(response.ok, response.error).toBe(true)
    expect(state.stack.filter((item: any) => item.kind !== 'spell')).toHaveLength(2)
  })

  it('casts an "up to" spell with no targets, and it does nothing (Dual Shot)', () => {
    const { seats, state, spell, cast, permanent } = table('Dual Shot')
    const response = cast([])
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(permanent('mine').damageMarked).toBe(0)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual([spell.id])
  })

  it('refuses too many targets, a repeated target and a single-target field (Dual Shot)', () => {
    expect(table('Dual Shot').cast(['mine', 'theirs', 'third']).ok).toBe(false)
    expect(table('Dual Shot').cast(['mine', 'mine']).ok).toBe(false)
    expect(table('Dual Shot').cast('mine').ok).toBe(false)
    expect(table('Dual Shot').cast(undefined, { targetCardId: 'mine' }).ok).toBe(false)
  })

  it('needs exactly the stated number of targets (Jagged Lightning)', () => {
    expect(table('Jagged Lightning').cast(['theirs']).ok).toBe(false)
    expect(table('Jagged Lightning').cast([]).ok).toBe(false)
    const { seats, state, cast, permanent } = table('Jagged Lightning')
    expect(cast(['theirs', 'third']).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card: any) => card.id).sort()).toEqual(['theirs', 'third'])
    expect(permanent('mine').damageMarked).toBe(0)
  })

  it('refuses a target the spell cannot target (hexproof, Dual Shot)', () => {
    const { seats, cast, copy } = table('Dual Shot')
    seats[1].battlefieldCards.push(copy('Silhana Ledgewalker', 'hexproof', 2))
    expect(cast(['theirs', 'hexproof']).ok).toBe(false)
  })

  it('still affects the targets that stay legal (Gird for Battle)', () => {
    const { seats, state, cast, permanent } = table('Gird for Battle')
    expect(cast(['mine', 'theirs']).ok).toBe(true)
    seats[1].battlefieldCards = seats[1].battlefieldCards.filter((card: any) => card.id !== 'theirs')
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(getCounterAmount(permanent('mine'), '+1/+1')).toBe(1)
  })

  it('does nothing when every target became illegal (Gird for Battle)', () => {
    const { seats, state, spell, cast } = table('Gird for Battle')
    expect(cast(['theirs']).ok).toBe(true)
    seats[1].battlefieldCards = []
    const response: any = resolveTopOfStack(seats, state)
    expect(response.ok).toBe(true)
    expect(response.events.some((event: any) => event.type === 'all-targets-illegal')).toBe(true)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual([spell.id])
  })

  it("returns each chosen graveyard card (Death's Duet)", () => {
    const { seats, state, cast, copy } = table("Death's Duet")
    seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead-1', 1), copy('Grizzly Bears', 'dead-2', 1))
    seats[1].graveyardCards.push(copy('Grizzly Bears', 'other', 2))
    expect(cast(['dead-1', 'other']).ok).toBe(false)
    const response = cast(['dead-1', 'dead-2'])
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['dead-1', 'dead-2'])
  })

  it("tells the client how many targets to ask for (Dual Shot, Death's Duet)", () => {
    const shot = table('Dual Shot')
    expect(getCardSpellSummary(shot.spell, shot.seats, shot.state, 1)).toMatchObject({ targetKind: 'creature',
      targetCount: { min: 0, max: 2 }, targetRequirements: { requireCreature: true } })
    const duet = table("Death's Duet")
    expect(getCardSpellSummary(duet.spell, duet.seats, duet.state, 1)).toMatchObject({ targetKind: 'graveyardCard',
      targetCount: { min: 2, max: 2 }, targetRequirements: { requireCreature: true, requireController: true } })
  })

  it('does the steps after the targeted one once, whatever the count (Calamitous Tide)', () => {
    for (const chosen of [['theirs', 'third'], []]) {
      const { seats, state, cast, copy } = table('Calamitous Tide')
      seats[0].mainDeck.push(copy('Grizzly Bears', 'lib-1', 1), copy('Grizzly Bears', 'lib-2', 1), copy('Grizzly Bears', 'lib-3', 1))
      seats[0].handCards.push(copy('Grizzly Bears', 'held', 1))
      const response = cast(chosen)
      expect(response.ok, response.error).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[0].mainDeck).toHaveLength(1)
      expect(seats[1].handCards.map((card: any) => card.id).sort()).toEqual(chosen)
    }
  })

  it('repeats every step about the target for each target (Chilling Grasp)', () => {
    const { seats, state, cast, permanent } = table('Chilling Grasp')
    expect(cast(['theirs', 'third']).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    for (const id of ['theirs', 'third']) {
      expect(permanent(id).rotation).toBe(90)
      expect(permanent(id).doesNotUntapNextTurn).toBe(true)
    }
    expect(permanent('mine').rotation).toBe(0)
    expect(permanent('mine').doesNotUntapNextTurn).toBeUndefined()
  })

  it('refuses a list of targets for a spell with one target (Shock)', () => {
    const { cast } = table('Shock')
    expect(cast(['theirs']).ok).toBe(false)
  })
})
