import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GT4: "Search your library for up to two creature cards with different
// names" (Shared Summons, Three Dreams, Deathbellow War Cry, Reach the
// Horizon, Begin the Invasion): after each card found, a card with the same
// name as one already found is no longer offered.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Shared Summons', 'Reach the Horizon', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Plains'])
})

function table(library: string[]) {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[0].mainDeck = library.map((name, index) => copy(name, `library-${index}`))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string) => {
    const spell = copy(name, `${name}-card`)
    seats[0].handCards.push(spell)
    const result: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const offered = () => [...(seats[0].pendingLandcycling?.candidateCardIds ?? [])].sort()
  const search = (cardId: string | null) => {
    const result: any = resolveLandcycling(seats[0], cardId, Math.random, false, state, seats)
    expect(result.ok, result.error).toBe(true)
    return result
  }
  return { seats, state, cast, offered, search }
}

describe('library searches for cards with different names (GT4)', () => {
  it('offers no second card with the name of the first (Shared Summons)', () => {
    const game = table(['Grizzly Bears', 'Grizzly Bears', 'Hill Giant', 'Forest'])
    game.cast('Shared Summons')
    expect(game.offered()).toEqual(['library-0', 'library-1', 'library-2'])
    expect(game.search('library-0')).toMatchObject({ moreChoices: true })
    // The other Grizzly Bears is no longer offered.
    expect(game.offered()).toEqual(['library-2'])
    game.search('library-2')
    expect(game.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['library-0', 'library-2'])
    expect(game.seats[0].pendingLandcycling).toBeFalsy()
  })

  it('ends the search when only cards with a name already found remain (Shared Summons)', () => {
    const game = table(['Grizzly Bears', 'Grizzly Bears', 'Forest'])
    game.cast('Shared Summons')
    game.search('library-1')
    expect(game.seats[0].pendingLandcycling).toBeFalsy()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['library-1'])
  })

  it('puts two basic lands with different names onto the battlefield tapped (Reach the Horizon)', () => {
    const game = table(['Forest', 'Forest', 'Plains'])
    game.cast('Reach the Horizon')
    game.search('library-0')
    expect(game.offered()).toEqual(['library-2'])
    game.search('library-2')
    expect(game.seats[0].battlefieldCards.map((card: any) => [card.id, card.rotation]).sort())
      .toEqual([['library-0', 90], ['library-2', 90]])
  })
})
