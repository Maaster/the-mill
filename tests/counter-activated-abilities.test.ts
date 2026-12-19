import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TG7: "Counter target activated ability from an artifact source" (Rust, Brown
// Ouphe, Ayesha Tanaka's {W} unless cost) and "counter target activated
// ability" (Voidmage Husher). The source's types are read from the permanent,
// or from its last known information once it has left (113.7a).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Rust', 'Voidmage Husher', 'Ayesha Tanaka', "Wayfarer's Bauble",
    'Prodigal Pyromancer', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Forest', `forest-${id}`, id), copy('Island', `island-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string, seatId: number) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  // The opponent activates an ability; then seat 1 gets priority.
  const opponentActivates = (id: string, targetSeatId?: number) => {
    const response: any = activateLandAbility(seats, state, 2, id, 0, undefined, undefined, targetSeatId)
    expect(response.ok, response.error).toBe(true)
    state.prioritySeatId = 1
    return state.stack.at(-1).id
  }
  const cast = (name: string, targets: Record<string, unknown>) => {
    const card = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const resolveTop = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, permanent, opponentActivates, cast, resolveTop }
}

describe('countering activated abilities (TG7)', () => {
  it("counters an artifact's ability whose source was sacrificed (Rust, Wayfarer's Bauble)", () => {
    const game = table()
    game.permanent("Wayfarer's Bauble", 'bauble', 2)
    const ability = game.opponentActivates('bauble')
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('bauble')
    const cast = game.cast('Rust', { stackObjectId: ability })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveTop()
    expect(game.state.stack.map((item: any) => item.id)).not.toContain(ability)
    expect(game.seats[1].battlefieldCards.some((card: any) => /Basic Land/.test(card.type_line ?? ''))).toBe(false)
  })

  it("refuses a creature's ability (Rust)", () => {
    const game = table()
    game.permanent('Prodigal Pyromancer', 'pyromancer', 2)
    const ability = game.opponentActivates('pyromancer', 1)
    expect(game.cast('Rust', { stackObjectId: ability }).ok).toBe(false)
  })

  it('counters any activated ability as it enters (Voidmage Husher)', () => {
    const game = table()
    game.permanent('Prodigal Pyromancer', 'pyromancer', 2)
    const ability = game.opponentActivates('pyromancer', 1)
    const husher = game.permanent('Voidmage Husher', 'husher', 1)
    const event = { type: 'permanent-entered', cardId: husher.id, seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    const options = game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value) ?? []
    expect(options).toEqual([ability])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: ability }).ok).toBe(true)
    game.resolveTop()
    expect(game.state.stack.map((item: any) => item.id)).not.toContain(ability)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('counters unless the ability\'s controller pays {W} (Ayesha Tanaka)', () => {
    for (const pays of [true, false]) {
      const game = table()
      game.permanent("Wayfarer's Bauble", 'bauble', 2)
      const ability = game.opponentActivates('bauble')
      game.permanent('Ayesha Tanaka', 'ayesha', 1)
      const response: any = activateLandAbility(game.seats, game.state, 1, 'ayesha', 0, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, ability)
      expect(response.ok, response.error).toBe(true)
      game.resolveTop()
      const decision = game.state.pendingKeywordChoice?.decision
      expect(decision).toMatchObject({ type: 'payCost', chooserSeatId: 2, mana: { white: 1 } })
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 2, { value: pays ? 'pay' : 'decline' })
      expect(answered.ok, answered.error).toBe(true)
      expect(game.state.stack.map((item: any) => item.id).includes(ability)).toBe(pays)
    }
  })
})
