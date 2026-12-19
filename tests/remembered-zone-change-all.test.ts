import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RC3: "shuffle the cards from your hand into your library, then draw that
// many cards" (Whirlpool Rider) and "shuffle all cards from your graveyard
// into your library. Target player mills that many cards" (Psychic Spiral).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Whirlpool Rider', 'Psychic Spiral', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    expect(state.pendingKeywordChoice).toBeFalsy()
  }
  return { seats, state, copy, resolveAll }
}

describe('the cards a ChangeZoneAll moved, counted by a later step (RC3)', () => {
  it('shuffles your hand into your library and draws that many cards (Whirlpool Rider)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Whirlpool Rider', 'rider'))
    game.seats[0].handCards.push(...['a', 'b', 'c'].map((id) => game.copy('Grizzly Bears', id)))
    const events = [{ type: 'permanent-entered', cardId: 'rider', seatId: 1, ownerSeatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(game.seats[0].mainDeck).toHaveLength(10)
    // With an empty hand, nothing is drawn.
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.seats[0].mainDeck.push(...game.seats[0].handCards.splice(0))
    game.resolveAll()
    expect(game.seats[0].handCards).toHaveLength(0)
    expect(game.seats[0].mainDeck).toHaveLength(13)
  })

  it('shuffles your graveyard into your library; the target player mills that many (Psychic Spiral)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(...['a', 'b', 'c', 'd'].map((id) => game.copy('Grizzly Bears', id)))
    const spell = game.copy('Psychic Spiral', 'spiral')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].mainDeck).toHaveLength(14)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['spiral'])
    expect(game.seats[1].graveyardCards).toHaveLength(4)
    expect(game.seats[1].mainDeck).toHaveLength(6)
  })
})
