import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TV3: the cards put into graveyards (server/graveyard-entries.mjs), from an
// effect (a mill as Sidisi, Brood Tyrant's trigger resolves) or from reported
// moves (a discard, a death): "if you descended this turn" (Child of the
// Volcano, 700.14) and "whenever one or more land (creature) cards are put into
// your graveyard from anywhere (from your library)" (The Gitrog Monster,
// Turntimber Sower, Sidisi, Brood Tyrant, Crawling Infestation).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Child of the Volcano', 'The Gitrog Monster', 'Turntimber Sower', 'Sidisi, Brood Tyrant',
    'Crawling Infestation', 'Grizzly Bears', 'Forest', 'Lightning Bolt'])
})

function table(library: string[] = []) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    // The library's top card is the array's last.
    mainDeck: [...Array.from({ length: 4 }, (_, card) => copy('Grizzly Bears', `deep-${id}-${card}`, id)),
      ...library.map((name, index) => copy(name, `top-${id}-${index}`, id))],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'main1',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const resolveAll = () => {
    while (state.stack.length > 0) {
      // The resolution's own events trigger the permanents' abilities too.
      const result: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities(seats, [], state))
      expect(result.ok, result.error).toBe(true)
    }
  }
  // A card a player discards: in that player's graveyard, with its discard event.
  let discarded = 0
  const discard = (seatId: number, name: string) => {
    const card = copy(name, `discarded-${(discarded += 1)}`, seatId)
    seats[seatId - 1].graveyardCards.push(card)
    return { type: 'card-discarded', seatId, cardId: card.id, cardName: card.name }
  }
  const endStep = (seatId: number) => ({ type: 'turn-end-step-begins', seatId })
  return { seats, state, put, trigger, resolveAll, discard, endStep }
}

describe('if you descended this turn', () => {
  it('puts a counter on it at your end step only after a permanent card went to your graveyard (Child of the Volcano)', () => {
    const game = table()
    game.put('Child of the Volcano', 'child')
    game.trigger([game.discard(1, 'Lightning Bolt'), game.discard(2, 'Forest')])
    game.trigger([game.endStep(1)])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.discard(1, 'Forest')])
    game.trigger([game.endStep(1)])
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'child').plusOneCounters).toBe(1)
    // A new turn: not descended yet.
    game.state.turnNumber = 4
    game.trigger([game.endStep(1)])
    expect(game.state.stack).toHaveLength(0)
  })

  it('counts a creature that dies as descending (Child of the Volcano)', () => {
    const game = table()
    game.put('Child of the Volcano', 'child')
    const bears = { ...structuredClone(cards.get('Grizzly Bears')), id: 'dead-bears', ownerSeatId: 1 }
    game.seats[0].graveyardCards.push(bears)
    game.trigger([{ type: 'creature-died', seatId: 1, cardId: 'dead-bears', leftBattlefield: true }])
    game.trigger([game.endStep(1)])
    expect(game.state.stack).toHaveLength(1)
  })
})

describe('one or more cards put into your graveyard', () => {
  it('draws once for land cards discarded together, not for other cards or an opponent’s (The Gitrog Monster)', () => {
    const game = table()
    game.put('The Gitrog Monster', 'gitrog')
    game.trigger([game.discard(1, 'Lightning Bolt'), game.discard(2, 'Forest')])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.discard(1, 'Forest'), game.discard(1, 'Forest')])
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('makes a Zombie when its own mill puts a creature card into your graveyard from your library (Sidisi, Brood Tyrant)', () => {
    const game = table(['Forest', 'Grizzly Bears', 'Forest'])
    game.put('Sidisi, Brood Tyrant', 'sidisi')
    game.trigger([{ type: 'permanent-entered', cardId: 'sidisi', seatId: 1, scryfallUri: 'local:sidisi' }])
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    expect(game.seats[0].graveyardCards).toHaveLength(3)
    const zombies = game.seats[0].battlefieldCards.filter((card: any) => card.isToken === true && card.name === 'Zombie')
    expect(zombies).toHaveLength(1)
    // A creature card discarded from your hand isn't from your library.
    game.trigger([game.discard(1, 'Grizzly Bears')])
    expect(game.state.stack).toHaveLength(0)
  })

  it('creates a Plant for land cards milled, once for the batch (Turntimber Sower)', () => {
    const game = table(['Forest', 'Forest', 'Forest'])
    game.put('Turntimber Sower', 'sower')
    game.put('Sidisi, Brood Tyrant', 'sidisi')
    game.trigger([{ type: 'permanent-entered', cardId: 'sidisi', seatId: 1, scryfallUri: 'local:sidisi' }])
    game.resolveAll()
    const plants = game.seats[0].battlefieldCards.filter((card: any) => card.isToken === true && card.name === 'Plant')
    expect(plants).toHaveLength(1)
  })

  it('triggers only during your turn, once each turn (Crawling Infestation)', () => {
    const game = table()
    game.put('Crawling Infestation', 'infestation')
    game.state.activeSeatId = 2
    game.trigger([game.discard(1, 'Grizzly Bears')])
    expect(game.state.stack).toHaveLength(0)
    game.state.activeSeatId = 1
    game.trigger([game.discard(1, 'Grizzly Bears')])
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    game.trigger([game.discard(1, 'Grizzly Bears')])
    expect(game.state.stack).toHaveLength(0)
  })
})
