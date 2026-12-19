import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MY7: "If you would draw a card, draw two cards instead" (and "... except the
// first one you draw in each of your draw steps"), and "doesn't untap during
// <its controller's> untap step if it attacked during <that player's> last
// turn" / "unless that player is the monarch".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Thought Reflection', "Teferi's Ageless Insight", 'Divination', 'Goblin Rock Sled',
    'Tangle Kelp', 'Fall from Favor', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1, extra: Record<string, unknown> = {}) => ({
    ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const add = (seatId: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const card = copy(name, id, seatId, extra)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  return { seats, state, copy, add }
}

describe('draw replacements', () => {
  const divination = (replacement: string) => {
    const game = table()
    game.add(1, replacement, 'replacement')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const spell = game.copy('Divination', 'divination')
    game.seats[0].handCards.push(spell)
    game.seats[0].manaCounters.blue = 3
    const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities) as any
    expect(cast.ok, cast.error).toBe(true)
    expect((resolveTopOfStack(game.seats, game.state) as any).ok).toBe(true)
    return game.seats[0].handCards.length
  }

  it('draws two cards for each card you would draw (Thought Reflection)', () => {
    expect(divination('Thought Reflection')).toBe(4)
  })

  it("doubles draws outside your draw step's first card (Teferi's Ageless Insight)", () => {
    expect(divination("Teferi's Ageless Insight")).toBe(4)
  })
})

describe('untap restrictions with conditions', () => {
  // Seat 1's turn ends, seat 2's turn passes, and seat 1's untap step comes.
  const toNextOwnTurn = (game: ReturnType<typeof table>) => {
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const opponentsTurn = advanceTurnWithCombat(game.seats, game.state)
    refreshBattlefieldRuleEffects(game.seats, opponentsTurn)
    return advanceTurnWithCombat(game.seats, opponentsTurn)
  }

  it("keeps Goblin Rock Sled tapped if it attacked during your last turn", () => {
    const attacked = table()
    const sled = attacked.add(1, 'Goblin Rock Sled', 'sled', { rotation: 90, hallsMistAttackedThisTurn: true })
    toNextOwnTurn(attacked)
    expect(sled.rotation).toBe(90)
    const tapped = table()
    const other = tapped.add(1, 'Goblin Rock Sled', 'sled', { rotation: 90 })
    toNextOwnTurn(tapped)
    expect(other.rotation).toBe(0)
  })

  it('keeps the creature enchanted by Tangle Kelp tapped if it attacked during its last turn', () => {
    const game = table()
    const bears = game.add(1, 'Grizzly Bears', 'bears', { rotation: 90, hallsMistAttackedThisTurn: true })
    game.add(2, 'Tangle Kelp', 'kelp', { attachedToCardId: 'bears' })
    toNextOwnTurn(game)
    expect(bears.rotation).toBe(90)
    // It didn't attack in that turn: it untaps the next time.
    const next = advanceTurnWithCombat(game.seats, advanceTurnWithCombat(game.seats, toNextOwnTurn(game)))
    expect(next.activeSeatId).toBe(1)
    expect(bears.rotation).toBe(0)
  })

  it("keeps the creature enchanted by Fall from Favor tapped unless its controller is the monarch", () => {
    const game = table()
    const bears = game.add(1, 'Grizzly Bears', 'bears', { rotation: 90 })
    game.add(2, 'Fall from Favor', 'favor', { attachedToCardId: 'bears' })
    game.state.monarchSeatId = 2
    toNextOwnTurn(game)
    expect(bears.rotation).toBe(90)
    const monarch = table()
    const crowned = monarch.add(1, 'Grizzly Bears', 'bears', { rotation: 90 })
    monarch.add(2, 'Fall from Favor', 'favor', { attachedToCardId: 'bears' })
    monarch.state.monarchSeatId = 1
    // The monarch stays the monarch into later turns (725.1).
    expect(toNextOwnTurn(monarch).monarchSeatId).toBe(1)
    expect(crowned.rotation).toBe(0)
  })
})
