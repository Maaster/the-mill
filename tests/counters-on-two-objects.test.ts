import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PN4: "put a +1/+1 counter on that creature and a +1/+1 counter on <this>".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Juniper Order Ranger', 'Grizzly Bears'])
})

describe('counters on that creature and on this one', () => {
  it('puts a +1/+1 counter on the entering creature and on Juniper Order Ranger', () => {
    const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[0].battlefieldCards.push(copy('Juniper Order Ranger', 'ranger'))
    const bears = copy('Grizzly Bears', 'bears')
    seats[0].handCards.push(bears)
    const cast: any = castSpell(seats, state, 1, 'bears', getCardSpellDefinition(bears), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
    const permanent = (id: string) => seats[0].battlefieldCards.find((entry: any) => entry.id === id)
    expect(permanent('bears').plusOneCounters).toBe(1)
    expect(permanent('ranger').plusOneCounters).toBe(1)
  })
})
