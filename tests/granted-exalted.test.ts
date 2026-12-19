import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState, deriveCardCharacteristics } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KC6: statics that grant exalted ("Other creatures you control have
// exalted"): each instance among permanents you control triggers on its own
// when a creature you control attacks alone (702.83a-b).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Sublime Archangel', 'Merchant of Truth', 'Grizzly Bears'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatIndex: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatIndex + 1, rotation: 0, damageMarked: 0,
      x: 0, y: 0, enteredTurnNumber: 0, ...extra }
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const attackAlone = (cardId: string, seatId = 1) => {
    refreshBattlefieldRuleEffects(seats, state)
    const events = [{ type: 'creature-attacks-alone', cardId, seatId }]
    const queued = queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) {
      const resolved = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return queued
  }
  const power = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state).power
  return { seats, state, put, attackAlone, power }
}

describe('granted exalted', () => {
  it('counts the printed exalted and each creature the Archangel grants it to (Sublime Archangel)', () => {
    const game = table()
    game.put(0, 'Sublime Archangel', 'archangel')
    const bear = game.put(0, 'Grizzly Bears', 'bear')
    game.put(0, 'Grizzly Bears', 'other-bear')
    // An opponent's creature doesn't get exalted from it.
    game.put(1, 'Grizzly Bears', 'their-bear')
    // Archangel's own exalted, and the two Bears'.
    expect(game.attackAlone('bear')).toBe(3)
    expect(game.power(bear)).toBe(5)
  })

  it('gives your Clues exalted (Merchant of Truth)', () => {
    const game = table()
    game.put(0, 'Merchant of Truth', 'merchant')
    const bear = game.put(0, 'Grizzly Bears', 'bear')
    game.put(0, 'Grizzly Bears', 'clue', { name: 'Clue', type_line: 'Token Artifact — Clue', power: undefined,
      toughness: undefined, isToken: true, keywords: [], oracle_text: '{2}, Sacrifice this token: Draw a card.', card_faces: [] })
    expect(game.attackAlone('bear')).toBe(1)
    expect(game.power(bear)).toBe(3)
    // An opponent attacking alone doesn't trigger it.
    game.put(1, 'Grizzly Bears', 'their-bear')
    expect(game.attackAlone('their-bear', 2)).toBe(0)
  })
})
