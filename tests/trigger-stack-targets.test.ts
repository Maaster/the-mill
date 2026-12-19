import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { loadCommanderCardMap } from './support/game-fixtures'

// TQ3: a triggered ability that targets a spell or ability on the stack
// ("When Mystic Snake enters, counter target spell."): the target is chosen
// from the other objects on the stack as the ability is put on it, and with
// none the ability is removed from the stack (603.3d).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Mystic Snake', 'Voracious Greatshark', 'Frilled Mystic', 'Grizzly Bears',
    'Lightning Bolt', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [1, 2].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: Record<string, unknown> = {}) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    const cast: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    return cast.stackObject.id
  }
  // The creature enters (as if its spell resolved); its trigger asks for a target.
  const enter = (name: string, id: string) => {
    const source = copy(name, id, 1)
    seats[0].battlefieldCards.push(source)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  }
  const choose = (value: string) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value })
    expect(answered.ok, answered.error).toBe(true)
  }
  const resolveTop = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, cast, enter, choose, resolveTop }
}

describe('a triggered ability with a spell target (TQ3)', () => {
  it('counters the chosen spell (Mystic Snake)', () => {
    const game = table()
    const bears = game.cast('Grizzly Bears', 'bears')
    game.enter('Mystic Snake', 'snake')
    const view = triggerTargetView(game.state)
    expect(view?.targetKind).toBe('stackObject')
    expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value)).toEqual([bears])
    game.choose(bears)
    expect(game.state.stack.at(-1).targets).toMatchObject([{ stackObjectId: bears }])
    game.resolveTop()
    expect(game.state.stack).toHaveLength(0)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
  })

  it('offers only the spells that meet the requirements (Voracious Greatshark)', () => {
    const game = table()
    const bears = game.cast('Grizzly Bears', 'bears')
    const bolt = game.cast('Lightning Bolt', 'bolt', { targetSeatId: 2 })
    game.enter('Voracious Greatshark', 'shark')
    const offered = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value)
    expect(offered).toEqual([bears])
    expect(offered).not.toContain(bolt)
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: bolt }).ok).toBe(false)
  })

  it('is removed from the stack with no spell to target (603.3d)', () => {
    const game = table()
    game.enter('Mystic Snake', 'snake')
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.state.stack).toHaveLength(0)
  })

  it('asks "you may" as it resolves, and does nothing when declined (Frilled Mystic)', () => {
    const game = table()
    const bears = game.cast('Grizzly Bears', 'bears')
    game.enter('Frilled Mystic', 'mystic')
    game.choose(bears)
    game.resolveTop()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    const declined: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'no' })
    expect(declined.ok, declined.error).toBe(true)
    expect(game.state.stack.map((item: any) => item.id)).toEqual([bears])
  })
})
