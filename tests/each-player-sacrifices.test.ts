import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DP4: "each player sacrifices a creature of their choice" (Fleshbag Marauder, Demon's Disciple) and "each opponent
// sacrifices a creature / a permanent of their choice" (Dictate of Erebos, Silverclad Ferocidons) as a triggered step.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fleshbag Marauder', "Demon's Disciple", 'Dictate of Erebos',
    'Silverclad Ferocidons', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Mountain'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const fire = (events: Record<string, unknown>[]) =>
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)
  const entered = (permanent: any, seatId = 1) => fire([{ type: 'permanent-entered', cardId: permanent.id, seatId,
    typeLine: permanent.type_line }])
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  // The pending sacrifice choice: its chooser and options, answered with `cardId`.
  const choose = (seatId: number, cardId: string) => {
    const decision = state.pendingKeywordChoice?.decision
    expect(decision?.type).toBe('chooseObjects')
    expect(decision.chooserSeatId).toBe(seatId)
    const offered = decision.options.map((option: any) => option.id ?? option.cardId).sort()
    const answered = resolvePendingKeywordChoice(seats, state, seatId, { cardIds: [cardId] }, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    return offered
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, put, fire, entered, resolve, choose, ids }
}

describe('each player or each opponent sacrifices', () => {
  it('makes each player sacrifice a creature of their choice (Fleshbag Marauder)', () => {
    const game = table()
    const marauder = game.put(1, 'Fleshbag Marauder', 'marauder')
    game.put(1, 'Grizzly Bears', 'my-bears')
    game.put(2, 'Grizzly Bears', 'their-bears')
    game.put(2, 'Hill Giant', 'their-giant')
    game.put(2, 'Forest', 'their-forest')
    expect(game.entered(marauder)).toBe(1)
    game.resolve()
    // You may sacrifice the Marauder itself; each player chooses only among their own creatures.
    expect(game.choose(1, 'marauder')).toEqual(['marauder', 'my-bears'])
    expect(game.choose(2, 'their-giant')).toEqual(['their-bears', 'their-giant'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['marauder'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-giant'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['their-bears', 'their-forest'])
  })

  it('offers a creature or planeswalker, and a player with one choice sacrifices it (Demon\'s Disciple)', () => {
    const game = table()
    const disciple = game.put(1, "Demon's Disciple", 'disciple')
    game.put(2, 'Grizzly Bears', 'their-bears')
    game.put(2, 'Forest', 'their-forest')
    expect(game.entered(disciple)).toBe(1)
    game.resolve()
    expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['disciple'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-bears'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['their-forest'])
  })

  it('makes only each opponent sacrifice when a creature you control dies (Dictate of Erebos)', () => {
    const game = table()
    game.put(1, 'Dictate of Erebos', 'dictate')
    game.put(1, 'Hill Giant', 'my-giant')
    game.put(2, 'Grizzly Bears', 'their-bears')
    game.put(2, 'Hill Giant', 'their-giant')
    const died = { ...structuredClone(cards.get('Grizzly Bears')), id: 'my-bears', ownerSeatId: 1 }
    game.seats[0].graveyardCards.push(died)
    expect(game.fire([{ type: 'creature-died', cardId: 'my-bears', seatId: 1, cardSnapshot: died }])).toBe(1)
    game.resolve()
    expect(game.choose(2, 'their-bears')).toEqual(['their-bears', 'their-giant'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['dictate', 'my-giant'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['their-giant'])
  })

  it('makes each opponent sacrifice a permanent of their choice (Silverclad Ferocidons)', () => {
    const game = table()
    game.put(1, 'Silverclad Ferocidons', 'ferocidons')
    game.put(2, 'Grizzly Bears', 'their-bears')
    game.put(2, 'Mountain', 'their-mountain')
    expect(game.fire([{ type: 'damage-dealt', targetCardId: 'ferocidons', amount: 2, sourceCardId: 'their-bears',
      seatId: 2 }])).toBe(1)
    game.resolve()
    expect(game.choose(2, 'their-mountain')).toEqual(['their-bears', 'their-mountain'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-mountain'])
  })
})
