import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TX3: "When this enters, if you cast it [from your hand], ..." (an
// intervening if on the permanent spell's own enters event).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Coal Stoker', 'Iridescent Tiger', 'Deathbringer Regent', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Seat 1 casts the card from hand, paying with the given mana.
  const cast = (name: string, mana: Record<string, number>) => {
    const card = copy(name, 'source', 1)
    seats[0].handCards.push(card)
    Object.assign(seats[0].manaCounters, mana)
    const result: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  // The card enters without being cast (put onto the battlefield).
  const put = (name: string) => {
    seats[0].battlefieldCards.push(copy(name, 'source', 1))
    const events = [{ type: 'permanent-entered', cardId: 'source', seatId: 1 }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  return { seats, state, copy, cast, put }
}

describe('enters, if you cast it', () => {
  it('adds {R}{R}{R} only when cast from your hand (Coal Stoker)', () => {
    const cast = table()
    cast.cast('Coal Stoker', { red: 4 })
    expect(cast.seats[0].manaCounters.red).toBe(3)
    const put = table()
    put.put('Coal Stoker')
    expect(put.seats[0].manaCounters.red).toBe(0)
  })

  it('adds {W}{U}{B}{R}{G} when cast, and nothing when put onto the battlefield (Iridescent Tiger)', () => {
    const cast = table()
    cast.cast('Iridescent Tiger', { red: 1, colorless: 4 })
    expect(cast.seats[0].manaCounters).toMatchObject({ white: 1, blue: 1, black: 1, red: 1, green: 1 })
    const put = table()
    put.put('Iridescent Tiger')
    expect(put.seats[0].manaCounters).toMatchObject({ white: 0, blue: 0, black: 0, red: 0, green: 0 })
  })

  it('destroys all other creatures with five others on the battlefield, cast from hand (Deathbringer Regent)', () => {
    const game = table()
    for (let index = 0; index < 5; index += 1) {
      game.seats[index % 2].battlefieldCards.push(game.copy('Grizzly Bears', `bears-${index}`, index % 2 + 1))
    }
    game.cast('Deathbringer Regent', { black: 2, colorless: 5 })
    expect(game.seats.flatMap((seat) => seat.battlefieldCards.map((card: any) => card.id))).toEqual(['source'])
    const four = table()
    for (let index = 0; index < 4; index += 1) four.seats[1].battlefieldCards.push(four.copy('Grizzly Bears', `bears-${index}`, 2))
    four.cast('Deathbringer Regent', { black: 2, colorless: 5 })
    expect(four.seats[1].battlefieldCards).toHaveLength(4)
  })
})
