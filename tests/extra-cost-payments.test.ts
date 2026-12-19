import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PM5: "you may sacrifice another creature or artifact / exile a land card
// from your graveyard / remove a +1/+1 counter from it. If you do, ...".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Kill-Zone Acrobat', 'Forgotten Harvest', 'Ingenious Prodigy', 'Grizzly Bears', 'Sol Ring',
    'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const queue = (event: Record<string, unknown>) =>
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  const answer = (type: string, response: Record<string, unknown>) => {
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type, chooserSeatId: 1 })
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, response)
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const put = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].battlefieldCards.push(card)
    return card
  }
  return { seats, state, copy, queue, resolve, answer, put }
}

describe('more "you may <cost>. If you do" costs (PM5)', () => {
  it('gives Kill-Zone Acrobat flying for sacrificing an artifact, and nothing when you decline', () => {
    const game = table()
    const acrobat = game.put('Kill-Zone Acrobat', 'acrobat')
    game.put('Sol Ring', 'ring')
    game.queue({ type: 'creature-attacks', cardId: 'acrobat', seatId: 1, defenderSeatId: 2 })
    game.resolve()
    game.answer('chooseObjects', { cardIds: ['ring'] })
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['ring'])
    expect(deriveCardCharacteristics(acrobat, game.state.continuousEffects, game.seats, game.state).keywords).toContain('Flying')
    const declined = table()
    const kept = declined.put('Kill-Zone Acrobat', 'acrobat')
    declined.put('Sol Ring', 'ring')
    declined.queue({ type: 'creature-attacks', cardId: 'acrobat', seatId: 1, defenderSeatId: 2 })
    declined.resolve()
    declined.answer('chooseObjects', { cardIds: [] })
    expect(declined.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['acrobat', 'ring'])
    expect(deriveCardCharacteristics(kept, declined.state.continuousEffects, declined.seats, declined.state).keywords).not.toContain('Flying')
  })

  it('exiles a land card from your graveyard to put a counter on the target (Forgotten Harvest)', () => {
    const game = table()
    game.put('Forgotten Harvest', 'harvest')
    const bears = game.put('Grizzly Bears', 'bears')
    game.seats[0].graveyardCards.push(game.copy('Forest', 'forest'), game.copy('Grizzly Bears', 'dead-bears'))
    game.queue({ type: 'upkeep-begins', cardId: 'harvest', seatId: 1 })
    // The trigger's target, then the graveyard card to exile (only the Forest qualifies).
    game.answer('chooseOption', { value: 'bears' })
    game.answer('chooseObjects', { cardIds: ['forest'] })
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(['forest'])
    expect(bears.plusOneCounters).toBe(1)
  })

  it('removes a +1/+1 counter from Ingenious Prodigy to draw a card', () => {
    const game = table()
    const prodigy = game.put('Ingenious Prodigy', 'prodigy')
    prodigy.plusOneCounters = 2
    game.queue({ type: 'upkeep-begins', cardId: 'prodigy', seatId: 1 })
    game.resolve()
    game.answer('yesNo', { value: 'yes' })
    expect(prodigy.plusOneCounters).toBe(1)
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})
