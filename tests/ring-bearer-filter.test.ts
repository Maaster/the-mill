import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RG3: "Ring-bearer" in an object filter: a permanent that is its
// controller's Ring-bearer (701.54a).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dúnedain Rangers', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const settle = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) {
      const result: any = resolveTopOfStack(seats, state)
      expect(result.ok, result.error).toBe(true)
      const next = result.events ?? []
      queueTriggeredAbilities(seats, state, next, getBattlefieldTriggeredAbilities(seats, next, state))
    }
  }
  // Play a Forest (a new land play each time) and resolve what it triggers.
  const playForest = (id: string) => {
    seats[0].handCards.push(copy('Forest', id))
    Object.assign(state, { landPlaysThisTurn: 0, landPlayUsedThisTurn: false, landPlayedSeatIdsThisTurn: [] })
    const played: any = playBasicLand(seats, state, 1, id)
    expect(played.ok, played.error).toBe(true)
    // The entry events the server reports for a land play (server.mjs, queueLandEntryTriggers).
    const land = seats[0].battlefieldCards.find((card: any) => card.id === id)
    settle([{ type: 'permanent-entered', cardId: id, seatId: 1, ownerSeatId: 1, name: land.name,
      scryfallUri: land.scryfall_uri, typeLine: land.type_line, keywords: land.keywords ?? [], tokens: [], sourceZone: 'hand' },
    { type: 'land-played', cardId: id, seatId: 1, ownerSeatId: 1, name: land.name, typeLine: land.type_line }])
  }
  return { seats, state, copy, playForest }
}

describe('Ring-bearer filters', () => {
  it("tempts you on landfall only while you don't control a Ring-bearer (Dúnedain Rangers)", () => {
    const game = table()
    const rangers = game.copy('Dúnedain Rangers', 'rangers')
    game.seats[0].battlefieldCards.push(rangers)
    game.playForest('forest-1')
    expect(game.state.ringLevelsBySeatId[1]).toBe(1)
    expect(game.state.ringBearerCardIdsBySeatId[1]).toBe('rangers')
    // You control a Ring-bearer: no trigger.
    game.playForest('forest-2')
    expect(game.state.ringLevelsBySeatId[1]).toBe(1)
    // Another player controls it now: it is no longer your Ring-bearer, so the Ring tempts you again.
    game.seats[0].battlefieldCards.splice(game.seats[0].battlefieldCards.indexOf(rangers), 1)
    game.seats[1].battlefieldCards.push(rangers)
    game.seats[0].battlefieldCards.push(game.copy('Dúnedain Rangers', 'rangers-2'))
    game.playForest('forest-3')
    expect(game.state.ringLevelsBySeatId[1]).toBe(2)
    expect(game.state.ringBearerCardIdsBySeatId[1]).toBe('rangers-2')
  })
})
