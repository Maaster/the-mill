import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CX5: "Target player (opponent) reveals their hand and discards all <kind of>
// cards" (Amnesia, Trapfinder's Trick, Shatter Assumptions) and Tsabo's Decree
// (a chosen creature type: the creature cards of that type discarded, then the
// creatures of that type the target player controls destroyed).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Amnesia', "Trapfinder's Trick", 'Shatter Assumptions', "Tsabo's Decree", 'Island',
    'Lightning Bolt', 'Summoning Trap', 'Llanowar Elves', 'Elvish Mystic', 'Grizzly Bears', 'Sol Ring', 'Lightning Helix',
    'Pact of the Serpent'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const hand = (seat: number, name: string, id: string) => seats[seat - 1].handCards.push(copy(name, id, seat))
  const put = (seat: number, name: string, id: string) => seats[seat - 1].battlefieldCards.push(copy(name, id, seat))
  const cast = (name: string, targets: any, options: any = {}, answers: any[] = []) => {
    hand(1, name, name)
    const spell = seats[0].handCards.find((card: any) => card.id === name)
    const response: any = castSpell(seats, state, 1, name, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, options)
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        expect(resolvePendingKeywordChoice(seats, state, state.pendingKeywordChoice.chooserSeatId, answers.shift()).ok).toBe(true)
        continue
      }
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, hand, put, cast, ids }
}

describe('reveal and discard all cards of a kind', () => {
  it('discards all nonland cards (Amnesia)', () => {
    const game = table()
    game.hand(2, 'Island', 'island')
    game.hand(2, 'Lightning Bolt', 'bolt')
    game.hand(2, 'Grizzly Bears', 'bears')
    game.cast('Amnesia', { targetSeatId: 2 })
    expect(game.ids(game.seats[1].handCards)).toEqual(['island'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bears', 'bolt'])
  })

  it('discards all Trap cards (Trapfinder\'s Trick)', () => {
    const game = table()
    game.hand(2, 'Summoning Trap', 'trap')
    game.hand(2, 'Lightning Bolt', 'bolt')
    game.cast("Trapfinder's Trick", { targetSeatId: 2 })
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['trap'])
  })

  it('discards all multicolored cards, or all colorless nonland cards (Shatter Assumptions)', () => {
    const game = table()
    game.hand(2, 'Lightning Helix', 'helix')
    game.hand(2, 'Sol Ring', 'ring')
    game.hand(2, 'Island', 'island')
    game.cast('Shatter Assumptions', { targetSeatId: 2 }, { modeIndexes: [1] })
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['helix'])
    game.cast('Shatter Assumptions', { targetSeatId: 2 }, { modeIndexes: [0] })
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['helix', 'ring'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['island'])
  })

  it('discards the creature cards of the chosen type and destroys that player\'s creatures of it (Tsabo\'s Decree)', () => {
    const game = table()
    game.hand(2, 'Elvish Mystic', 'mystic-hand')
    game.hand(2, 'Grizzly Bears', 'bears-hand')
    game.put(2, 'Llanowar Elves', 'elves-2')
    game.put(2, 'Grizzly Bears', 'bears-2')
    // Your own Elf stays: only the target player's.
    game.put(1, 'Llanowar Elves', 'elves-1')
    game.cast("Tsabo's Decree", { targetSeatId: 2 }, {}, [{ value: 'Elf' }])
    expect(game.ids(game.seats[1].handCards)).toEqual(['bears-hand'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears-2'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['elves-2', 'mystic-hand'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['elves-1'])
  })

  it('has the target player draw and lose life for each creature of the chosen type they control (Pact of the Serpent)', () => {
    const game = table()
    game.put(2, 'Llanowar Elves', 'elves-2')
    game.put(2, 'Elvish Mystic', 'mystic-2')
    game.put(2, 'Grizzly Bears', 'bears-2')
    game.put(1, 'Llanowar Elves', 'elves-1')
    game.cast('Pact of the Serpent', { targetSeatId: 2 }, {}, [{ value: 'Elf' }])
    expect(game.seats[1].handCards).toHaveLength(2)
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].lifeTotal).toBe(20)
  })
})
