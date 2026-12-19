import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TB1: "Target creature's owner puts it on their choice of the top or bottom
// of their library": the owner chooses (not the caster, not the controller).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Misleading Motes', 'Vanish from Sight', 'Grizzly Bears', 'Sol Ring', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    // The last card is the top of the library.
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targetCardId: string) => {
    const spell = copy(name, 'spell', 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId }, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const deck = (seat: any) => seat.mainDeck.map((card: any) => card.id)
  return { seats, state, copy, cast, deck }
}

describe("the owner puts it on the top or bottom of their library", () => {
  it('lets the owner put it on the bottom (Misleading Motes)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.cast('Misleading Motes', 'bears')
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseOption', chooserSeatId: 2 })
    // The caster can't answer for the owner.
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'top' }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'bottom' }).ok).toBe(true)
    expect(game.deck(game.seats[1])).toEqual(['bears', 'deck-2-1', 'deck-2-2', 'deck-2-3'])
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
  })

  it("asks the owner, not the controller, and uses the owner's library (Vanish from Sight)", () => {
    const game = table()
    // Seat 2 controls a Sol Ring that seat 1 owns.
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'ring', 1))
    game.cast('Vanish from Sight', 'ring')
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseOption', chooserSeatId: 1 })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'top' }).ok).toBe(true)
    // Then surveil 1 looks at that card: keep it on top.
    expect(game.seats[0].pendingInspection).toBe('surveil')
    expect(resolveInspection(game.seats[0], ['top'], [0]).ok).toBe(true)
    expect(game.deck(game.seats[0]).at(-1)).toBe('ring')
    expect(game.deck(game.seats[1])).toEqual(['deck-2-1', 'deck-2-2', 'deck-2-3'])
  })
})
