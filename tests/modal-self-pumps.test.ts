import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PF1: a mode of a permanent's "choose one —" trigger that pumps the
// permanent itself ("this creature gains haste until end of turn").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Irreverent Revelers', 'Titanium Man', 'Ravenous Sailback', 'Sol Ring'])
})

function table(name: string) {
  const copy = (card: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(card)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 1 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const source = copy(name, 'source', 1)
  seats[0].battlefieldCards.push(source)
  const trigger = (event: Record<string, unknown>) =>
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  const choose = (answer: Record<string, unknown>) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, answer)
    expect(answered.ok, answered.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const keywords = () => {
    refreshBattlefieldRuleEffects(seats, state)
    return (deriveCardCharacteristics(source, state.continuousEffects, seats, state) as any).keywords
  }
  return { seats, state, copy, trigger, choose, resolve, keywords }
}

describe('a mode that pumps its own source', () => {
  it('gains haste until end of turn instead of destroying an artifact (Irreverent Revelers)', () => {
    const game = table('Irreverent Revelers')
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'ring', 2))
    game.trigger({ type: 'permanent-entered', cardId: 'source', seatId: 1 })
    expect(game.keywords()).not.toContain('Haste')
    game.choose({ cardIds: ['1'] })
    game.resolve()
    expect(game.keywords()).toContain('Haste')
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['ring'])
  })

  it('gains flying as it attacks (Titanium Man)', () => {
    const game = table('Titanium Man')
    game.state.step = 'declareAttackers'
    game.trigger({ type: 'creature-attacks', cardId: 'source', seatId: 1, defenderSeatId: 2, targetSeatId: 2 })
    game.choose({ cardIds: ['0'] })
    game.resolve()
    expect(game.keywords()).toContain('Flying')
    expect(game.seats[1].lifeTotal).toBe(20)
  })

  it('has only the haste mode with no artifact or enchantment to destroy (Ravenous Sailback)', () => {
    const game = table('Ravenous Sailback')
    game.trigger({ type: 'permanent-entered', cardId: 'source', seatId: 1 })
    expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    game.resolve()
    expect(game.keywords()).toContain('Haste')
  })
})
