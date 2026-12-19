import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC2: "Mill three cards. You may put a land card from among them into your
// hand. If you don't, put a +1/+1 counter on this creature."
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ainok Wayfarer', 'Midnight Tilling', 'Forest', 'Grizzly Bears', 'Lightning Bolt'])
})

function table(library: [string, string][]) {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[0].mainDeck = library.map(([name, id]) => copy(name, id))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, cast, resolve, ids }
}

const milled: [string, string][] = [['Forest', 'forest'], ['Grizzly Bears', 'bears'], ['Lightning Bolt', 'bolt']]

describe('a card from among the milled cards', () => {
  it('offers only the milled land, and puts no counter when you take it (Ainok Wayfarer)', () => {
    const game = table(milled)
    game.cast('Ainok Wayfarer', 'ainok')
    game.resolve()
    game.resolve()
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bears', 'bolt', 'forest'])
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects' })
    expect(decision.options.map((option: any) => option.id)).toEqual(['forest'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['forest'] }).ok).toBe(true)
    expect(game.ids(game.seats[0].handCards)).toEqual(['forest'])
    const ainok = game.seats[0].battlefieldCards.find((card: any) => card.id === 'ainok')
    expect(ainok.plusOneCounters ?? 0).toBe(0)
  })

  it('puts a +1/+1 counter on it when you take none (Ainok Wayfarer)', () => {
    const game = table(milled)
    game.cast('Ainok Wayfarer', 'ainok')
    game.resolve()
    game.resolve()
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: [] }).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(0)
    const ainok = game.seats[0].battlefieldCards.find((card: any) => card.id === 'ainok')
    expect(ainok.plusOneCounters).toBe(1)
  })

  it('returns a permanent card from among them (Midnight Tilling)', () => {
    const game = table([...milled, ['Forest', 'deep']])
    game.cast('Midnight Tilling', 'tilling')
    game.resolve()
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision.options.map((option: any) => option.id).sort()).toEqual(['bears', 'deep', 'forest'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['bears'] }).ok).toBe(true)
    expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
  })
})
