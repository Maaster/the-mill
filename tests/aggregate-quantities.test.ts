import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { getCounterProperty } from '../server/rules-state/rules-counters.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { evaluateQuantity } from '../server/engine/quantities.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// QA1: greatest, least, total and different values over the battlefield and
// other zones, filtered library and hand counts, and "divide by N", checked by
// number and on real cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Golden Ratio', 'Recursive Recruitment', 'Rush of Knowledge', 'Sudden Insight', 'Kin-Tree Invocation',
    'Grizzly Bears', 'Llanowar Elves', 'Craw Wurm', 'Sol Ring', 'Lightning Bolt', 'Forest', 'Island', 'Ancient Brontodon'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6, 7, 8].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 5, black: 5, red: 0, green: 5, colorless: 5 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatIndex: number, zone: string, ...names: string[]) => names.map((name, index) => {
    const entry = copy(name, `${zone}-${seatIndex}-${seats[seatIndex][zone].length}-${index}`, seatIndex + 1)
    seats[seatIndex][zone].push(entry)
    return entry
  })
  const value = (quantity: unknown) => evaluateQuantity({ seats, turnState: state,
    stackObject: { controllerSeatId: 1, sourceCardId: 'none' }, events: [] }, quantity)
  const cast = (name: string) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities) as any
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, state, put, value, cast }
}

const yours = (filter: object = {}) => ({ ...filter, controller: 'you' })

describe('aggregate quantities', () => {
  it('reads current values on the battlefield and printed ones in graveyards, libraries and hands', () => {
    const game = table()
    const [bears] = game.put(0, 'battlefieldCards', 'Grizzly Bears', 'Llanowar Elves', 'Sol Ring', 'Forest')
    game.put(1, 'battlefieldCards', 'Craw Wurm')
    const creatures = yours({ types: ['Creature'] })
    const battlefield = (op: string, of?: string, where: object = creatures) =>
      game.value({ aggregate: { op, ...(of ? { of } : {}), zones: ['battlefield'], where } })
    expect(battlefield('greatest', 'power')).toBe(2)
    expect(battlefield('least', 'toughness')).toBe(1)
    expect(battlefield('total', 'toughness')).toBe(3)
    expect(battlefield('distinct', 'power')).toBe(2)
    // The opponent's Craw Wurm (6) doesn't count; a land's mana value 0 is a mana value.
    expect(battlefield('greatest', 'manaValue', yours())).toBe(2)
    expect(battlefield('distinct', 'manaValue', yours())).toBe(3)
    bears[getCounterProperty('+1/+1')] = 2
    expect(battlefield('greatest', 'power')).toBe(4)
    expect(battlefield('total', 'counters')).toBe(2)

    game.put(0, 'graveyardCards', 'Lightning Bolt', 'Forest', 'Craw Wurm')
    game.put(1, 'graveyardCards', 'Sol Ring', 'Ancient Brontodon')
    const graveyard = (op: string, of: string, players?: string, where?: object) =>
      game.value({ aggregate: { op, of, zones: ['graveyard'], ...(players ? { players } : {}), ...(where ? { where } : {}) } })
    expect(graveyard('distinct', 'manaValue', 'you')).toBe(3)
    expect(graveyard('distinct', 'manaValue', 'you', { not: { types: ['Land'] } })).toBe(2)
    expect(graveyard('distinct', 'cardTypes', 'you')).toBe(3)
    expect(graveyard('distinct', 'cardTypes')).toBe(4)
    expect(graveyard('greatest', 'power', 'you')).toBe(6)
    // "Creatures you control and creature cards in your graveyard": not the opponent's 9/9.
    expect(game.value({ aggregate: { op: 'greatest', of: 'power', zones: ['graveyard', 'battlefield'], where: creatures } })).toBe(6)

    game.put(0, 'mainDeck', 'Grizzly Bears')
    game.put(1, 'mainDeck', 'Craw Wurm')
    game.put(0, 'handCards', 'Forest', 'Lightning Bolt')
    expect(game.value({ aggregate: { op: 'count', zones: ['library'], players: 'you', where: { types: ['Creature'] } } })).toBe(1)
    expect(game.value({ aggregate: { op: 'count', zones: ['hand'], players: 'you', where: { types: ['Land'] } } })).toBe(1)
    // No objects: greatest is 0.
    expect(game.value({ aggregate: { op: 'greatest', of: 'power', zones: ['exile'] } })).toBe(0)
  })

  it('divides and rounds', () => {
    const game = table()
    expect(game.value({ divide: 11, by: 3, round: 'down' })).toBe(3)
    expect(game.value({ divide: 11, by: 10, round: 'up' })).toBe(2)
    expect(game.value({ divide: 0, by: 10, round: 'up' })).toBe(0)
  })

  it('puts a +1/+1 counter on each Cadet for every three cards in your graveyard when cast with flashback (Recursive Recruitment)', () => {
    const game = table()
    const spell = { ...structuredClone(cards.get('Recursive Recruitment')), id: 'recruitment', ownerSeatId: 1 }
    // Seven other cards stay in the graveyard while the spell is on the stack: two counters each (rounded down).
    game.put(0, 'graveyardCards', 'Forest', 'Forest', 'Island', 'Island', 'Lightning Bolt', 'Sol Ring', 'Grizzly Bears')
    game.seats[0].graveyardCards.push(spell)
    game.seats[0].manaCounters = { ...game.seats[0].manaCounters, colorless: 6 }
    const response = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, [],
      { sourceZone: 'graveyard' }) as any
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const cadets = game.seats[0].battlefieldCards.filter((entry: any) => entry.name === 'Cadet')
    expect(cadets).toHaveLength(2)
    expect(cadets.map((entry: any) => entry[getCounterProperty('+1/+1')] ?? 0)).toEqual([2, 2])
  })

  it('draws a card for each different power among creatures you control (Golden Ratio)', () => {
    const game = table()
    // Powers 2, 2, 1 (and the opponent's 6): two different powers.
    game.put(0, 'battlefieldCards', 'Grizzly Bears', 'Grizzly Bears', 'Llanowar Elves')
    game.put(1, 'battlefieldCards', 'Craw Wurm')
    game.cast('Golden Ratio')
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('draws cards equal to the greatest mana value among permanents you control (Rush of Knowledge)', () => {
    const game = table()
    game.put(0, 'battlefieldCards', 'Grizzly Bears', 'Sol Ring')
    game.put(1, 'battlefieldCards', 'Craw Wurm')
    game.cast('Rush of Knowledge')
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('draws a card for each different mana value among nonland cards in your graveyard (Sudden Insight)', () => {
    const game = table()
    // Mana values 1, 1, 2 and a land: two; the opponent's card doesn't count.
    game.put(0, 'graveyardCards', 'Lightning Bolt', 'Sol Ring', 'Grizzly Bears', 'Forest')
    game.put(1, 'graveyardCards', 'Craw Wurm')
    game.cast('Sudden Insight')
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('creates an X/X token for the greatest toughness among creatures you control (Kin-Tree Invocation)', () => {
    const game = table()
    game.put(0, 'battlefieldCards', 'Grizzly Bears', 'Llanowar Elves')
    game.put(1, 'battlefieldCards', 'Craw Wurm')
    game.cast('Kin-Tree Invocation')
    const token = game.seats[0].battlefieldCards.find((entry: any) => entry.isToken)
    expect(token).toBeTruthy()
    expect([Number(token.power), Number(token.toughness)]).toEqual([2, 2])
  })
})
