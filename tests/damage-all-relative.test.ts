import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SU6: "... and 1 damage to each creature that player controls", "each other
// creature (with the same controller)", "its power to each other creature and
// each opponent", "that much damage to each other opponent".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Radiating Lightning', "Chandra's Ignition", 'Hydra Omnivore', 'Chandra, Pyrogenius',
    'Fear, Fire, Foes!', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Jace Beleren'])
})

function table(players = 2) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = Array.from({ length: players }, (_, index) => index + 1).map((id) => ({ id, resumeToken: `seat-${id}`,
    lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId: number) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targets: any, choices: any = {}) => {
    const spell = copy(name, `${name}-spell`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const on = (seatId: number) => seats[seatId - 1].battlefieldCards.map((card: any) => card.id)
  return { seats, state, put, cast, resolveAll, on }
}

describe('damage to each creature relative to a target', () => {
  it("deals 3 to the target player and 1 to each creature that player controls (Radiating Lightning)", () => {
    const game = table()
    game.put('Llanowar Elves', 'their-elves', 2)
    game.put('Hill Giant', 'their-giant', 2)
    game.put('Llanowar Elves', 'my-elves', 1)
    game.cast('Radiating Lightning', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.on(2)).toEqual(['their-giant'])
    expect(game.seats[1].battlefieldCards[0].damageMarked).toBe(1)
    expect(game.on(1)).toEqual(['my-elves'])
  })

  it("has the target creature deal damage equal to its power to each other creature and each opponent (Chandra's Ignition)", () => {
    const game = table()
    const giant = game.put('Hill Giant', 'giant', 1)
    game.put('Grizzly Bears', 'their-bears', 2)
    game.put('Llanowar Elves', 'my-elves', 1)
    game.cast("Chandra's Ignition", { targetCardId: 'giant' })
    expect(game.on(1)).toEqual(['giant'])
    expect(giant.damageMarked).toBe(0)
    expect(game.on(2)).toEqual([])
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('deals 1 damage to each other creature with the same controller (Fear, Fire, Foes!)', () => {
    const game = table()
    game.put('Hill Giant', 'their-giant', 2)
    game.put('Grizzly Bears', 'their-bears', 2)
    const mine = game.put('Llanowar Elves', 'my-elves', 1)
    game.cast('Fear, Fire, Foes!', { targetCardId: 'their-giant' }, { xValue: 3 })
    expect(game.on(2)).toEqual(['their-bears'])
    expect(game.seats[1].battlefieldCards[0].damageMarked).toBe(1)
    expect(mine.damageMarked).toBe(0)
  })

  it('deals the combat damage to each other opponent (Hydra Omnivore)', () => {
    const game = table(4)
    game.put('Hydra Omnivore', 'hydra', 1)
    game.seats[1].lifeTotal = 12
    const event = { type: 'damage-dealt', sourceCardId: 'hydra', targetSeatId: 2, amount: 8, combatDamage: true }
    expect(queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 12, 12, 12])
  })

  it("deals 6 to a target planeswalker and each creature its controller controls (Chandra, Pyrogenius)", () => {
    const game = table()
    const chandra = game.put('Chandra, Pyrogenius', 'chandra', 1)
    chandra.numberCounter = 10
    const jace = game.put('Jace Beleren', 'jace', 2)
    jace.numberCounter = 3
    game.put('Hill Giant', 'their-giant', 2)
    game.put('Grizzly Bears', 'my-bears', 1)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'chandra', 2, 'jace')
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.on(2)).toEqual([])
    expect(game.on(1)).toContain('my-bears')
    expect(game.seats[1].lifeTotal).toBe(20)
  })
})
