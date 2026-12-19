import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Dig (D1): "look at / reveal the top N cards of your library, put some (or
// all of a kind) into your hand and the rest into your graveyard or on the
// bottom", and a program that goes on after a scry.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ancestral Memories', 'Beast Hunt', 'Stock Up', 'Llanowar Empath', 'Omen of the Sea',
    'Grizzly Bears', 'Forest', 'Island', 'Collected Company', 'Coiling Oracle', 'Sage of Days', 'Savannah Lions'])
})

function table(library: [string, string][]) {
  const copy = (name: string, id: string) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seat: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [],
    graveyardCards: [], exileCards: [], manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
    // Listed top card first; the library's top is the end of mainDeck.
    mainDeck: library.map(([name, id]) => copy(name, id)).reverse() }
  const seats = [seat]
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (name: string) => {
    const card = copy(name, 'spell')
    seat.handCards.push(card)
    const casted = castSpell(seats, state, 1, 'spell', getCardSpellDefinition(card), {}, [], {})
    expect(casted.ok, casted.error).toBe(true)
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const enters = (name: string) => {
    seat.battlefieldCards.push(copy(name, 'source'))
    const event = { type: 'permanent-entered', cardId: 'source', seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const answer = (choice: Record<string, unknown>) => {
    const answered = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(answered.ok, answered.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const topFirst = () => ids([...seat.mainDeck].reverse())
  return { seat, state, cast, enters, answer, ids, topFirst }
}

describe('dig', () => {
  it('puts two of the top seven into your hand and the rest into your graveyard (Ancestral Memories)', () => {
    const library: [string, string][] = Array.from({ length: 8 }, (_, index) => ['Forest', `card-${index}`])
    const game = table(library)
    game.cast('Ancestral Memories')
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', min: 2, max: 2 })
    game.answer({ cardIds: ['card-2', 'card-5'] })
    expect(game.ids(game.seat.handCards).sort()).toEqual(['card-2', 'card-5'])
    expect(game.ids(game.seat.graveyardCards).sort()).toEqual(['card-0', 'card-1', 'card-3', 'card-4', 'card-6', 'spell'])
    expect(game.topFirst()).toEqual(['card-7'])
  })

  it('puts all creature cards revealed into your hand and the rest into your graveyard (Beast Hunt)', () => {
    const game = table([['Grizzly Bears', 'bear-1'], ['Forest', 'forest'], ['Grizzly Bears', 'bear-2'], ['Island', 'deep']])
    game.cast('Beast Hunt')
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.ids(game.seat.handCards).sort()).toEqual(['bear-1', 'bear-2'])
    expect(game.ids(game.seat.graveyardCards).sort()).toEqual(['forest', 'spell'])
    expect(game.topFirst()).toEqual(['deep'])
  })

  it('puts the rest on the bottom in the chosen order (Stock Up)', () => {
    const game = table([['Forest', 'a'], ['Forest', 'b'], ['Forest', 'c'], ['Forest', 'd'], ['Forest', 'e'], ['Island', 'deep']])
    game.cast('Stock Up')
    game.answer({ cardIds: ['a', 'c'] })
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'orderObjects' })
    // The first goes on the very bottom.
    game.answer({ values: ['e', 'b', 'd'] })
    expect(game.ids(game.seat.handCards).sort()).toEqual(['a', 'c'])
    expect(game.topFirst()).toEqual(['deep', 'd', 'b', 'e'])
  })

  it('puts up to two creature cards with mana value 3 or less onto the battlefield (Collected Company)', () => {
    const game = table([['Grizzly Bears', 'bear'], ['Forest', 'f1'], ['Savannah Lions', 'lions'], ['Forest', 'f2'],
      ['Forest', 'f3'], ['Forest', 'f4'], ['Island', 'deep']])
    game.cast('Collected Company')
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 2 })
    game.answer({ cardIds: ['bear', 'lions'] })
    game.answer({ values: ['f1', 'f2', 'f3', 'f4'] })
    expect(game.ids(game.seat.battlefieldCards).sort()).toEqual(['bear', 'lions'])
    expect(game.seat.battlefieldCards.every((card: any) => card.rotation === 0)).toBe(true)
    expect(game.topFirst()).toEqual(['deep', 'f4', 'f3', 'f2', 'f1'])
  })

  it('puts a revealed land onto the battlefield, anything else into your hand (Coiling Oracle)', () => {
    const land = table([['Forest', 'forest'], ['Island', 'deep']])
    land.enters('Coiling Oracle')
    expect(land.seat.battlefieldCards.map((card: any) => card.id)).toEqual(['source', 'forest'])
    const creature = table([['Grizzly Bears', 'bear'], ['Island', 'deep']])
    creature.enters('Coiling Oracle')
    expect(creature.ids(creature.seat.handCards)).toEqual(['bear'])
  })

  it('may put one card back on top and the rest into your graveyard (Sage of Days)', () => {
    const game = table([['Forest', 'a'], ['Island', 'b'], ['Grizzly Bears', 'c'], ['Island', 'deep']])
    game.enters('Sage of Days')
    game.answer({ cardIds: ['c'] })
    expect(game.topFirst()).toEqual(['c', 'deep'])
    expect(game.ids(game.seat.graveyardCards).sort()).toEqual(['a', 'b'])
  })

  it('goes on after its scry: reveals the top card and takes a creature (Llanowar Empath)', () => {
    const game = table([['Forest', 'forest'], ['Grizzly Bears', 'bear'], ['Island', 'deep']])
    game.enters('Llanowar Empath')
    expect(game.state.pendingInspectionSeatId).toBe(1)
    // Scry: the Forest to the bottom, the Bears stays on top.
    expect(resolveInspection(game.seat, ['bottom', 'top'], [0, 1]).ok).toBe(true)
    delete game.state.pendingInspectionSeatId
    delete game.state.pendingInspectionStackObjectId
    expect(resolveTopOfStack([game.seat], game.state).ok).toBe(true)
    expect(game.ids(game.seat.handCards)).toEqual(['bear'])
  })

  it('draws after its scry (Omen of the Sea)', () => {
    const game = table([['Forest', 'top'], ['Island', 'next'], ['Island', 'deep']])
    game.enters('Omen of the Sea')
    expect(resolveInspection(game.seat, ['top', 'top'], [0, 1]).ok).toBe(true)
    delete game.state.pendingInspectionSeatId
    delete game.state.pendingInspectionStackObjectId
    expect(resolveTopOfStack([game.seat], game.state).ok).toBe(true)
    expect(game.seat.handCards).toHaveLength(1)
  })
})
