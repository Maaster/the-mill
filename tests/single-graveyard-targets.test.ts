import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZP2: "exile up to N target cards from a single graveyard" (single-graveyard
// constraint): every target is in the same graveyard.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Decompose', 'Carrion Beetles', 'Griffnaut Tracker', 'Grizzly Bears', 'Forest'])
})

// You (seat 1) and two opponents, each with two Grizzly Bears and a Forest in
// the graveyard.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [],
    graveyardCards: [copy('Grizzly Bears', `bears-a-${id}`, id), copy('Grizzly Bears', `bears-b-${id}`, id),
      copy('Forest', `forest-${id}`, id)],
    exileCards: [], mainDeck: [copy('Forest', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const ids = (seat: any, zone = 'graveyardCards') => seat[zone].map((card: any) => card.id)
  return { seats, state, copy, resolve, ids }
}

describe('targets from a single graveyard', () => {
  it('exiles up to three target cards from one graveyard (Decompose)', () => {
    const game = table()
    const spell = game.copy('Decompose', 'decompose', 1)
    game.seats[0].handCards.push(spell)
    const cast = (targetCardIds: string[]) => castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell),
      { targetCardIds }, getBattlefieldTriggeredAbilities) as any
    // Cards from two graveyards, or four cards: not legal.
    expect(cast(['bears-a-2', 'bears-a-3'])).toMatchObject({ ok: false, error: "Choose targets from a single player's cards." })
    expect(cast(['bears-a-1', 'bears-a-2'])).toMatchObject({ ok: false })
    expect(cast(['bears-a-2', 'bears-b-2', 'forest-2', 'bears-a-3']).ok).toBe(false)
    const response = cast(['bears-a-2', 'forest-2', 'bears-b-2'])
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1])).toEqual([])
    expect(game.ids(game.seats[1], 'exileCards').sort()).toEqual(['bears-a-2', 'bears-b-2', 'forest-2'])
    expect(game.ids(game.seats[2])).toEqual(['bears-a-3', 'bears-b-3', 'forest-3'])
    expect(game.ids(game.seats[0])).toEqual(['bears-a-1', 'bears-b-1', 'forest-1', 'decompose'])
  })

  it('may target cards in your own graveyard, or none (Decompose)', () => {
    const game = table()
    const spell = game.copy('Decompose', 'decompose', 1)
    game.seats[0].handCards.push(spell)
    const response: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell),
      { targetCardIds: ['bears-a-1'] }, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0], 'exileCards')).toEqual(['bears-a-1'])
    const second = game.copy('Decompose', 'decompose-2', 1)
    game.seats[0].handCards.push(second)
    const none: any = castSpell(game.seats, game.state, 1, second.id, getCardSpellDefinition(second),
      { targetCardIds: [] }, getBattlefieldTriggeredAbilities)
    expect(none.ok, none.error).toBe(true)
    game.resolve()
    expect(game.seats.map((seat: any) => seat.exileCards.length)).toEqual([1, 0, 0])
  })

  it('checks the single graveyard when the ability is activated (Carrion Beetles)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Carrion Beetles', 'beetles', 1))
    const activate = (targetCardIds: string[]) => activateLandAbility(game.seats, game.state, 1, 'beetles', 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, targetCardIds) as any
    expect(activate(['bears-a-2', 'forest-3'])).toMatchObject({ ok: false, error: "Choose targets from a single player's cards." })
    expect(game.ids(game.seats[0], 'battlefieldCards')).toEqual(['beetles'])
    expect(game.state.stack).toHaveLength(0)
    const activated = activate(['bears-a-3', 'forest-3'])
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[2])).toEqual(['bears-b-3'])
    expect(game.ids(game.seats[2], 'exileCards').sort()).toEqual(['bears-a-3', 'forest-3'])
    expect(game.seats[0].battlefieldCards[0].rotation).toBe(90)
  })

  it('asks for up to two cards of one graveyard when it enters (Griffnaut Tracker)', () => {
    const game = table()
    const tracker = game.copy('Griffnaut Tracker', 'tracker', 1)
    game.seats[0].battlefieldCards.push(tracker)
    const event = { type: 'permanent-entered', cardId: tracker.id, seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', sameSeat: true, max: 2 })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['bears-a-2', 'bears-a-3'] }).ok).toBe(false)
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['bears-a-2', 'bears-b-2'] })
    expect(answered.ok, answered.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1])).toEqual(['forest-2'])
    expect(game.ids(game.seats[1], 'exileCards').sort()).toEqual(['bears-a-2', 'bears-b-2'])
    expect(game.ids(game.seats[2])).toEqual(['bears-a-3', 'bears-b-3', 'forest-3'])
  })
})
