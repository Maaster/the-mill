import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Affinity for artifacts" on an imported creature (AF1): the spell costs {1}
// less for each artifact its caster controls.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Myr Enforcer', 'Sol Ring', 'Ornithopter'])
})

describe('affinity for artifacts on a creature', () => {
  it('costs {1} less for each artifact you control (Myr Enforcer)', () => {
    const copy = (name: string, id: string) =>
      ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const enforcer = copy('Myr Enforcer', 'enforcer')
    seats[0].handCards.push(enforcer)
    const cast = () => castSpell(seats, state, 1, 'enforcer', getCardSpellDefinition(enforcer), {},
      getBattlefieldTriggeredAbilities, {}) as any
    // {7} with three mana and no artifacts: not enough.
    expect(cast().ok).toBe(false)
    // Four artifacts make it {3}.
    seats[0].battlefieldCards.push(copy('Sol Ring', 'ring-1'), copy('Sol Ring', 'ring-2'),
      copy('Ornithopter', 'thopter-1'), copy('Ornithopter', 'thopter-2'))
    const result = cast()
    expect(result.ok, result.error).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })
})
