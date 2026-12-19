import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Imported typecycling (TC1): "Islandcycling {2}, swampcycling {2}" searches
// for the named land type.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Jhessian Zombies'])
})

describe('typecycling', () => {
  for (const [ability, landType] of [['islandcycling', 'Island'], ['swampcycling', 'Swamp']] as const) {
    it(`${ability} finds a ${landType} (Jhessian Zombies)`, () => {
      // The game's catalog reads these costs from the Oracle text
      // (card-catalog.mjs extractKeywordCosts); this loader doesn't.
      const zombies = { ...structuredClone(cards.get('Jhessian Zombies')), id: 'zombies', ownerSeatId: 1,
        keywordCosts: { Islandcycling: { generic: 2 }, Swampcycling: { generic: 2 } } }
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }))
      const decoy = { id: 'forest', name: 'Forest', type_line: 'Basic Land — Forest' }
      const land = { id: 'land', name: landType, type_line: `Basic Land — ${landType}` }
      seats[0].handCards.push(zombies)
      seats[0].mainDeck = [decoy, land]
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      const cycled: any = cycleCard(seats, state, 1, 'zombies', getBattlefieldTriggeredAbilities, ability)
      expect(cycled.ok, cycled.error).toBe(true)
      expect(seats[0].manaCounters.colorless).toBe(0)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].pendingLandcycling?.candidateCardIds).toEqual(['land'])
      expect(resolveLandcycling(seats[0], 'land')).toMatchObject({ ok: true, found: true })
      expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['land'])
    })
  }
})
