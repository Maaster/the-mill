import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KE5: "Look at the top N cards of target player's (opponent's) library, then
// put them back in any order" and "That player looks at the top three cards
// of your library, then puts them back in any order", from the import.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Natural Selection', "Tahngarth's Glare", 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  // The library's top card is the last one.
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  }
  // Answers each order decision with the order given ("look at" cards needs no answer).
  const answer = (expected: { chooser: number, order: string[] }[]) => {
    for (const step of expected) {
      const decision = state.pendingKeywordChoice?.decision
      expect(decision).toMatchObject({ type: 'orderObjects', chooserSeatId: step.chooser })
      const response: any = resolvePendingKeywordChoice(seats, state, step.chooser, { values: step.order })
      expect(response.ok, response.error).toBe(true)
    }
  }
  const top = (seat: number, count: number) => seats[seat - 1].mainDeck.slice(-count).reverse().map((card: any) => card.id)
  return { seats, state, cast, answer, top }
}

describe("rearranging the top of a target player's library", () => {
  it("puts the target player's top three back in the order you choose (Natural Selection)", () => {
    const game = table()
    expect(game.top(2, 3)).toEqual(['deck-2-4', 'deck-2-3', 'deck-2-2'])
    game.cast('Natural Selection', 'selection', { targetSeatId: 2 })
    game.answer([{ chooser: 1, order: ['deck-2-2', 'deck-2-4', 'deck-2-3'] }])
    // "You may have that player shuffle": declined.
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    const declined: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'no' })
    expect(declined.ok, declined.error).toBe(true)
    expect(game.top(2, 4)).toEqual(['deck-2-2', 'deck-2-4', 'deck-2-3', 'deck-2-1'])
    expect(game.seats[0].mainDeck).toHaveLength(4)
  })

  it("lets the target opponent order your top three after you order theirs (Tahngarth's Glare)", () => {
    const game = table()
    game.cast("Tahngarth's Glare", 'glare', { targetSeatId: 2 })
    game.answer([{ chooser: 1, order: ['deck-2-3', 'deck-2-2', 'deck-2-4'] },
      { chooser: 2, order: ['deck-1-2', 'deck-1-3', 'deck-1-4'] }])
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.top(2, 3)).toEqual(['deck-2-3', 'deck-2-2', 'deck-2-4'])
    expect(game.top(1, 3)).toEqual(['deck-1-2', 'deck-1-3', 'deck-1-4'])
  })
})
