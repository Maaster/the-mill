import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TK4: "it connives" (701.50): draw a card, then discard a card; a nonland
// discard puts a +1/+1 counter on the conniving creature.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Psionic Snoop', 'Pharaoh Rama-Tut', 'Lightning Bolt', 'Forest', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Resolve everything; the discard takes the card `discard`.
  const resolveAll = (discard: string) => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision ?? state.pendingKeywordChoice
        const answer = decision.type === 'chooseOption' ? { value: discard } : { cardIds: [discard] }
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, resolveAll }
}

describe('connive', () => {
  for (const [discarded, counters] of [['Grizzly Bears', 1], ['Forest', undefined]] as const) {
    it(`draws, discards ${discarded}, and gets ${counters ?? 0} +1/+1 counters (Psionic Snoop)`, () => {
      const game = table()
      const snoop = game.copy('Psionic Snoop', 'snoop')
      game.seats[0].battlefieldCards.push(snoop)
      game.seats[0].handCards.push(game.copy('Forest', 'hand-forest'))
      game.seats[0].mainDeck = [game.copy('Grizzly Bears', 'deck-bears')]
      const events = [{ type: 'permanent-entered', cardId: 'snoop', seatId: 1, cardName: 'Psionic Snoop' }]
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
      game.resolveAll(discarded === 'Forest' ? 'hand-forest' : 'deck-bears')
      expect(game.seats[0].graveyardCards.map((card: any) => card.name)).toEqual([discarded])
      expect(game.seats[0].handCards).toHaveLength(1)
      expect(snoop.plusOneCounters).toBe(counters)
    })
  }

  it('connives whenever you cast a noncreature spell (Pharaoh Rama-Tut)', () => {
    const game = table()
    const pharaoh = game.copy('Pharaoh Rama-Tut', 'pharaoh')
    game.seats[0].battlefieldCards.push(pharaoh)
    game.seats[0].mainDeck = [game.copy('Grizzly Bears', 'deck-bears')]
    const bolt = game.copy('Lightning Bolt', 'bolt')
    game.seats[0].handCards.push(bolt)
    const response: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(bolt), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    game.resolveAll('deck-bears')
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(pharaoh.plusOneCounters).toBe(1)
  })
})
