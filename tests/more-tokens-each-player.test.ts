import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LT6: the Wizard token ('0/1 black Wizard creature token with "Whenever you
// cast a noncreature spell, this token deals 1 damage to each opponent."'),
// Cadet tokens, X/X Ooze tokens, and "each player creates a Food token".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Mysidian Elder', 'Heartstring Puller', 'Gelatinous Genesis', 'Elephant-Mandrill',
    'Lightning Bolt', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const enter = (name: string, id: string) => {
    seats[0].battlefieldCards.push(copy(name, id))
    const events = [{ type: 'permanent-entered', cardId: id, seatId: 1 }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  const cast = (name: string, id: string, choices: any = {}, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const tokens = (seat: any, name: string) => seat.battlefieldCards.filter((card: any) => card.name === name)
  const traits = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  return { seats, state, copy, resolve, enter, cast, tokens, traits }
}

describe('Wizard, Cadet and Ooze tokens, and tokens for each player', () => {
  it('creates a Wizard that deals 1 damage to each opponent when you cast a noncreature spell (Mysidian Elder)', () => {
    const game = table()
    game.enter('Mysidian Elder', 'elder')
    const [wizard] = game.tokens(game.seats[0], 'Wizard')
    expect(game.traits(wizard)).toMatchObject({ power: 0, toughness: 1 })
    expect(game.traits(wizard).colors).toEqual(['B'])
    game.cast('Lightning Bolt', 'bolt', {}, { targetSeatId: 2 })
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 16, 19])
    game.cast('Grizzly Bears', 'bears')
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 16, 19])
  })

  it('creates a 2/2 colorless Wizard Soldier named Cadet (Heartstring Puller)', () => {
    const game = table()
    game.enter('Heartstring Puller', 'puller')
    const [cadet] = game.tokens(game.seats[0], 'Cadet')
    expect(game.traits(cadet)).toMatchObject({ power: 2, toughness: 2 })
    expect(game.traits(cadet).typeLine).toMatch(/Creature — Wizard Soldier/)
    expect(game.traits(cadet).colors).toEqual([])
  })

  it('creates X X/X green Oozes (Gelatinous Genesis, X = 2)', () => {
    const game = table()
    game.cast('Gelatinous Genesis', 'genesis', { xValue: 2 })
    const oozes = game.tokens(game.seats[0], 'Ooze')
    expect(oozes).toHaveLength(2)
    expect(game.traits(oozes[0])).toMatchObject({ power: 2, toughness: 2 })
  })

  it('gives each player a Food token (Elephant-Mandrill)', () => {
    const game = table()
    game.enter('Elephant-Mandrill', 'mandrill')
    expect(game.seats.map((seat) => game.tokens(seat, 'Food').length)).toEqual([1, 1, 1])
  })
})
