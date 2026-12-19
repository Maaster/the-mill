import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DU1: "reveal cards from the top of your library until you reveal a <kind
// of> card", the found card to a hand or the battlefield and the rest to the
// bottom in a random order, a graveyard, exile, or shuffled in.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Treasure Hunt', 'Mind Funeral', 'Polymorph', 'Clifftop Lookout', 'Hermit Druid',
    'Thicket Elemental', 'Forest', 'Island', 'Grizzly Bears', 'Hill Giant', 'Opt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // A library from the top card down (mainDeck keeps the top card last).
  const library = (seat: number, names: string[]) => {
    seats[seat - 1].mainDeck = names.map((name, index) => copy(name, `lib-${seat}-${index}-${name}`, seat)).reverse()
    seats[seat - 1].deckCount = names.length
  }
  const answers: any[] = []
  const resolveAll = () => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const answer = answers.shift()
        expect(answer, JSON.stringify(state.pendingKeywordChoice.decision)).toBeDefined()
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = [...(resolved.events ?? []), ...(performStateBasedActions(seats, state)?.events ?? [])]
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, extra)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const activate = (id: string) => {
    const activated: any = activateLandAbility(seats, state, 1, id, 0)
    expect(activated.ok, activated.error).toBe(true)
    resolveAll()
  }
  const names = (zone: any[]) => zone.map((card: any) => card.name)
  return { seats, state, copy, library, answers, cast, activate, names }
}

describe('reveal cards until a kind of card (DU1)', () => {
  it('puts every revealed card, the nonland one included, into your hand (Treasure Hunt)', () => {
    const game = table()
    game.library(1, ['Forest', 'Island', 'Opt', 'Forest'])
    game.cast('Treasure Hunt')
    expect(game.names(game.seats[0].handCards)).toEqual(['Forest', 'Island', 'Opt'])
    expect(game.names(game.seats[0].mainDeck)).toEqual(['Forest'])
  })

  it('mills the target opponent until four lands are revealed (Mind Funeral)', () => {
    const game = table()
    game.library(2, ['Forest', 'Opt', 'Island', 'Grizzly Bears', 'Forest', 'Island', 'Hill Giant', 'Forest'])
    game.cast('Mind Funeral', { targetSeatId: 2 })
    expect(game.seats[1].graveyardCards).toHaveLength(6)
    expect(game.names(game.seats[1].mainDeck).reverse()).toEqual(['Hill Giant', 'Forest'])
    expect(game.seats[0].graveyardCards.map((card: any) => card.name)).toEqual(['Mind Funeral'])
  })

  it('puts the whole library into the graveyard when fewer lands are found (Mind Funeral)', () => {
    const game = table()
    game.library(2, ['Forest', 'Opt', 'Island'])
    game.cast('Mind Funeral', { targetSeatId: 2 })
    expect(game.seats[1].graveyardCards).toHaveLength(3)
    expect(game.seats[1].mainDeck).toEqual([])
  })

  it('gives the destroyed creature\'s controller the first creature card and shuffles in the rest (Polymorph)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.library(2, ['Forest', 'Opt', 'Grizzly Bears', 'Island'])
    game.cast('Polymorph', { targetCardId: 'giant' })
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
    expect(game.names(game.seats[1].battlefieldCards)).toEqual(['Grizzly Bears'])
    expect(game.names(game.seats[1].mainDeck).sort()).toEqual(['Forest', 'Island', 'Opt'])
  })

  it('puts the first land onto the battlefield tapped and the rest on the bottom (Clifftop Lookout)', () => {
    const game = table()
    game.library(1, ['Opt', 'Grizzly Bears', 'Forest', 'Island'])
    game.cast('Clifftop Lookout')
    const forest = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Forest')
    expect(forest).toBeDefined()
    expect(forest.rotation).toBe(90)
    // Island stays on top; the two nonland cards are under it, at the bottom.
    expect(game.names(game.seats[0].mainDeck).at(-1)).toBe('Island')
    expect(game.names(game.seats[0].mainDeck).slice(0, 2).sort()).toEqual(['Grizzly Bears', 'Opt'])
  })

  it('puts a basic land into your hand and the other revealed cards into your graveyard (Hermit Druid)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Hermit Druid', 'druid'))
    game.library(1, ['Opt', 'Grizzly Bears', 'Island', 'Forest'])
    game.activate('druid')
    expect(game.names(game.seats[0].handCards)).toEqual(['Island'])
    expect(game.names(game.seats[0].graveyardCards).sort()).toEqual(['Grizzly Bears', 'Opt'])
    expect(game.names(game.seats[0].mainDeck)).toEqual(['Forest'])
  })

  it('reveals only if you choose to, then shuffles the rest in (Thicket Elemental, kicked)', () => {
    for (const reveal of [true, false]) {
      const game = table()
      game.library(1, ['Forest', 'Grizzly Bears', 'Island'])
      game.answers.push({ value: reveal ? 'yes' : 'no' })
      game.cast('Thicket Elemental', {}, { costs: { optional: ['kicker'] } })
      const bears = game.seats[0].battlefieldCards.some((card: any) => card.name === 'Grizzly Bears')
      expect(bears).toBe(reveal)
      expect(game.seats[0].mainDeck).toHaveLength(reveal ? 2 : 3)
    }
  })
})
