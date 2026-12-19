import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZS2: zone change choices: "you may return a creature card from your
// graveyard", "return up to two creature cards", "return three creatures you
// control", "return up to two lands you control", "put a creature you control
// on top of its owner's library".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Corpse Churn', 'Unseal the Necropolis', 'Dust Elemental', 'Kazandu Stomper',
    'Nulltread Gargantuan', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (zone: 'battlefieldCards' | 'graveyardCards', name: string, id: string) => {
    const card = copy(name, id)
    seats[0][zone].push(card)
    return card
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  const offered: string[][] = []
  // Cast from seat 1's hand and resolve everything; each choice takes `pick`
  // (the ids it chooses, from those offered).
  const cast = (name: string, pick: (options: string[]) => string[]) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    let events = response.events ?? []
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      let result: any
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision ?? state.pendingKeywordChoice
        const options = (decision.options ?? decision.candidates ?? []).map((option: any) => option.cardId ?? option.id ?? option.value)
        offered.push(options)
        result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? 1, { cardIds: pick(options) })
      } else {
        result = resolveTopOfStack(seats, state)
      }
      expect(result.ok, result.error).toBe(true)
      events = result.events ?? []
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  return { seats, state, put, ids, cast, offered }
}

describe('zone change choices', () => {
  it('may return a creature card after milling, or none (Corpse Churn)', () => {
    for (const take of [true, false]) {
      const game = table()
      game.put('graveyardCards', 'Grizzly Bears', 'bears')
      game.put('graveyardCards', 'Forest', 'gy-forest')
      game.cast('Corpse Churn', (options) => take ? ['bears'] : [])
      // Only the creature card is offered; the milled Forests are not.
      expect(game.offered[0]).toEqual(['bears'])
      expect(game.ids(game.seats[0].handCards)).toEqual(take ? ['bears'] : [])
      expect(game.seats[0].graveyardCards).toHaveLength(take ? 5 : 6)
    }
  })

  it('returns up to two creature cards (Unseal the Necropolis)', () => {
    const game = table()
    for (const id of ['bears-1', 'bears-2', 'bears-3']) game.put('graveyardCards', 'Grizzly Bears', id)
    game.cast('Unseal the Necropolis', (options) => options.slice(0, 2))
    expect(game.ids(game.seats[0].handCards)).toEqual(['bears-1', 'bears-2'])
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('bears-3')
    expect(game.seats[1].graveyardCards).toHaveLength(3)
  })

  it('returns three creatures you control, which may include itself (Dust Elemental)', () => {
    const game = table()
    game.put('battlefieldCards', 'Grizzly Bears', 'bears-1')
    game.put('battlefieldCards', 'Grizzly Bears', 'bears-2')
    game.cast('Dust Elemental', (options) => ['bears-1', 'bears-2', 'spell-Dust Elemental'].filter((id) => options.includes(id)))
    expect(game.ids(game.seats[0].handCards)).toEqual(['bears-1', 'bears-2', 'spell-Dust Elemental'])
    expect(game.seats[0].battlefieldCards).toEqual([])
  })

  it('returns up to two lands you control (Kazandu Stomper)', () => {
    const game = table()
    for (const id of ['forest-1', 'forest-2', 'forest-3']) game.put('battlefieldCards', 'Forest', id)
    game.cast('Kazandu Stomper', () => ['forest-1'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['forest-1'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['forest-2', 'forest-3', 'spell-Kazandu Stomper'])
  })

  it('puts a creature you control on top of its owner\'s library (Nulltread Gargantuan)', () => {
    const game = table()
    game.put('battlefieldCards', 'Grizzly Bears', 'bears')
    game.cast('Nulltread Gargantuan', () => ['bears'])
    // The library's top card is its last entry.
    expect(game.seats[0].mainDeck.at(-1)?.id).toBe('bears')
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['spell-Nulltread Gargantuan'])
  })
})
