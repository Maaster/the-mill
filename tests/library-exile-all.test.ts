import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZN5: Leveler and Paradigm Shift exile every card of your library (then
// Paradigm Shift shuffles your graveyard into it); Thwart the Grave returns a
// creature card and up to one Cleric, Rogue, Warrior or Wizard card.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Leveler', 'Paradigm Shift', 'Thwart the Grave', 'Forest', 'Grizzly Bears',
    'Hill Giant', 'Prosperous Innkeeper', 'Merfolk Looter'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const ids = (list: any[]) => list.map((item: any) => item.id).sort()
  return { seats, state, copy, cast, resolveAll, ids }
}

describe('library exile and two graveyard targets (ZN5)', () => {
  it('Leveler exiles all cards from your library; the opponent\'s stays', () => {
    const { seats, state, copy, resolveAll, ids } = table()
    seats[0].battlefieldCards.push(copy('Leveler', 'leveler'))
    queueTriggeredAbilities(seats, state, [{ type: 'permanent-entered', cardId: 'leveler', seatId: 1 }], getBattlefieldTriggeredAbilities)
    resolveAll()
    expect(seats[0].mainDeck).toEqual([])
    expect(ids(seats[0].exileCards)).toEqual(['deck-1-1', 'deck-1-2', 'deck-1-3'])
    expect(seats[1].mainDeck).toHaveLength(3)
  })

  it('Paradigm Shift exiles your library, then your graveyard becomes your library', () => {
    const { seats, copy, cast, ids } = table()
    seats[0].graveyardCards.push(copy('Grizzly Bears', 'bears'))
    cast('Paradigm Shift', 'shift')
    expect(ids(seats[0].mainDeck)).toEqual(['bears'])
    expect(ids(seats[0].exileCards)).toEqual(['deck-1-1', 'deck-1-2', 'deck-1-3'])
    expect(ids(seats[0].graveyardCards)).toEqual(['shift'])
  })

  it('Thwart the Grave returns a creature card and a Wizard card', () => {
    const { seats, state, copy, cast, ids } = table()
    seats[0].graveyardCards.push(copy('Hill Giant', 'giant'), copy('Merfolk Looter', 'looter'), copy('Grizzly Bears', 'bears'))
    const refused = copy('Thwart the Grave', 'refused')
    seats[0].handCards.push(refused)
    expect((castSpell(seats, state, 1, 'refused', getCardSpellDefinition(refused), { targetCardId: 'giant', secondTargetCardId: 'bears' },
      getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
    seats[0].handCards = []
    cast('Thwart the Grave', 'thwart', { targetCardId: 'giant', secondTargetCardId: 'looter' })
    expect(ids(seats[0].battlefieldCards)).toEqual(['giant', 'looter'])
    expect(ids(seats[0].graveyardCards)).toEqual(['bears', 'thwart'])
  })
})
