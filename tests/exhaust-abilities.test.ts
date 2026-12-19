import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KA6: exhaust abilities (702.177a): "Exhaust — <cost>: <effect>", activate
// each only once (a new object may again); they are exhaust abilities for
// "whenever you activate an exhaust ability" (Rangers' Refueler).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Camera Launcher', 'Prowcatcher Specialist', "Rangers' Refueler", 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const put = (name: string, id: string) => {
    const card = copy(name, id, 1)
    seats[0].battlefieldCards.push(card)
    return card
  }
  const activate = (card: any) => activateLandAbility(seats, state, 1, card.id, 0) as any
  return { seats, state, put, resolve, activate }
}

describe('exhaust abilities', () => {
  it('Prowcatcher Specialist\'s exhaust ability can be activated only once, even in a later turn', () => {
    const game = table()
    const specialist = game.put('Prowcatcher Specialist', 'specialist')
    const first = game.activate(specialist)
    expect(first.ok, first.error).toBe(true)
    game.resolve()
    expect(specialist.plusOneCounters).toBe(2)
    game.state.turnNumber += 1
    expect(game.activate(specialist).ok).toBe(false)
    expect(specialist.plusOneCounters).toBe(2)
  })

  it('a permanent that left and returned is a new object whose exhaust ability is unused again', () => {
    const game = table()
    const specialist = game.put('Prowcatcher Specialist', 'specialist')
    expect(game.activate(specialist).ok).toBe(true)
    game.resolve()
    destroyPermanentForRules(game.seats, game.state, specialist.id)
    const returned = game.seats[0].graveyardCards.find((card: any) => card.id === 'specialist')
    game.seats[0].graveyardCards = []
    game.seats[0].battlefieldCards.push(returned)
    const again = game.activate(returned)
    expect(again.ok, again.error).toBe(true)
  })

  it('Camera Launcher\'s exhaust ability makes Rangers\' Refueler draw a card', () => {
    const game = table()
    game.put("Rangers' Refueler", 'refueler')
    const launcher = game.put('Camera Launcher', 'launcher')
    const activated = game.activate(launcher)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(launcher.plusOneCounters).toBe(1)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name)).toEqual(['Thopter'])
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['deck-1-3'])
  })
})
