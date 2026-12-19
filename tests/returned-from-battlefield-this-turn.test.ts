import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC18: "Put onto the battlefield under your control all creature cards in all
// graveyards that were put there from the battlefield this turn" (Thrilling
// Encore): a creature that died this turn comes back under your control; a
// creature card that was already in a graveyard stays.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Thrilling Encore', 'Murder', 'Grizzly Bears', 'Hill Giant'])
})

describe('cards put into a graveyard from the battlefield this turn', () => {
  it('returns only the creature that died this turn, under your control (Thrilling Encore)', () => {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[1].battlefieldCards.push(copy('Hill Giant', 'their-giant', 2))
    seats[1].graveyardCards.push(copy('Grizzly Bears', 'old-bears', 2))
    const cast = (name: string, id: string, targets: any = {}) => {
      const spell = copy(name, id)
      seats[0].handCards.push(spell)
      const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
      expect(response.ok, response.error).toBe(true)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      // As the game does: the resolution's events are tracked (and trigger abilities).
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
    cast('Murder', 'murder', { targetCardId: 'their-giant' })
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain('their-giant')
    cast('Thrilling Encore', 'encore')
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain('their-giant')
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['old-bears'])
  })
})
