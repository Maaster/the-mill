import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { loadCommanderCardMap } from './support/game-fixtures'

// SG1: Sagas (714): chapter abilities, targeted chapters, and the sacrifice
// as a state-based action once the last chapter ability has left the stack (714.4).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['History of Benalia', 'Burn, Burn, Tree and Fern', 'The Eldest Reborn', 'Grizzly Bears'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const card: any = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0,
      x: 0, y: 0, enteredTurnNumber: 0 }
    seats[seatId - 1].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  // A lore counter and its chapter event (714.2c, 714.3b): the first as the Saga enters.
  const chapter = (saga: any, number: number) => {
    saga.loreCounters = number
    const events = [number === 1 ? { type: 'permanent-entered', cardId: saga.id, seatId: 1, chapterNumber: 1 }
      : { type: 'saga-chapter', cardId: saga.id, seatId: 1, chapterNumber: number }]
    return queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  }
  const resolve = () => {
    while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const onBattlefield = (card: any) => seats.some((seat) => seat.battlefieldCards.includes(card))
  return { seats, state, put, chapter, resolve, onBattlefield }
}

describe('Sagas (SG1)', () => {
  it('History of Benalia: two Knights, then Knights get +2/+1; sacrificed after chapter III resolves, not before', () => {
    const game = table()
    const saga = game.put(1, 'History of Benalia', 'saga')
    const knights = () => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Knight')
    expect(game.chapter(saga, 1)).toBe(1)
    game.resolve()
    expect(game.chapter(saga, 2)).toBe(1)
    game.resolve()
    expect(knights()).toHaveLength(2)
    expect(game.chapter(saga, 3)).toBe(1)
    // Chapter III is on the stack: the Saga stays (714.4).
    performStateBasedActions(game.seats, game.state)
    expect(game.onBattlefield(saga)).toBe(true)
    game.resolve()
    expect(deriveCardCharacteristics(knights()[0], game.state.continuousEffects, game.seats, game.state))
      .toMatchObject({ power: 4, toughness: 3 })
    performStateBasedActions(game.seats, game.state)
    expect(game.onBattlefield(saga)).toBe(false)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('saga')
  })

  it('Burn, Burn, Tree and Fern: chapter I targets a creature an opponent controls and deals 6 damage', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'mine')
    const theirs = game.put(2, 'Grizzly Bears', 'theirs')
    const saga = game.put(1, 'Burn, Burn, Tree and Fern', 'saga')
    expect(game.chapter(saga, 1)).toBe(1)
    expect(triggerTargetView(game.state)).toMatchObject({ kind: 'triggerTarget',
      candidateCards: [expect.objectContaining({ id: 'theirs' })] })
    expect((triggerTargetView(game.state) as any).candidateCards.map((card: any) => card.id)).not.toContain('mine')
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'theirs' }).ok).toBe(true)
    game.resolve()
    performStateBasedActions(game.seats, game.state)
    expect(game.onBattlefield(theirs)).toBe(false)
    expect(game.onBattlefield(saga)).toBe(true)
  })

  it('The Eldest Reborn: a final chapter with no legal target still ends the Saga', () => {
    const game = table()
    const saga = game.put(1, 'The Eldest Reborn', 'saga')
    game.chapter(saga, 3)
    game.resolve()
    performStateBasedActions(game.seats, game.state)
    expect(game.onBattlefield(saga)).toBe(false)
  })
})
