import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Modal spells with a mode count ("choose two", "choose one or both"): each
// chosen mode has its own target, and the modes happen in printed order.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Kolaghan's Command", 'Applied Biomancy', 'Artful Takedown', 'Grizzly Bears',
    'Sol Ring', 'Forest', 'Shock'])
})

function table(spellName: string) {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const spell = copy(spellName, 'spell', 1)
  seats[0].handCards.push(spell)
  seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead', 1))
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'mine', 1))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'theirs', 2), copy('Sol Ring', 'ring', 2))
  seats[1].handCards.push(copy('Forest', 'their-card', 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (modeIndexes: number[], modeTargets: Record<number, unknown> = {}) => castSpell(seats, state, 1, spell.id,
    getCardSpellDefinition(spell), {}, [], { modeIndexes, modeTargets })
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card) => card.id === id)
  return { seats, state, spell, cast, permanent }
}

describe('modal spells with a mode count', () => {
  it("does both chosen modes, each with its own target (Kolaghan's Command)", () => {
    const { seats, state, cast, permanent } = table("Kolaghan's Command")
    const response = cast([2, 3], { 2: { targetCardId: 'ring' }, 3: { targetCardId: 'theirs' } })
    expect(response.ok, response.error).toBe(true)
    expect(state.stack[0].targets.map((target: any) => target.cardId)).toEqual(['ring', 'theirs'])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(permanent('ring')).toBeUndefined()
    // Two damage destroys the 2/2.
    expect(permanent('theirs')).toBeUndefined()
    expect(seats[1].graveyardCards.map((card: any) => card.id).sort()).toEqual(['ring', 'theirs'])
  })

  it("targets a graveyard card and a player in different modes (Kolaghan's Command)", () => {
    const { seats, state, cast } = table("Kolaghan's Command")
    const response = cast([0, 1], { 0: { targetCardId: 'dead' }, 1: { targetSeatId: 2 } })
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain('dead')
  })

  it("does the chosen modes in printed order (Kolaghan's Command)", () => {
    const { state, cast } = table("Kolaghan's Command")
    expect(cast([3, 2], { 2: { targetCardId: 'ring' }, 3: { targetCardId: 'theirs' } }).ok).toBe(true)
    expect(state.stack[0].instructions.map((instruction: any) => instruction.program[0].op)).toEqual(['destroy', 'dealDamage'])
  })

  it("needs the stated number of modes (Kolaghan's Command)", () => {
    expect(table("Kolaghan's Command").cast([2], { 2: { targetCardId: 'ring' } }).ok).toBe(false)
    expect(table("Kolaghan's Command").cast([0, 1, 2], { 0: { targetCardId: 'dead' }, 1: { targetSeatId: 2 },
      2: { targetCardId: 'ring' } }).ok).toBe(false)
  })

  it("needs a legal target of the right kind for each mode (Kolaghan's Command)", () => {
    expect(table("Kolaghan's Command").cast([2, 3], { 2: { targetCardId: 'ring' } }).ok).toBe(false)
    expect(table("Kolaghan's Command").cast([2, 3], { 2: { targetCardId: 'theirs' }, 3: { targetCardId: 'ring' } }).ok).toBe(false)
    expect(table("Kolaghan's Command").cast([1, 2], { 1: { targetCardId: 'theirs' }, 2: { targetCardId: 'ring' } }).ok).toBe(false)
  })

  it('may choose one or both (Applied Biomancy)', () => {
    const one = table('Applied Biomancy')
    expect(one.cast([1], { 1: { targetCardId: 'theirs' } }).ok).toBe(true)
    expect(resolveTopOfStack(one.seats, one.state).ok).toBe(true)
    expect(one.seats[1].handCards.map((card: any) => card.id)).toContain('theirs')
    expect(table('Applied Biomancy').cast([]).ok).toBe(false)
  })

  it('may give both modes the same target (Artful Takedown)', () => {
    const { seats, state, cast } = table('Artful Takedown')
    expect(cast([0, 1], { 0: { targetCardId: 'theirs' }, 1: { targetCardId: 'theirs' } }).ok).toBe(true)
    expect(state.stack[0].targets.map((target: any) => target.cardId)).toEqual(['theirs', 'theirs'])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    // -2/-4 on a 2/2.
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain('theirs')
  })

  it('still does the mode whose target stays legal (Applied Biomancy)', () => {
    const { seats, state, cast } = table('Applied Biomancy')
    expect(cast([0, 1], { 0: { targetCardId: 'theirs' }, 1: { targetCardId: 'mine' } }).ok).toBe(true)
    seats[1].battlefieldCards = seats[1].battlefieldCards.filter((card: any) => card.id !== 'theirs')
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain('mine')
  })

  it("tells the client the count and each mode's target (Kolaghan's Command)", () => {
    const { seats, state, spell } = table("Kolaghan's Command")
    const summary: any = getCardSpellSummary(spell, seats, state, 1)
    expect(summary.targetKind).toBeUndefined()
    expect(summary.modeCount).toEqual({ min: 2, max: 2 })
    expect(summary.modes.map((mode: any) => mode.targetKind)).toEqual(['graveyardCard', 'player', 'permanent', 'creatureOrPlayer'])
    expect(summary.modes[2].targetRequirements).toMatchObject({ requireArtifact: true })
  })

  it('refuses mode targets on a mode without a target and for a spell without a count', () => {
    expect(table('Shock').cast([0], { 0: { targetSeatId: 2 } }).ok).toBe(false)
  })
})
