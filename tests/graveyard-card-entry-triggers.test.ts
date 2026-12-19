import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TV4: "whenever a(n) <kind> card is put into your (an opponent's) graveyard
// from anywhere (from your library)": once for each card (Vulturous Zombie,
// Skola Grovedancer, Energy Field, Pedantic Learning), with mills by an effect
// (Skola Grovedancer's own ability) and discards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Vulturous Zombie', 'Skola Grovedancer', 'Energy Field', 'Pedantic Learning',
    'Grizzly Bears', 'Forest', 'Lightning Bolt'])
})

function table(library: string[] = []) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [...Array.from({ length: 4 }, (_, card) => copy('Grizzly Bears', `deep-${id}-${card}`, id)),
      ...library.map((name, index) => copy(name, `top-${id}-${index}`, id))],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'main1',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // The server passes the trigger lookup itself, so cards moved while resolving are seen too.
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const result: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities as any)
      expect(result.ok, result.error).toBe(true)
    }
  }
  let discarded = 0
  const discard = (seatId: number, name: string) => {
    const card = copy(name, `discarded-${(discarded += 1)}`, seatId)
    seats[seatId - 1].graveyardCards.push(card)
    return { type: 'card-discarded', seatId, cardId: card.id, cardName: card.name }
  }
  return { seats, state, put, trigger, resolveAll, discard }
}

describe('a card put into a graveyard from anywhere', () => {
  it("gets a counter for each card put into an opponent's graveyard, not yours (Vulturous Zombie)", () => {
    const game = table()
    game.put('Vulturous Zombie', 'zombie')
    game.trigger([game.discard(1, 'Forest')])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.discard(2, 'Forest'), game.discard(2, 'Lightning Bolt')])
    expect(game.state.stack).toHaveLength(2)
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'zombie').plusOneCounters).toBe(2)
  })

  it('gains 1 life for each land card its own mill puts into your graveyard (Skola Grovedancer)', () => {
    const game = table(['Lightning Bolt', 'Forest'])
    const dancer = game.put('Skola Grovedancer', 'dancer')
    game.trigger([game.discard(1, 'Lightning Bolt')])
    expect(game.state.stack).toHaveLength(0)
    // {2}{G}: Mill a card, as a resolving ability: the milled Forest triggers it.
    game.state.stack.push({ id: 'mill-ability', kind: 'ability', controllerSeatId: 1, sourceCardId: dancer.id,
      cardSnapshot: structuredClone(dancer), instructions: [{ type: 'effectProgram', program: [{ op: 'mill', players: 'you', amount: 1 }] }] })
    game.resolveAll()
    expect(game.seats[0].graveyardCards.map((card: any) => card.name)).toContain('Forest')
    expect(game.seats[0].lifeTotal).toBe(21)
  })

  it('is sacrificed when a card is put into your graveyard (Energy Field)', () => {
    const game = table()
    game.put('Energy Field', 'field')
    game.trigger([game.discard(2, 'Forest')])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.discard(1, 'Lightning Bolt')])
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).not.toContain('field')
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('field')
  })

  it('offers to pay {1} to draw only for a land card from your library (Pedantic Learning)', () => {
    const game = table(['Forest'])
    game.put('Pedantic Learning', 'learning')
    game.trigger([game.discard(1, 'Forest')])
    expect(game.state.stack).toHaveLength(0)
    const forest = game.seats[0].mainDeck.pop()
    game.seats[0].graveyardCards.push(forest)
    game.trigger([{ type: 'cards-milled', seatId: 1, cardIds: [forest.id] }])
    expect(game.state.stack).toHaveLength(1)
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities as any)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'payCost', chooserSeatId: 1, mana: { generic: 1 } })
    const paid: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'pay' })
    expect(paid.ok, paid.error).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})
