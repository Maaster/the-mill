import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PM1: "<effect> unless <a player> pays / has it deal damage / discards /
// sacrifices ...": the payer decides as the effect resolves; with "any
// player", each player in turn order until one pays (101.4).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lava Blister', 'Browbeat', 'Abandon Attachments', 'Painful Quandary', 'Demanding Dragon',
    'Tyrannize', 'Rhystic Tutor', 'Argothian Wurm', 'Bellowing Mauler', 'Grizzly Bears', 'Shivan Dragon', 'Island', 'Forest',
    'Mountain', 'Command Tower'])
})

// Seat 1 (you) is the active player; seats 2 and 3 are opponents.
function table(players = 2) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = Array.from({ length: players }, (_, index) => index + 1).map((id) => ({ id, resumeToken: `seat-${id}`,
    lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}, seatId = 1, hybridManaPayments: string[] = []) => {
    const spell = copy(name, `spell-${name}`, seatId)
    seats[seatId - 1].handCards.push(spell)
    const response: any = castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      { hybridManaPayments })
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const answer = (seatId: number, type: string, response: Record<string, unknown>) => {
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type, chooserSeatId: seatId })
    const answered: any = resolvePendingKeywordChoice(seats, state, seatId, response)
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const enter = (name: string, id: string, seatId = 1) => {
    const source = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(source)
    const event = { type: 'permanent-entered', cardId: source.id, seatId }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    resolve()
  }
  const ids = (seatId: number, zone = 'battlefieldCards') => seats[seatId - 1][zone].map((card: any) => card.id)
  return { seats, state, copy, cast, answer, resolve, enter, ids }
}

describe('unless a player pays (PM1)', () => {
  it("destroys the land unless its controller takes 6 damage (Lava Blister)", () => {
    const declined = table()
    declined.seats[1].battlefieldCards.push(declined.copy('Command Tower', 'tower', 2))
    declined.cast('Lava Blister', { targetCardId: 'tower' })
    declined.answer(2, 'yesNo', { value: 'no' })
    expect(declined.ids(2)).toEqual([])
    expect(declined.seats[1].lifeTotal).toBe(20)
    const paid = table()
    paid.seats[1].battlefieldCards.push(paid.copy('Command Tower', 'tower', 2))
    paid.cast('Lava Blister', { targetCardId: 'tower' })
    paid.answer(2, 'yesNo', { value: 'yes' })
    expect(paid.ids(2)).toEqual(['tower'])
    expect(paid.seats[1].lifeTotal).toBe(14)
  })

  it('asks each player in turn order until one takes the damage (Browbeat)', () => {
    const game = table(3)
    game.cast('Browbeat', { targetSeatId: 1 })
    game.answer(1, 'yesNo', { value: 'no' })
    game.answer(2, 'yesNo', { value: 'yes' })
    // Seat 3 isn't asked once seat 2 paid; nobody draws.
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 15, 20])
    expect(game.seats[0].handCards).toHaveLength(0)
    const nobody = table(3)
    nobody.cast('Browbeat', { targetSeatId: 1 })
    for (const seatId of [1, 2, 3]) nobody.answer(seatId, 'yesNo', { value: 'no' })
    expect(nobody.seats[0].handCards).toHaveLength(3)
  })

  it('draws two only if you discarded (Abandon Attachments), and asks only with a card in hand', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Island', 'island-hand'))
    game.cast('Abandon Attachments', {}, 1, ['blue'])
    game.answer(1, 'yesNo', { value: 'yes' })
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption', chooserSeatId: 1 })
    const discarded: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'island-hand' })
    expect(discarded.ok, discarded.error).toBe(true)
    game.resolve()
    expect(game.ids(1, 'graveyardCards')).toContain('island-hand')
    expect(game.seats[0].handCards).toHaveLength(2)
    const empty = table()
    empty.cast('Abandon Attachments', {}, 1, ['blue'])
    expect(empty.state.pendingKeywordChoice).toBeFalsy()
    expect(empty.seats[0].handCards).toHaveLength(0)
  })

  it('pays 7 life or discards the hand (Tyrannize); an opponent pays {2} for Rhystic Tutor', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Island', 'hand-1', 2), game.copy('Forest', 'hand-2', 2))
    game.cast('Tyrannize', { targetSeatId: 2 }, 1, ['black', 'black'])
    game.answer(2, 'yesNo', { value: 'yes' })
    expect(game.seats[1].lifeTotal).toBe(13)
    expect(game.seats[1].handCards).toHaveLength(2)
    game.cast('Rhystic Tutor')
    // You may decline; then the opponent pays {2} and the search doesn't happen.
    game.answer(1, 'payCost', { value: 'decline' })
    game.answer(2, 'payCost', { value: 'pay' })
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.seats[0].handCards).toHaveLength(0)
  })

  it("loses 5 life unless the caster discards (Painful Quandary)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Painful Quandary', 'quandary'))
    game.seats[1].handCards.push(game.copy('Island', 'opponent-card', 2))
    const event = { type: 'spell-cast', cardId: 'their-spell', seatId: 2, controllerSeatId: 2 }
    const queued = queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(queued).toBe(1)
    game.resolve()
    game.answer(2, 'yesNo', { value: 'no' })
    expect(game.seats[1].lifeTotal).toBe(15)
    expect(game.seats[1].handCards).toHaveLength(1)
  })

  it("has the target opponent sacrifice a creature or take 5 (Demanding Dragon); each player sacrifices or loses 4 (Bellowing Mauler)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.enter('Demanding Dragon', 'dragon')
    game.answer(1, 'chooseOption', { value: '2' })
    game.answer(2, 'chooseObjects', { cardIds: ['bears'] })
    expect(game.ids(2)).toEqual([])
    expect(game.seats[1].lifeTotal).toBe(20)
    const mauler = table()
    mauler.seats[0].battlefieldCards.push(mauler.copy('Bellowing Mauler', 'mauler'))
    mauler.seats[1].battlefieldCards.push(mauler.copy('Grizzly Bears', 'bears', 2))
    mauler.state.step = 'end'
    const event = { type: 'turn-end-step-begins', seatId: 1 }
    queueTriggeredAbilities(mauler.seats, mauler.state, [event], getBattlefieldTriggeredAbilities(mauler.seats, [event], mauler.state))
    mauler.resolve()
    // You keep Bellowing Mauler (a nontoken creature) and lose 4; the opponent sacrifices the Bears.
    mauler.answer(1, 'chooseObjects', { cardIds: [] })
    mauler.answer(2, 'chooseObjects', { cardIds: ['bears'] })
    expect(mauler.seats.map((seat) => seat.lifeTotal)).toEqual([16, 20])
    expect(mauler.ids(2)).toEqual([])
  })

  it('puts Argothian Wurm on top of its library when a player sacrifices a land', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Forest', 'forest', 2))
    game.enter('Argothian Wurm', 'wurm')
    // You control no land: only the opponent is asked.
    game.answer(2, 'chooseObjects', { cardIds: ['forest'] })
    expect(game.ids(2)).toEqual([])
    expect(game.ids(1)).toEqual([])
    expect(game.seats[0].mainDeck.at(-1).id).toBe('wurm')
  })
})
