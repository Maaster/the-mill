import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ST2: "deals 2 damage to any target and 1 damage to any other target": each
// target may be a permanent or a player, and the second isn't the first (115.3).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Arc Trail', 'Explosive Welcome', 'Bond of Passion', 'Grizzly Bears', 'Llanowar Elves'])
})

function board() {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2), copy('Llanowar Elves', 'elves', 2))
  const cast = (spell: string, targets: Record<string, unknown>) => {
    const card = copy(spell, `${spell}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  const died = (id: string) => seats[1].graveyardCards.some((entry: any) => entry.id === id)
  return { seats, state, cast, resolve, died }
}

describe('a second "any target" (ST2)', () => {
  it('deals 2 damage to a player and 1 damage to a creature (Arc Trail)', () => {
    const game = board()
    const cast = game.cast('Arc Trail', { targetSeatId: 2, secondTargetCardId: 'elves' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.died('elves')).toBe(true)
  })

  it('deals 2 damage to a creature and 1 damage to a player (Arc Trail)', () => {
    const game = board()
    expect(game.cast('Arc Trail', { targetCardId: 'bears', secondTargetSeatId: 2 }).ok).toBe(true)
    game.resolve()
    expect(game.died('bears')).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(19)
  })

  it('refuses the same object or player as both targets', () => {
    const game = board()
    expect(game.cast('Arc Trail', { targetSeatId: 2, secondTargetSeatId: 2 })).toMatchObject({ ok: false,
      error: 'Choose two different targets.' })
    expect(game.cast('Arc Trail', { targetCardId: 'bears', secondTargetCardId: 'bears' }).ok).toBe(false)
    // Two different players are fine.
    expect(game.cast('Arc Trail', { targetSeatId: 2, secondTargetSeatId: 1 }).ok).toBe(true)
  })

  it('deals both parts and adds the mana (Explosive Welcome)', () => {
    const game = board()
    const before = game.seats[0].manaCounters.red
    expect(game.cast('Explosive Welcome', { targetCardId: 'bears', secondTargetSeatId: 2 }).ok).toBe(true)
    const afterCast = game.seats[0].manaCounters.red
    game.resolve()
    expect(game.died('bears')).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.seats[0].manaCounters.red).toBe(afterCast + 3)
    expect(afterCast).toBeLessThan(before)
  })

  it('takes the creature and deals 2 damage to any other target (Bond of Passion)', () => {
    const game = board()
    game.seats[1].battlefieldCards[0].rotation = 90
    expect(game.cast('Bond of Passion', { targetCardId: 'bears', secondTargetCardId: 'bears' }).ok).toBe(false)
    expect(game.cast('Bond of Passion', { targetCardId: 'bears', secondTargetSeatId: 2 }).ok).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(18)
    // You control the creature, untapped, with haste.
    const bears = game.seats[0].battlefieldCards.find((entry: any) => entry.id === 'bears')
    expect(bears).toBeDefined()
    expect(bears.rotation ?? 0).toBe(0)
    expect(game.state.continuousEffects.some((effect: any) => effect.targetCardId === 'bears'
      && JSON.stringify(effect).includes('Haste'))).toBe(true)
  })
})
