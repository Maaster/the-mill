import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B1B: grants to permanents you control (613.1f): "Creatures you control
// have ...", "Other Elves you control have ...", "Each creature you control
// with a counter on it has ...". Only the source's controller's permanents
// matching the group get the ability.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cryptolith Rite', 'Thranduil the Strategist', 'Elvish Warrior',
    'Rishkar, Peema Renegade', 'Dionus, Elvish Archdruid', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  }
  const put = (seatId: number, name: string, id: string) => {
    const card: any = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  return { seats, state, put, resolve, trigger }
}
const abilities = (card: any, seats: any[]) => getCardActivatedAbilities(card, seats)
const tapForMana = (game: any, cardId: string, color: string) => activateLandAbility(game.seats, game.state, 1, cardId, 0,
  undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, color) as any

describe('grants to permanents you control (B1B)', () => {
  it("Cryptolith Rite: your creatures tap for any color; an opponent's creature doesn't get it", () => {
    const game = table()
    game.put(1, 'Cryptolith Rite', 'rite')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const theirs = game.put(2, 'Grizzly Bears', 'their-bears')
    expect(abilities(bears, game.seats)).toHaveLength(1)
    expect(abilities(theirs, game.seats)).toHaveLength(0)
    const activated = tapForMana(game, 'bears', 'black')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(bears.rotation).toBe(90)
    expect(game.seats[0].manaCounters.black).toBe(1)
  })

  it('Thranduil the Strategist: other Elves you control tap for {G} or {U}; Thranduil and a non-Elf do not', () => {
    const game = table()
    const thranduil = game.put(1, 'Thranduil the Strategist', 'thranduil')
    const elf = game.put(1, 'Elvish Warrior', 'elf')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    expect(abilities(thranduil, game.seats)).toHaveLength(0)
    expect(abilities(bears, game.seats)).toHaveLength(0)
    expect(abilities(elf, game.seats)).toHaveLength(1)
    const activated = tapForMana(game, 'elf', 'blue')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].manaCounters.blue).toBe(1)
  })

  it('Rishkar, Peema Renegade: only a creature you control with a counter on it taps for {G}', () => {
    const game = table()
    game.put(1, 'Rishkar, Peema Renegade', 'rishkar')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    expect(abilities(bears, game.seats)).toHaveLength(0)
    bears.plusOneCounters = 1
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(abilities(bears, game.seats)).toHaveLength(1)
  })

  it('Dionus, Elvish Archdruid: an Elf you control becoming tapped on your turn untaps with a +1/+1 counter, once each turn', () => {
    const game = table()
    game.put(1, 'Dionus, Elvish Archdruid', 'dionus')
    const elf = game.put(1, 'Elvish Warrior', 'elf')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    bears.rotation = 90
    game.trigger([{ type: 'permanent-became-tapped', cardId: 'bears', seatId: 1 }])
    expect(bears.rotation).toBe(90)
    elf.rotation = 90
    game.trigger([{ type: 'permanent-became-tapped', cardId: 'elf', seatId: 1 }])
    expect(elf.rotation).toBe(0)
    expect(elf.plusOneCounters).toBe(1)
    elf.rotation = 90
    game.trigger([{ type: 'permanent-became-tapped', cardId: 'elf', seatId: 1 }])
    expect(elf.rotation).toBe(90)
  })
})
