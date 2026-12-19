import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { moveCardToHand } from '../server/table/card-movement.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { chosenModeIndexes } from '../server/rules-triggers/targets.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EK1: "choose one that hasn't been chosen this turn —" (700.2). The modes
// chosen belong to the permanent as an object (400.7): a permanent that left
// the battlefield and came back may choose every mode again.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gala Greeters', 'Grizzly Bears', 'Unsummon', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  let entered = 0
  // Another creature enters under seat 1's control; returns the offered mode labels.
  const enter = () => {
    entered += 1
    const bears = copy('Grizzly Bears', `bears-${entered}`)
    seats[0].battlefieldCards.push(bears)
    const event = { type: 'permanent-entered', cardId: bears.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    return state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.name ?? option.label) ?? []
  }
  const choose = (index: string) => {
    const response: any = resolvePendingKeywordChoice(seats, state, 1, { cardIds: [index] })
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const greeters = () => seats[0].battlefieldCards.find((card: any) => card.id === 'greeters')
  const treasures = () => seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure').length
  seats[0].battlefieldCards.push(copy('Gala Greeters', 'greeters'))
  return { seats, state, copy, resolve, enter, choose, greeters, treasures }
}

describe("modes that haven't been chosen this turn (Gala Greeters)", () => {
  it('offers only the modes not chosen this turn, then none', () => {
    const game = table()
    expect(game.enter()).toEqual(['Put a +1/+1 counter on Gala Greeters.', 'Create a tapped Treasure token.', 'You gain 2 life.'])
    game.choose('2')
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.enter()).toEqual(['Put a +1/+1 counter on Gala Greeters.', 'Create a tapped Treasure token.'])
    game.choose('0')
    expect(game.greeters().plusOneCounters).toBe(1)
    // One mode left: chosen without asking.
    game.enter()
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    game.resolve()
    expect(game.treasures()).toBe(1)
    // Every mode was chosen: nothing more happens this turn.
    game.enter()
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    game.resolve()
    expect([game.seats[0].lifeTotal, game.greeters().plusOneCounters, game.treasures()]).toEqual([22, 1, 1])
    // On the next turn every mode can be chosen again.
    game.state.turnNumber = 3
    expect(game.enter()).toHaveLength(3)
  })

  it('treats a permanent that left the battlefield and returned as a new object (400.7)', () => {
    const game = table()
    game.enter()
    game.choose('2')
    expect(game.enter()).toHaveLength(2)
    game.choose('1')
    // Returned to its owner's hand (moved by the table) and put back.
    expect(moveCardToHand(game.seats, { id: 'greeters', targetSeatId: 1 }).ok).toBe(true)
    const card = game.seats[0].handCards.find((item: any) => item.id === 'greeters')
    expect(card.battlefieldExits).toBe(1)
    game.seats[0].handCards = game.seats[0].handCards.filter((item: any) => item !== card)
    game.seats[0].battlefieldCards.push(card)
    expect(game.enter()).toHaveLength(3)
  })

  it('counts one exit when a spell returns the permanent to its hand (Unsummon)', () => {
    const game = table()
    game.enter()
    game.choose('2')
    const unsummon = game.copy('Unsummon', 'unsummon')
    game.seats[0].handCards.push(unsummon)
    const cast: any = castSpell(game.seats, game.state, 1, unsummon.id, getCardSpellDefinition(unsummon),
      { targetCardId: 'greeters' }, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    const card = game.seats[0].handCards.find((item: any) => item.id === 'greeters')
    expect(card.battlefieldExits).toBe(1)
    expect(chosenModeIndexes(card, { scope: 'turn', key: card.chosenAbilityModes[0].key }, game.state).size).toBe(0)
  })

  it('keeps a "this game" record across turns, until the permanent leaves', () => {
    const card: any = { id: 'card', chosenAbilityModes: [{ key: 'ability', exits: 0, modes: [1, 3] }] }
    expect([...chosenModeIndexes(card, { scope: 'game', key: 'ability' }, { turnNumber: 9 })]).toEqual([1, 3])
    expect(chosenModeIndexes(card, { scope: 'game', key: 'other' }, { turnNumber: 9 }).size).toBe(0)
    card.battlefieldExits = 1
    expect(chosenModeIndexes(card, { scope: 'game', key: 'ability' }, { turnNumber: 9 }).size).toBe(0)
  })
})
