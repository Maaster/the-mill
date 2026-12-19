import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TX5: pumps lasting until your next turn or indefinitely, and a
// created token that the next step acts on.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Bond of Revival', 'Riding the Dilu Horse', 'Leyline Invocation', 'Elemental Appeal', 'Forest',
    'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  let state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const game = {
    seats, copy, get state() { return state },
    cast(name: string, targets: any = {}, choices: any = {}) {
      const card = copy(name, 'spell', 1)
      seats[0].handCards.push(card)
      const result: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices)
      expect(result.ok, result.error).toBe(true)
      while (state.stack.length) {
        const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        expect(resolved.ok, resolved.error).toBe(true)
      }
    },
    nextTurn() { state = advanceTurnWithCombat(seats, state) },
    characteristics(id: string) {
      const card = seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
      return deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
    },
  }
  return game
}

describe('pump durations', () => {
  it('gives the returned creature haste until your next turn (Bond of Revival)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears', 1))
    game.cast('Bond of Revival', { targetCardId: 'bears' })
    expect(game.characteristics('bears').keywords).toContain('Haste')
    game.nextTurn()
    expect(game.state.activeSeatId).toBe(2)
    expect(game.characteristics('bears').keywords).toContain('Haste')
    game.nextTurn()
    expect(game.state.activeSeatId).toBe(1)
    expect(game.characteristics('bears').keywords).not.toContain('Haste')
  })

  it('pumps a creature indefinitely (Riding the Dilu Horse)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 1))
    game.cast('Riding the Dilu Horse', { targetCardId: 'bears' })
    game.nextTurn()
    game.nextTurn()
    expect(game.characteristics('bears')).toMatchObject({ power: 4, toughness: 4 })
    expect(game.characteristics('bears').keywords).toContain('Horsemanship')
  })
})

describe('remembered tokens', () => {
  it('puts X +1/+1 counters on the 0/0 Fractal it creates, which survives (Leyline Invocation, three lands)', () => {
    const game = table()
    for (const id of ['f1', 'f2', 'f3']) game.seats[0].battlefieldCards.push(game.copy('Forest', id, 1))
    game.cast('Leyline Invocation')
    const [fractal] = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Fractal')
    expect(fractal?.plusOneCounters).toBe(3)
    expect(game.characteristics(fractal.id)).toMatchObject({ power: 3, toughness: 3 })
  })

  it('gives the Elemental +7/+0 only when kicked (Elemental Appeal)', () => {
    const kicked = table()
    kicked.cast('Elemental Appeal', {}, { costs: { optional: ['kicker'] } })
    const [big] = kicked.seats[0].battlefieldCards.filter((card: any) => card.name === 'Elemental')
    expect(kicked.characteristics(big.id).power).toBe(14)
    const plain = table()
    plain.cast('Elemental Appeal')
    const [small] = plain.seats[0].battlefieldCards.filter((card: any) => card.name === 'Elemental')
    expect(plain.characteristics(small.id).power).toBe(7)
  })
})
