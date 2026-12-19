import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EB2: a card exiled from another player's hand "until <this> leaves the
// battlefield" returns to its owner's hand (610.3), and "search target
// player's library for up to N cards and exile them": you search that library.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Banisher Priest', 'Brain Maggot', 'Kitesail Freebooter', 'Murder', 'Denying Wind', 'Extract',
    "Life's Finale", 'Grizzly Bears', 'Opt', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const choose = (answer: Record<string, unknown>) => resolvePendingKeywordChoice(seats, state, 1, answer) as any
  const options = () => (state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, cast, resolve, choose, options, ids }
}

describe('a card exiled from a hand until the source leaves', () => {
  it('exiles the chosen nonland card and returns it to its owner\'s hand when the source dies (Brain Maggot)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Opt', 'their-opt', 2), game.copy('Forest', 'their-forest', 2),
      game.copy('Grizzly Bears', 'their-bears', 2))
    game.cast('Brain Maggot', 'maggot')
    game.resolve()
    // The only opponent is the target; then you choose from the revealed hand.
    if (game.state.pendingKeywordChoice?.decision?.type !== 'chooseObjects') {
      expect(game.choose({ value: '2' }).ok).toBe(true)
    }
    game.resolve()
    expect(game.options().sort()).toEqual(['their-bears', 'their-opt'])
    expect(game.choose({ cardIds: ['their-forest'] }).ok).toBe(false)
    const chosen = game.choose({ cardIds: ['their-opt'] })
    expect(chosen.ok, chosen.error).toBe(true)
    expect(game.ids(game.seats[1].exileCards)).toEqual(['their-opt'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-bears', 'their-forest'])

    game.cast('Murder', 'murder', { targetCardId: 'maggot' })
    game.resolve()
    expect(game.seats[1].exileCards).toHaveLength(0)
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-bears', 'their-forest', 'their-opt'])
    expect(game.seats[1].handCards.find((card: any) => card.id === 'their-opt').exiledWithCardId).toBeUndefined()
  })

  it('exiles nothing if the source left before the ability resolved (Kitesail Freebooter)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Opt', 'their-opt', 2), game.copy('Grizzly Bears', 'their-bears', 2))
    game.cast('Kitesail Freebooter', 'freebooter')
    game.resolve()
    if (game.state.pendingKeywordChoice?.decision?.type !== 'chooseObjects') {
      expect(game.choose({ value: '2' }).ok).toBe(true)
    }
    // The Freebooter dies with its trigger on the stack.
    game.cast('Murder', 'murder', { targetCardId: 'freebooter' })
    game.resolve()
    game.resolve()
    if (game.state.pendingKeywordChoice) {
      expect(game.options()).toEqual(['their-opt'])
      expect(game.choose({ cardIds: ['their-opt'] }).ok).toBe(true)
    }
    expect(game.seats[1].exileCards).toHaveLength(0)
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-bears', 'their-opt'])
  })
})

describe('a permanent exiled until a creature leaves', () => {
  it('returns when the creature source is destroyed (Banisher Priest)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.cast('Banisher Priest', 'priest')
    game.resolve()
    if (game.state.pendingKeywordChoice) expect(game.choose({ value: 'bears' }).ok).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1].exileCards)).toEqual(['bears'])
    game.cast('Murder', 'murder', { targetCardId: 'priest' })
    game.resolve()
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears'])
    expect(game.seats[1].exileCards).toHaveLength(0)
  })
})

describe("searching target player's library", () => {
  it('exiles up to seven cards you choose from their library, then they shuffle (Denying Wind)', () => {
    const game = table()
    game.seats[1].mainDeck.push(...Array.from({ length: 10 }, (_, index) => game.copy('Island', `their-${index}`, 2)))
    game.cast('Denying Wind', 'wind', { targetSeatId: 2 })
    game.resolve()
    expect(game.options()).toHaveLength(10)
    expect(game.choose({ cardIds: Array.from({ length: 8 }, (_, index) => `their-${index}`) }).ok).toBe(false)
    const chosen = game.choose({ cardIds: ['their-0', 'their-9', 'their-4'] })
    expect(chosen.ok, chosen.error).toBe(true)
    expect(game.ids(game.seats[1].exileCards)).toEqual(['their-0', 'their-4', 'their-9'])
    expect(game.seats[1].mainDeck).toHaveLength(7)
    expect(game.seats[0].exileCards).toHaveLength(0)
  })

  it('must find a card when the library has one (Extract)', () => {
    const game = table()
    game.seats[1].mainDeck.push(game.copy('Island', 'their-island', 2), game.copy('Opt', 'their-opt', 2))
    game.cast('Extract', 'extract', { targetSeatId: 2 })
    game.resolve()
    expect(game.choose({ cardIds: [] }).ok).toBe(false)
    expect(game.choose({ cardIds: ['their-island'] }).ok).toBe(true)
    expect(game.ids(game.seats[1].exileCards)).toEqual(['their-island'])
    expect(game.ids(game.seats[1].mainDeck)).toEqual(['their-opt'])
  })

  it("puts only creature cards into that player's graveyard, after destroying all creatures (Life's Finale)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'my-bears'))
    game.seats[1].mainDeck.push(game.copy('Island', 'their-island', 2), game.copy('Grizzly Bears', 'their-bears', 2))
    game.cast("Life's Finale", 'finale', { targetSeatId: 2 })
    game.resolve()
    expect(game.options()).toEqual(['their-bears'])
    expect(game.choose({ cardIds: ['their-bears'] }).ok).toBe(true)
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['finale', 'my-bears'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-bears'])
    expect(game.ids(game.seats[1].mainDeck)).toEqual(['their-island'])
  })
})
