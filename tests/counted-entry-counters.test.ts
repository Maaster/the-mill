import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { applyPermanentsEnterTapped, getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KW5: entry counters counted or checked as the permanent enters (614.1c):
// "enters with a +1/+1 counter on it for each ...", "... X +1/+1 counters,
// where X is ...", "... if <condition>". The entering permanent itself is not
// counted.
const NAMES = ['Squad Captain', 'Golgari Grave-Troll', 'Prime Speaker Zegana', 'Bloodcrazed Paladin', 'Cryptborn Horror',
  'Voracious Wurm', 'Festerhide Boar', 'Cindering Cutthroat', 'Narnam Renegade', 'Hamlet Vanguard', 'Grunn, the Lonely King',
  'Grizzly Bears', 'Llanowar Elves', 'Raging Goblin', 'Mountain']
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
})

function table(turnState: Record<string, unknown> = {}) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, index) => ({ id: `library-${id}-${index}`, name: 'Library Card', ownerSeatId: id })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'postcombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], ...turnState }
  let next = 0
  const instance = (name: string, extra: Record<string, unknown> = {}) => ({ ...structuredClone(cards.get(name)),
    id: `${name}-${next++}`, ownerSeatId: 1, ...extra })
  const onBattlefield = (seatIndex: number, name: string, extra: Record<string, unknown> = {}) => {
    const permanent = { ...instance(name, extra), ownerSeatId: seatIndex + 1, rotation: 0, enteredTurnNumber: 1 }
    seats[seatIndex].battlefieldCards.push(permanent)
    return permanent
  }
  const inGraveyard = (seatIndex: number, name: string) => seats[seatIndex].graveyardCards.push(instance(name, { ownerSeatId: seatIndex + 1 }))
  const counters = (permanent: any) => permanent.plusOneCounters ?? 0
  const cast = (name: string, options: Record<string, unknown> = {}) => {
    const spell = { ...instance(name), id: 'spell' }
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, options)
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length) expect((resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    const permanent = seats[0].battlefieldCards.find((card: any) => card.id === 'spell')
    return { permanent, counters: counters(permanent),
      power: Number(deriveCardCharacteristics(permanent, state.continuousEffects, seats, state).power) }
  }
  // Put onto the battlefield without casting it.
  const putOntoBattlefield = (name: string) => {
    const permanent = { ...instance(name), id: 'put', rotation: 0, enteredTurnNumber: 2 }
    seats[0].battlefieldCards.push(permanent)
    applyPermanentsEnterTapped(seats, [{ type: 'permanent-entered', cardId: 'put', seatId: 1 }], state)
    return counters(permanent)
  }
  return { seats, state, cast, putOntoBattlefield, onBattlefield, inGraveyard }
}

describe('counted entry counters (KW5)', () => {
  it('Squad Captain counts the other creatures you control, not itself or an opponent\'s', () => {
    const game = table()
    game.onBattlefield(0, 'Grizzly Bears')
    game.onBattlefield(0, 'Llanowar Elves')
    game.onBattlefield(1, 'Raging Goblin')
    game.onBattlefield(0, 'Mountain')
    const captain = game.cast('Squad Captain')
    expect(captain.counters).toBe(2)
    expect(captain.power).toBe(Number(cards.get('Squad Captain').power) + 2)
    expect(table().cast('Squad Captain').counters).toBe(0)
  })

  it('Golgari Grave-Troll counts the creature cards in your graveyard, however it enters', () => {
    const game = table()
    game.inGraveyard(0, 'Grizzly Bears')
    game.inGraveyard(0, 'Llanowar Elves')
    game.inGraveyard(0, 'Mountain')
    game.inGraveyard(1, 'Raging Goblin')
    expect(game.cast('Golgari Grave-Troll').counters).toBe(2)
    const put = table()
    put.inGraveyard(0, 'Grizzly Bears')
    expect(put.putOntoBattlefield('Golgari Grave-Troll')).toBe(1)
  })

  it('Prime Speaker Zegana takes the greatest power among other creatures you control', () => {
    const game = table()
    game.onBattlefield(0, 'Grizzly Bears')
    game.onBattlefield(0, 'Llanowar Elves')
    game.onBattlefield(1, 'Squad Captain')
    expect(game.cast('Prime Speaker Zegana').counters).toBe(Number(cards.get('Grizzly Bears').power))
    expect(table().cast('Prime Speaker Zegana').counters).toBe(0)
  })

  it('Hamlet Vanguard gets two counters for each other nontoken Human you control', () => {
    const game = table()
    game.onBattlefield(0, 'Squad Captain')
    game.onBattlefield(0, 'Squad Captain', { isToken: true })
    game.onBattlefield(0, 'Grizzly Bears')
    expect(game.cast('Hamlet Vanguard').counters).toBe(2)
  })

  it('reads this turn\'s deaths, opponents\' life lost and your life gained', () => {
    expect(table({ creaturesDiedThisTurn: 3 }).cast('Bloodcrazed Paladin').counters).toBe(3)
    expect(table().cast('Bloodcrazed Paladin').counters).toBe(0)
    expect(table({ lifeLostBySeatThisTurn: { 1: 4, 2: 3 } }).cast('Cryptborn Horror', { hybridManaPayments: ['black', 'black'] }).counters).toBe(3)
    expect(table({ lifeGainedBySeatThisTurn: { 1: 5, 2: 2 } }).cast('Voracious Wurm').counters).toBe(5)
  })

  it('conditional counters: morbid, an opponent lost life, revolt', () => {
    expect(table({ creaturesDiedThisTurn: 1 }).cast('Festerhide Boar').counters).toBe(2)
    expect(table().cast('Festerhide Boar').counters).toBe(0)
    expect(table({ lifeLostBySeatThisTurn: { 2: 1 } }).cast('Cindering Cutthroat', { hybridManaPayments: ['black'] }).counters).toBe(1)
    expect(table({ lifeLostBySeatThisTurn: { 1: 3 } }).cast('Cindering Cutthroat', { hybridManaPayments: ['black'] }).counters).toBe(0)
    expect(table({ permanentLeftBattlefieldTurnBySeatId: { 1: 2 } }).cast('Narnam Renegade').counters).toBe(1)
    expect(table({ permanentLeftBattlefieldTurnBySeatId: { 2: 2 } }).cast('Narnam Renegade').counters).toBe(0)
    expect(table({ permanentLeftBattlefieldTurnBySeatId: { 1: 1 } }).cast('Narnam Renegade').counters).toBe(0)
  })

  it('Grunn, the Lonely King ("If Grunn was kicked") enters with five counters only when kicked', () => {
    expect(table().cast('Grunn, the Lonely King', { costs: { optional: ['kicker'] } }).counters).toBe(5)
    expect(table().cast('Grunn, the Lonely King').counters).toBe(0)
  })
})
