import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { activateManaAbility, createRulesRuntimeState, resolveTopOfStack } from '../server/rules-engine.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TR2: "Whenever a player (you) taps a land for mana" when the trigger isn't
// a mana ability: it goes on the stack once for each land tapped.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Manabarbs', 'Savage Firecat', 'Forest', 'Ancient Tomb'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => {
    const card: any = { ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0,
      enteredTurnNumber: 0 }
    return /\bLand\b/.test(card.type_line) ? { ...card, landRulesDefinition: getCardLandRulesDefinition(card) } : card
  }
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Tap a land for mana and put the triggers it causes on the stack.
  const tap = (seatId: number, cardId: string, color?: string) => {
    state.prioritySeatId = seatId
    const tapped: any = activateManaAbility(seats, state, seatId, cardId, color)
    expect(tapped.ok, tapped.error).toBe(true)
    queueTriggeredAbilities(seats, state, tapped.events ?? [], getBattlefieldTriggeredAbilities as any)
    return state.stack.length
  }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, tap, resolveAll }
}

describe('land mana triggers', () => {
  it('deals 1 damage to whichever player taps a land (Manabarbs)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Manabarbs', 'barbs', 1))
    game.seats[1].battlefieldCards.push(game.copy('Forest', 'forest', 2), game.copy('Ancient Tomb', 'tomb', 2))
    expect(game.tap(2, 'forest')).toBe(1)
    expect(game.seats[1].manaCounters.green).toBe(1)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(19)
    // A land that adds two mana is tapped once: one trigger.
    expect(game.tap(2, 'tomb', 'colorless')).toBe(1)
    game.resolveAll()
    // Ancient Tomb deals 2 damage too.
    expect(game.seats[1].manaCounters.colorless).toBe(2)
    expect(game.seats[1].lifeTotal).toBe(16)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('triggers only for your lands (Savage Firecat)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push({ ...game.copy('Savage Firecat', 'firecat', 1), plusOneCounters: 7 },
      game.copy('Forest', 'my-forest', 1))
    game.seats[1].battlefieldCards.push(game.copy('Forest', 'their-forest', 2))
    expect(game.tap(2, 'their-forest')).toBe(0)
    expect(game.tap(1, 'my-forest')).toBe(1)
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'firecat').plusOneCounters).toBe(6)
  })
})
