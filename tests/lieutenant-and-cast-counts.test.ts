import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PZ1: "as long as you control your commander" (Lieutenant), reductions with
// colored mana ("costs {2}{U} less") and counts of the spells of a kind cast
// this turn.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Thunderfoot Baloth', 'Grizzly Bears', 'Stormwing Entity', 'Opt', 'Hill Giant',
    'Traxos, Academy Guardian', 'Island', 'Vengevine', 'Delightful Discovery'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (seatId: number, name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
  }
  const pool = (seatId: number, mana: Record<string, number>) => {
    seats[seatId - 1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }
  return { seats, state, copy, cast, pool }
}

describe('Lieutenant', () => {
  it('gives the bonuses only while you control your own commander (Thunderfoot Baloth)', () => {
    const game = table()
    const commander = game.copy('Grizzly Bears', 'commander', 1)
    game.seats[0].commanderCard = commander
    game.seats[0].battlefieldCards.push(game.copy('Thunderfoot Baloth', 'baloth'), game.copy('Hill Giant', 'giant'))
    const stats = (id: string) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const seat = game.seats.find((entry) => entry.battlefieldCards.some((card: any) => card.id === id))
      const card = seat.battlefieldCards.find((entry: any) => entry.id === id)
      const derived = deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
      return { power: derived.power, toughness: derived.toughness, trample: derived.keywords.some((keyword: any) => /^trample$/i.test(keyword)) }
    }
    expect(stats('baloth')).toEqual({ power: 5, toughness: 5, trample: true })
    expect(stats('giant')).toEqual({ power: 3, toughness: 3, trample: false })
    game.seats[0].battlefieldCards.push(commander)
    expect(stats('baloth')).toEqual({ power: 7, toughness: 7, trample: true })
    expect(stats('giant')).toEqual({ power: 5, toughness: 5, trample: true })
    // The commander under an opponent's control doesn't count; neither does
    // an opponent's commander you control.
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'commander')
    game.seats[1].battlefieldCards.push(commander)
    expect(stats('baloth')).toEqual({ power: 5, toughness: 5, trample: true })
    game.seats[1].battlefieldCards = []
    const theirs = game.copy('Grizzly Bears', 'their-commander', 2)
    game.seats[1].commanderCard = theirs
    game.seats[0].battlefieldCards.push(theirs)
    expect(stats('baloth')).toEqual({ power: 5, toughness: 5, trample: true })
  })
})

describe('spells cast this turn and colored reductions', () => {
  it('costs {2}{U} less after you cast an instant or sorcery spell (Stormwing Entity)', () => {
    const game = table()
    game.pool(1, { blue: 2 })
    expect(game.cast(1, 'Stormwing Entity', 'early').ok).toBe(false)
    game.pool(1, { blue: 1 })
    expect(game.cast(1, 'Opt', 'opt').ok).toBe(true)
    game.state.stack = []
    // {3}{U}{U} less {2}{U}: {1}{U}, paid with two blue.
    game.pool(1, { blue: 2 })
    const response = game.cast(1, 'Stormwing Entity', 'stormwing')
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(0)
  })

  it("counts only the caster's spells of that kind (Traxos, Academy Guardian)", () => {
    const game = table()
    // An opponent's noncreature spell and your creature spell don't count.
    game.pool(2, { blue: 1 })
    expect(game.cast(2, 'Opt', 'their-opt').ok).toBe(true)
    game.state.stack = []
    game.pool(1, { green: 2 })
    expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
    game.state.stack = []
    game.pool(1, { blue: 2 })
    expect(game.cast(1, 'Traxos, Academy Guardian', 'traxos-early').ok).toBe(false)
    game.pool(1, { blue: 1 })
    expect(game.cast(1, 'Opt', 'opt').ok).toBe(true)
    game.state.stack = []
    // {3}{U} less {2}.
    game.pool(1, { blue: 2 })
    const response = game.cast(1, 'Traxos, Academy Guardian', 'traxos')
    expect(response.ok, response.error).toBe(true)
  })
})

describe('amounts that count the spells cast', () => {
  it('costs {1} less for each spell your opponents cast this turn (Delightful Discovery)', () => {
    const game = table()
    // Your own spell doesn't count; two opponent spells take off {2}.
    game.pool(1, { blue: 1 })
    expect(game.cast(1, 'Opt', 'my-opt').ok).toBe(true)
    game.pool(2, { blue: 2 })
    expect(game.cast(2, 'Opt', 'their-opt-1').ok).toBe(true)
    expect(game.cast(2, 'Opt', 'their-opt-2').ok).toBe(true)
    game.state.stack = []
    game.pool(1, { blue: 2 })
    expect(game.cast(1, 'Delightful Discovery', 'discovery-early').ok).toBe(false)
    game.pool(1, { blue: 3 })
    const response = game.cast(1, 'Delightful Discovery', 'discovery')
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(0)
  })
})

describe('cast triggers that count the spells cast', () => {
  it('triggers on the second creature spell you cast this turn, from the graveyard (Vengevine)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Vengevine', 'vengevine'))
    game.pool(1, { green: 4 })
    const vengevineTriggers = () => game.state.stack.filter((entry: any) => entry.sourceCardId === 'vengevine').length
      + (game.state.pendingTriggeredAbilities ?? []).filter((entry: any) => entry.sourceCardId === 'vengevine').length
    expect(game.cast(1, 'Grizzly Bears', 'bears-1').ok).toBe(true)
    expect(vengevineTriggers()).toBe(0)
    game.state.stack = []
    expect(game.cast(1, 'Grizzly Bears', 'bears-2').ok).toBe(true)
    expect(vengevineTriggers()).toBe(1)
  })
})
