import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { activateLandAbility, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LT3: "When this creature dies, put its counters on target creature you
// control" (Star Pupil): the counters it had as it last existed; and +2/+2
// counters (the Chimeras): +2/+2 each; "double the number of each kind of
// counter on target permanent" (Vorel of the Hull Clade, Gilder Bairn).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Star Pupil', 'Tin-Wing Chimera', 'Lead-Belly Chimera', 'Grizzly Bears', 'Vorel of the Hull Clade',
    'Gilder Bairn', 'Ajani Goldmane'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const find = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
  const traits = (id: string) => deriveCardCharacteristics(find(id), state.continuousEffects ?? [], seats, state)
  const kill = (id: string) => {
    find(id).damageMarked = 99
    const { events } = performStateBasedActions(seats, state) as any
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  }
  const answer = (value: string) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value })
    expect(answered.ok, answered.error).toBe(true)
  }
  return { seats, state, copy, resolve, find, traits, kill, answer }
}

describe('last-known counters and +2/+2 counters', () => {
  it('puts every counter Star Pupil had on the target creature you control', () => {
    const game = table()
    const pupil = game.copy('Star Pupil', 'pupil')
    pupil.plusOneCounters = 2
    pupil.counters = { oil: 1 }
    game.seats[0].battlefieldCards.push(pupil, game.copy('Grizzly Bears', 'bears'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    game.kill('pupil')
    const options = game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value) ?? []
    expect(options).toEqual(['bears'])
    game.answer('bears')
    game.resolve()
    const bears = game.find('bears')
    expect(getCounterAmount(bears, '+1/+1')).toBe(2)
    expect(getCounterAmount(bears, 'oil')).toBe(1)
    expect(game.traits('bears')).toMatchObject({ power: 4, toughness: 4 })
    expect(getCounterAmount(game.find('their-bears'), '+1/+1')).toBe(0)
  })

  it('puts a +2/+2 counter on the target Chimera, which gains flying (Tin-Wing Chimera)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Tin-Wing Chimera', 'tin-wing'), game.copy('Lead-Belly Chimera', 'lead-belly'))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'tin-wing', 0, 'lead-belly')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.find('tin-wing')).toBeUndefined()
    expect(getCounterAmount(game.find('lead-belly'), '+2/+2')).toBe(1)
    const traits = game.traits('lead-belly')
    expect(traits).toMatchObject({ power: 4, toughness: 4 })
    expect(traits.keywords).toEqual(expect.arrayContaining(['Flying', 'Trample']))
  })

  it('doubles each kind of counter on the target (Vorel of the Hull Clade)', () => {
    const game = table()
    const bears = game.copy('Grizzly Bears', 'bears')
    bears.plusOneCounters = 2
    bears.counters = { oil: 3 }
    game.seats[0].battlefieldCards.push(game.copy('Vorel of the Hull Clade', 'vorel'), bears)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'vorel', 0, 'bears')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(getCounterAmount(game.find('bears'), '+1/+1')).toBe(4)
    expect(getCounterAmount(game.find('bears'), 'oil')).toBe(6)
  })

  it('doubles a planeswalker\'s loyalty (Gilder Bairn)', () => {
    const game = table()
    const ajani = game.copy('Ajani Goldmane', 'ajani')
    ajani.numberCounter = 4
    const bairn = game.copy('Gilder Bairn', 'bairn')
    bairn.rotation = 90
    game.seats[0].battlefieldCards.push(bairn, ajani)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'bairn', 0, 'ajani', undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ['green'])
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.find('ajani').numberCounter).toBe(8)
    expect(game.find('ajani').loyaltyCounters).toBeUndefined()
  })
})
