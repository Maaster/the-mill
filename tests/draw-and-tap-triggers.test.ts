import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TF4: "Whenever you draw a card" (Drawn Card.YouOwn) and "whenever a creature
// an opponent controls becomes tapped" (opponentCreatureBecomesTapped).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Horizon Chimera', "Gideon's Avenger", 'Niv-Mizzet, Parun', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const fire = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, fire }
}

describe('draw and tap triggers', () => {
  it('gains 1 life for each card you draw, not an opponent (Horizon Chimera)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Horizon Chimera', 'chimera', 1))
    game.fire([{ type: 'card-drawn', seatId: 1, cardId: 'd1', cardName: 'Forest' }, { type: 'card-drawn', seatId: 1, cardId: 'd2', cardName: 'Forest' }])
    expect(game.seats[0].lifeTotal).toBe(22)
    game.fire([{ type: 'card-drawn', seatId: 2, cardId: 'd3', cardName: 'Forest' }])
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it("puts a counter on Gideon's Avenger when an opponent's creature becomes tapped, not yours or a land", () => {
    const game = table()
    const avenger = game.copy("Gideon's Avenger", 'avenger', 1)
    game.seats[0].battlefieldCards.push(avenger, game.copy('Grizzly Bears', 'mine', 1))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'theirs', 2), game.copy('Forest', 'their-land', 2))
    game.fire([{ type: 'permanent-became-tapped', cardId: 'mine', seatId: 1 }])
    game.fire([{ type: 'permanent-became-tapped', cardId: 'their-land', seatId: 2 }])
    expect(avenger.plusOneCounters ?? 0).toBe(0)
    game.fire([{ type: 'permanent-became-tapped', cardId: 'theirs', seatId: 2 }])
    expect(avenger.plusOneCounters).toBe(1)
  })

  it('draws when any player casts an instant or sorcery spell, not a creature spell (Niv-Mizzet, Parun)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Niv-Mizzet, Parun', 'niv', 1))
    game.seats[0].mainDeck.push(game.copy('Forest', 'f1', 1), game.copy('Forest', 'f2', 1))
    const cast = (seatId: number, typeLine: string) => {
      const events = [{ type: 'spell-cast', seatId, cardId: `spell-${seatId}`, typeLine, spellType: typeLine, stackObjectId: 'none' }]
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    }
    cast(2, 'Creature — Bear')
    expect(game.state.stack).toHaveLength(0)
    cast(2, 'Instant')
    expect(game.state.stack).toHaveLength(1)
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})
