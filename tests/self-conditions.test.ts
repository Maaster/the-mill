import { beforeAll, describe, expect, it } from 'vitest'
// Loads the effect engine, which registers the object-filter matcher.
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "As long as this creature is untapped", "if this creature has a -1/-1
// counter on it": conditions on the source itself (SC1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Juniper Order Advocate', 'Keldon Strike Team', 'Encumbered Reejerey',
    'Grizzly Bears', 'Llanowar Elves'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const view = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  }
  const fire = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, put, view, fire }
}

describe('conditions on the source itself', () => {
  it('green creatures you control get +1/+1 only while the source is untapped (Juniper Order Advocate)', () => {
    const game = table()
    const advocate = game.put(1, 'Juniper Order Advocate', 'advocate')
    const elf = game.put(1, 'Llanowar Elves', 'elf')
    expect([game.view(elf).power, game.view(elf).toughness]).toEqual([2, 2])
    advocate.rotation = 90
    advocate.tapped = true
    expect([game.view(elf).power, game.view(elf).toughness]).toEqual([1, 1])
  })

  it('creatures you control have haste only the turn the source entered (Keldon Strike Team)', () => {
    const game = table()
    const team = game.put(1, 'Keldon Strike Team', 'team')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    team.enteredTurnNumber = 2
    expect(game.view(bear).keywords).toContain('Haste')
    game.state.turnNumber = 3
    expect(game.view(bear).keywords ?? []).not.toContain('Haste')
  })

  it('removes a -1/-1 counter when it becomes tapped only while it has one (Encumbered Reejerey)', () => {
    const game = table()
    const reejerey = game.put(1, 'Encumbered Reejerey', 'reejerey')
    reejerey.minusOneCounters = 1
    const tapped = [{ type: 'permanent-became-tapped', cardId: 'reejerey', controllerSeatId: 1 }]
    game.fire(tapped)
    expect(reejerey.minusOneCounters ?? 0).toBe(0)
    expect(game.state.stack).toEqual([])
    game.fire(tapped)
    expect(reejerey.minusOneCounters ?? 0).toBe(0)
  })
})
