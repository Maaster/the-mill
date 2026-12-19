import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZN1: the cards put into your graveyard from the battlefield this turn, as a
// triggered step (Twilight Shepherd, Gerrard) and as a graveyard target
// (Grim Return); a creature card already there before stays.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Twilight Shepherd', 'Gerrard, Weatherlight Hero', 'Grim Return', 'Murder',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      // As the game does: the resolution's events are tracked (and trigger abilities).
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
  }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
    return response
  }
  const ids = (seat: any, zone: string) => seat[zone].map((card: any) => card.id)
  return { seats, state, copy, cast, resolveAll, ids }
}

describe('cards put into a graveyard from the battlefield this turn (ZN1)', () => {
  it('Twilight Shepherd returns to your hand only the cards that died this turn', () => {
    const { seats, state, copy, cast, resolveAll, ids } = table()
    seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears'))
    seats[0].graveyardCards.push(copy('Hill Giant', 'old-giant'))
    cast('Murder', 'murder', { targetCardId: 'bears' })
    expect(ids(seats[0], 'graveyardCards')).toContain('bears')
    const shepherd = copy('Twilight Shepherd', 'shepherd')
    seats[0].battlefieldCards.push(shepherd)
    const event = { type: 'permanent-entered', cardId: 'shepherd', seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities)
    resolveAll()
    // Murder itself was put into the graveyard from the stack, not the battlefield.
    expect(ids(seats[0], 'handCards')).toEqual(['bears'])
    expect(ids(seats[0], 'graveyardCards').sort()).toEqual(['murder', 'old-giant'])
  })

  it('Gerrard exiles itself and returns the artifact and creature cards that died this turn', () => {
    const { seats, copy, cast, ids } = table()
    seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears'), copy('Gerrard, Weatherlight Hero', 'gerrard'))
    seats[0].graveyardCards.push(copy('Hill Giant', 'old-giant'), copy('Sol Ring', 'old-ring'))
    cast('Murder', 'murder-1', { targetCardId: 'bears' })
    cast('Murder', 'murder-2', { targetCardId: 'gerrard' })
    expect(ids(seats[0], 'exileCards')).toEqual(['gerrard'])
    expect(ids(seats[0], 'battlefieldCards')).toEqual(['bears'])
    expect(ids(seats[0], 'graveyardCards').sort()).toEqual(['murder-1', 'murder-2', 'old-giant', 'old-ring'])
  })

  it('Grim Return targets only a creature card put into a graveyard from the battlefield this turn', () => {
    const { seats, state, copy, cast, ids } = table()
    seats[1].battlefieldCards.push(copy('Hill Giant', 'their-giant', 2))
    seats[1].graveyardCards.push(copy('Grizzly Bears', 'old-bears', 2))
    cast('Murder', 'murder', { targetCardId: 'their-giant' })
    const refused = copy('Grim Return', 'grim-refused')
    seats[0].handCards.push(refused)
    const response: any = castSpell(seats, state, 1, 'grim-refused', getCardSpellDefinition(refused),
      { targetCardId: 'old-bears' }, getBattlefieldTriggeredAbilities)
    expect(response.ok).toBe(false)
    cast('Grim Return', 'grim', { targetCardId: 'their-giant' })
    expect(ids(seats[0], 'battlefieldCards')).toEqual(['their-giant'])
    expect(ids(seats[1], 'graveyardCards')).toEqual(['old-bears'])
  })
})
