import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import '../server/engine/index.mjs'
import { arePartnerCommanders, getBattlefieldTriggeredAbilities, getCardSpellDefinition, isSupportedKeywordOnlyAbility } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CO5: "Choose a creature at random, then destroy the rest." (Last One
// Standing), "Choose a creature at random. You gain control of that creature
// until end of turn. Untap it. It gains haste until end of turn. Then destroy
// all other creatures." (The Nipton Lottery); and the Choose a Background
// commanders whose imports now run (Wilson, Refined Grizzly).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Last One Standing', 'The Nipton Lottery', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves',
    'Wilson, Refined Grizzly', 'Raised by Giants'])
})

afterEach(() => {
  vi.restoreAllMocks()
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string, seat: number, extra: any = {}) => {
    seats[seat - 1].battlefieldCards.push({ ...copy(name, id, seat), ...extra })
  }
  const cast = (name: string) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const result: any = resolveTopOfStack(seats, state)
    expect(result.ok, result.error).toBe(true)
    // Nobody is asked: the choice is random.
    expect(state.pendingKeywordChoice ?? null).toBeNull()
  }
  const ids = (seat: number) => seats[seat - 1].battlefieldCards.map((card: any) => card.id).sort()
  return { seats, state, permanent, cast, ids }
}

describe('choices at random (CO5)', () => {
  it('keeps the creature chosen at random and destroys the rest (Last One Standing)', () => {
    const game = table()
    game.permanent('Grizzly Bears', 'bears-1', 1)
    game.permanent('Hill Giant', 'giant-2', 2)
    game.permanent('Llanowar Elves', 'elves-2', 2)
    // The random pick: the last of the three options.
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    game.cast('Last One Standing')
    // Options in seat order (bears, giant, elves): the elves stay.
    expect(game.ids(1)).toEqual([])
    expect(game.ids(2)).toEqual(['elves-2'])
    expect(game.seats.flatMap((seat: any) => seat.graveyardCards.map((card: any) => card.id))
      .filter((id: string) => !id.startsWith('spell-')).sort()).toEqual(['bears-1', 'giant-2'])
  })

  it('takes the creature chosen at random, untaps it and gives it haste, then destroys the others (The Nipton Lottery)', () => {
    const game = table()
    game.permanent('Grizzly Bears', 'bears-1', 1)
    game.permanent('Hill Giant', 'giant-2', 2, { rotation: 90 })
    // Only the giant: the one option.
    game.seats[0].battlefieldCards = []
    game.cast('The Nipton Lottery')
    expect(game.ids(1)).toEqual(['giant-2'])
    const giant = game.seats[0].battlefieldCards[0]
    expect(giant.rotation).toBe(0)
    expect(deriveCardCharacteristics(giant, game.state.continuousEffects, game.seats, game.state).keywords).toContain('Haste')
  })

  it('destroys every other creature, whichever is chosen (The Nipton Lottery)', () => {
    const game = table()
    game.permanent('Grizzly Bears', 'bears-1', 1)
    game.permanent('Hill Giant', 'giant-2', 2)
    game.permanent('Llanowar Elves', 'elves-2', 2)
    vi.spyOn(Math, 'random').mockReturnValue(0)
    game.cast('The Nipton Lottery')
    // The first option is the bears (seat order); it stays, under your control.
    expect(game.ids(1)).toEqual(['bears-1'])
    expect(game.ids(2)).toEqual([])
  })

  it('treats Choose a Background as supported: the commander pairs with a Background (Wilson, Refined Grizzly)', () => {
    const wilson = cards.get('Wilson, Refined Grizzly')
    expect(isSupportedKeywordOnlyAbility(wilson, 'choose a background')).toBe(true)
    expect(arePartnerCommanders(wilson, cards.get('Raised by Giants'))).toBe(true)
    expect(arePartnerCommanders(wilson, cards.get('Grizzly Bears'))).toBe(false)
  })
})
