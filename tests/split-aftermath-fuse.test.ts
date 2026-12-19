import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EK4: split cards with Aftermath (702.127: the second half is cast only from
// the graveyard, then exiled) and Fuse (702.102: both halves from the hand).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cut // Ribbons', 'Alive // Well', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (card: any, half: number, targets: Record<string, unknown> = {}, choices: Record<string, unknown> = {}) =>
    castSpell(seats, state, 1, card.id, getCardSpellDefinition(card, half), targets, getBattlefieldTriggeredAbilities,
      { splitFaceIndex: half, ...choices }) as any
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const ids = (seat: any, zone: string) => seat[zone].map((card: any) => card.id)
  return { seats, state, copy, cast, resolveAll, ids }
}

describe('Aftermath (Cut // Ribbons)', () => {
  it('casts the first half from the hand, then the Aftermath half from the graveyard, which is exiled', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    const card = game.copy('Cut // Ribbons', 'cut')
    game.seats[0].handCards.push(card)
    // The Aftermath half can't be cast from the hand.
    expect(game.cast(card, 1, {}, { xValue: 2 }).ok).toBe(false)
    const cut = game.cast(card, 0, { targetCardId: 'bears' })
    expect(cut.ok, cut.error).toBe(true)
    game.resolveAll()
    expect(game.ids(game.seats[1], 'graveyardCards')).toEqual(['bears'])
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['cut'])
    // From the graveyard, only the Aftermath half.
    expect(game.cast(card, 0, { targetCardId: 'bears' }, { sourceZone: 'aftermath' }).ok).toBe(false)
    const ribbons = game.cast(card, 1, {}, { sourceZone: 'aftermath', xValue: 3 })
    expect(ribbons.ok, ribbons.error).toBe(true)
    game.resolveAll()
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 17, 17])
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual([])
    expect(game.ids(game.seats[0], 'exileCards')).toEqual(['cut'])
  })

  it('offers the Aftermath cost to the client', () => {
    const game = table()
    const summary: any = getCardSpellSummary(game.copy('Cut // Ribbons', 'cut'), game.seats, game.state, 1)
    expect(summary.aftermathCost).toEqual({ generic: 0, black: 2 })
    expect(summary.splitFaces.map((face: any) => face.aftermathCost)).toEqual([undefined, { generic: 0, black: 2 }])
  })
})

describe('Fuse (Alive // Well)', () => {
  it('casts both halves from the hand for both costs', () => {
    const game = table()
    const card = game.copy('Alive // Well', 'alive')
    game.seats[0].handCards.push(card)
    const fused = game.cast(card, 0, {}, { fuse: true })
    expect(fused.ok, fused.error).toBe(true)
    game.resolveAll()
    // Alive's Centaur, then Well: 2 life for each creature you control.
    expect(game.seats[0].battlefieldCards.map((permanent: any) => permanent.name)).toEqual(['Centaur'])
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['alive'])
  })

  it('casts one half alone, and not fused from the graveyard', () => {
    const game = table()
    const card = game.copy('Alive // Well', 'alive')
    game.seats[0].handCards.push(card)
    const well = game.cast(card, 1)
    expect(well.ok, well.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(20)
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.cast(card, 0, {}, { fuse: true, sourceZone: 'graveyard' }).ok).toBe(false)
  })
})
