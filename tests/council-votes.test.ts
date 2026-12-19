import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// VT1: will of the council and council's dilemma (701.38): starting with the
// caster, each player votes in turn order, then the votes are counted.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Tyrant's Choice", 'Lieutenants of the Guard', 'Grizzly Bears', 'Island'])
})

function table(players = 3) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = Array.from({ length: players }, (_, index) => index + 1).map((id) => ({ id, resumeToken: `seat-${id}`,
    lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  // Seat 2 is the active player and casts; seat 3 votes next, then seat 1.
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const vote = (order: [number, string][]) => {
    for (const [seatId, value] of order) {
      const decision = state.pendingKeywordChoice.decision
      expect(decision).toMatchObject({ type: 'chooseOption', chooserSeatId: seatId })
      const response: any = resolvePendingKeywordChoice(seats, state, seatId, { value })
      expect(response.ok, response.error).toBe(true)
    }
  }
  return { seats, state, copy, vote }
}

function castTyrantsChoice(game: ReturnType<typeof table>) {
  const spell = game.copy("Tyrant's Choice", 'spell', 2)
  game.seats[1].handCards.push(spell)
  const response: any = castSpell(game.seats, game.state, 2, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
  expect(response.ok, response.error).toBe(true)
  expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
}

describe('will of the council', () => {
  it('votes starting with the caster; a tie goes to torture (Tyrant\'s Choice)', () => {
    const game = table()
    castTyrantsChoice(game)
    expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.label)).toEqual(['Death', 'Torture'])
    // Out of turn order: seat 1 can't vote before seat 2.
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'Death' }).ok).toBe(false)
    game.vote([[2, 'Death'], [3, 'Torture'], [1, 'Torture']])
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([16, 20, 16])
  })

  it('has each opponent sacrifice a creature when death gets more votes (Tyrant\'s Choice)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears-1', 1))
    game.seats[2].battlefieldCards.push(game.copy('Grizzly Bears', 'bears-3', 3))
    castTyrantsChoice(game)
    game.vote([[2, 'Death'], [3, 'Death'], [1, 'Torture']])
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.seats[2].battlefieldCards).toHaveLength(0)
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 20, 20])
  })
})

describe("council's dilemma", () => {
  it('counts each choice\'s votes (Lieutenants of the Guard)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Lieutenants of the Guard', 'lieutenants', 2))
    const event = { type: 'permanent-entered', cardId: 'lieutenants', seatId: 2 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    game.vote([[2, 'Strength'], [3, 'Numbers'], [1, 'Strength']])
    const lieutenants = game.seats[1].battlefieldCards.find((card: any) => card.id === 'lieutenants')
    expect(lieutenants.plusOneCounters).toBe(2)
    expect(game.seats[1].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name)).toEqual(['Soldier'])
  })
})
