import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TV1: discard triggers (the cardDiscarded family): by who discards and the
// kind of card discarded (Waste Not, Mary Read and Anne Bonny), cycling as a
// discard (Curator of Mysteries), and "one or more cards" once per player
// (Tinybones, Pocket Nuisance), once for everyone and once each turn (Hostile
// Investigator, Urza, Powerstone Prodigy).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Waste Not', 'Mary Read and Anne Bonny', 'Curator of Mysteries',
    'Tinybones, Pocket Nuisance', 'Hostile Investigator', 'Urza, Powerstone Prodigy', 'Grizzly Bears', 'Island', 'Forest',
    'Ornithopter', 'Lightning Bolt', 'Fathom Fleet Captain'])
})

function table(seatCount = 2) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = Array.from({ length: seatCount }, (_, index) => index + 1).map((id) => ({ id, resumeToken: `seat-${id}`,
    lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, card) => copy('Grizzly Bears', `library-${id}-${card}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'main1',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const result: any = resolveTopOfStack(seats, state)
      expect(result.ok, result.error).toBe(true)
    }
  }
  // A card discarded by a player: in that player's graveyard, with its discard event.
  let discarded = 0
  const discard = (seatId: number, name: string, extra: Record<string, unknown> = {}) => {
    const card = copy(name, `discarded-${(discarded += 1)}`, seatId)
    seats[seatId - 1].graveyardCards.push(card)
    return { type: 'card-discarded', seatId, cardId: card.id, cardName: card.name, ...extra }
  }
  const tokens = (seatId: number, name: string) => seats[seatId - 1].battlefieldCards
    .filter((card: any) => card.isToken === true && card.name === name)
  return { seats, state, copy, trigger, resolveAll, discard, tokens }
}

describe('discard triggers', () => {
  it("reads the kind of card an opponent discards, not yours (Waste Not)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Waste Not', 'waste-not', 1))
    game.trigger([game.discard(1, 'Grizzly Bears')])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.discard(2, 'Grizzly Bears')])
    game.resolveAll()
    expect(game.tokens(1, 'Zombie')).toHaveLength(1)
    game.trigger([game.discard(2, 'Forest')])
    game.resolveAll()
    expect(game.seats[0].manaCounters.black).toBe(2)
    const handBefore = game.seats[0].handCards.length
    game.trigger([game.discard(2, 'Lightning Bolt')])
    game.resolveAll()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    expect(game.tokens(1, 'Zombie')).toHaveLength(1)
  })

  it('creates a Treasure for an Island or a Pirate card, not a Forest (Mary Read and Anne Bonny)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Mary Read and Anne Bonny', 'mary', 1))
    game.trigger([game.discard(1, 'Forest')])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.discard(1, 'Island'), game.discard(1, 'Fathom Fleet Captain')])
    expect(game.state.stack).toHaveLength(2)
    game.resolveAll()
    const treasures = game.tokens(1, 'Treasure')
    expect(treasures).toHaveLength(2)
    expect(treasures.every((token: any) => token.rotation === 90)).toBe(true)
  })

  it('counts cycling as a discard, once (Curator of Mysteries)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Curator of Mysteries', 'curator', 1))
    game.trigger([game.discard(2, 'Grizzly Bears')])
    expect(game.state.stack).toHaveLength(0)
    const cycled = game.discard(1, 'Grizzly Bears', { cycled: true })
    game.trigger([cycled, { type: 'card-cycled', seatId: 1, cardId: cycled.cardId }])
    expect(game.state.stack).toHaveLength(1)
  })

  it('triggers once for each player who discards one or more cards (Tinybones, Pocket Nuisance)', () => {
    const game = table(3)
    game.seats[0].battlefieldCards.push(game.copy('Tinybones, Pocket Nuisance', 'tinybones', 1))
    game.trigger([game.discard(2, 'Forest'), game.discard(2, 'Island'), game.discard(3, 'Forest')])
    expect(game.state.stack).toHaveLength(2)
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 18, 18])
  })

  it('triggers once for all players together and once each turn (Hostile Investigator)', () => {
    const game = table(3)
    game.seats[0].battlefieldCards.push(game.copy('Hostile Investigator', 'investigator', 1))
    game.trigger([game.discard(2, 'Forest'), game.discard(3, 'Forest')])
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    game.trigger([game.discard(2, 'Island')])
    expect(game.state.stack).toHaveLength(0)
    expect(game.tokens(1, 'Clue')).toHaveLength(1)
  })

  it('creates one tapped Powerstone for artifact cards only, once each turn (Urza, Powerstone Prodigy)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Urza, Powerstone Prodigy', 'urza', 1))
    game.trigger([game.discard(1, 'Grizzly Bears')])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.discard(1, 'Ornithopter'), game.discard(1, 'Ornithopter')])
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    game.trigger([game.discard(1, 'Ornithopter')])
    expect(game.state.stack).toHaveLength(0)
    const powerstones = game.tokens(1, 'Powerstone')
    expect(powerstones).toHaveLength(1)
    expect(powerstones[0].rotation).toBe(90)
  })
})
