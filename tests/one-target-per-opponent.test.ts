import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// OE1: "for each opponent, up to one target ... that player controls" (per-opponent
// targeting): any number of targets, no two with the same controller.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Windgrace's Judgment", 'Tri-Sentinel, Act of Vengeance', 'Grizzly Bears',
    'Sol Ring', 'Forest'])
})

// You (seat 1) and two opponents, each with a Grizzly Bears and a Sol Ring.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id), copy('Sol Ring', `ring-${id}`, id)],
    graveyardCards: [], exileCards: [], mainDeck: [copy('Forest', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id)
  return { seats, state, copy, resolve, ids }
}

describe('one target for each opponent', () => {
  it("destroys one nonland permanent of each chosen opponent (Windgrace's Judgment)", () => {
    const game = table()
    const spell = game.copy("Windgrace's Judgment", 'judgment', 1)
    game.seats[0].handCards.push(spell)
    const cast = (targetCardIds: string[]) => castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell),
      { targetCardIds }, getBattlefieldTriggeredAbilities) as any
    // Two permanents of the same opponent, or one of your own: not legal.
    expect(cast(['bears-2', 'ring-2']).ok).toBe(false)
    expect(cast(['bears-1']).ok).toBe(false)
    const response = cast(['bears-2', 'ring-3'])
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1])).toEqual(['ring-2'])
    expect(game.ids(game.seats[2])).toEqual(['bears-3'])
    expect(game.ids(game.seats[0])).toEqual(['bears-1', 'ring-1'])
  })

  it('may choose no target at all (Windgrace\'s Judgment)', () => {
    const game = table()
    const spell = game.copy("Windgrace's Judgment", 'judgment', 1)
    game.seats[0].handCards.push(spell)
    const response: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell),
      { targetCardIds: [] }, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats.map((seat: any) => seat.battlefieldCards.length)).toEqual([2, 2, 2])
  })

  it('deals 3 damage to up to one creature of each opponent when it enters (Tri-Sentinel, Act of Vengeance)', () => {
    const game = table()
    const sentinel = game.copy('Tri-Sentinel, Act of Vengeance', 'sentinel', 1)
    game.seats[0].battlefieldCards.push(sentinel)
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'second-bears-2', 2))
    const event = { type: 'permanent-entered', cardId: sentinel.id, seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', distinctSeats: true })
    // Both opponents' Bears, not two of one player's, and not your own.
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['bears-1'] }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['bears-2', 'second-bears-2'] }).ok).toBe(false)
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['bears-2', 'bears-3'] })
    expect(answered.ok, answered.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1], 'graveyardCards')).toEqual(['bears-2'])
    expect(game.ids(game.seats[1])).toEqual(['ring-2', 'second-bears-2'])
    expect(game.ids(game.seats[2], 'graveyardCards')).toEqual(['bears-3'])
    expect(game.ids(game.seats[0])).toEqual(['bears-1', 'ring-1', 'sentinel'])
  })
})
