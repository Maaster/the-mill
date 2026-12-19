import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC23: "hexproof from <color>" and "hexproof from monocolored" (702.11d)
// from the import, and the damage triplers promoted with the catalog keyword
// Triple ("it deals triple that damage instead").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Knight of Grace', 'General Ferrous Rokiric', 'Sporeweb Weaver', 'City on Fire',
    'Fiery Emancipation', 'Murder', 'Lightning Bolt', 'Terminate', 'Unsummon'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (seatId: number, name: string, id: string, targets: any) => {
    const spell = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    refreshBattlefieldRuleEffects(seats, state)
    const response: any = castSpell(seats, state, seatId, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    if (!response.ok) {
      seats[seatId - 1].handCards = seats[seatId - 1].handCards.filter((card: any) => card.id !== id)
      return false
    }
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return true
  }
  return { seats, state, copy, cast }
}

describe('hexproof from a quality', () => {
  it("can't be targeted by an opponent's black spell, but by other colors and its controller's (Knight of Grace)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Knight of Grace', 'knight'))
    expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'knight' })).toBe(false)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['knight'])
    expect(game.cast(1, 'Murder', 'own-murder', { targetCardId: 'knight' })).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('knight')
    game.seats[0].battlefieldCards.push(game.copy('Knight of Grace', 'knight-2'))
    expect(game.cast(2, 'Unsummon', 'unsummon', { targetCardId: 'knight-2' })).toBe(true)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['knight-2'])
  })

  it("can't be targeted by an opponent's monocolored spell, but by a multicolored one (General Ferrous Rokiric)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('General Ferrous Rokiric', 'rokiric'))
    expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'rokiric' })).toBe(false)
    expect(game.cast(2, 'Terminate', 'terminate', { targetCardId: 'rokiric' })).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['rokiric'])
  })

  it("can't be targeted by an opponent's blue spell (Sporeweb Weaver)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sporeweb Weaver', 'weaver'))
    expect(game.cast(2, 'Unsummon', 'unsummon', { targetCardId: 'weaver' })).toBe(false)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['weaver'])
  })
})

describe('damage triplers', () => {
  for (const name of ['City on Fire', 'Fiery Emancipation']) {
    it(`triples damage from sources you control only (${name})`, () => {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy(name, 'tripler'))
      expect(game.cast(1, 'Lightning Bolt', 'bolt-1', { targetSeatId: 2 })).toBe(true)
      expect(game.cast(2, 'Lightning Bolt', 'bolt-2', { targetSeatId: 1 })).toBe(true)
      expect(game.seats[1].lifeTotal).toBe(11)
      expect(game.seats[0].lifeTotal).toBe(17)
    })
  }
})
