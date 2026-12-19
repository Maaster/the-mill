import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ST3: "Target creature gets -3/-3 until end of turn. Target player mills
// three cards." and "Target player gains 5 life, ... deals 5 damage to any
// target": a player-only target in one of the two paired slots.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Deal Gone Bad', 'Inspired Ultimatum', 'Grizzly Bears', 'Island'])
})

function board() {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 6 }, (_, index) => copy('Island', `island-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
  const cast = (spell: string, targets: Record<string, unknown>) => {
    const card = copy(spell, `${spell}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  return { seats, state, copy, cast, resolve }
}

describe('a player-only target paired with a permanent target (ST3)', () => {
  it('shrinks the creature and mills the player (Deal Gone Bad)', () => {
    const game = board()
    const cast = game.cast('Deal Gone Bad', { targetCardId: 'bears', secondTargetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.seats[1].graveyardCards.map((entry: any) => entry.id)).toContain('bears')
    expect(game.seats[1].graveyardCards.filter((entry: any) => entry.name === 'Island')).toHaveLength(3)
    expect(game.seats[1].mainDeck).toHaveLength(3)
  })

  it('refuses a permanent for the player-only target', () => {
    const game = board()
    expect(game.cast('Deal Gone Bad', { targetCardId: 'bears', secondTargetCardId: 'bears' }).ok).toBe(false)
    expect(game.cast('Deal Gone Bad', { targetSeatId: 2, secondTargetSeatId: 2 }).ok).toBe(false)
  })

  it('gains life, deals damage and draws, with the same player as both targets (Inspired Ultimatum)', () => {
    const game = board()
    const cast = game.cast('Inspired Ultimatum', { targetSeatId: 2, secondTargetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(20)
    expect(game.seats[0].handCards).toHaveLength(5)
  })

  it('tells the client the player-only slot', () => {
    const game = board()
    const summary = getCardSpellSummary(game.copy('Deal Gone Bad', 'deal', 1), game.seats, game.state, 1)
    expect(summary.targetKind).toBe('creatureOrPlayer')
    expect(summary.pairedTargetRequirements[1]).toEqual({ requirePlayer: true, allowPlayers: true, playersOnly: true })
  })
})
