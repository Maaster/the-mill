import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LR2: explore (rule 701.44): "this creature explores", "target creature you
// control explores, then it explores again", and "whenever a creature you
// control explores".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cenote Scout', 'Over the Edge', 'Wildgrowth Walker', 'Grizzly Bears', 'Forest',
    'Lightning Bolt'])
})

function table(library: string[]) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    // The last card is the top of the library.
    mainDeck: library.map((name, index) => copy(name, `library-${id}-${index}`, id)).reverse(),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    return resolved
  }
  // As the server does once the inspection is answered: resume the stack object.
  const answerExplore = (placement: 'top' | 'graveyard') => {
    expect(seats[0].pendingInspection).toBe('explore')
    expect(resolveInspection(seats[0], [placement], [0]).ok).toBe(true)
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    if (state.stack.length) resolve()
  }
  const put = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].battlefieldCards.push(card)
    return card
  }
  const ids = (list: any[]) => list.map((card) => card.id)
  return { seats, state, copy, put, resolve, answerExplore, ids }
}

describe('explore', () => {
  it('puts a revealed land into your hand (Cenote Scout)', () => {
    const game = table(['Forest', 'Grizzly Bears'])
    const scout = game.put('Cenote Scout', 'scout')
    const events = [{ type: 'permanent-entered', cardId: 'scout', seatId: 1 }]
    expect(queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))).toBe(1)
    game.resolve()
    expect(game.seats[0].pendingInspection ?? null).toBeNull()
    expect(game.ids(game.seats[0].handCards)).toEqual(['library-1-0'])
    expect(getCounterAmount(scout, '+1/+1')).toBe(0)
  })

  it('puts a +1/+1 counter on the creature for a nonland card, which you may put into your graveyard (Cenote Scout)', () => {
    const game = table(['Lightning Bolt', 'Forest'])
    const scout = game.put('Cenote Scout', 'scout')
    const events = [{ type: 'permanent-entered', cardId: 'scout', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolve()
    game.answerExplore('graveyard')
    expect(getCounterAmount(scout, '+1/+1')).toBe(1)
    expect(game.ids(game.seats[0].graveyardCards)).toHaveLength(1)
    expect(game.seats[0].graveyardCards[0].name).toBe('Lightning Bolt')
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['library-1-1'])
  })

  it('explores twice with the target creature, and each explore triggers (Over the Edge, Wildgrowth Walker)', () => {
    const game = table(['Lightning Bolt', 'Forest'])
    const bears = game.put('Grizzly Bears', 'bears')
    const walker = game.put('Wildgrowth Walker', 'walker')
    const spell = game.copy('Over the Edge', 'spell')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' }, [],
      { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'bears' } } })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    // First explore: the Bolt; kept on top, it is revealed again by the second.
    game.answerExplore('top')
    game.answerExplore('graveyard')
    expect(getCounterAmount(bears, '+1/+1')).toBe(2)
    expect(game.seats[0].graveyardCards.map((card: any) => card.name)).toContain('Lightning Bolt')
    // Wildgrowth Walker triggered for each explore.
    while (game.state.stack.length) game.resolve()
    expect(getCounterAmount(walker, '+1/+1')).toBe(2)
    expect(game.seats[0].lifeTotal).toBe(26)
  })

  it("still explores when the creature has left the battlefield, with no counter (701.44c)", () => {
    const game = table(['Lightning Bolt', 'Forest'])
    game.put('Cenote Scout', 'scout')
    const events = [{ type: 'permanent-entered', cardId: 'scout', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    // The Scout leaves before its trigger resolves.
    game.seats[0].graveyardCards.push(game.seats[0].battlefieldCards.pop())
    game.resolve()
    game.answerExplore('graveyard')
    expect(game.seats[0].graveyardCards.map((card: any) => card.name)).toEqual(['Cenote Scout', 'Lightning Bolt'])
  })
})
