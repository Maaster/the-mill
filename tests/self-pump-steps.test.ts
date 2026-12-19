import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SP1: a trigger's self-targeted modification applies to its source: "this creature gets
// +1/+0 until end of turn and can't be blocked this turn".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Elusive Spellfist', 'Leonin Vanguard', 'Opt', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
  }
  const view = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state) as any
  }
  return { seats, state, copy, resolveAll, view }
}

describe('a trigger that pumps its own source', () => {
  it('gets +1/+0 and can\'t be blocked after a noncreature spell (Elusive Spellfist)', () => {
    const game = table()
    const spellfist = game.copy('Elusive Spellfist', 'spellfist')
    game.seats[0].battlefieldCards.push(spellfist)
    const opt = game.copy('Opt', 'opt')
    game.seats[0].handCards.push(opt)
    const cast: any = castSpell(game.seats, game.state, 1, opt.id, getCardSpellDefinition(opt), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    // The cast trigger is on the stack above Opt.
    expect(game.state.stack).toHaveLength(2)
    // Resolve the trigger only (Opt below it would scry).
    const resolved: any = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    const derived = game.view(spellfist)
    expect([derived.power, derived.toughness]).toEqual([2, 3])
    expect(derived.keywords).toContain("Can't be blocked")
  })

  it('gets +1/+1 and gains you 1 life with three creatures (Leonin Vanguard)', () => {
    const game = table()
    const vanguard = game.copy('Leonin Vanguard', 'vanguard')
    game.seats[0].battlefieldCards.push(vanguard, game.copy('Grizzly Bears', 'bears-1'), game.copy('Grizzly Bears', 'bears-2'))
    game.state.step = 'beginCombat'
    const event = { type: 'beginning-of-combat', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(game.state.stack.length).toBe(1)
    game.resolveAll()
    const derived = game.view(vanguard)
    expect([derived.power, derived.toughness]).toEqual([2, 2])
    expect(game.seats[0].lifeTotal).toBe(21)
  })
})
