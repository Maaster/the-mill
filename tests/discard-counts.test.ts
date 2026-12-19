import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// QB7: "target player discards a card for each Swamp you control", "X cards
// at random", "three cards instead if kicked": the count is evaluated as the
// discards begin.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Mind Sludge', 'Mind Twist', 'Hypnotic Cloud', 'Swamp', 'Forest', 'Grizzly Bears'])
})

function table(handSize = 5) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[1].handCards = Array.from({ length: handSize }, (_, index) => copy('Grizzly Bears', `hand-${index}`, 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, choices: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    // The discarding player picks their cards, one by one.
    for (let guard = 0; state.pendingKeywordChoice && guard < 10; guard += 1) {
      const decision = state.pendingKeywordChoice.decision
      const option = decision.options?.[0]
      const answered: any = resolvePendingKeywordChoice(seats, state, state.pendingKeywordChoice.chooserSeatId ?? 2,
        decision.type === 'chooseObjects' ? { cardIds: decision.options.slice(0, decision.min ?? 1).map((entry: any) => entry.id) }
          : { value: option?.value })
      expect(answered.ok, answered.error).toBe(true)
    }
  }
  return { seats, state, copy, cast }
}

describe('discard counts', () => {
  it('discards a card for each Swamp you control (Mind Sludge)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Swamp', 'swamp-1'), game.copy('Swamp', 'swamp-2'), game.copy('Forest', 'forest'))
    game.cast('Mind Sludge', 'sludge')
    expect(game.seats[1].handCards).toHaveLength(3)
    expect(game.seats[1].graveyardCards).toHaveLength(2)
  })

  it('discards X cards at random (Mind Twist)', () => {
    const game = table()
    game.cast('Mind Twist', 'twist', { xValue: 3 })
    expect(game.seats[1].handCards).toHaveLength(2)
    expect(game.seats[1].graveyardCards).toHaveLength(3)
  })

  it('discards one, or three if kicked (Hypnotic Cloud)', () => {
    const unkicked = table()
    unkicked.cast('Hypnotic Cloud', 'cloud')
    expect(unkicked.seats[1].handCards).toHaveLength(4)
    const kicked = table()
    kicked.cast('Hypnotic Cloud', 'cloud', { costs: { optional: ['kicker'] } })
    expect(kicked.seats[1].handCards).toHaveLength(2)
  })
})
