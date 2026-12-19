import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PZ4: limits on spells of a kind each turn, "<Type> spells as though they had
// flash", and alternative costs only on your turn / not on your turn.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ethersworn Canonist', 'Phyrexian Censor', 'Blur of Heroism', 'Force of Negation',
    'Mine Collapse', 'Opt', 'Ornithopter', 'Amateur Hero', 'Grizzly Bears', 'Mountain', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (seatId: number, name: string, id: string, targets: any = {}, choices: any = {}) => {
    const spell = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      choices) as any
  }
  return { seats, state, copy, cast }
}

describe('limits on spells of a kind each turn', () => {
  it('allows each player one nonartifact spell each turn (Ethersworn Canonist)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Ethersworn Canonist', 'canonist', 2))
    expect(game.cast(1, 'Opt', 'opt-1').ok).toBe(true)
    const refused = game.cast(1, 'Opt', 'opt-2')
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/Ethersworn Canonist/)
    // Artifact spells stay allowed, and another player has their own count.
    game.state.stack = []
    expect(game.cast(1, 'Ornithopter', 'thopter').ok).toBe(true)
    game.state.stack = []
    expect(game.cast(2, 'Opt', 'their-opt').ok).toBe(true)
    // The next turn starts a new count.
    game.state.turnNumber = 3
    game.state.spellsCastThisTurn = []
    game.state.stack = []
    expect(game.cast(1, 'Opt', 'opt-3').ok).toBe(true)
  })

  it('allows one non-Phyrexian spell each turn (Phyrexian Censor)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Phyrexian Censor', 'censor'))
    expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
    game.state.stack = []
    expect(game.cast(1, 'Opt', 'opt').ok).toBe(false)
  })
})

describe('spells of a type as though they had flash', () => {
  it('casts Hero spells at instant speed (Blur of Heroism)', () => {
    const game = table()
    game.state.step = 'beginCombat'
    expect(game.cast(1, 'Amateur Hero', 'early-hero').ok).toBe(false)
    game.seats[0].battlefieldCards.push(game.copy('Blur of Heroism', 'blur'))
    const response = game.cast(1, 'Amateur Hero', 'hero')
    expect(response.ok, response.error).toBe(true)
    game.state.stack = []
    expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
  })
})

describe("alternative costs on your turn or not on your turn", () => {
  it("exiles a blue card from your hand instead of the mana cost only when it's not your turn (Force of Negation)", () => {
    const game = table()
    game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    game.seats[1].handCards.push(game.copy('Island', 'land', 2), game.copy('Opt', 'blue-card', 2))
    expect(game.cast(1, 'Opt', 'opt').ok).toBe(true)
    const choices = { costs: { alternative: 0, payments: [{ cardIds: ['blue-card'] }] } }
    game.state.activeSeatId = 2
    expect(game.cast(2, 'Force of Negation', 'own-turn', { stackObjectId: game.state.stack[0].id }, choices))
      .toMatchObject({ ok: false, error: 'That alternative cost is not available.' })
    game.seats[1].handCards = game.seats[1].handCards.filter((card: any) => card.id !== 'own-turn')
    game.state.activeSeatId = 1
    const response = game.cast(2, 'Force of Negation', 'force', { stackObjectId: game.state.stack[0].id }, choices)
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['blue-card'])
  })

  it("sacrifices a Mountain instead of the mana cost only on your turn (Mine Collapse)", () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    game.seats[0].battlefieldCards.push(game.copy('Mountain', 'mountain'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    const choices = { costs: { alternative: 0, payments: [{ cardIds: ['mountain'] }] } }
    game.state.activeSeatId = 2
    expect(game.cast(1, 'Mine Collapse', 'early', { targetCardId: 'their-bears' }, choices))
      .toMatchObject({ ok: false, error: 'That alternative cost is not available.' })
    game.state.activeSeatId = 1
    const response = game.cast(1, 'Mine Collapse', 'collapse', { targetCardId: 'their-bears' }, choices)
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('mountain')
  })
})
