import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZN2: a creature card returned from a graveyard enters with counters on it
// (122.6): Evil Reawakened (+1/+1), Persist (-1/-1), Unbreakable Bond
// (lifelink), Luminous Broodmoth (flying, under its owner's control).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Evil Reawakened', 'Persist', 'Unbreakable Bond', 'Luminous Broodmoth', 'Murder',
    'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
  }
  const stats = (id: string) => {
    const seat = seats.find((item) => item.battlefieldCards.some((card: any) => card.id === id))
    const permanent = seat?.battlefieldCards.find((card: any) => card.id === id)
    return permanent ? { seatId: seat.id, ...deriveCardCharacteristics(permanent, state.continuousEffects, seats, state) } : null
  }
  return { seats, state, copy, cast, stats }
}

describe('graveyard returns with counters (ZN2)', () => {
  it('returns a creature card with two +1/+1 counters, a -1/-1 counter or a lifelink counter', () => {
    const { seats, copy, cast, stats } = table()
    seats[0].graveyardCards.push(copy('Hill Giant', 'giant'), copy('Grizzly Bears', 'bears-1'), copy('Grizzly Bears', 'bears-2'))
    cast('Evil Reawakened', 'evil', { targetCardId: 'giant' })
    expect(stats('giant')).toMatchObject({ power: 5, toughness: 5 })
    cast('Persist', 'persist', { targetCardId: 'bears-1' })
    expect(stats('bears-1')).toMatchObject({ power: 1, toughness: 1 })
    cast('Unbreakable Bond', 'bond', { targetCardId: 'bears-2' })
    expect(stats('bears-2')?.keywords).toContain('Lifelink')
  })

  it('Luminous Broodmoth returns a creature without flying with a flying counter, under its owner\'s control', () => {
    const { seats, copy, cast, stats } = table()
    seats[0].battlefieldCards.push(copy('Luminous Broodmoth', 'moth'), copy('Grizzly Bears', 'bears'))
    cast('Murder', 'murder', { targetCardId: 'bears' })
    expect(stats('bears')).toMatchObject({ seatId: 1 })
    expect(stats('bears')?.keywords).toContain('Flying')
    // Now it has flying: when it dies again, it stays in the graveyard.
    cast('Murder', 'murder-2', { targetCardId: 'bears' })
    expect(stats('bears')).toBeNull()
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toContain('bears')
  })
})
