import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "At the beginning of each (player's / opponent's) upkeep" (UK1): one event
// per upkeep, whose player is the active player ("that player").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Seizan, Perverter of Truth', 'Sheoldred, Whispering One', 'Verdant Force',
    'Grizzly Bears', 'Forest'])
})

function table(name: string) {
  const copy = (cardName: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  for (const seat of seats) for (let index = 0; index < 4; index += 1) seat.mainDeck.push(copy('Forest', `deck-${seat.id}-${index}`, seat.id))
  seats[0].battlefieldCards.push(copy(name, 'source', 1))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'upkeep',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  // The upkeep of `seatId` begins and its triggers resolve.
  const upkeep = (seatId: number) => {
    Object.assign(state, { activeSeatId: seatId, prioritySeatId: seatId })
    const events = [{ type: 'turn-upkeep-begins', seatId }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const choice = state.pendingKeywordChoice
        const option = (choice.options ?? choice.cardOptions ?? [])[0]
        const answered: any = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          choice.kind === 'chooseObjects' ? { cardIds: [option?.id ?? option?.cardId] } : { value: option?.id ?? option?.value })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, upkeep }
}

describe('each upkeep and each opponent\'s upkeep', () => {
  it('makes the player whose upkeep it is lose 2 life and draw two (Seizan)', () => {
    const game = table('Seizan, Perverter of Truth')
    game.upkeep(2)
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[1].handCards).toHaveLength(2)
    expect(game.seats[0].lifeTotal).toBe(20)
    game.upkeep(1)
    expect(game.seats[0].lifeTotal).toBe(18)
  })

  it('triggers in every upkeep for its controller (Verdant Force)', () => {
    const game = table('Verdant Force')
    game.upkeep(1)
    game.upkeep(2)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Saproling')).toHaveLength(2)
  })

  it('triggers only in an opponent\'s upkeep (Sheoldred, Whispering One)', () => {
    const game = table('Sheoldred, Whispering One')
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bear', 2))
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'mine', 1))
    game.upkeep(1)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('mine')
    expect(game.seats[1].battlefieldCards).toHaveLength(1)
    game.upkeep(2)
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
  })
})
