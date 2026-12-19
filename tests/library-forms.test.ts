import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CQ2: a dig whose rest goes to the bottom in a random order (Militia
// Bugler), exiling cards until a nonland card and casting it free (Wanda's
// Vision), and library searches for X cards (Boundless Realms, Grow from the
// Ashes, Diabolic Revelation).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Militia Bugler', "Wanda's Vision", 'Boundless Realms', 'Grow from the Ashes',
    'Diabolic Revelation', 'Grizzly Bears', 'Savannah Lions', 'Serra Angel', 'Forest', 'Plains', 'Island', 'Lightning Bolt',
    'Revitalizing Repast // Old-Growth Grove'])
})

function table(library: string[] = []) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  // Listed top first; the library's last card is its top.
  seats[0].mainDeck = library.map((name, index) => copy(name, `library-${index}`)).reverse()
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const enter = (name: string, id: string) => {
    const permanent = copy(name, id)
    seats[0].battlefieldCards.push(permanent)
    const events = [{ type: 'permanent-entered', cardId: id, seatId: 1 }]
    expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))).toBe(1)
    resolve()
  }
  const cast = (name: string, id: string, choices: Record<string, unknown> = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, choices)
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const answer = (choice: any) => {
    const response: any = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(response.ok, response.error).toBe(true)
  }
  const search = (cardId: string | null) => {
    const result: any = resolveLandcycling(seats[0], cardId, Math.random, false, state, seats)
    expect(result.ok, result.error).toBe(true)
  }
  const ids = (list: any[]) => list.map((card) => card.id)
  return { seats, state, copy, enter, cast, answer, search, ids }
}

describe('a dig with the rest on the bottom of the library', () => {
  it('offers only creature cards with power 2 or less, then puts the rest on the bottom (Militia Bugler)', () => {
    const game = table(['Serra Angel', 'Grizzly Bears', 'Forest', 'Savannah Lions', 'Island'])
    game.enter('Militia Bugler', 'bugler')
    const decision = game.state.pendingKeywordChoice.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 1 })
    // Serra Angel's power is 4; the Forest isn't a creature.
    expect(decision.options.map((option: any) => option.id).sort()).toEqual(['library-1', 'library-3'])
    game.answer({ cardIds: ['library-1'] })
    expect(game.ids(game.seats[0].handCards)).toEqual(['library-1'])
    // The Island stays on top; the other three are on the bottom.
    expect(game.seats[0].mainDeck.at(-1).id).toBe('library-4')
    expect(game.ids(game.seats[0].mainDeck.slice(0, 3)).sort()).toEqual(['library-0', 'library-2', 'library-3'])
  })
})

describe('exiling cards until a nonland card', () => {
  // Wanda's Vision triggers on your second spell this turn.
  const secondSpell = (game: ReturnType<typeof table>) => {
    game.seats[0].battlefieldCards.push(game.copy("Wanda's Vision", 'vision'))
    const event = { type: 'spell-cast', seatId: 1, cardId: 'bolt', spellNumberThisTurn: 2 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }

  it("exiles the lands above the first nonland card and offers to cast it for free (Wanda's Vision)", () => {
    const game = table(['Forest', 'Plains', 'Grizzly Bears', 'Island'])
    secondSpell(game)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['library-0', 'library-1', 'library-2'])
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['library-3'])
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'castOffer', chooserSeatId: 1 })
    expect(decision.options).toEqual([expect.objectContaining({ id: 'library-2', free: true })])
    // Declining leaves the card in exile.
    game.answer({ value: 'decline' })
    expect(game.ids(game.seats[0].exileCards)).toContain('library-2')
  })

  it("stops at a modal double-faced card whose front face is an instant (Wanda's Vision)", () => {
    const game = table(['Forest', 'Revitalizing Repast // Old-Growth Grove', 'Grizzly Bears'])
    secondSpell(game)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['library-0', 'library-1'])
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['library-2'])
  })
})

describe('library searches for X cards', () => {
  it('searches for as many basic lands as you control lands, onto the battlefield tapped (Boundless Realms)', () => {
    const game = table(['Forest', 'Plains', 'Island', 'Lightning Bolt'])
    game.seats[0].battlefieldCards.push(game.copy('Forest', 'land-1'), game.copy('Island', 'land-2'))
    game.cast('Boundless Realms', 'realms')
    expect(game.seats[0].pendingLandcycling).toMatchObject({ destination: 'battlefieldTapped', searchRemaining: 2 })
    game.search('library-0')
    game.search('library-2')
    expect(game.seats[0].pendingLandcycling).toBeFalsy()
    const found = game.seats[0].battlefieldCards.filter((card: any) => card.id.startsWith('library-'))
    expect(found.map((card: any) => [card.id, card.rotation])).toEqual([['library-0', 90], ['library-2', 90]])
  })

  it('searches for one basic land, or two when kicked (Grow from the Ashes)', () => {
    const unkicked = table(['Forest', 'Plains'])
    unkicked.cast('Grow from the Ashes', 'grow')
    expect(unkicked.seats[0].pendingLandcycling.searchRemaining).toBeUndefined()
    unkicked.search('library-0')
    expect(unkicked.seats[0].pendingLandcycling).toBeFalsy()
    const kicked = table(['Forest', 'Plains'])
    kicked.cast('Grow from the Ashes', 'grow', { costs: { optional: ['kicker'] } })
    expect(kicked.seats[0].pendingLandcycling.searchRemaining).toBe(2)
  })

  it('searches for nothing and shuffles when X is 0 (Diabolic Revelation)', () => {
    const game = table(['Forest', 'Plains', 'Island'])
    game.cast('Diabolic Revelation', 'revelation', { xValue: 0 })
    expect(game.seats[0].pendingLandcycling).toBeFalsy()
    expect(game.seats[0].handCards).toEqual([])
    expect(game.seats[0].mainDeck).toHaveLength(3)
    const withX = table(['Forest', 'Plains', 'Island'])
    withX.cast('Diabolic Revelation', 'revelation', { xValue: 2 })
    expect(withX.seats[0].pendingLandcycling).toMatchObject({ destination: 'hand', searchRemaining: 2 })
  })
})
