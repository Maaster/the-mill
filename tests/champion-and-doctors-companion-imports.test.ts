import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { arePartnerCommanders, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KT5: imported Champion (702.72a: a creature, a subtype, or two subtypes) and
// Doctor's companion (702.124m).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Changeling Hero', 'Lightning Crafter', 'Grizzly Bears', 'Murder',
    'Sarah Jane Smith', 'The Fourth Doctor', 'Arcade Gannon', 'Goblin Bushwhacker', 'Shaman of the Pack'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const enter = (name: string, id: string) => {
    seats[0].battlefieldCards.push(copy(name, id))
    const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, enter, ids }
}

describe('imported Champion', () => {
  it('exiles another creature, which returns when the champion leaves (Changeling Hero)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Grizzly Bears', 'bears-2'))
    game.enter('Changeling Hero', 'hero')
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: 1 })
    // Only another creature you control: not the Hero itself.
    expect(decision.options.map((option: any) => option.id).sort()).toEqual(['bears', 'bears-2'])
    expect((resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['bears'] }) as any).ok).toBe(true)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['bears'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bears-2', 'hero'])
    // The Hero leaves: the Bears return.
    const murder = game.copy('Murder', 'murder', 2)
    game.seats[1].handCards.push(murder)
    game.seats[1].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 1 }
    Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
    const cast: any = castSpell(game.seats, game.state, 2, 'murder', getCardSpellDefinition(murder), { targetCardId: 'hero' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bears', 'bears-2'])
    expect(game.seats[0].exileCards).toHaveLength(0)
  })

  it('is sacrificed without another creature to champion (Changeling Hero)', () => {
    const game = table()
    game.enter('Changeling Hero', 'hero')
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['hero'])
  })

  it('champions a Goblin or a Shaman, not another creature (Lightning Crafter)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Goblin Bushwhacker', 'goblin'),
      game.copy('Shaman of the Pack', 'shaman'))
    game.enter('Lightning Crafter', 'crafter')
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision.options.map((option: any) => option.id).sort()).toEqual(['goblin', 'shaman'])
    expect((resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['shaman'] }) as any).ok).toBe(true)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['shaman'])
  })
})

describe("imported Doctor's companion", () => {
  it('pairs with a Time Lord Doctor, not another Doctor (Sarah Jane Smith)', () => {
    const sarah = cards.get('Sarah Jane Smith')
    expect(arePartnerCommanders(sarah, cards.get('The Fourth Doctor'))).toBe(true)
    expect(arePartnerCommanders(cards.get('The Fourth Doctor'), sarah)).toBe(true)
    expect(arePartnerCommanders(sarah, cards.get('Arcade Gannon'))).toBe(false)
    expect(arePartnerCommanders(sarah, cards.get('Grizzly Bears'))).toBe(false)
  })
})
