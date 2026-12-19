import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GT3: "Until end of turn, target creature gets +2/+0 and gains 'When this
// creature dies, return it to the battlefield tapped under its owner's
// control.'" The returned creature is a new object without the ability.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Supernatural Stamina', 'Grizzly Bears', 'Shock'])
})

describe('granted dies-return triggers', () => {
  it('returns the creature tapped once, under its owner\'s control (Supernatural Stamina)', () => {
    const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears'))
    const resolveAll = (events: any[]) => {
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
      while (state.stack.length > 0) {
        const resolved: any = resolveTopOfStack(seats, state)
        expect(resolved.ok, resolved.error).toBe(true)
        const more = resolved.events ?? []
        queueTriggeredAbilities(seats, state, more, getBattlefieldTriggeredAbilities(seats, more, state))
      }
    }
    const cast = (name: string, id: string, targets: Record<string, unknown>) => {
      const spell = copy(name, id)
      seats[0].handCards.push(spell)
      const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets)
      expect(response.ok, response.error).toBe(true)
      resolveAll(response.events ?? [])
    }
    cast('Supernatural Stamina', 'stamina', { targetCardId: 'bears' })
    cast('Shock', 'shock-1', { targetCardId: 'bears' })
    const returned = seats[0].battlefieldCards.find((card: any) => card.id === 'bears')
    expect(returned).toMatchObject({ rotation: 90, damageMarked: 0 })
    // The returned Bears is a new object: it stays in the graveyard when it dies again.
    cast('Shock', 'shock-2', { targetCardId: 'bears' })
    expect(seats[0].battlefieldCards.some((card: any) => card.id === 'bears')).toBe(false)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toContain('bears')
  })
})
