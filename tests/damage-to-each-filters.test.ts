import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DX5: damage to each creature an event's player controls (Swathcutter Giant,
// Shockmaw Dragon, Scalding Salamander), and to each creature (and
// planeswalker) you don't control or dealt damage this turn (Immolating Gyre,
// Inflame).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Swathcutter Giant', 'Shockmaw Dragon', 'Scalding Salamander', 'Immolating Gyre', 'Inflame',
    'Grizzly Bears', 'Savannah Lions', 'Hill Giant', 'Birds of Paradise', 'Shock'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string) => {
    const spell = copy(name, `${name}-card`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
  }
  const trigger = (event: any) => queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const damage = () => Object.fromEntries(seats.flatMap((seat) => seat.battlefieldCards.map((card: any) => [card.id, card.damageMarked])))
  const graveyard = (seatId: number) => seats[seatId - 1].graveyardCards.map((card: any) => card.id).sort()
  return { seats, state, copy, put, cast, trigger, resolve, damage, graveyard }
}

describe('damage to each creature an event\'s player controls (DX5)', () => {
  it('damages only the creatures the defending player controls (Swathcutter Giant)', () => {
    const game = table()
    game.put(1, 'Swathcutter Giant', 'giant')
    game.put(1, 'Grizzly Bears', 'my-bears')
    game.put(2, 'Hill Giant', 'p2-giant')
    game.put(3, 'Hill Giant', 'p3-giant')
    game.put(3, 'Savannah Lions', 'p3-lions')
    game.state.step = 'declareAttackers'
    game.trigger({ type: 'creature-attacks', cardId: 'giant', seatId: 1, defenderSeatId: 3 })
    game.resolve()
    expect(game.damage()).toMatchObject({ 'giant': 0, 'my-bears': 0, 'p2-giant': 0, 'p3-giant': 1 })
    expect(game.graveyard(3)).toEqual(['p3-lions'])
  })

  it('damages only the defending player\'s creatures without flying, if you choose to (Scalding Salamander)', () => {
    const game = table()
    game.put(1, 'Scalding Salamander', 'salamander')
    game.put(2, 'Birds of Paradise', 'p2-birds')
    game.put(2, 'Hill Giant', 'p2-giant')
    game.state.step = 'declareAttackers'
    game.trigger({ type: 'creature-attacks', cardId: 'salamander', seatId: 1, defenderSeatId: 2 })
    game.resolve()
    const response: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.damage()).toMatchObject({ 'p2-birds': 0, 'p2-giant': 1 })
  })

  it('damages each creature the damaged player controls (Shockmaw Dragon)', () => {
    const game = table()
    game.put(1, 'Shockmaw Dragon', 'dragon')
    game.put(2, 'Hill Giant', 'p2-giant')
    game.put(3, 'Hill Giant', 'p3-giant')
    const event = { type: 'damage-dealt', sourceCardId: 'dragon', seatId: 1, targetSeatId: 2, amount: 4, combatDamage: true }
    game.trigger(event)
    game.resolve()
    expect(game.damage()).toMatchObject({ 'p2-giant': 1, 'p3-giant': 0, 'dragon': 0 })
  })
})

describe('damage to each creature you don\'t control, or dealt damage this turn (DX5)', () => {
  it('spares your creatures (Immolating Gyre)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Shock', 'shock-1', 1), game.copy('Shock', 'shock-2', 1))
    game.put(1, 'Grizzly Bears', 'my-bears')
    game.put(2, 'Grizzly Bears', 'p2-bears')
    game.put(3, 'Hill Giant', 'p3-giant')
    game.cast('Immolating Gyre')
    game.resolve()
    expect(game.damage()).toMatchObject({ 'my-bears': 0, 'p3-giant': 2 })
    expect(game.graveyard(2)).toEqual(['p2-bears'])
  })

  it('damages only creatures dealt damage this turn (Inflame)', () => {
    const game = table()
    game.put(2, 'Hill Giant', 'hurt-giant').damageMarked = 1
    game.seats[1].battlefieldCards[0].damagedTurnNumber = 2
    game.put(2, 'Grizzly Bears', 'p2-bears')
    game.cast('Inflame')
    game.resolve()
    expect(game.graveyard(2)).toEqual(['hurt-giant'])
    expect(game.damage()).toMatchObject({ 'p2-bears': 0 })
  })
})
