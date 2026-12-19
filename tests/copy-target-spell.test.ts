import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CY1: "Copy target instant or sorcery spell. You may choose new targets for
// the copy." The copy is the copier's, and its controller keeps or changes
// the target.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Twincast', 'Reverberate', 'Lightning Bolt', 'Kirol, Attentive First-Year', 'Clifftop Lookout',
    'Grizzly Bears', 'Forest', 'Opt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (seatId: number, name: string, targets: Record<string, unknown>) => {
    const spell = copy(name, `spell-${seatId}-${name}`, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    const response: any = castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    return state.stack.at(-1)
  }
  // Resolve everything; each copy-target choice is answered by `answers` in order.
  const resolveAll = (answers: Array<{ seatId: number, value: string }>) => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const answer = answers.shift()
        expect(answer, JSON.stringify(state.pendingKeywordChoice.decision)).toBeDefined()
        const answered: any = resolvePendingKeywordChoice(seats, state, answer!.seatId, { value: answer!.value })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    expect(answers).toEqual([])
  }
  return { seats, state, copy, cast, resolveAll }
}

describe('copy target instant or sorcery spell (CY1)', () => {
  it('copies your spell with the same target (Twincast)', () => {
    const game = table()
    const bolt = game.cast(1, 'Lightning Bolt', { targetSeatId: 2 })
    game.cast(1, 'Twincast', { stackObjectId: bolt.id })
    game.resolveAll([{ seatId: 1, value: 'keep' }])
    expect(game.seats[1].lifeTotal).toBe(14)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('copies an opponent\'s spell for you and lets you choose a new target (Reverberate)', () => {
    const game = table()
    const bolt = game.cast(2, 'Lightning Bolt', { targetSeatId: 1 })
    game.cast(1, 'Reverberate', { stackObjectId: bolt.id })
    // The copy is seat 1's: seat 1 points it at seat 2; the original still hits seat 1.
    game.resolveAll([{ seatId: 1, value: '2' }])
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.seats[0].lifeTotal).toBe(17)
  })

  it('does nothing when the target spell has left the stack (Twincast)', () => {
    const game = table()
    const bolt = game.cast(1, 'Lightning Bolt', { targetSeatId: 2 })
    game.cast(1, 'Twincast', { stackObjectId: bolt.id })
    // The bolt leaves the stack before Twincast resolves.
    game.state.stack = game.state.stack.filter((item: any) => item.id !== bolt.id)
    game.resolveAll([])
    expect(game.seats[1].lifeTotal).toBe(20)
    expect(game.seats[0].graveyardCards.map((card: any) => card.name)).toEqual(['Twincast'])
  })

  it('copies a triggered ability you control, paid by tapping two creatures (Kirol, Attentive First-Year)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Kirol, Attentive First-Year', 'kirol'), game.copy('Grizzly Bears', 'bear-1'),
      game.copy('Grizzly Bears', 'bear-2'))
    game.seats[0].mainDeck = ['Forest', 'Opt', 'Forest', 'Opt'].map((name, index) => game.copy(name, `lib-${index}`)).reverse()
    game.cast(1, 'Clifftop Lookout', {})
    // The creature resolves and its enter trigger goes on the stack.
    const resolved: any = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(game.seats, game.state, resolved.events ?? [],
      getBattlefieldTriggeredAbilities(game.seats, resolved.events ?? [], game.state))
    const trigger = game.state.stack.at(-1)
    expect(trigger?.kind).toBe('triggeredAbility')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'kirol', 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, trigger.id, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [{ cardIds: ['bear-1', 'bear-2'] }])
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll([])
    // The copy and the original each put a land onto the battlefield; the two Bears paid the cost.
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.id.startsWith('bear-')).every((card: any) => card.rotation === 90))
      .toBe(true)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Forest')).toHaveLength(2)
  })
})
