import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Devour N, Amplify N and Fabricate N read from the catalog's keyword values
// (KV1), for cards without a card-specific definition field.
let cards: Map<string, any>

// The catalog derives these from Oracle text (card-catalog extractKeywordValues);
// the test loader leaves keyword values out.
const KEYWORD_VALUES: Record<string, Record<string, number>> = {
  'Gorger Wurm': { Devour: 1 }, 'Thunder-Thrash Elder': { Devour: 3 },
  'Glowering Rogon': { Amplify: 1 }, 'Glint-Sleeve Artisan': { Fabricate: 1 },
}

beforeAll(async () => {
  cards = await loadCommanderCardMap([...Object.keys(KEYWORD_VALUES), 'Grizzly Bears', 'Craw Wurm', 'Krosan Tusker'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0,
    ...(KEYWORD_VALUES[name] ? { keywordValues: KEYWORD_VALUES[name] } : {}) })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, id, getCardSpellDefinition(spell))
    expect(response.ok, response.error).toBe(true)
    return resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
  }
  const permanent = (id: string) => seats[0].battlefieldCards.find((card: any) => card.id === id)
  return { seats, state, copy, cast, permanent }
}

describe('keyword values from the catalog', () => {
  it('devours the chosen creatures for N counters each (Gorger Wurm, Thunder-Thrash Elder)', () => {
    for (const [name, each] of [['Gorger Wurm', 1], ['Thunder-Thrash Elder', 3]] as const) {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'food-1'), game.copy('Grizzly Bears', 'food-2'))
      const window: any = game.cast(name, 'devourer')
      expect(window.turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', min: 0 })
      const resolved = resolvePendingKeywordChoice(game.seats, window.turnState, 1, { values: ['food-1', 'food-2'] })
      expect(resolved.ok, resolved.error).toBe(true)
      expect(game.permanent('devourer')?.plusOneCounters).toBe(2 * each)
      expect(game.permanent('food-1')).toBeUndefined()
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['food-1', 'food-2']))
    }
  })

  it('gets N counters for each revealed card that shares a creature type (Glowering Rogon)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Krosan Tusker', 'beast'), game.copy('Craw Wurm', 'wurm'))
    const window: any = game.cast('Glowering Rogon', 'rogon')
    expect(window.turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects' })
    const resolved = resolvePendingKeywordChoice(game.seats, window.turnState, 1, { values: ['beast'] })
    expect(resolved.ok, resolved.error).toBe(true)
    expect(game.permanent('rogon')?.plusOneCounters).toBe(1)
  })

  it('offers counters or Servos as it enters (Glint-Sleeve Artisan)', () => {
    const game = table()
    const entered: any = game.cast('Glint-Sleeve Artisan', 'artisan')
    expect(entered.ok, entered.error).toBe(true)
    // The fabricate trigger goes on the stack; resolving it asks for the choice.
    const window: any = resolveTopOfStack(game.seats, entered.turnState ?? game.state, getBattlefieldTriggeredAbilities)
    expect(window.turnState.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption' })
    const resolved = resolvePendingKeywordChoice(game.seats, window.turnState, 1, { value: 'tokens' })
    expect(resolved.ok, resolved.error).toBe(true)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Servo')).toHaveLength(1)
    expect(game.permanent('artisan')?.plusOneCounters ?? 0).toBe(0)
  })
})
