import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardKeywordAbilitySummary } from '../server/card-rules.mjs'
import { activateKeywordAbility, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PN3: imported Power-up abilities run as the engine's Power-up keyword
// ability: once per object, the cost reduced by the permanent's mana cost if
// it entered this turn.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Brave Brawler', 'Bold Biochemist', 'Ninja of the Hand', 'Island'])
})

function table(name: string, enteredTurnNumber: number, mana: Record<string, number>) {
  const copy = (cardName: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [copy('Island', `hand-${id}`, id)], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `library-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...mana }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const source = { ...copy(name, 'source'), enteredTurnNumber }
  seats[0].battlefieldCards.push(source)
  const activate = () => activateKeywordAbility(seats, state, 1, 'source', 'powerUp')
  const resolve = () => {
    while (state.stack.length) {
      let result: any = resolveTopOfStack(seats, state)
      // A discard asks the discarding player for one card at a time.
      while (state.pendingKeywordChoice) {
        const choice = state.pendingKeywordChoice
        result = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, { value: choice.decision.options[0].value })
      }
      expect(result.ok, result.error).toBe(true)
    }
    state.prioritySeatId = 1
  }
  return { seats, state, source, activate, resolve }
}

describe('Power-up abilities from the import', () => {
  it('costs {3} the turn Brave Brawler ({1}{W}) entered, puts two counters, and works only once', () => {
    const game = table('Brave Brawler', 3, { colorless: 3 })
    expect(getCardKeywordAbilitySummary(game.source)?.powerUp).toMatchObject({ manaCost: { generic: 4, white: 1 }, used: false })
    const activation: any = game.activate()
    expect(activation.ok, activation.error).toBe(true)
    expect(game.seats[0].manaCounters.colorless).toBe(0)
    game.resolve()
    expect(game.source.plusOneCounters).toBe(2)
    game.seats[0].manaCounters = { ...game.seats[0].manaCounters, white: 5, colorless: 5 }
    expect(game.activate()).toMatchObject({ ok: false, error: 'This permanent has already activated Power-up.' })
  })

  it('costs the full {4}{W} when it entered on an earlier turn', () => {
    expect(table('Brave Brawler', 1, { colorless: 3 }).activate()).toMatchObject({ ok: false })
    const game = table('Brave Brawler', 1, { white: 1, colorless: 4 })
    expect((game.activate() as any).ok).toBe(true)
    game.resolve()
    expect(game.source.plusOneCounters).toBe(2)
  })

  it('puts a counter and draws two cards (Bold Biochemist)', () => {
    const game = table('Bold Biochemist', 1, { blue: 1, colorless: 5 })
    expect((game.activate() as any).ok).toBe(true)
    game.resolve()
    expect(game.source.plusOneCounters).toBe(1)
    expect(game.seats[0].handCards).toHaveLength(3)
  })

  it('makes each opponent discard a card, then puts a counter (Ninja of the Hand)', () => {
    const game = table('Ninja of the Hand', 3, { colorless: 2 })
    // {4}{B} reduced by {2}{B}: {2}.
    expect((game.activate() as any).ok).toBe(true)
    game.resolve()
    expect(game.seats[1].handCards).toHaveLength(0)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['hand-2'])
    expect(game.source.plusOneCounters).toBe(1)
  })
})
