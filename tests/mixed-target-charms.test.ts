import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CM1: "choose one" modal spells whose modes target
// different kinds of things: a spell, a permanent, a player or a graveyard
// card. One mode is chosen, then that mode's own target (601.2b-c).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Archmage's Charm", "Darigaaz's Charm", 'Consuming Sinkhole', 'Pyroblast',
    'Dawn Charm', 'Grizzly Bears', 'Sol Ring', 'Shock', 'Opt', 'Island'])
})

function table(spellName: string) {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const spell = copy(spellName, 'spell', 1)
  seats[0].handCards.push(spell, copy('Shock', 'shock', 1), copy('Opt', 'opt', 1))
  seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead', 1))
  seats[0].mainDeck.push(copy('Island', 'deck-1', 1), copy('Island', 'deck-2', 1), copy('Island', 'deck-3', 1))
  seats[1].mainDeck.push(copy('Island', 'their-deck-1', 2), copy('Island', 'their-deck-2', 2))
  seats[1].graveyardCards.push(copy('Grizzly Bears', 'their-dead', 2))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'theirs', 2), copy('Sol Ring', 'ring', 2), copy('Island', 'their-island', 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (modeIndexes: number[], modeTargets: Record<number, unknown> = {}) => castSpell(seats, state, 1, spell.id,
    getCardSpellDefinition(spell), {}, [], { modeIndexes, modeTargets })
  // Another spell on the stack first: Shock at the opponent, or Opt.
  const castFirst = (id: 'shock' | 'opt') => {
    const first = seats[0].handCards.find((card: any) => card.id === id)
    const response = castSpell(seats, state, 1, id, getCardSpellDefinition(first), id === 'shock' ? { targetSeatId: 2 } : {})
    expect(response.ok, response.error).toBe(true)
    return state.stack.at(-1).id
  }
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card) => card.id === id)
  return { seats, state, spell, cast, castFirst, permanent }
}

describe('"choose one" with mixed target kinds', () => {
  it("counters the target spell, or has the target player draw (Archmage's Charm)", () => {
    const counter = table("Archmage's Charm")
    const shock = counter.castFirst('shock')
    const response = counter.cast([0], { 0: { stackObjectId: shock } })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(counter.seats, counter.state).ok).toBe(true)
    expect(counter.state.stack).toHaveLength(0)
    expect(counter.seats[0].graveyardCards.map((card: any) => card.id)).toContain('shock')
    expect(counter.seats[1].lifeTotal).toBe(20)

    const draw = table("Archmage's Charm")
    expect(draw.cast([1], { 1: { targetSeatId: 2 } }).ok).toBe(true)
    expect(resolveTopOfStack(draw.seats, draw.state).ok).toBe(true)
    expect(draw.seats[1].handCards).toHaveLength(2)
  })

  it("gains control of the target permanent with mana value 1 or less (Archmage's Charm)", () => {
    const { seats, state, cast } = table("Archmage's Charm")
    expect(cast([2], { 2: { targetCardId: 'theirs' } }).ok).toBe(false)
    expect(cast([2], { 2: { targetCardId: 'their-island' } }).ok).toBe(false)
    expect(cast([2], { 2: { targetCardId: 'ring' } }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain('ring')
  })

  it('needs exactly one mode, with a target of the kind that mode takes', () => {
    const { cast, castFirst } = table("Archmage's Charm")
    const shock = castFirst('shock')
    expect(cast([], {}).ok).toBe(false)
    expect(cast([0, 1], { 0: { stackObjectId: shock }, 1: { targetSeatId: 2 } }).ok).toBe(false)
    expect(cast([0], { 0: { targetSeatId: 2 } }).ok).toBe(false)
    expect(cast([1], { 1: { stackObjectId: shock } }).ok).toBe(false)
    expect(cast([0]).ok).toBe(false)
  })

  it("returns a creature card from your graveyard only, or deals 3 damage to a player (Darigaaz's Charm)", () => {
    const back = table("Darigaaz's Charm")
    expect(back.cast([0], { 0: { targetCardId: 'their-dead' } }).ok).toBe(false)
    expect(back.cast([0], { 0: { targetCardId: 'dead' } }).ok).toBe(true)
    expect(resolveTopOfStack(back.seats, back.state).ok).toBe(true)
    expect(back.seats[0].handCards.map((card: any) => card.id)).toContain('dead')

    const burn = table("Darigaaz's Charm")
    expect(burn.cast([1], { 1: { targetSeatId: 2 } }).ok).toBe(true)
    expect(resolveTopOfStack(burn.seats, burn.state).ok).toBe(true)
    expect(burn.seats[1].lifeTotal).toBe(17)
  })

  it('deals 4 damage to a player, not to a creature (Consuming Sinkhole)', () => {
    const { seats, state, cast } = table('Consuming Sinkhole')
    expect(cast([1], { 1: { targetCardId: 'theirs' } }).ok).toBe(false)
    expect(cast([1], { 1: { targetSeatId: 2 } }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(16)
  })

  it("targets any spell or permanent and checks its color as it resolves (Pyroblast)", () => {
    const spell = table('Pyroblast')
    const shock = spell.castFirst('shock')
    expect(spell.cast([0], { 0: { stackObjectId: shock } }).ok).toBe(true)
    expect(resolveTopOfStack(spell.seats, spell.state).ok).toBe(true)
    // Shock is red: it stays on the stack.
    expect(spell.state.stack.map((item: any) => item.id)).toEqual([shock])

    const blue = table('Pyroblast')
    const opt = blue.castFirst('opt')
    expect(blue.cast([0], { 0: { stackObjectId: opt } }).ok).toBe(true)
    expect(resolveTopOfStack(blue.seats, blue.state).ok).toBe(true)
    expect(blue.state.stack).toHaveLength(0)
    expect(blue.seats[0].graveyardCards.map((card: any) => card.id)).toContain('opt')

    const permanent = table('Pyroblast')
    expect(permanent.cast([1], { 1: { targetCardId: 'theirs' } }).ok).toBe(true)
    expect(resolveTopOfStack(permanent.seats, permanent.state).ok).toBe(true)
    expect(permanent.permanent('theirs')).toBeDefined()
  })

  it('chooses a mode without a target (Dawn Charm)', () => {
    const { seats, state, cast } = table('Dawn Charm')
    expect(cast([0], { 0: { targetCardId: 'theirs' } }).ok).toBe(false)
    const response = cast([0])
    expect(response.ok, response.error).toBe(true)
    expect(state.stack[0].targets).toEqual([])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  })

  it("tells the client one mode and each mode's target kind (Archmage's Charm, Darigaaz's Charm)", () => {
    const archmage = table("Archmage's Charm")
    const summary: any = getCardSpellSummary(archmage.spell, archmage.seats, archmage.state, 1)
    expect(summary.targetKind).toBeUndefined()
    expect(summary.modeCount).toEqual({ min: 1, max: 1 })
    expect(summary.modes.map((mode: any) => mode.targetKind)).toEqual(['spell', 'player', 'permanent'])
    const darigaaz = table("Darigaaz's Charm")
    expect((getCardSpellSummary(darigaaz.spell, darigaaz.seats, darigaaz.state, 1) as any).modes
      .map((mode: any) => mode.targetKind)).toEqual(['graveyardCard', 'creatureOrPlayer', 'creature'])
  })
})
