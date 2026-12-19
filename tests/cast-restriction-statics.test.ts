import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SC3: "<spells> can't be cast" for every player, "players can cast spells
// only during their own turns", "enchanted creature's controller can't cast
// creature spells" and "each player can't cast more than one noncreature
// spell each turn".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gaddock Teeg', 'Dosan the Falling Leaf', 'Brand of Ill Omen', 'Deafening Silence',
    'Divination', 'Opt', 'Lightning Bolt', 'Blaze', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mind Spring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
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

describe('cast restriction statics', () => {
  it("stops noncreature spells with mana value 4 or more or with {X} (Gaddock Teeg)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Gaddock Teeg', 'teeg', 2))
    const refused = game.cast(1, 'Mind Spring', 'spring', {}, { xValue: 1 })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/Gaddock Teeg/)
    expect(game.cast(1, 'Blaze', 'blaze', { targetSeatId: 2 }, { xValue: 1 }).ok).toBe(false)
    const response = game.cast(1, 'Divination', 'divination')
    expect(response.ok, response.error).toBe(true)
    game.state.stack = []
    expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
  })

  it("lets players cast spells only during their own turns (Dosan the Falling Leaf)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Dosan the Falling Leaf', 'dosan'))
    const refused = game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/Dosan/)
    const response = game.cast(1, 'Opt', 'opt')
    expect(response.ok, response.error).toBe(true)
  })

  it("stops the enchanted creature's controller from casting creature spells (Brand of Ill Omen)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.seats[0].battlefieldCards.push({ ...game.copy('Brand of Ill Omen', 'brand'), attachedToCardId: 'bears' })
    game.state.activeSeatId = 2
    expect(game.cast(2, 'Hill Giant', 'their-giant').ok).toBe(false)
    expect(game.cast(2, 'Opt', 'their-opt').ok).toBe(true)
    game.state.stack = []
    game.state.activeSeatId = 1
    expect(game.cast(1, 'Hill Giant', 'my-giant').ok).toBe(true)
  })

  it('allows one noncreature spell each turn per player (Deafening Silence)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Deafening Silence', 'silence'))
    expect(game.cast(1, 'Opt', 'opt-1').ok).toBe(true)
    const refused = game.cast(1, 'Opt', 'opt-2')
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/one noncreature spell/)
    // Another player's first noncreature spell is still allowed.
    expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
    game.state.stack = []
    expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
  })
})
