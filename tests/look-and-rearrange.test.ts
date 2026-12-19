import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { loadCommanderCardMap } from './support/game-fixtures'

// CQ1: "look at target player's (opponent's) hand" (the `look` decision),
// "look at the top N cards of your library, then put them back in any order"
// (the library inspection in reorder mode; "you may shuffle" after it) and
// "look at the top card of target player's library".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Peek', 'Talas Explorer', 'Ponder', 'Information Dealer', 'Dewdrop Spy',
    'Grizzly Bears', 'Island', 'Forest', 'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    // The last card is the top of the library.
    mainDeck: [1, 2, 3, 4, 5].map((n) => copy(n % 2 ? 'Island' : 'Forest', `library-${id}-${n}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    return resolved
  }
  // As the server does once the inspection is answered: resume the stack object.
  const answerInspection = (seat: any, placements: string[], order: number[]) => {
    expect(resolveInspection(seat, placements, order).ok).toBe(true)
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    resolve()
  }
  const answer = (seatId: number, choice: any) => {
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, choice)
    expect(response.ok, response.error).toBe(true)
  }
  const ids = (list: any[]) => list.map((card) => card.id)
  return { seats, state, copy, resolve, answerInspection, answer, ids }
}

describe("looking at a player's hand", () => {
  it('shows the target player\'s hand to the caster only, then draws (Peek)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Grizzly Bears', 'bears', 2), game.copy('Lightning Bolt', 'bolt', 2))
    const peek = game.copy('Peek', 'peek', 1)
    game.seats[0].handCards.push(peek)
    const cast: any = castSpell(game.seats, game.state, 1, peek.id, getCardSpellDefinition(peek), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    const pending = game.state.pendingKeywordChoice
    expect(pending.decision).toMatchObject({ type: 'look', chooserSeatId: 1 })
    expect(pending.decision.cards.map((card: any) => card.id)).toEqual(['bears', 'bolt'])
    // The hand isn't moved or revealed to the table.
    expect(game.seats[1].handRevealed).toBeUndefined()
    game.answer(1, { value: 'done' })
    expect(game.ids(game.seats[1].handCards)).toEqual(['bears', 'bolt'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['library-1-5'])
  })

  it("asks for a target opponent as the creature enters (Talas Explorer)", () => {
    const game = table()
    game.seats[2].handCards.push(game.copy('Lightning Bolt', 'bolt', 3))
    game.seats[0].battlefieldCards.push(game.copy('Talas Explorer', 'explorer', 1))
    const event = { type: 'permanent-entered', cardId: 'explorer', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    // The target is chosen as the trigger is put on the stack.
    expect(triggerTargetView(game.state)).toMatchObject({ kind: 'triggerTarget', candidateSeatIds: [2, 3] })
    game.answer(1, { value: 3 })
    game.resolve()
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'look', chooserSeatId: 1,
      cards: [{ id: 'bolt', seatId: 3 }] })
    game.answer(1, { value: 'done' })
    expect(game.state.pendingKeywordChoice ?? undefined).toBeUndefined()
  })
})

describe('putting the top cards of your library back in any order', () => {
  it('reorders the top three, keeps the order when you decline to shuffle, then draws (Ponder)', () => {
    const game = table()
    const ponder = game.copy('Ponder', 'ponder', 1)
    game.seats[0].handCards.push(ponder)
    expect(castSpell(game.seats, game.state, 1, ponder.id, getCardSpellDefinition(ponder), {},
      getBattlefieldTriggeredAbilities).ok).toBe(true)
    game.resolve()
    expect(game.seats[0].pendingInspection).toBe('reorder')
    expect(game.seats[0].pendingInspectionCount).toBe(3)
    // Top three, top first: 5, 4, 3. Put 3 on top, then 5, then 4.
    game.answerInspection(game.seats[0], ['top', 'top', 'top'], [2, 0, 1])
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    game.answer(1, { value: 'no' })
    // The draw takes the new top card.
    expect(game.ids(game.seats[0].handCards)).toEqual(['library-1-3'])
    expect(game.ids(game.seats[0].mainDeck).slice(-2)).toEqual(['library-1-4', 'library-1-5'])
  })

  it('looks at as many cards as there are Wizards on the battlefield (Information Dealer)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Information Dealer', 'dealer', 1))
    game.seats[1].battlefieldCards.push(game.copy('Information Dealer', 'dealer-2', 2))
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 1))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'dealer', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].pendingInspection).toBe('reorder')
    // Both Wizards count, an opponent's too; the Bears don't.
    expect(game.seats[0].pendingInspectionCount).toBe(2)
    // A reordered card must stay on top.
    expect(resolveInspection(game.seats[0], ['top', 'bottom'], [0, 1]).ok).toBe(false)
    game.answerInspection(game.seats[0], ['top', 'top'], [1, 0])
    expect(game.ids(game.seats[0].mainDeck).slice(-2)).toEqual(['library-1-5', 'library-1-4'])
  })
})

describe("looking at the top card of a player's library", () => {
  it('shows the top card of the target player\'s library and leaves it there (Dewdrop Spy)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Dewdrop Spy', 'spy', 1))
    const event = { type: 'permanent-entered', cardId: 'spy', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    // The target is chosen as the trigger is put on the stack.
    expect(triggerTargetView(game.state)).toMatchObject({ kind: 'triggerTarget', candidateSeatIds: [1, 2, 3] })
    game.answer(1, { value: 2 })
    game.resolve()
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'look', chooserSeatId: 1,
      cards: [{ id: 'library-2-5', seatId: 2 }] })
    game.answer(1, { value: 'done' })
    expect(game.ids(game.seats[1].mainDeck)).toEqual(['library-2-1', 'library-2-2', 'library-2-3', 'library-2-4', 'library-2-5'])
  })
})
