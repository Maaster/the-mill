import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CO1: choices made by each player (or by you, for each opponent) in turn:
// "for each opponent, choose a creature with the greatest power among
// creatures that player controls. Destroy those creatures" (Highcliff
// Felidar), "each opponent sacrifices a creature or planeswalker with the
// greatest mana value ..." (Soul Shatter), "Choose a nonland permanent you
// don't control, then each other player chooses ..." (Fortunate Few),
// "starting with you, each player may choose ..." (Druid of Purification),
// "starting with the next opponent in turn order, each player chooses ..."
// (Sadistic Shell Game).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Highcliff Felidar', 'Soul Shatter', 'Fortunate Few', 'Druid of Purification',
    'Sadistic Shell Game', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Forest', 'Serra Angel', 'Sol Ring',
    'Pacifism', 'Craw Wurm'])
})

function table(seatCount = 3) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = Array.from({ length: seatCount }, (_, index) => index + 1).map((id) => ({ id, resumeToken: `seat-${id}`,
    lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string, seat: number) => {
    seats[seat - 1].battlefieldCards.push(copy(name, id, seat))
  }
  // Answers each decision with the first answer listed for its chooser;
  // returns the decisions asked.
  const answerAll = (picks: Record<number, string[][]>) => {
    const asked: any[] = []
    let result: any = { ok: true }
    while (state.pendingKeywordChoice) {
      const decision = state.pendingKeywordChoice.decision
      asked.push(decision)
      const pick = picks[decision.chooserSeatId]?.shift() ?? []
      result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { cardIds: pick })
      expect(result.ok, result.error).toBe(true)
    }
    return asked
  }
  const cast = (name: string, picks: Record<number, string[][]>, seatId = 1) => {
    const spell = copy(name, `spell-${name}`, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    const response: any = castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const result: any = resolveTopOfStack(seats, state)
    expect(result.ok, result.error).toBe(true)
    return answerAll(picks)
  }
  const enters = (name: string, id: string, picks: Record<number, string[][]>) => {
    seats[0].battlefieldCards.push(copy(name, id, 1))
    const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))).toBe(1)
    const result: any = resolveTopOfStack(seats, state)
    expect(result.ok, result.error).toBe(true)
    return answerAll(picks)
  }
  const ids = (seat: number) => seats[seat - 1].battlefieldCards.map((card: any) => card.id).sort()
  const options = (decision: any) => decision.options.map((option: any) => option.id).sort()
  return { seats, state, permanent, cast, enters, ids, options }
}

describe('choices made in turn (CO1)', () => {
  it('chooses, for each opponent, a creature with the greatest power they control and destroys them (Highcliff Felidar)', () => {
    const game = table()
    game.permanent('Hill Giant', 'giant-1', 1)
    game.permanent('Grizzly Bears', 'bears-2', 2)
    game.permanent('Hill Giant', 'giant-2', 2)
    game.permanent('Hill Giant', 'giant-2b', 2)
    game.permanent('Llanowar Elves', 'elves-3', 3)
    const asked = game.enters('Highcliff Felidar', 'felidar', { 1: [['giant-2b']] })
    // You choose, among each opponent's creatures with the greatest power
    // only (ties offered); an opponent with one such creature isn't asked.
    expect(asked.map((decision) => [decision.chooserSeatId, game.options(decision)])).toEqual([[1, ['giant-2', 'giant-2b']]])
    expect(game.ids(1)).toEqual(['felidar', 'giant-1'])
    expect(game.ids(2)).toEqual(['bears-2', 'giant-2'])
    expect(game.ids(3)).toEqual([])
  })

  it('makes each opponent sacrifice a creature or planeswalker with the greatest mana value they control (Soul Shatter)', () => {
    const game = table()
    game.permanent('Craw Wurm', 'wurm-1', 1)
    game.permanent('Grizzly Bears', 'bears-2', 2)
    game.permanent('Serra Angel', 'angel-2', 2)
    game.permanent('Sol Ring', 'ring-2', 2)
    game.permanent('Grizzly Bears', 'bears-3', 3)
    game.permanent('Hill Giant', 'giant-3', 3)
    game.permanent('Hill Giant', 'giant-3b', 3)
    const asked = game.cast('Soul Shatter', { 3: [['giant-3']] })
    expect(asked.map((decision) => [decision.chooserSeatId, game.options(decision)])).toEqual([[3, ['giant-3', 'giant-3b']]])
    expect(game.ids(1)).toEqual(['wurm-1'])
    expect(game.ids(2)).toEqual(['bears-2', 'ring-2'])
    expect(game.ids(3)).toEqual(['bears-3', 'giant-3b'])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['angel-2'])
  })

  it('lets you, then each other player, keep a nonland permanent they don\'t control that wasn\'t chosen (Fortunate Few)', () => {
    const game = table()
    game.permanent('Grizzly Bears', 'bears-1', 1)
    game.permanent('Forest', 'forest-1', 1)
    game.permanent('Hill Giant', 'giant-2', 2)
    game.permanent('Sol Ring', 'ring-2', 2)
    game.permanent('Sol Ring', 'ring-3', 3)
    game.permanent('Llanowar Elves', 'elves-3', 3)
    // Seat 2 casts it on its turn: seat 2 chooses first, then seats 3 and 1.
    game.state.activeSeatId = 2
    const asked = game.cast('Fortunate Few', { 2: [['bears-1']], 3: [['giant-2']], 1: [['ring-3']] }, 2)
    expect(asked.map((decision) => decision.chooserSeatId)).toEqual([2, 3, 1])
    expect(game.options(asked[0])).toEqual(['bears-1', 'elves-3', 'ring-3'])
    // What was chosen already isn't offered again.
    expect(game.options(asked[1])).toEqual(['giant-2', 'ring-2'])
    expect(game.options(asked[2])).toEqual(['elves-3', 'ring-2', 'ring-3'])
    expect(game.ids(1)).toEqual(['bears-1', 'forest-1'])
    expect(game.ids(2)).toEqual(['giant-2'])
    expect(game.ids(3)).toEqual(['ring-3'])
  })

  it('destroys what each player chose, and each may choose nothing (Druid of Purification)', () => {
    const game = table()
    game.permanent('Sol Ring', 'ring-1', 1)
    game.permanent('Sol Ring', 'ring-2', 2)
    game.permanent('Pacifism', 'pacifism-3', 3)
    game.permanent('Grizzly Bears', 'bears-3', 3)
    const asked = game.enters('Druid of Purification', 'druid', { 1: [['ring-2']], 2: [[]], 3: [['ring-2']] })
    expect(asked.map((decision) => [decision.chooserSeatId, decision.min, decision.max])).toEqual([[1, 0, 1], [2, 0, 1], [3, 0, 1]])
    // Artifacts and enchantments you (the Druid's controller) don't control.
    expect(game.options(asked[0])).toEqual(['pacifism-3', 'ring-2'])
    expect(game.ids(1)).toEqual(['druid', 'ring-1'])
    expect(game.ids(2)).toEqual([])
    expect(game.ids(3)).toEqual(['bears-3', 'pacifism-3'])
  })

  it('starts with the next opponent in turn order and ends with you (Sadistic Shell Game)', () => {
    const game = table()
    game.permanent('Grizzly Bears', 'bears-1', 1)
    game.permanent('Grizzly Bears', 'bears-2', 2)
    game.permanent('Hill Giant', 'giant-2', 2)
    game.permanent('Hill Giant', 'giant-3', 3)
    game.permanent('Llanowar Elves', 'elves-3', 3)
    const asked = game.cast('Sadistic Shell Game', { 1: [['elves-3']], 2: [['giant-3']], 3: [['bears-2']] }, 1)
    expect(asked.map((decision) => decision.chooserSeatId)).toEqual([2, 3, 1])
    // Creatures the spell's controller doesn't control.
    expect(game.options(asked[0])).toEqual(['bears-2', 'elves-3', 'giant-2', 'giant-3'])
    expect(game.ids(1)).toEqual(['bears-1'])
    expect(game.ids(2)).toEqual(['giant-2'])
    expect(game.ids(3)).toEqual([])
  })
})
