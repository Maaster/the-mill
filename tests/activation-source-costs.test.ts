import { beforeAll, describe, expect, it } from 'vitest'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Costs paid with the source itself (C3): {Q} (untap this), "Return this
// enchantment to its owner's hand", and "Sacrifice this creature".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Farmstead Gleaner', 'Attunement', 'Shattered Acolyte', 'Darksteel Relic', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: id === 1 ? 9 : 0 } }))
  for (let index = 0; index < 5; index += 1) seats[0].mainDeck.push(copy('Forest', `library-${index}`, 1))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const activate = (cardId: string, targetCardId?: string) => activateLandAbility(seats, state, 1, cardId, 0, targetCardId)
  const resolve = () => {
    while (state.stack.length) {
      const resolved = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, put, activate, resolve }
}

describe('costs paid with the source', () => {
  it('{Q}: untaps the tapped source, and needs it tapped (Farmstead Gleaner)', () => {
    const game = table()
    const gleaner = game.put(0, 'Farmstead Gleaner', 'gleaner')
    expect(game.activate('gleaner').ok).toBe(false)
    gleaner.rotation = 90
    const activated = game.activate('gleaner')
    expect(activated.ok, activated.error).toBe(true)
    expect(gleaner.rotation).toBe(0)
    game.resolve()
    expect(gleaner.plusOneCounters).toBe(1)
  })

  it('returns the source to its owner\'s hand as a cost (Attunement)', () => {
    const game = table()
    game.put(0, 'Attunement', 'attunement')
    const activated = game.activate('attunement')
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].battlefieldCards).toEqual([])
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['attunement'])
  })

  it('sacrifices the source as a cost (Shattered Acolyte)', () => {
    const game = table()
    game.put(0, 'Shattered Acolyte', 'acolyte')
    game.put(1, 'Darksteel Relic', 'relic')
    const activated = game.activate('acolyte', 'relic')
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['acolyte'])
    game.resolve()
    // Darksteel Relic is indestructible: it stays.
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['relic'])
  })
})
