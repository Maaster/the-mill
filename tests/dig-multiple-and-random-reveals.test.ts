import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LR6: "a creature card and/or a land card from among them" (DigMultiple) and
// "reveals a card at random from their hand".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Benefaction of Rhonas', 'Gift of the Gargantuan', 'Ignite Memories',
    "Planeswalker's Mirth", 'Grizzly Bears', 'Hill Giant', 'Forest', 'Pacifism', 'Lightning Bolt', 'Dryad Arbor'])
})

afterEach(() => {
  vi.restoreAllMocks()
})

function table(library: string[] = []) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    // The last card is the top of the library.
    mainDeck: (id === 1 ? library : []).map((name, index) => copy(name, `library-${id}-${index}`, id)).reverse(),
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
  const decision = () => state.pendingKeywordChoice?.decision
  const answer = (choice: any) => {
    const response: any = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(response.ok, response.error).toBe(true)
  }
  const ids = (list: any[]) => list.map((card) => card.id)
  return { seats, state, copy, cast, resolve, decision, answer, ids }
}

describe('a creature card and/or a land card from among them', () => {
  it('offers one card of each kind; the rest go to the graveyard (Benefaction of Rhonas)', () => {
    // From the top: Bears, Pacifism, Hill Giant, Forest, Lightning Bolt.
    const game = table(['Grizzly Bears', 'Pacifism', 'Hill Giant', 'Forest', 'Lightning Bolt'])
    game.cast('Benefaction of Rhonas')
    expect(game.decision()).toMatchObject({ type: 'chooseObjects', prompt: 'You may choose a creature card to put into your hand.' })
    expect(game.decision().options.map((option: any) => option.id).sort()).toEqual(['library-1-0', 'library-1-2'])
    game.answer({ cardIds: ['library-1-2'] })
    expect(game.decision()).toMatchObject({ prompt: 'You may choose an enchantment card to put into your hand.' })
    expect(game.decision().options.map((option: any) => option.id)).toEqual(['library-1-1'])
    game.answer({ cardIds: ['library-1-1'] })
    expect(game.ids(game.seats[0].handCards).sort()).toEqual(['library-1-1', 'library-1-2'])
    expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['library-1-0', 'library-1-3', 'library-1-4', 'spell-Benefaction of Rhonas'].sort())
    expect(game.seats[0].mainDeck).toEqual([])
  })

  it('lets a card of both kinds count as one, and orders the rest on the bottom (Gift of the Gargantuan)', () => {
    // From the top: Dryad Arbor (a land creature), Forest, Lightning Bolt, Pacifism; Hill Giant below.
    const game = table(['Dryad Arbor', 'Forest', 'Lightning Bolt', 'Pacifism', 'Hill Giant'])
    game.cast('Gift of the Gargantuan')
    game.answer({ cardIds: ['library-1-0'] })
    // Dryad Arbor was chosen as the creature: the land choice offers the Forest only.
    expect(game.decision().options.map((option: any) => option.id)).toEqual(['library-1-1'])
    game.answer({ cardIds: ['library-1-1'] })
    expect(game.decision()).toMatchObject({ type: 'orderObjects' })
    game.answer({ values: ['library-1-3', 'library-1-2'] })
    expect(game.ids(game.seats[0].handCards).sort()).toEqual(['library-1-0', 'library-1-1'])
    // Hill Giant on top; Pacifism on the very bottom.
    expect([...game.seats[0].mainDeck].reverse().map((card: any) => card.id)).toEqual(['library-1-4', 'library-1-2', 'library-1-3'])
  })
})

describe('a card at random from their hand', () => {
  it("deals damage equal to the revealed card's mana value (Ignite Memories)", () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Grizzly Bears', 'bears', 2), game.copy('Hill Giant', 'giant', 2))
    // The second card of the hand is picked.
    vi.spyOn(Math, 'random').mockReturnValue(0.75)
    game.cast('Ignite Memories', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(16)
    expect(game.ids(game.seats[1].handCards)).toEqual(['bears', 'giant'])
  })

  it('does nothing more with an empty hand (Planeswalker\'s Mirth)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy("Planeswalker's Mirth", 'mirth'))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'mirth', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(20)
    game.seats[1].handCards.push(game.copy('Hill Giant', 'giant', 2))
    expect(activateLandAbility(game.seats, game.state, 1, 'mirth', 0, undefined, undefined, 2).ok).toBe(true)
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(24)
  })
})
