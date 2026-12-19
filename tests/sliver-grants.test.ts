import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B1A: Sliver grants (613.1f). "All Slivers have ..." reaches every Sliver,
// an opponent's included; "Sliver creatures you control have ..." only yours.
// The Sliver that has the ability is "this permanent": it is the one
// sacrificed, and its controller activates the ability and gets its triggers.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Acidic Sliver', 'Manaweft Sliver', 'Plague Sliver', 'Dormant Sliver', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  }
  const put = (seatId: number, name: string, id: string) => {
    const card: any = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  return { seats, state, copy, put, resolve, trigger }
}

const sacrificeIndex = (card: any, seats: any[]) =>
  getCardActivatedAbilities(card, seats).findIndex((ability: any) => ability.cost?.sacrificeSource)

describe('Sliver grants (B1A)', () => {
  it("Acidic Sliver: every Sliver has the ability, an opponent's too; the activating Sliver is sacrificed", () => {
    const game = table()
    const acidic = game.put(1, 'Acidic Sliver', 'acidic')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const theirs = game.put(2, 'Manaweft Sliver', 'their-sliver')
    expect(getCardActivatedAbilities(bears, game.seats)).toHaveLength(0)
    expect(sacrificeIndex(acidic, game.seats)).toBeGreaterThanOrEqual(0)
    const index = sacrificeIndex(theirs, game.seats)
    expect(index).toBeGreaterThanOrEqual(0)
    // Seat 1 can't activate the opponent's Sliver's ability.
    game.seats[0].manaCounters.colorless = 2
    expect((activateLandAbility(game.seats, game.state, 1, 'their-sliver', index, undefined, undefined, 2) as any).ok).toBe(false)
    game.seats[1].manaCounters.colorless = 2
    game.state.prioritySeatId = 2
    const activated: any = activateLandAbility(game.seats, game.state, 2, 'their-sliver', index, undefined, undefined, 1)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).not.toContain('their-sliver')
    expect(game.seats[1].graveyardCards.map((card: any) => card.name)).toContain('Manaweft Sliver')
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('acidic')
  })

  it("Manaweft Sliver: your Slivers tap for mana of any color; an opponent's Sliver and your non-Sliver don't", () => {
    const game = table()
    game.put(1, 'Manaweft Sliver', 'manaweft')
    const plague = game.put(1, 'Plague Sliver', 'plague')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const theirs = game.put(2, 'Plague Sliver', 'their-plague')
    expect(getCardActivatedAbilities(plague, game.seats)).toHaveLength(1)
    expect(getCardActivatedAbilities(bears, game.seats)).toHaveLength(0)
    expect(getCardActivatedAbilities(theirs, game.seats)).toHaveLength(0)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'plague', 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'blue')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(plague.rotation).toBe(90)
    expect(game.seats[0].manaCounters.blue).toBe(1)
  })

  it("Plague Sliver: an opponent's Sliver deals 1 damage to its controller at their upkeep; a non-Sliver doesn't", () => {
    const game = table()
    game.put(1, 'Plague Sliver', 'plague')
    game.put(2, 'Acidic Sliver', 'their-sliver')
    game.put(2, 'Grizzly Bears', 'their-bears')
    game.state.activeSeatId = 2
    game.trigger([{ type: 'upkeep-begins', cardId: 'their-bears', seatId: 2 }])
    expect(game.seats[1].lifeTotal).toBe(20)
    game.trigger([{ type: 'upkeep-begins', cardId: 'their-sliver', seatId: 2 }])
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('Dormant Sliver: another Sliver entering draws a card; a non-Sliver entering does not', () => {
    const game = table()
    game.put(1, 'Dormant Sliver', 'dormant')
    game.seats[0].mainDeck = [game.copy('Grizzly Bears', 'library-1'), game.copy('Grizzly Bears', 'library-2')]
    game.put(1, 'Grizzly Bears', 'bears')
    game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 1 }])
    expect(game.seats[0].handCards).toHaveLength(0)
    game.put(1, 'Acidic Sliver', 'acidic')
    game.trigger([{ type: 'permanent-entered', cardId: 'acidic', seatId: 1 }])
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})
