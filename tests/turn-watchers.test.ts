import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { changeLifeTotalForRules, sacrificePermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Turn watchers (W1): the life you gained this turn, whether you attacked this
// turn (Raid), and the creatures that died this turn.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Angelic Accord', 'Mardu Hordechief', 'Mahadi, Emporium Master', 'Defiling Daemogoth',
    'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  // Events go through trigger queuing, which also keeps the turn's watchers.
  const happen = (events: any[]) => {
    const queued = queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return queued
  }
  const endStep = () => happen([{ type: 'turn-end-step-begins', seatId: 1 }])
  return { seats, state, put, happen, endStep }
}

describe('turn watchers', () => {
  it('makes an Angel at end of turn only after you gained 4 life (Angelic Accord)', () => {
    const game = table()
    game.put(0, 'Angelic Accord', 'accord')
    const gain = (amount: number) => {
      const events: any[] = []
      changeLifeTotalForRules(game.seats, game.state, 1, amount, events)
      game.happen(events)
    }
    gain(3)
    expect(game.endStep()).toBe(0)
    gain(1)
    game.endStep()
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken === true).map((card: any) => card.name)).toEqual(['Angel'])
  })

  it('makes each opponent lose as much life as you gained this turn (Defiling Daemogoth)', () => {
    const game = table()
    game.put(0, 'Defiling Daemogoth', 'daemogoth')
    for (const amount of [2, 3]) {
      const events: any[] = []
      changeLifeTotalForRules(game.seats, game.state, 1, amount, events)
      game.happen(events)
    }
    // Life the opponent gained is theirs, not yours.
    const theirs: any[] = []
    changeLifeTotalForRules(game.seats, game.state, 2, 4, theirs)
    game.happen(theirs)
    game.endStep()
    expect(game.seats[1].lifeTotal).toBe(24 - 5)
  })

  it('Raid: makes a Warrior only if you attacked this turn (Mardu Hordechief)', () => {
    const quiet = table()
    quiet.put(0, 'Mardu Hordechief', 'chief')
    quiet.happen([{ type: 'permanent-entered', cardId: 'chief', seatId: 1 }])
    expect(quiet.seats[0].battlefieldCards.some((card: any) => card.isToken === true)).toBe(false)

    const raid = table()
    raid.put(0, 'Grizzly Bears', 'bear')
    raid.state.step = 'declareAttackers'
    raid.state.combatPhaseNumber = 1
    expect(declareAttacker(raid.seats, raid.state, 1, 'bear', 2).ok).toBe(true)
    raid.state.step = 'postcombatMain'
    raid.put(0, 'Mardu Hordechief', 'chief')
    raid.happen([{ type: 'permanent-entered', cardId: 'chief', seatId: 1 }])
    expect(raid.seats[0].battlefieldCards.filter((card: any) => card.isToken === true).map((card: any) => card.name)).toEqual(['Warrior'])
  })

  it('makes a Treasure for each creature that died this turn (Mahadi, Emporium Master)', () => {
    const game = table()
    game.put(0, 'Mahadi, Emporium Master', 'mahadi')
    game.put(0, 'Grizzly Bears', 'bear-1')
    game.put(1, 'Grizzly Bears', 'bear-2')
    for (const id of ['bear-1', 'bear-2']) game.happen([sacrificePermanentForRules(game.seats, game.state, id)!.event])
    game.endStep()
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(2)
  })
})
