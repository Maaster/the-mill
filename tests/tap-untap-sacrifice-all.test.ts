import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Tap / untap / sacrifice all <permanents>" (TA1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Deluge', 'Dramatic Reversal', 'Death Pit Offering', 'Grizzly Bears', 'Serra Angel',
    'Sol Ring', 'Forest'])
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
  const cast = (name: string) => {
    const card = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  return { seats, state, copy, cast, resolve }
}

describe('tap, untap and sacrifice all', () => {
  it('taps every creature without flying (Deluge)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 2)
    const angel = game.copy('Serra Angel', 'angel', 2)
    game.seats[1].battlefieldCards.push(bear, angel)
    game.cast('Deluge')
    expect(bear.rotation).toBe(90)
    expect(angel.rotation).toBe(0)
  })

  it('untaps your nonland permanents only (Dramatic Reversal)', () => {
    const game = table()
    const ring = game.copy('Sol Ring', 'ring', 1)
    const forest = game.copy('Forest', 'forest', 1)
    const theirs = game.copy('Sol Ring', 'theirs', 2)
    for (const card of [ring, forest, theirs]) card.rotation = 90
    game.seats[0].battlefieldCards.push(ring, forest)
    game.seats[1].battlefieldCards.push(theirs)
    game.cast('Dramatic Reversal')
    expect([ring.rotation, forest.rotation, theirs.rotation]).toEqual([0, 90, 90])
  })

  it('sacrifices every creature you control as it enters (Death Pit Offering)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'mine', 1), game.copy('Death Pit Offering', 'pit', 1))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'theirs', 2))
    const events = [{ type: 'permanent-entered', cardId: 'pit', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolve()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['pit'])
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['theirs'])
  })
})
