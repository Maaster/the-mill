import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TG6: the same damage to each of several targets, players included ("deals 2
// damage to each of two targets"); "Target creature gets +2/+2 ... Another
// target creature gets -2/-2" (two distinct targets); and
// "put a +1/+1 counter on a creature you control" as a spell's own step.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Furious Reprisal', 'Storm of Steel', 'Meteor Blast', 'Consume Strength',
    'Rally Maneuver', 'Choking Miasma', 'Grizzly Bears', 'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [1, 2].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string, seatId: number) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, targets: Record<string, unknown> = {}, choices: Record<string, unknown> = {}) => {
    const card = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
  }
  const resolveAll = (pick: string[] = []) => {
    while (state.stack.length || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision ?? state.pendingKeywordChoice
        const answered: any = resolvePendingKeywordChoice(seats, state, 1,
          { cardIds: pick.length ? pick : (decision.options ?? []).slice(0, 1).map((option: any) => option.id) })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const stats = (card: any) => {
    const characteristics: any = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [characteristics.power, characteristics.toughness]
  }
  const graveyard = (seatId: number) => seats[seatId - 1].graveyardCards.map((card: any) => card.id)
  return { seats, state, permanent, cast, resolveAll, stats, graveyard }
}

describe('the same damage to each of several targets (TG6)', () => {
  it('deals 2 damage to a creature and 2 to a player (Furious Reprisal)', () => {
    const game = table()
    game.permanent('Grizzly Bears', 'bears', 2)
    const cast = game.cast('Furious Reprisal', { targetCardIds: ['bears'], targetSeatIds: [2] })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.graveyard(2)).toContain('bears')
  })

  it('needs exactly two targets for "each of two targets"', () => {
    const game = table()
    expect(game.cast('Furious Reprisal', { targetSeatIds: [2] }).ok).toBe(false)
  })

  it('takes one or two targets (Storm of Steel), each a different object or player', () => {
    const game = table()
    expect(game.cast('Storm of Steel', { targetSeatIds: [2, 2] }).ok).toBe(false)
    expect(game.cast('Storm of Steel', { targetSeatIds: [2] }).ok).toBe(true)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('deals 4 damage to each of X targets (Meteor Blast)', () => {
    const game = table()
    game.permanent('Hill Giant', 'giant', 2)
    expect(game.cast('Meteor Blast', { targetCardIds: ['giant'], targetSeatIds: [2] }, { xValue: 1 }).ok).toBe(false)
    const cast = game.cast('Meteor Blast', { targetCardIds: ['giant'], targetSeatIds: [2] }, { xValue: 2 })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(16)
    expect(game.graveyard(2)).toContain('giant')
  })
})

describe('a target creature and another target creature (TG6)', () => {
  it('pumps the first and shrinks the second (Consume Strength)', () => {
    const game = table()
    const mine = game.permanent('Hill Giant', 'giant', 1)
    game.permanent('Grizzly Bears', 'bears', 2)
    const cast = game.cast('Consume Strength', { targetCardId: 'giant', secondTargetCardId: 'bears' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.stats(mine)).toEqual([5, 5])
    expect(game.graveyard(2)).toContain('bears')
  })

  it('refuses the same creature as both targets (115.3)', () => {
    const game = table()
    game.permanent('Hill Giant', 'giant', 1)
    expect(game.cast('Consume Strength', { targetCardId: 'giant', secondTargetCardId: 'giant' }).ok).toBe(false)
  })

  it('may leave out its "up to one other" target (Rally Maneuver)', () => {
    const game = table()
    const giant = game.permanent('Hill Giant', 'giant', 1)
    const bears = game.permanent('Grizzly Bears', 'bears', 1)
    expect(game.cast('Rally Maneuver', { targetCardId: 'giant' }).ok).toBe(true)
    game.resolveAll()
    expect(game.stats(giant)).toEqual([5, 3])
    const both = game.cast('Rally Maneuver', { targetCardId: 'giant', secondTargetCardId: 'bears' })
    expect(both.ok, both.error).toBe(true)
    game.resolveAll()
    expect(game.stats(bears)).toEqual([2, 4])
  })
})

describe('a counter on a creature you control, as the spell resolves (TG6)', () => {
  it('only if kicked (Choking Miasma)', () => {
    const unkicked = table()
    const giant = unkicked.permanent('Hill Giant', 'giant', 1)
    expect(unkicked.cast('Choking Miasma').ok).toBe(true)
    unkicked.resolveAll()
    expect(giant.counters?.['+1/+1'] ?? 0).toBe(0)
    expect(unkicked.stats(giant)).toEqual([1, 1])

    const kicked = table()
    const kept = kicked.permanent('Hill Giant', 'giant', 1)
    kicked.permanent('Grizzly Bears', 'bears', 2)
    const cast = kicked.cast('Choking Miasma', {}, { costs: { optional: ['kicker'] } })
    expect(cast.ok, cast.error).toBe(true)
    kicked.resolveAll(['giant'])
    expect(kicked.stats(kept)).toEqual([2, 2])
    expect(kicked.graveyard(2)).toContain('bears')
  })
})
