import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Spell-cast triggers by the spell's type (TS1): historic spells (artifact,
// legendary or Saga), instants, Merfolk spells, and an opponent's artifact
// spells.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Jhoira, Weatherlight Captain', 'Lunar Mystic', 'Deeproot Waters', 'Citanul Druid',
    'Sol Ring', 'Grizzly Bears', 'Isamaru, Hound of Konda', 'Shock', 'Divination', 'Coral Merfolk', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (const seat of seats) {
    for (let index = 0; index < 10; index += 1) seat.mainDeck.push(copy('Forest', `deck-${seat.id}-${index}`, seat.id))
  }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const definitions = () => getBattlefieldTriggeredAbilities(seats, [], state)
  // Casts a spell and resolves everything, taking the trigger's offer when asked.
  const cast = (seatId: number, name: string, id: string, targets: Record<string, unknown> = {}) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    state.activeSeatId = seatId
    const result: any = castSpell(seats, state, seatId, id, getCardSpellDefinition(card), targets, definitions(), {})
    expect(result.ok, result.error).toBe(true)
    while (state.stack.length) {
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice
        const value = decision.decision?.type === 'payCost' ? 'pay' : decision.decision?.options?.[0]?.value ?? 'yes'
        expect(resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { value }).ok).toBe(true)
        continue
      }
      expect(resolveTopOfStack(seats, state, definitions()).ok).toBe(true)
    }
  }
  return { seats, state, copy, cast }
}

describe('spell-cast triggers by spell type', () => {
  it('draws a card for artifact and legendary spells, not for others (Jhoira, Weatherlight Captain)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Jhoira, Weatherlight Captain', 'jhoira', 1))
    game.cast(1, 'Sol Ring', 'ring')
    expect(game.seats[0].handCards).toHaveLength(1)
    game.cast(1, 'Isamaru, Hound of Konda', 'isamaru')
    expect(game.seats[0].handCards).toHaveLength(2)
    game.cast(1, 'Grizzly Bears', 'bear')
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('may pay {1} to draw when you cast an instant, not a sorcery (Lunar Mystic)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Lunar Mystic', 'mystic', 1))
    game.cast(1, 'Divination', 'divination')
    // Divination draws two; the Mystic does not trigger.
    expect(game.seats[0].handCards).toHaveLength(2)
    game.cast(1, 'Shock', 'shock', { targetSeatId: 2 })
    // The Mystic's controller pays {1} and draws one.
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('creates a Merfolk when you cast a Merfolk spell (Deeproot Waters)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Deeproot Waters', 'waters', 1))
    game.cast(1, 'Coral Merfolk', 'merfolk')
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Merfolk')).toHaveLength(1)
    game.cast(1, 'Grizzly Bears', 'bear')
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Merfolk')).toHaveLength(1)
  })

  it("gets a +1/+1 counter when an opponent casts an artifact spell, not when you do (Citanul Druid)", () => {
    const game = table()
    const druid = game.copy('Citanul Druid', 'druid', 1)
    game.seats[0].battlefieldCards.push(druid)
    game.cast(1, 'Sol Ring', 'my-ring')
    expect(druid.plusOneCounters ?? 0).toBe(0)
    game.cast(2, 'Sol Ring', 'their-ring')
    expect(druid.plusOneCounters).toBe(1)
  })
})
