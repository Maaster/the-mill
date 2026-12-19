import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZN6: Yarok's Fenlurker (each opponent exiles a card from their hand),
// Agonizing Remorse (a nonland card from the target opponent's hand or any card
// from their graveyard), Grave Birthing (the target opponent chooses a card from
// their graveyard to exile).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Yarok's Fenlurker", 'Agonizing Remorse', 'Grave Birthing', 'Grizzly Bears', 'Forest',
    'Hill Giant', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const answer = (seatId: number, cardIds: string[]) => {
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects' })
    const answered: any = resolvePendingKeywordChoice(seats, state, seatId, { cardIds })
    expect(answered.ok, answered.error).toBe(true)
    resolveAll()
  }
  const cast = (name: string, id: string, targets: any) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const ids = (list: any[]) => list.map((item: any) => item.id).sort()
  return { seats, state, copy, resolveAll, answer, cast, ids }
}

describe('hand and graveyard exile choices (ZN6)', () => {
  it("Yarok's Fenlurker: each opponent exiles a card of their choice from their hand", () => {
    const { seats, state, copy, resolveAll, answer, ids } = table()
    seats[1].handCards.push(copy('Grizzly Bears', 'bears-2', 2), copy('Forest', 'forest-2', 2))
    seats[2].handCards.push(copy('Hill Giant', 'giant-3', 3))
    seats[0].handCards.push(copy('Sol Ring', 'my-ring'))
    seats[0].battlefieldCards.push(copy("Yarok's Fenlurker", 'lurker'))
    queueTriggeredAbilities(seats, state, [{ type: 'permanent-entered', cardId: 'lurker', seatId: 1 }], getBattlefieldTriggeredAbilities)
    resolveAll()
    answer(2, ['forest-2'])
    if (state.pendingKeywordChoice) answer(3, ['giant-3'])
    expect(ids(seats[1].exileCards)).toEqual(['forest-2'])
    expect(ids(seats[1].handCards)).toEqual(['bears-2'])
    expect(ids(seats[2].exileCards)).toEqual(['giant-3'])
    expect(ids(seats[0].handCards)).toEqual(['my-ring'])
  })

  it('Agonizing Remorse can take a land card from the graveyard, not from the hand', () => {
    const { seats, state, cast, answer, copy, ids } = table()
    seats[1].handCards.push(copy('Forest', 'hand-forest', 2), copy('Grizzly Bears', 'hand-bears', 2))
    seats[1].graveyardCards.push(copy('Forest', 'yard-forest', 2))
    cast('Agonizing Remorse', 'remorse', { targetSeatId: 2 })
    expect(JSON.stringify(state.pendingKeywordChoice?.decision)).not.toContain('hand-forest')
    expect(JSON.stringify(state.pendingKeywordChoice?.decision)).toContain('yard-forest')
    answer(1, ['yard-forest'])
    expect(ids(seats[1].exileCards)).toEqual(['yard-forest'])
    expect(seats[0].lifeTotal).toBe(19)
  })

  it('Grave Birthing: the target opponent chooses the card from their graveyard', () => {
    const { seats, cast, answer, copy, ids } = table()
    seats[1].graveyardCards.push(copy('Grizzly Bears', 'yard-bears', 2), copy('Hill Giant', 'yard-giant', 2))
    cast('Grave Birthing', 'birthing', { targetSeatId: 2 })
    answer(2, ['yard-giant'])
    expect(ids(seats[1].exileCards)).toEqual(['yard-giant'])
    expect(seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Eldrazi Scion'])
    expect(seats[0].handCards).toHaveLength(1)
  })
})
