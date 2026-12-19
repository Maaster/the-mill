import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Attacking / blocking creatures", "creatures your opponents control" and
// "other creatures you control" in imported pump-all and counter-all effects (PA1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hold the Line', 'Army of Allah', 'Cower in Fear', 'Ridgescale Tusker',
    'Grizzly Bears', 'Llanowar Elves', 'Festergloom', 'Heroic Intervention', 'Typhoid Rats', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, seatId = 1) => {
    const card = copy(name, `spell-${name}`, seatId)
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), {},
      getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const stats = (card: any) => {
    const derived = deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
    return [derived.power, derived.toughness]
  }
  return { seats, state, copy, cast, resolve, stats }
}

describe('pump-all and counter-all filters', () => {
  it('pumps only blocking creatures (Hold the Line)', () => {
    const game = table()
    const attacker = game.copy('Grizzly Bears', 'attacker', 1)
    const blocker = game.copy('Grizzly Bears', 'blocker', 2)
    const idle = game.copy('Grizzly Bears', 'idle', 2)
    game.seats[0].battlefieldCards.push(attacker)
    game.seats[1].battlefieldCards.push(blocker, idle)
    Object.assign(game.state, { step: 'declareBlockers', activeSeatId: 1,
      attackers: [{ cardId: 'attacker', defenderSeatId: 2 }], blockers: [{ cardId: 'blocker', attackerId: 'attacker' }] })
    game.cast('Hold the Line', 2)
    expect(game.stats(blocker)).toEqual([9, 9])
    expect(game.stats(idle)).toEqual([2, 2])
    expect(game.stats(attacker)).toEqual([2, 2])
  })

  it('pumps only attacking creatures (Army of Allah)', () => {
    const game = table()
    const attacker = game.copy('Grizzly Bears', 'attacker', 1)
    const home = game.copy('Grizzly Bears', 'home', 1)
    game.seats[0].battlefieldCards.push(attacker, home)
    Object.assign(game.state, { step: 'declareBlockers', attackers: [{ cardId: 'attacker', defenderSeatId: 2 }], blockers: [] })
    game.cast('Army of Allah')
    expect(game.stats(attacker)).toEqual([4, 2])
    expect(game.stats(home)).toEqual([2, 2])
  })

  it('shrinks only the creatures opponents control (Cower in Fear)', () => {
    const game = table()
    const mine = game.copy('Llanowar Elves', 'mine', 1)
    const theirs = game.copy('Llanowar Elves', 'theirs', 2)
    game.seats[0].battlefieldCards.push(mine)
    game.seats[1].battlefieldCards.push(theirs)
    game.cast('Cower in Fear')
    expect(game.seats[0].battlefieldCards).toContain(mine)
    expect(game.seats[1].battlefieldCards).not.toContain(theirs)
  })

  it('puts a counter on each other creature you control (Ridgescale Tusker)', () => {
    const game = table()
    const tusker = game.copy('Ridgescale Tusker', 'tusker', 1)
    const mine = game.copy('Grizzly Bears', 'mine', 1)
    const theirs = game.copy('Grizzly Bears', 'theirs', 2)
    game.seats[0].battlefieldCards.push(tusker, mine)
    game.seats[1].battlefieldCards.push(theirs)
    const events = [{ type: 'permanent-entered', cardId: 'tusker', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolve()
    expect(getCounterAmount(mine, '+1/+1')).toBe(1)
    expect(getCounterAmount(tusker, '+1/+1')).toBe(0)
    expect(getCounterAmount(theirs, '+1/+1')).toBe(0)
  })

  it('shrinks only nonblack creatures (Festergloom; PA2)', () => {
    const game = table()
    const elf = game.copy('Llanowar Elves', 'elf', 2)
    const rats = game.copy('Typhoid Rats', 'rats', 2)
    game.seats[1].battlefieldCards.push(elf, rats)
    game.cast('Festergloom')
    expect(game.seats[1].battlefieldCards).toEqual([rats])
  })

  it('gives every permanent you control indestructible (Heroic Intervention; PA2)', () => {
    const game = table()
    const ring = game.copy('Sol Ring', 'ring', 1)
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    const theirs = game.copy('Grizzly Bears', 'theirs', 2)
    game.seats[0].battlefieldCards.push(ring, bear)
    game.seats[1].battlefieldCards.push(theirs)
    game.cast('Heroic Intervention')
    const keywords = (card: any) => deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state).keywords
    expect(keywords(ring)).toContain('Indestructible')
    expect(keywords(bear)).toContain('Hexproof')
    expect(keywords(theirs)).not.toContain('Indestructible')
  })
})
