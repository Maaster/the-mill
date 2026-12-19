import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SN7: triggered mana abilities (605.1b) adding one fixed color as a
// permanent is tapped for mana: Wild Growth (enchanted land), Crypt Ghast
// (a Swamp you tap), Badgermole Cub (a creature you tap).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Wild Growth', 'Overgrowth', 'Crypt Ghast', 'Badgermole Cub', 'Forest', 'Swamp',
    'Llanowar Elves'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain', activeSeatId: 1,
    prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1, extra: any = {}) => {
    const card = structuredClone(cards.get(name))
    const permanent = { ...card, id, ownerSeatId: seatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0,
      ...(/\bLand\b/.test(card.type_line) ? { landRulesDefinition: getCardLandRulesDefinition(card) } : {}), ...extra }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const tapLand = (seatId: number, cardId: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    state.prioritySeatId = seatId
    const result: any = tapBasicLandForMana(seats, state, seatId, cardId)
    expect(result.ok, result.error).toBe(true)
  }
  return { seats, state, put, tapLand }
}

describe('triggered mana abilities', () => {
  it('adds an additional {G} when the enchanted land is tapped for mana (Wild Growth)', () => {
    const game = table()
    game.put('Forest', 'forest')
    game.put('Forest', 'other-forest')
    game.put('Wild Growth', 'growth', 1, { attachedToCardId: 'forest' })
    game.tapLand(1, 'forest')
    expect(game.seats[0].manaCounters.green).toBe(2)
    game.tapLand(1, 'other-forest')
    expect(game.seats[0].manaCounters.green).toBe(3)
  })

  it("gives the enchanted land's controller {G}{G} (Overgrowth on an opponent's land)", () => {
    const game = table()
    game.put('Forest', 'forest', 2)
    game.put('Overgrowth', 'overgrowth', 1, { attachedToCardId: 'forest' })
    game.tapLand(2, 'forest')
    expect(game.seats[1].manaCounters.green).toBe(3)
    expect(game.seats[0].manaCounters.green).toBe(0)
  })

  it('adds {B} for a Swamp you tap, not an opponent\'s (Crypt Ghast)', () => {
    const game = table()
    game.put('Crypt Ghast', 'ghast')
    game.put('Swamp', 'swamp')
    game.put('Swamp', 'their-swamp', 2)
    game.tapLand(1, 'swamp')
    expect(game.seats[0].manaCounters.black).toBe(2)
    game.tapLand(2, 'their-swamp')
    expect(game.seats[1].manaCounters.black).toBe(1)
  })

  it('adds {G} when you tap a creature for mana (Badgermole Cub with Llanowar Elves)', () => {
    const game = table()
    game.put('Badgermole Cub', 'cub')
    game.put('Llanowar Elves', 'elves')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const result: any = activateLandAbility(game.seats, game.state, 1, 'elves', 0)
    expect(result.ok, result.error).toBe(true)
    while (game.state.stack.length) expect((resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(2)
  })
})
