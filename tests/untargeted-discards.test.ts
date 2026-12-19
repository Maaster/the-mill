import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DS1: discards without a target as a spell's effect: "discard your hand",
// "each opponent (each player) discards N cards".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['One with Nothing', 'Dangerous Wager', 'Unnerve', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const hand = (seat: number, count: number) => {
    for (let index = 0; index < count; index += 1) seats[seat - 1].handCards.push(copy('Forest', `hand-${seat}-${index}`, seat))
  }
  // Cast from seat 1's hand and resolve; discard choices take the first cards offered.
  const cast = (name: string) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    let result: any = resolveTopOfStack(seats, state)
    while (state.pendingKeywordChoice) {
      const choice = state.pendingKeywordChoice
      const decision = choice.decision ?? choice
      const options = decision.options ?? decision.candidates ?? []
      const count = decision.count ?? decision.min ?? 1
      // A discard asks one card at a time (chooseOption with the card's id as its value).
      const answer = decision.type === 'chooseOption' ? { value: options[0].value }
        : { cardIds: options.slice(0, count).map((option: any) => option.cardId ?? option.id ?? option.value) }
      result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId, answer)
      expect(result.ok, result.error).toBe(true)
    }
    expect(result.ok, result.error).toBe(true)
  }
  return { seats, state, hand, cast }
}

describe('discards without a target', () => {
  it('discards your whole hand (One with Nothing)', () => {
    const game = table()
    game.hand(1, 3)
    game.cast('One with Nothing')
    expect(game.seats[0].handCards).toEqual([])
    expect(game.seats[0].graveyardCards.map((card: any) => card.id).sort())
      .toEqual(['hand-1-0', 'hand-1-1', 'hand-1-2', 'spell-One with Nothing'])
  })

  it('discards your hand, then draws two (Dangerous Wager)', () => {
    const game = table()
    game.hand(1, 2)
    game.cast('Dangerous Wager')
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[0].handCards.every((card: any) => card.id.startsWith('library-1-'))).toBe(true)
  })

  it('makes each opponent discard two cards, not you (Unnerve)', () => {
    const game = table()
    game.hand(1, 2)
    game.hand(2, 3)
    game.cast('Unnerve')
    expect(game.seats[1].handCards).toHaveLength(1)
    expect(game.seats[1].graveyardCards).toHaveLength(2)
    expect(game.seats[0].handCards).toHaveLength(2)
  })
})
