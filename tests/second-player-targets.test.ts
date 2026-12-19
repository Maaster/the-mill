import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ST1: a second target that is a player or planeswalker ("deals 2 damage to
// target creature and 2 damage to target player or planeswalker"), chosen in
// its own seat slot (`secondTargetSeatId`), each part checking its own target
// as the spell resolves (608.2b).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lunge', 'Punish the Enemy', 'Cunning Strike', 'Grizzly Bears', 'Hill Giant', 'Island'])
})

function board() {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2), copy('Hill Giant', 'giant', 2))
  seats[0].mainDeck.push(copy('Island', 'island', 1))
  const cast = (spell: string, targets: Record<string, unknown>) => {
    const card = copy(spell, `${spell}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  const died = (id: string) => seats[1].graveyardCards.some((entry: any) => entry.id === id)
  return { seats, state, copy, cast, resolve, died }
}

describe('a second target that is a player or planeswalker (ST1)', () => {
  it('deals damage to the creature and to the player (Lunge)', () => {
    const game = board()
    const cast = game.cast('Lunge', { targetCardId: 'bears', secondTargetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.state.stack[0].targets).toMatchObject([{ cardId: 'bears' }, { seatId: 2 }])
    game.resolve()
    expect(game.died('bears')).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('reads a player as the first target and a creature as the second (Punish the Enemy)', () => {
    const game = board()
    const cast = game.cast('Punish the Enemy', { targetSeatId: 2, secondTargetCardId: 'giant' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.died('giant')).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('still damages the player and draws when the creature target became illegal (Cunning Strike, 608.2b)', () => {
    const game = board()
    const cast = game.cast('Cunning Strike', { targetCardId: 'bears', secondTargetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    // The creature leaves the battlefield before the spell resolves.
    game.seats[1].graveyardCards.push(game.seats[1].battlefieldCards.shift())
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].handCards.map((entry: any) => entry.id)).toEqual(['island'])
  })

  it('refuses a player where only a creature may be chosen, and a missing second target', () => {
    const game = board()
    expect(game.cast('Lunge', { targetSeatId: 2, secondTargetSeatId: 2 }).ok).toBe(false)
    expect(game.cast('Lunge', { targetCardId: 'bears' }).ok).toBe(false)
    expect(game.cast('Lunge', { targetCardId: 'bears', secondTargetCardId: 'giant' }).ok).toBe(false)
    expect(game.cast('Lunge', { targetCardId: 'bears', secondTargetCardId: 'giant', secondTargetSeatId: 2 }).ok).toBe(false)
  })

  it('tells the client which target may be a player', () => {
    const game = board()
    const lunge = game.copy('Lunge', 'lunge', 1)
    expect(getCardSpellSummary(lunge, game.seats, game.state, 1).pairedTargetRequirements).toEqual([
      { requireCreature: true }, { requirePermanent: true, requirePlaneswalker: true, allowPlayers: true }])
  })
})
