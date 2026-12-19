import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TK2: "Whenever you cast ..., copy that spell" (707.10): the copy is yours;
// with "you may choose new targets for the copy" you keep or change its
// target; a copy of a permanent spell becomes a token.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Swarm Intelligence', 'Cloven Casting', 'Thurid, Mare of Destiny', 'Lightning Bolt',
    'Lightning Helix', 'Armored Warhorse'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: Record<string, unknown>) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    return spell
  }
  // Resolve everything, answering each decision with `answers` in order.
  const resolveAll = (answers: string[]) => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision ?? state.pendingKeywordChoice
        const value = answers.shift()
        expect(value, JSON.stringify(decision)).toBeDefined()
        const answered: any = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? 1, { value })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    expect(answers).toEqual([])
  }
  return { seats, state, copy, cast, resolveAll }
}

describe('copying the spell that was cast', () => {
  it('may copy your instant and keep or change its target (Swarm Intelligence)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Swarm Intelligence', 'swarm'))
    game.cast('Lightning Bolt', { targetSeatId: 2 })
    // The bolt and Swarm Intelligence's trigger above it.
    expect(game.state.stack.map((item: any) => item.kind)).toEqual(['spell', 'triggeredAbility'])
    // Copy it, keep the target: 3 + 3 to seat 2.
    game.resolveAll(['yes', 'keep'])
    expect(game.seats[1].lifeTotal).toBe(14)

    const declined = table()
    declined.seats[0].battlefieldCards.push(declined.copy('Swarm Intelligence', 'swarm'))
    declined.cast('Lightning Bolt', { targetSeatId: 2 })
    declined.resolveAll(['no'])
    expect(declined.seats[1].lifeTotal).toBe(17)

    // A new target for the copy: the copy hits seat 1, the original seat 2.
    const changed = table()
    changed.seats[0].battlefieldCards.push(changed.copy('Swarm Intelligence', 'swarm'))
    changed.cast('Lightning Bolt', { targetSeatId: 2 })
    changed.resolveAll(['yes', '1'])
    expect([changed.seats[0].lifeTotal, changed.seats[1].lifeTotal]).toEqual([17, 17])
  })

  it('still copies a spell that left the stack before the trigger resolved (Swarm Intelligence)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Swarm Intelligence', 'swarm'))
    game.cast('Lightning Bolt', { targetSeatId: 2 })
    // The bolt is removed from the stack (as if countered); the copy uses it as it was cast.
    game.state.stack = game.state.stack.filter((item: any) => item.kind !== 'spell')
    game.resolveAll(['yes', 'keep'])
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('copies a multicolored instant after you pay {1} (Cloven Casting)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Cloven Casting', 'cloven'))
    game.cast('Lightning Helix', { targetSeatId: 2 })
    game.resolveAll(['pay', 'keep'])
    // Two Helixes: 6 damage to seat 2 and 6 life for seat 1.
    expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([26, 14])
    // Lightning Bolt is monocolored: no trigger.
    game.cast('Lightning Bolt', { targetSeatId: 2 })
    expect(game.state.stack).toHaveLength(1)
  })

  it('copies a Horse creature spell, and the copy becomes a token (Thurid, Mare of Destiny)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Thurid, Mare of Destiny', 'thurid'))
    game.cast('Armored Warhorse', {})
    game.resolveAll([])
    const horses = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Armored Warhorse')
    expect(horses.map((card: any) => card.isToken === true).sort()).toEqual([false, true])
  })
})
