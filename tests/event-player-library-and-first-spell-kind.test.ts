import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { recordSpellCast } from '../server/engine/cast-history.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TH5: digs in the library of the player a creature damaged or attacks (Raven
// Guild Master, Balshan Beguiler, Goblin Guide, Coral Fighters), and "whenever
// you cast your first <kind> spell each turn" (Tuvasa the Sunlit).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Raven Guild Master', 'Balshan Beguiler', 'Goblin Guide', 'Coral Fighters',
    'Tuvasa the Sunlit', 'Grizzly Bears', 'Forest', 'Pacifism'])
})

function table(source: string, library: string[] = []) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    // The top of the library is the end of the array.
    mainDeck: (id === 2 ? library : ['Grizzly Bears', 'Grizzly Bears']).map((name, index) => copy(name, `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].battlefieldCards.push(copy(source, 'source', 1))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (event: any) => queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  const resolve = () => {
    const result: any = resolveTopOfStack(seats, state)
    expect(result.ok, result.error).toBe(true)
  }
  const answer = (value: any) => {
    const result: any = resolvePendingKeywordChoice(seats, state, 1, value)
    expect(result.ok, result.error).toBe(true)
  }
  const ids = (cardsIn: any[]) => cardsIn.map((card: any) => card.id)
  return { seats, state, trigger, resolve, answer, ids }
}

const combatDamage = { type: 'damage-dealt', sourceCardId: 'source', targetSeatId: 2, amount: 2, combatDamage: true }

describe("the damaged or defending player's library", () => {
  it('exiles the top ten cards of the damaged player\'s library (Raven Guild Master)', () => {
    const game = table('Raven Guild Master', Array.from({ length: 12 }, () => 'Grizzly Bears'))
    game.state.step = 'combatDamage'
    game.trigger(combatDamage)
    game.resolve()
    expect(game.seats[1].exileCards).toHaveLength(10)
    expect(game.seats[1].mainDeck.map((card: any) => card.id)).toEqual(['deck-2-0', 'deck-2-1'])
    expect(game.seats[0].mainDeck).toHaveLength(2)
  })

  it('puts the one of the top two you choose into their graveyard (Balshan Beguiler)', () => {
    const game = table('Balshan Beguiler', ['Grizzly Bears', 'Forest', 'Pacifism'])
    game.state.step = 'combatDamage'
    game.trigger(combatDamage)
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    game.answer({ cardIds: ['deck-2-1'] })
    while (game.state.pendingKeywordChoice) game.answer({ cardIds: ['deck-2-2'] })
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['deck-2-1'])
    expect(game.ids(game.seats[1].mainDeck)).toEqual(['deck-2-0', 'deck-2-2'])
  })

  it('puts a revealed land into the defending player\'s hand, and nothing else (Goblin Guide)', () => {
    const land = table('Goblin Guide', ['Grizzly Bears', 'Forest'])
    land.trigger({ type: 'creature-attacks', cardId: 'source', seatId: 1, defenderSeatId: 2, targetSeatId: 2 })
    land.resolve()
    while (land.state.pendingKeywordChoice) land.answer({ cardIds: [] })
    expect(land.ids(land.seats[1].handCards)).toEqual(['deck-2-1'])
    expect(land.seats[0].handCards).toHaveLength(0)
    const spell = table('Goblin Guide', ['Forest', 'Grizzly Bears'])
    spell.trigger({ type: 'creature-attacks', cardId: 'source', seatId: 1, defenderSeatId: 2, targetSeatId: 2 })
    spell.resolve()
    while (spell.state.pendingKeywordChoice) spell.answer({ cardIds: ['deck-2-1'] })
    expect(spell.seats[1].handCards).toHaveLength(0)
    expect(spell.ids(spell.seats[1].mainDeck)).toEqual(['deck-2-0', 'deck-2-1'])
  })

  it('may put the top card of the defending player\'s library on the bottom (Coral Fighters)', () => {
    const game = table('Coral Fighters', ['Grizzly Bears', 'Forest'])
    game.trigger({ type: 'attacker-unblocked', cardId: 'source', seatId: 1, defenderSeatId: 2, targetSeatId: 2 })
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    game.answer({ cardIds: ['deck-2-1'] })
    while (game.state.pendingKeywordChoice) game.answer({ cardIds: [] })
    expect(game.ids(game.seats[1].mainDeck)).toEqual(['deck-2-1', 'deck-2-0'])
  })
})

describe('your first spell of a kind each turn', () => {
  it('draws only for your first enchantment spell each turn (Tuvasa the Sunlit)', () => {
    const game = table('Tuvasa the Sunlit')
    const cast = (id: string, name: string, typeLine: string) => {
      recordSpellCast(game.state, 1, { id, name, type_line: typeLine }, { typeLine, colors: [] })
      game.trigger({ type: 'spell-cast', cardId: id, cardName: name, typeLine, seatId: 1, spellNumberThisTurn: game.state.spellsCastThisTurn.length })
    }
    cast('bears', 'Grizzly Bears', 'Creature — Bear')
    expect(game.state.stack).toHaveLength(0)
    cast('pacifism', 'Pacifism', 'Enchantment — Aura')
    expect(game.state.stack).toHaveLength(1)
    // A second enchantment spell before the first trigger resolves doesn't trigger it, and the first still draws.
    cast('pacifism-2', 'Pacifism', 'Enchantment — Aura')
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})
