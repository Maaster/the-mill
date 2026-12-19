import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TA3: "target player's life total becomes N" and "each player's life total
// becomes 1" (the player gains or loses the difference, 119.5), and "target
// creature's controller sacrifices it" / "enchanted creature's controller
// sacrifices it" (701.21a).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blessed Wind', 'Worldfire', 'Mercy Killing', 'Parasitic Implant', 'Hill Giant',
    'Grizzly Bears', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `library-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolve = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(8)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, id: string, targets: any = {}, choices: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const names = (seatId: number) => seats[seatId - 1].battlefieldCards.map((card: any) => card.name)
  return { seats, state, put, cast, resolve, names }
}

describe("a player's life total becoming a number", () => {
  it('makes a player lose or gain the difference (Blessed Wind)', () => {
    const game = table()
    game.seats[1].lifeTotal = 34
    game.cast('Blessed Wind', 'wind-1', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(20)
    // 119.5: they lost 14 life this turn.
    expect(game.state.lifeLostBySeatThisTurn?.[2]).toBe(14)
    game.seats[0].lifeTotal = 3
    game.cast('Blessed Wind', 'wind-2', { targetSeatId: 1 })
    expect(game.seats[0].lifeTotal).toBe(20)
    expect(game.state.lifeLostBySeatThisTurn?.[1] ?? 0).toBe(0)
  })

  it("exiles everything and makes each player's life total 1 (Worldfire)", () => {
    const game = table()
    game.put(1, 'Forest', 'forest')
    game.put(2, 'Hill Giant', 'giant')
    game.seats[1].handCards.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'in-hand', ownerSeatId: 2 })
    game.seats[1].lifeTotal = 7
    game.cast('Worldfire', 'worldfire')
    expect(game.names(1)).toEqual([])
    expect(game.names(2)).toEqual([])
    expect(game.seats[1].handCards).toEqual([])
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([1, 1])
  })
})

describe("a permanent's controller sacrificing it", () => {
  it("makes the target's controller sacrifice it and create tokens equal to its power (Mercy Killing)", () => {
    const game = table()
    game.put(2, 'Hill Giant', 'giant')
    game.cast('Mercy Killing', 'mercy', { targetCardId: 'giant' }, { hybridManaPayments: ['green'] })
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('giant')
    expect(game.names(2)).toEqual(['Elf Warrior', 'Elf Warrior', 'Elf Warrior'])
    expect(game.names(1)).toEqual([])
  })

  it("makes the enchanted creature's controller sacrifice it at your upkeep (Parasitic Implant)", () => {
    const game = table()
    game.state.step = 'upkeep'
    game.put(2, 'Grizzly Bears', 'bears')
    const implant = game.put(1, 'Parasitic Implant', 'implant')
    implant.attachedToCardId = 'bears'
    const event = { type: 'upkeep-begins', cardId: 'implant', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('bears')
    expect(game.names(1)).toContain('Phyrexian Myr')
  })
})
