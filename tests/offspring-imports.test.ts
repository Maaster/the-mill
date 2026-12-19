import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC8: Offspring {cost} (702.175) on an imported creature: an optional
// additional cost; if paid, when it enters, its controller creates a 1/1 token
// copy of it (with its abilities).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Coruscation Mage', 'Shock', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 4 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}, choices: any = {}) => {
    const card = copy(name, id)
    seats[0].handCards.push(card)
    state.prioritySeatId = 1
    const result: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets,
      getBattlefieldTriggeredAbilities, choices)
    return result
  }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, cast, resolveAll }
}

const mages = (seat: any) => seat.battlefieldCards.filter((card: any) => card.name === 'Coruscation Mage')

describe('Offspring on imported creatures', () => {
  it('pays {2} more and creates a 1/1 token copy that has its abilities (Coruscation Mage)', () => {
    const game = table()
    const cast = game.cast('Coruscation Mage', 'mage', {}, { offspring: true })
    expect(cast.ok, cast.error).toBe(true)
    // {1}{R} and the Offspring cost {2}.
    expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 1 })
    game.resolveAll()
    const [card, token] = [mages(game.seats[0]).find((entry: any) => !entry.isToken), mages(game.seats[0]).find((entry: any) => entry.isToken)]
    expect(card).toBeDefined()
    expect(token).toMatchObject({ isToken: true, power: '1', toughness: '1' })
    // Each Mage pings each opponent for a noncreature spell.
    game.seats[0].manaCounters.red = 1
    expect(game.cast('Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(20 - 2 - 2)
  })

  it('creates no copy when the Offspring cost is not paid', () => {
    const game = table()
    expect(game.cast('Coruscation Mage', 'mage').ok).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 3 })
    game.resolveAll()
    expect(mages(game.seats[0])).toHaveLength(1)
  })

  it("can't pay Offspring without the mana", () => {
    const game = table()
    game.seats[0].manaCounters.colorless = 1
    expect(game.cast('Coruscation Mage', 'mage', {}, { offspring: true }).ok).toBe(false)
  })
})
