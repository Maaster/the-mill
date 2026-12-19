import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TT3: damage triggers on one event's amount ("deals 5 or more damage",
// "is dealt 3 or more damage by a single source"), "discards that many cards",
// a self damage trigger controlled by its source's controller, and "if you
// have the initiative".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dragonborn Champion', 'Pain Magnification', 'Needle Specter', "Emperor's Vanguard",
    'Feywild Caretaker', 'Passageway Seer', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [1, 2, 3, 4].map((index) => copy('Island', `hand-${id}-${index}`, id)),
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      if (state.pendingKeywordChoice) {
        // A player discarding chooses the first cards offered.
        const decision = state.pendingKeywordChoice.decision
        const ids = (decision.options ?? decision.cards ?? []).slice(0, decision.max ?? decision.count ?? 1)
          .map((option: any) => option.value ?? option.id ?? option.cardId)
        const answered: any = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { values: ids, value: ids[0] })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, trigger, resolveAll }
}

const damage = (sourceCardId: string, sourceControllerSeatId: number, targetSeatId: number, amount: number, combatDamage = false) =>
  ({ type: 'damage-dealt', sourceCardId, sourceControllerSeatId, sourceIsCreature: true, targetSeatId, amount, combatDamage })

describe('damage amounts', () => {
  it('draws when a source you control deals 5 or more damage to a player, not 4 (Dragonborn Champion)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Dragonborn Champion', 'champion', 1))
    expect(game.trigger([damage('champion', 1, 2, 4, true)])).toBe(0)
    expect(game.trigger([damage('champion', 1, 2, 5, true)])).toBe(1)
    game.resolveAll()
    expect(game.seats[0].handCards).toHaveLength(5)
  })

  it('has an opponent dealt 3 or more damage by a single source discard a card (Pain Magnification)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Pain Magnification', 'pain', 1))
    game.seats[1].battlefieldCards.push(game.copy('Needle Specter', 'specter-2', 2))
    expect(game.trigger([damage('specter-2', 2, 3, 2)])).toBe(0)
    // You are dealt 3: not an opponent.
    expect(game.trigger([damage('specter-2', 2, 1, 3)])).toBe(0)
    expect(game.trigger([damage('specter-2', 2, 3, 3)])).toBe(1)
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.handCards.length)).toEqual([4, 4, 3])
  })

  it('has the player it dealt combat damage to discard that many cards (Needle Specter)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Needle Specter', 'specter', 1))
    expect(game.trigger([damage('specter', 1, 2, 3, true)])).toBe(1)
    game.resolveAll()
    expect(game.seats[1].handCards).toHaveLength(1)
    expect(game.seats[1].graveyardCards).toHaveLength(3)
  })
})

describe('self damage triggers and the initiative', () => {
  it("explores when it deals combat damage to a player (Emperor's Vanguard)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy("Emperor's Vanguard", 'vanguard', 1))
    expect(game.trigger([damage('vanguard', 1, 2, 4, true)])).toBe(1)
    game.resolveAll()
    // The top card is a land (a Forest): it goes to your hand.
    expect(game.seats[0].handCards).toHaveLength(5)
    expect(game.seats[0].handCards.filter((card: any) => card.name === 'Forest')).toHaveLength(1)
    expect(game.seats[0].mainDeck).toHaveLength(2)
  })

  it('creates a Faerie Dragon at your end step only if you have the initiative (Feywild Caretaker)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Feywild Caretaker', 'caretaker', 1))
    const endStep = { type: 'turn-end-step-begins', seatId: 1 }
    game.state.initiativeSeatId = 2
    expect(game.trigger([endStep])).toBe(0)
    game.state.initiativeSeatId = 1
    expect(game.trigger([endStep])).toBe(1)
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Faerie Dragon')).toHaveLength(1)
  })

  it('takes the initiative as it enters and grows at your end step (Passageway Seer)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Passageway Seer', 'seer', 1))
    game.trigger([{ type: 'permanent-entered', cardId: 'seer', seatId: 1 }])
    game.resolveAll()
    expect(game.state.initiativeSeatId).toBe(1)
    game.state.stack.length = 0
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'seer').plusOneCounters).toBe(1)
  })
})
