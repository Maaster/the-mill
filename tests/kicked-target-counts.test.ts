import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GT5: "Return target creature card ... If this spell was kicked, instead
// return two target creature cards" (Blood Beckoning, Rushing River, Falling
// Timber): one target, or exactly two when the kicker is paid; the kicker is
// chosen before the targets (601.2b-c).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blood Beckoning', 'Rushing River', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest'])
})

function board() {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].graveyardCards.push(copy('Grizzly Bears', 'bears', 1), copy('Hill Giant', 'giant', 1))
  seats[0].battlefieldCards.push(copy('Forest', 'forest', 1))
  seats[1].battlefieldCards.push(copy('Sol Ring', 'ring', 2), copy('Grizzly Bears', 'their-bears', 2))
  const cast = (spell: string, targetCardIds: string[], costs?: Record<string, unknown>) => {
    const card = copy(spell, `${spell}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), { targetCardIds }, getBattlefieldTriggeredAbilities,
      costs ? { costs } : {}) as any
  }
  const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  const handIds = (seat: any) => seat.handCards.map((entry: any) => entry.id).filter((id: string) => !id.endsWith('-card')).sort()
  return { seats, state, copy, cast, resolve, handIds }
}

describe('target counts that change when kicked (GT5)', () => {
  it('returns one creature card unkicked, and refuses two (Blood Beckoning)', () => {
    const game = board()
    expect(game.cast('Blood Beckoning', ['bears', 'giant']).ok).toBe(false)
    const cast = game.cast('Blood Beckoning', ['bears'])
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.handIds(game.seats[0])).toEqual(['bears'])
  })

  it('returns exactly two creature cards when kicked (Blood Beckoning)', () => {
    const game = board()
    expect(game.cast('Blood Beckoning', ['bears'], { optional: ['kicker'] }).ok).toBe(false)
    const cast = game.cast('Blood Beckoning', ['bears', 'giant'], { optional: ['kicker'] })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.handIds(game.seats[0])).toEqual(['bears', 'giant'])
  })

  it('returns another nonland permanent when kicked by sacrificing a land (Rushing River)', () => {
    const game = board()
    const cast = game.cast('Rushing River', ['ring', 'their-bears'], { optional: ['kicker'], payments: [{ cardIds: ['forest'] }] })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.handIds(game.seats[1])).toEqual(['ring', 'their-bears'])
    expect(game.seats[0].graveyardCards.some((entry: any) => entry.id === 'forest')).toBe(true)
  })

  it('lets the client offer up to the kicked count', () => {
    const game = board()
    const summary = getCardSpellSummary(game.copy('Blood Beckoning', 'beckoning', 1), game.seats, game.state, 1)
    expect(summary.targetCount).toEqual({ min: 1, max: 2 })
  })
})
