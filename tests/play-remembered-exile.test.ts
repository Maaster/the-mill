import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MP1: "You may play that card <duration>" for cards the same ability exiled
// (grantPlayPermission), on real catalog cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Haste Magic', 'Hex Magic', 'Riverwheel Sweep', 'Grizzly Bears', 'Suntail Hawk', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6, 7, 8].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const game: any = { seats, copy }
  game.state = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [] }
  game.queue = (events: any[] = []) =>
    queueTriggeredAbilities(seats, game.state, events, getBattlefieldTriggeredAbilities(seats, events, game.state))
  game.settle = (events: any[] = []) => {
    game.queue(events)
    while (game.state.stack.length && !game.state.pendingKeywordChoice) {
      const result: any = resolveTopOfStack(seats, game.state)
      expect(result.ok, result.error).toBe(true)
      game.queue(result.events ?? [])
    }
  }
  game.cast = (seatId: number, card: any, choices: any = {}, options: any = {}) => {
    const response: any = castSpell(seats, game.state, seatId, card.id, getCardSpellDefinition(card), choices,
      getBattlefieldTriggeredAbilities, options)
    return response
  }
  // Pass priority (no combat: nobody attacks) until turn `turn` reaches `step`.
  game.runTo = (turn: number, step: string) => {
    for (let guard = 0; guard < 200 && !(game.state.turnNumber === turn && game.state.step === step); guard += 1) {
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        game.state = { ...game.state, damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] }
        continue
      }
      const result: any = passPriority(seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(result.ok, result.error).toBe(true)
      game.state = result.turnState ?? game.state
      game.settle(result.events ?? [])
    }
    expect([game.state.turnNumber, game.state.step]).toEqual([turn, step])
  }
  return game
}

// Seat 1 casts Haste Magic on its Bears; the top card of its library is a Hawk.
function hasteMagic(game: any) {
  game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
  game.seats[0].mainDeck.push(game.copy('Suntail Hawk', 'hawk'))
  const spell = game.copy('Haste Magic', 'haste-magic')
  game.seats[0].handCards.push(spell)
  const response = game.cast(1, spell, { targetCardId: 'bears' })
  expect(response.ok, response.error).toBe(true)
  game.settle(response.events ?? [])
  const hawk = game.seats[0].exileCards.find((card: any) => card.id === 'hawk')
  expect(hawk?.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'untilYourNextEndStep' })
  return hawk
}

describe('grantPlayPermission (MP1)', () => {
  it('Haste Magic: the exiled card can be cast until its controller\'s next end step begins', () => {
    const game = table()
    const hawk = hasteMagic(game)
    const response = game.cast(1, hawk, {}, { sourceZone: 'landImpulse' })
    expect(response.ok, response.error).toBe(true)
    // A second one, not cast: the permission ends as this turn's end step begins.
    const other = table()
    const kept = hasteMagic(other)
    other.runTo(2, 'endStep')
    expect(kept.landImpulsePermission).toBeUndefined()
    expect(other.cast(1, kept, {}, { sourceZone: 'landImpulse' }).ok).toBe(false)
  })

  it('Haste Magic cast during its controller\'s end step lasts until the next turn\'s end step', () => {
    const game = table()
    game.state.step = 'endStep'
    const hawk = hasteMagic(game)
    expect(hawk.landImpulsePermission.grantedAfterEndStep).toBe(true)
    // The opponent's turn 3 and its end step: still there.
    game.runTo(3, 'endStep')
    expect(hawk.landImpulsePermission).toBeDefined()
    // Seat 1's turn 4: castable in the main phase, gone at the end step.
    game.runTo(4, 'precombatMain')
    expect(hawk.landImpulsePermission).toBeDefined()
    game.runTo(4, 'endStep')
    expect(hawk.landImpulsePermission).toBeUndefined()
  })

  it('Hex Magic: exiles the hand, draws that many, and the exiled cards stay playable until the end of the next turn', () => {
    const game = table()
    const bears = game.copy('Grizzly Bears', 'hand-bears')
    const hawk = game.copy('Suntail Hawk', 'hand-hawk')
    const spell = game.copy('Hex Magic', 'hex-magic')
    game.seats[0].handCards.push(spell, bears, hawk)
    const response = game.cast(1, spell)
    expect(response.ok, response.error).toBe(true)
    game.settle(response.events ?? [])
    expect(game.seats[0].exileCards.map((card: any) => card.id).sort()).toEqual(['hand-bears', 'hand-hawk'])
    expect(game.seats[0].handCards).toHaveLength(2)
    for (const card of [bears, hawk]) {
      expect(card.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfNextTurn' })
    }
    // Through the opponent's turn 3 into seat 1's turn 4: still castable.
    game.runTo(4, 'precombatMain')
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 0 }
    const cast = game.cast(1, bears, {}, { sourceZone: 'landImpulse' })
    expect(cast.ok, cast.error).toBe(true)
    game.settle(cast.events ?? [])
    // After seat 1's turn 4 ends, the Hawk's permission is gone.
    game.runTo(5, 'precombatMain')
    expect(hawk.landImpulsePermission).toBeUndefined()
  })

  it('Riverwheel Sweep (CD1): exile the top two cards, choose one of them; only that one is playable until the end of the next turn', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    game.seats[0].mainDeck.push(game.copy('Suntail Hawk', 'hawk'), game.copy('Grizzly Bears', 'top-bears'))
    const spell = game.copy('Riverwheel Sweep', 'sweep')
    game.seats[0].handCards.push(spell)
    const response = game.cast(1, spell, { targetCardId: 'their-bears' }, { hybridManaPayments: ['blue', 'red', 'white'] })
    expect(response.ok, response.error).toBe(true)
    game.settle(response.events ?? [])
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    expect(game.seats[0].exileCards.map((card: any) => card.id).sort()).toEqual(['hawk', 'top-bears'])
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['hawk'] })
    expect(answered.ok, answered.error).toBe(true)
    game.settle(answered.events ?? [])
    const [hawk, bears] = ['hawk', 'top-bears'].map((id) => game.seats[0].exileCards.find((card: any) => card.id === id))
    expect(hawk.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfNextTurn' })
    expect(bears.landImpulsePermission).toBeUndefined()
    expect(game.seats[1].battlefieldCards[0]).toMatchObject({ id: 'their-bears', stunCounters: 3 })
  })
})
