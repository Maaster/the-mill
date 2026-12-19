import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Cards a step "remembers" for a later step (RM1): the cards discarded or
// milled this way, counted ("draw that many") or checked ("if a land card
// was discarded this way").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Forget', 'Psychic Miasma', 'Renegade Reaper', 'Fanatic of the Harrowing',
    'Colossus of the Blood Age', 'Grizzly Bears', 'Forest', 'Serra Angel',
    'Misfortune Teller', 'Carrion Imp', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (const seat of seats) {
    for (let index = 0; index < 6; index += 1) seat.mainDeck.push(copy('Forest', `deck-${seat.id}-${index}`, seat.id))
  }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const definitions = () => getBattlefieldTriggeredAbilities(seats, [], state)
  const resolve = () => {
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, definitions())
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, id: string, targets: Record<string, unknown>) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card), targets, definitions(), {})
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const answer = (seatId: number, value: string) => {
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(seatId)
    const answered = resolvePendingKeywordChoice(seats, state, seatId, { value })
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, copy, resolve, cast, answer, ids }
}

describe('remembered cards', () => {
  it('target player discards two cards, then draws as many as they discarded (Forget)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Grizzly Bears', 'bear', 2))
    game.cast('Forget', 'forget', { targetSeatId: 2 })
    game.answer(2, 'bear')
    // Only one card to discard: they draw one.
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bear'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['deck-2-5'])
  })

  it('returns to hand only if a land card was discarded this way (Psychic Miasma)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Forest', 'land', 2), game.copy('Grizzly Bears', 'bear', 2))
    game.cast('Psychic Miasma', 'miasma', { targetSeatId: 2 })
    game.answer(2, 'land')
    expect(game.ids(game.seats[0].handCards)).toEqual(['miasma'])

    const other = table()
    other.seats[1].handCards.push(other.copy('Forest', 'land', 2), other.copy('Grizzly Bears', 'bear', 2))
    other.cast('Psychic Miasma', 'miasma', { targetSeatId: 2 })
    other.answer(2, 'bear')
    expect(other.ids(other.seats[0].graveyardCards)).toEqual(['miasma'])
  })

  it('gains 4 life only if an Angel card was milled this way (Renegade Reaper)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Serra Angel', 'angel', 1))
    game.seats[0].battlefieldCards.push(game.copy('Renegade Reaper', 'reaper', 1))
    const events = [{ type: 'permanent-entered', cardId: 'reaper', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolve()
    expect(game.seats[0].graveyardCards).toHaveLength(4)
    expect(game.seats[0].lifeTotal).toBe(24)

    const other = table()
    other.seats[0].battlefieldCards.push(other.copy('Renegade Reaper', 'reaper', 1))
    queueTriggeredAbilities(other.seats, other.state, events, getBattlefieldTriggeredAbilities(other.seats, events, other.state))
    other.resolve()
    expect(other.seats[0].lifeTotal).toBe(20)
  })

  it('each player discards; you draw only if you discarded (Fanatic of the Harrowing)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Grizzly Bears', 'bear', 2))
    game.seats[0].battlefieldCards.push(game.copy('Fanatic of the Harrowing', 'fanatic', 1))
    const events = [{ type: 'permanent-entered', cardId: 'fanatic', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolve()
    if (game.state.pendingKeywordChoice) game.answer(2, 'bear')
    // You had no card to discard, so you don't draw; the opponent discarded.
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bear'])
    expect(game.seats[0].handCards).toHaveLength(0)

    const other = table()
    other.seats[0].handCards.push(other.copy('Forest', 'mine', 1))
    other.seats[0].battlefieldCards.push(other.copy('Fanatic of the Harrowing', 'fanatic', 1))
    queueTriggeredAbilities(other.seats, other.state, events, getBattlefieldTriggeredAbilities(other.seats, events, other.state))
    other.resolve()
    if (other.state.pendingKeywordChoice) other.answer(1, 'mine')
    expect(other.ids(other.seats[0].graveyardCards)).toEqual(['mine'])
    expect(other.ids(other.seats[0].handCards)).toEqual(['deck-1-5'])
  })

  it('discards any number of cards, then draws that many plus one (Colossus of the Blood Age)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Forest', 'a', 1), game.copy('Forest', 'b', 1), game.copy('Forest', 'c', 1))
    game.seats[0].graveyardCards.push(game.copy('Colossus of the Blood Age', 'colossus', 1))
    const events = [{ type: 'creature-died', cardId: 'colossus', seatId: 1, typeLine: 'Artifact Creature — Construct' }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolve()
    game.answer(1, 'a')
    game.answer(1, 'b')
    game.answer(1, 'decline')
    expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['a', 'b', 'colossus'])
    expect(game.seats[0].handCards).toHaveLength(4)
  })

  it('exiles the target graveyard card and acts on what it was (Misfortune Teller)', () => {
    const fire = (cardName: string) => {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy('Misfortune Teller', 'teller', 1))
      game.seats[1].graveyardCards.push(game.copy(cardName, 'dead', 2))
      const events = [{ type: 'permanent-entered', cardId: 'teller', seatId: 1 }]
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
      // The trigger targets the only graveyard card.
      if (game.state.pendingKeywordChoice) game.answer(1, 'dead')
      game.resolve()
      expect(game.ids(game.seats[1].exileCards)).toEqual(['dead'])
      return game
    }
    const creature = fire('Grizzly Bears')
    expect(creature.seats[0].battlefieldCards.map((card: any) => card.name).sort()).toEqual(['Misfortune Teller', 'Rogue'])
    const land = fire('Forest')
    expect(land.seats[0].battlefieldCards.map((card: any) => card.name).sort()).toEqual(['Misfortune Teller', 'Treasure'])
    const other = fire('Sol Ring')
    expect(other.seats[0].lifeTotal).toBe(23)
    expect(other.seats[0].battlefieldCards).toHaveLength(1)
  })
})
