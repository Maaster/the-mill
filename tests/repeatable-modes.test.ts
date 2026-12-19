import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CM2: "Choose three. You may choose the same mode more than once." (700.2d):
// a mode may be chosen again, each time with its own target (the same object
// may be the target of each one), and the modes happen in printed order.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Wretched Confluence', 'Righteous Confluence', 'Mystic Confluence',
    'Moment of Reckoning', 'Verdant Confluence', "Kolaghan's Command", 'Grizzly Bears', 'Hill Giant', 'Pacifism', 'Island', 'Shock'])
})

function table(spellName: string) {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const spell = copy(spellName, 'spell', 1)
  seats[0].handCards.push(spell, copy('Shock', 'shock', 1))
  seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead-1', 1), copy('Hill Giant', 'dead-2', 1))
  seats[0].mainDeck.push(...[1, 2, 3, 4].map((n) => copy('Island', `deck-${n}`, 1)))
  seats[1].mainDeck.push(...[1, 2, 3].map((n) => copy('Island', `their-deck-${n}`, 2)))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2), copy('Hill Giant', 'giant', 2), copy('Pacifism', 'aura', 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (modeIndexes: number[], modeTargets: Record<number, unknown> = {}) => castSpell(seats, state, 1, spell.id,
    getCardSpellDefinition(spell), {}, [], { modeIndexes, modeTargets })
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card) => card.id === id)
  return { seats, state, spell, cast, permanent }
}

describe('modes that may be chosen more than once', () => {
  it('does a mode twice with the same target and a third mode (Wretched Confluence)', () => {
    const { seats, state, cast, permanent } = table('Wretched Confluence')
    const response = cast([0, 1, 0], { 0: [{ targetSeatId: 2 }, { targetSeatId: 2 }], 1: { targetCardId: 'bears' } })
    expect(response.ok, response.error).toBe(true)
    // Printed order: both draw modes, then -2/-2.
    expect(state.stack[0].instructions.map((instruction: any) => instruction.program[0].op)).toEqual(['draw', 'draw', 'modify'])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].handCards).toHaveLength(2)
    expect(seats[1].lifeTotal).toBe(18)
    expect(permanent('bears')).toBeUndefined()
  })

  it('returns two creature cards from your graveyard, one for each time (Wretched Confluence)', () => {
    const { seats, state, cast } = table('Wretched Confluence')
    const response = cast([2, 2, 2], { 2: [{ targetCardId: 'dead-1' }, { targetCardId: 'dead-2' }, { targetCardId: 'dead-1' }] })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['dead-1', 'dead-2', 'shock'])
  })

  it('creates a token each time and gains life (Righteous Confluence)', () => {
    const { seats, state, cast, permanent } = table('Righteous Confluence')
    const response = cast([0, 0, 1], { 1: { targetCardId: 'aura' } })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Knight')).toHaveLength(2)
    expect(permanent('aura')).toBeUndefined()
    expect(seats[1].exileCards.map((card: any) => card.id)).toContain('aura')

    const life = table('Righteous Confluence')
    expect(life.cast([2, 2, 2]).ok).toBe(true)
    expect(resolveTopOfStack(life.seats, life.state).ok).toBe(true)
    expect(life.seats[0].lifeTotal).toBe(35)
  })

  it('draws three cards, or counters a spell and bounces a creature (Mystic Confluence)', () => {
    const draw = table('Mystic Confluence')
    expect(draw.cast([2, 2, 2]).ok).toBe(true)
    expect(resolveTopOfStack(draw.seats, draw.state).ok).toBe(true)
    expect(draw.seats[0].handCards.map((card: any) => card.id).filter((id: string) => id.startsWith('deck-'))).toHaveLength(3)

    const bounce = table('Mystic Confluence')
    const response = bounce.cast([1, 1, 2], { 1: [{ targetCardId: 'bears' }, { targetCardId: 'giant' }] })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(bounce.seats, bounce.state).ok).toBe(true)
    expect(bounce.seats[1].handCards.map((card: any) => card.id).sort()).toEqual(['bears', 'giant'])
    expect(bounce.seats[0].handCards.filter((card: any) => card.id.startsWith('deck-'))).toHaveLength(1)
  })

  it('chooses up to four, the same mode again (Moment of Reckoning)', () => {
    const { seats, state, cast, permanent } = table('Moment of Reckoning')
    expect(cast([0, 0, 0, 0, 0], { 0: [{ targetCardId: 'bears' }, { targetCardId: 'giant' }, { targetCardId: 'aura' },
      { targetCardId: 'bears' }, { targetCardId: 'giant' }] }).ok).toBe(false)
    const response = cast([0, 0, 1], { 0: [{ targetCardId: 'bears' }, { targetCardId: 'giant' }], 1: { targetCardId: 'dead-2' } })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(permanent('bears')).toBeUndefined()
    expect(permanent('giant')).toBeUndefined()
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain('dead-2')
  })

  it('puts two +1/+1 counters on the same creature twice (Verdant Confluence)', () => {
    const { seats, state, cast, permanent } = table('Verdant Confluence')
    const response = cast([0, 0, 1], { 0: [{ targetCardId: 'bears' }, { targetCardId: 'bears' }], 1: { targetCardId: 'dead-1' } })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(permanent('bears').plusOneCounters).toBe(4)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain('dead-1')
  })

  it('needs one target of the right kind for each time a mode is chosen', () => {
    const { cast } = table('Wretched Confluence')
    expect(cast([0, 0, 1], { 0: { targetSeatId: 2 }, 1: { targetCardId: 'bears' } }).ok).toBe(false)
    expect(cast([0, 0, 1], { 0: [{ targetSeatId: 2 }], 1: { targetCardId: 'bears' } }).ok).toBe(false)
    expect(cast([0, 0, 1], { 0: [{ targetSeatId: 2 }, { targetCardId: 'bears' }], 1: { targetCardId: 'bears' } }).ok).toBe(false)
    expect(cast([0, 1, 2], { 0: [{ targetSeatId: 2 }], 1: { targetCardId: 'bears' }, 2: { targetCardId: 'dead-1' } }).ok).toBe(false)
    expect(cast([0, 0], { 0: [{ targetSeatId: 2 }, { targetSeatId: 2 }] }).ok).toBe(false)
    expect(table('Righteous Confluence').cast([0, 0, 2], { 0: [{ targetSeatId: 2 }, { targetSeatId: 2 }] }).ok).toBe(false)
  })

  it('still refuses a repeated mode where the card does not allow it (Kolaghan\'s Command)', () => {
    const { cast } = table("Kolaghan's Command")
    expect(cast([1, 1], { 1: [{ targetSeatId: 2 }, { targetSeatId: 2 }] }).ok).toBe(false)
  })

  it('tells the client the modes may repeat (Mystic Confluence)', () => {
    const { seats, state, spell } = table('Mystic Confluence')
    const summary: any = getCardSpellSummary(spell, seats, state, 1)
    expect(summary.modeCount).toEqual({ min: 3, max: 3, repeat: true })
    expect(summary.modes.map((mode: any) => mode.targetKind)).toEqual(['spell', 'creature', undefined])
  })
})
