import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MZ3: "each opponent sacrifices a creature" (and "create a Food token for
// each creature sacrificed this way"), "each player sacrifices two creatures",
// "sacrifice any number of lands", and custom sacrifice prompts.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Voracious Fell Beast', 'Abyssal Gorestalker', 'Mana Seism', 'Renounce', 'Clip Wings',
    'Forest', 'Grizzly Bears', 'Wind Drake'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 4 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const enter = (id: string) => {
    const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const cast = (name: string, id: string) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const choose = (seatId: number, cardIds: string[]) => {
    const decision = state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: seatId })
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, { cardIds })
    expect(response.ok, response.error).toBe(true)
    return decision
  }
  const ids = (seatId: number) => seats[seatId - 1].battlefieldCards.map((card: any) => card.id).sort()
  return { seats, state, put, enter, cast, choose, ids }
}

describe('sacrifice forms', () => {
  it('has each opponent sacrifice a creature, and makes a Food for each (Voracious Fell Beast)', () => {
    const game = table()
    game.put(1, 'Voracious Fell Beast', 'beast')
    game.put(2, 'Grizzly Bears', 'b2a'); game.put(2, 'Grizzly Bears', 'b2b'); game.put(3, 'Grizzly Bears', 'b3')
    game.enter('beast')
    const first = game.choose(2, ['b2b'])
    expect(first.options.map((option: any) => option.id).sort()).toEqual(['b2a', 'b2b'])
    // Seat 3's only creature needs no choice.
    expect([game.ids(2), game.ids(3)]).toEqual([['b2a'], []])
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Food')).toHaveLength(2)
  })

  it('has each player sacrifice two creatures (Abyssal Gorestalker)', () => {
    const game = table()
    game.put(1, 'Abyssal Gorestalker', 'gorestalker')
    game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Grizzly Bears', 'b1b')
    game.put(2, 'Grizzly Bears', 'b2a'); game.put(2, 'Grizzly Bears', 'b2b'); game.put(2, 'Grizzly Bears', 'b2c')
    game.enter('gorestalker')
    game.choose(1, ['gorestalker', 'b1'])
    game.choose(2, ['b2a', 'b2c'])
    // Seat 3 controls no creature: nothing to choose.
    if (game.state.pendingKeywordChoice) game.choose(3, [])
    expect([game.ids(1), game.ids(2)]).toEqual([['b1b'], ['b2b']])
  })

  it('sacrifices any number of lands and adds that much {C} (Mana Seism)', () => {
    const game = table()
    game.put(1, 'Forest', 'f1'); game.put(1, 'Forest', 'f2'); game.put(1, 'Forest', 'f3')
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
    game.cast('Mana Seism', 'seism')
    game.choose(1, ['f1', 'f3'])
    expect(game.ids(1)).toEqual(['f2'])
    expect(game.seats[0].manaCounters.colorless).toBe(2)
  })

  it('may sacrifice nothing (Renounce)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'b1')
    game.cast('Renounce', 'renounce')
    game.choose(1, [])
    expect([game.ids(1), game.seats[0].lifeTotal]).toEqual([['b1'], 20])
  })

  it('gains 2 life for each permanent sacrificed (Renounce)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Forest', 'f1')
    game.cast('Renounce', 'renounce')
    game.choose(1, ['b1', 'f1'])
    expect([game.ids(1), game.seats[0].lifeTotal]).toEqual([[], 24])
  })

  it('offers only creatures with flying (Clip Wings)', () => {
    const game = table()
    game.put(2, 'Wind Drake', 'drake'); game.put(2, 'Wind Drake', 'drake2'); game.put(2, 'Grizzly Bears', 'b2')
    game.cast('Clip Wings', 'clip')
    const decision = game.choose(2, ['drake'])
    expect(decision.options.map((option: any) => option.id).sort()).toEqual(['drake', 'drake2'])
    expect(game.ids(2)).toEqual(['b2', 'drake2'])
  })
})
