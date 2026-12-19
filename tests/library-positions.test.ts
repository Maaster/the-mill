import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LR5: "second from the top", "put a card from your hand on the bottom of
// your library", and revealing the top card with a Dig that leaves it there.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Chronostutter', 'Lost Days', 'Sawtooth Loon', 'Fire Prophecy', 'Sifter Wurm',
    'Grizzly Bears', 'Hill Giant', 'Forest', 'Island'])
})

function table(library: string[] = [], theirLibrary: string[] = []) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    // The last card is the top of the library.
    mainDeck: (id === 1 ? library : theirLibrary).map((name, index) => copy(name, `library-${id}-${index}`, id)).reverse(),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const cast = (name: string, targets: any = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const put = (name: string, id: string, seatIndex = 0) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const enters = (name: string, id: string) => {
    put(name, id)
    const events = [{ type: 'permanent-entered', cardId: id, seatId: 1 }]
    return queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  }
  const answer = (seatId: number, choice: any) => {
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, choice)
    expect(response.ok, response.error).toBe(true)
  }
  // Library ids from the top down.
  const fromTop = (seatIndex = 0) => [...seats[seatIndex].mainDeck].reverse().map((card: any) => card.id)
  return { seats, state, copy, put, cast, enters, resolve, answer, fromTop }
}

describe('second from the top', () => {
  it("puts the target creature into its owner's library second from the top (Chronostutter)", () => {
    const game = table([], ['Forest', 'Island'])
    game.put('Hill Giant', 'giant', 1)
    game.cast('Chronostutter', { targetCardId: 'giant' })
    expect(game.fromTop(1)).toEqual(['library-2-0', 'giant', 'library-2-1'])
  })

  it('lets the owner choose second from the top or the bottom, then you create a Clue (Lost Days)', () => {
    const game = table([], ['Forest', 'Island'])
    game.put('Hill Giant', 'giant', 1)
    game.cast('Lost Days', { targetCardId: 'giant' })
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseOption', chooserSeatId: 2 })
    game.answer(2, { value: 'bottom' })
    expect(game.fromTop(1)).toEqual(['library-2-0', 'library-2-1', 'giant'])
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Clue'])
  })
})

describe('cards from your hand on the bottom of your library', () => {
  it('draws two, then puts two cards from your hand on the bottom in the order you choose (Sawtooth Loon)', () => {
    const game = table(['Forest', 'Island', 'Grizzly Bears'])
    game.seats[0].handCards.push(game.copy('Hill Giant', 'giant'))
    // Both enters triggers; resolve the draw-and-bottom one first (it is on top).
    expect(game.enters('Sawtooth Loon', 'loon')).toBe(2)
    if (!JSON.stringify(game.state.stack.at(-1)).includes('libraryBottom')) game.state.stack.reverse()
    game.resolve()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['giant', 'library-1-0', 'library-1-1'])
    game.answer(1, { cardIds: ['giant', 'library-1-0'] })
    game.answer(1, { values: ['giant', 'library-1-0'] })
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['library-1-1'])
    // The first card ordered is on the very bottom.
    expect(game.fromTop()).toEqual(['library-1-2', 'library-1-0', 'giant'])
  })

  it('draws only if you put a card on the bottom (Fire Prophecy)', () => {
    const yes = table(['Forest', 'Island'])
    yes.put('Grizzly Bears', 'bears', 1)
    yes.seats[0].handCards.push(yes.copy('Hill Giant', 'giant'))
    yes.cast('Fire Prophecy', { targetCardId: 'bears' })
    yes.answer(1, { cardIds: ['giant'] })
    expect(yes.seats[1].battlefieldCards.find((card: any) => card.id === 'bears')?.damageMarked ?? 3).toBe(3)
    expect(yes.seats[0].handCards.map((card: any) => card.id)).toEqual(['library-1-0'])
    expect(yes.fromTop()).toEqual(['library-1-1', 'giant'])

    const no = table(['Forest', 'Island'])
    no.put('Grizzly Bears', 'bears', 1)
    no.seats[0].handCards.push(no.copy('Hill Giant', 'giant'))
    no.cast('Fire Prophecy', { targetCardId: 'bears' })
    no.answer(1, { cardIds: [] })
    expect(no.seats[0].handCards.map((card: any) => card.id)).toEqual(['giant'])
    expect(no.fromTop()).toEqual(['library-1-0', 'library-1-1'])
  })
})

describe('revealing the top card', () => {
  it('scries 3, then reveals the top card and gains life equal to its mana value (Sifter Wurm)', () => {
    const game = table(['Hill Giant', 'Forest', 'Island', 'Grizzly Bears'])
    expect(game.enters('Sifter Wurm', 'wurm')).toBe(1)
    game.resolve()
    // Scry: one card to the bottom, the others kept on top.
    expect(resolveInspection(game.seats[0], ['top', 'top', 'bottom'], [0, 1, 2]).ok).toBe(true)
    delete game.state.pendingInspectionSeatId
    delete game.state.pendingInspectionStackObjectId
    game.resolve()
    // The revealed top card stays on top; you gain its mana value.
    const top = game.seats[0].mainDeck.at(-1)
    expect(game.fromTop()).toHaveLength(4)
    expect(game.seats[0].lifeTotal).toBe(20 + top.cmc)
    expect(game.state.stack).toEqual([])
  })
})
