import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ST4: "<permanents> can't be the target(s) of <color> spells or abilities
// from <color> sources", "... of spells or abilities your opponents control",
// and "cards in graveyards can't be the targets of spells or abilities".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Suq'Ata Firewalker", 'Spellbane Centaur', 'Thrun, Breaker of Silence',
    "Gaea's Revenge", 'Shielding Plax', 'Ground Seal', 'Grizzly Bears', 'Shock', 'Unsummon', 'Giant Growth',
    'Rod of Ruin', 'Raise Dead'])
})

// Seat 1 targets; seat 2 controls the protected permanents.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId: number, extra = {}) => {
    const card = { ...copy(name, id, seatId), ...extra }
    seats[seatId - 1].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  // Whether `controller`'s `source` (a card in hand or a permanent) may target `cardId`.
  const legal = (cardId: string, sourceName: string, controller = 1, extra = {}) =>
    isLegalTarget(seats, state, { cardId, ...extra }, controller, copy(sourceName, `source-${controller}`, controller))
  return { seats, state, copy, put, legal }
}

describe("statics that stop targeting", () => {
  it("can't be the target of red spells or abilities from red sources, whoever controls them (Suq'Ata Firewalker)", () => {
    const game = table()
    game.put("Suq'Ata Firewalker", 'walker', 2)
    expect(game.legal('walker', 'Shock')).toBe(false)
    expect(game.legal('walker', 'Shock', 2)).toBe(false)
    expect(game.legal('walker', 'Unsummon')).toBe(true)
    // Casting Shock at it is refused.
    const shock = game.copy('Shock', 'shock', 1)
    game.seats[0].handCards.push(shock)
    expect(castSpell(game.seats, game.state, 1, shock.id, getCardSpellDefinition(shock), { targetCardId: 'walker' },
      getBattlefieldTriggeredAbilities, {}).ok).toBe(false)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['shock'])
  })

  it("protects creatures you control from blue sources, not your opponents' (Spellbane Centaur)", () => {
    const game = table()
    game.put('Spellbane Centaur', 'centaur', 2)
    game.put('Grizzly Bears', 'their-bears', 2)
    game.put('Grizzly Bears', 'my-bears', 1)
    expect(game.legal('centaur', 'Unsummon')).toBe(false)
    expect(game.legal('their-bears', 'Unsummon')).toBe(false)
    expect(game.legal('my-bears', 'Unsummon')).toBe(true)
    expect(game.legal('their-bears', 'Shock')).toBe(true)
  })

  it('stops nongreen sources your opponents control only (Thrun, Breaker of Silence)', () => {
    const game = table()
    game.put('Thrun, Breaker of Silence', 'thrun', 2)
    expect(game.legal('thrun', 'Shock')).toBe(false)
    expect(game.legal('thrun', 'Giant Growth')).toBe(true)
    // Its controller's own nongreen spell may target it.
    expect(game.legal('thrun', 'Shock', 2)).toBe(true)
  })

  it("stops a colorless permanent's ability (Gaea's Revenge)", () => {
    const game = table()
    game.put("Gaea's Revenge", 'revenge', 2)
    const rod = game.put('Rod of Ruin', 'rod', 1)
    expect(isLegalTarget(game.seats, game.state, { cardId: 'revenge' }, 1, rod)).toBe(false)
    expect(game.legal('revenge', 'Giant Growth')).toBe(true)
  })

  it("protects the enchanted creature from its controller's opponents (Shielding Plax)", () => {
    const game = table()
    game.put('Grizzly Bears', 'bears', 2)
    expect(game.legal('bears', 'Shock')).toBe(true)
    game.put('Shielding Plax', 'plax', 2, { attachedToCardId: 'bears' })
    expect(game.legal('bears', 'Shock')).toBe(false)
    expect(game.legal('bears', 'Giant Growth')).toBe(false)
    expect(game.legal('bears', 'Giant Growth', 2)).toBe(true)
  })

  it("makes cards in graveyards untargetable (Ground Seal)", () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'dead-bears', 1))
    const raise = () => {
      const raiseDead = game.copy('Raise Dead', 'raise', 1)
      game.seats[0].handCards = [raiseDead]
      return castSpell(game.seats, game.state, 1, raiseDead.id, getCardSpellDefinition(raiseDead), { targetCardId: 'dead-bears' },
        getBattlefieldTriggeredAbilities, {}) as any
    }
    expect(game.legal('dead-bears', 'Raise Dead', 1, { zone: 'graveyard' })).toBe(true)
    game.put('Ground Seal', 'seal', 2)
    expect(game.legal('dead-bears', 'Raise Dead', 1, { zone: 'graveyard' })).toBe(false)
    expect(raise().ok).toBe(false)
    game.seats[1].battlefieldCards = []
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const cast = raise()
    expect(cast.ok, cast.error).toBe(true)
  })
})
