import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardAdventureSpellDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TT1: spell-cast triggers on where the spell was cast from ("from your
// graveyard", "from a graveyard") and on Adventures ("an Adventure spell",
// 715.3; "a creature spell that has an Adventure").
const BEAST = "Lovestruck Beast // Heart's Desire"
const VIRTUE = 'Virtue of Persistence // Locthwain Scorn'
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Secrets of the Dead', 'Ash Zealot', 'Storyteller Pixie', 'Edgewall Innkeeper',
    'Think Twice', 'Grizzly Bears', 'Island', BEAST, VIRTUE])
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
  const cast = (seatId: number, card: any, definition: any, extra: any = {}) => {
    const response: any = castSpell(seats, state, seatId, card.id, definition, {}, getBattlefieldTriggeredAbilities, extra)
    expect(response.ok, response.error).toBe(true)
  }
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const result: any = resolveTopOfStack(seats, state)
      expect(result.ok, result.error).toBe(true)
    }
  }
  const triggered = () => state.stack.filter((item: any) => item.kind !== 'spell')
  return { seats, state, copy, cast, resolveAll, triggered }
}

describe('cast-origin triggers', () => {
  it('draws for a spell cast from your graveyard, not from your hand (Secrets of the Dead)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Secrets of the Dead', 'secrets'))
    const fromHand = game.copy('Think Twice', 'think-hand')
    game.seats[0].handCards.push(fromHand)
    game.cast(1, fromHand, getCardSpellDefinition(fromHand))
    expect(game.triggered()).toHaveLength(0)
    game.resolveAll()
    const handBefore = game.seats[0].handCards.length
    const flashback = game.copy('Think Twice', 'think-graveyard')
    game.seats[0].graveyardCards.push(flashback)
    game.cast(1, flashback, getCardSpellDefinition(flashback), { sourceZone: 'graveyard' })
    expect(game.triggered()).toHaveLength(1)
    game.resolveAll()
    // Think Twice's draw and Secrets of the Dead's draw.
    expect(game.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it("deals 3 damage to the player who cast a spell from a graveyard (Ash Zealot)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Ash Zealot', 'zealot'))
    game.state.prioritySeatId = 2
    const flashback = game.copy('Think Twice', 'think-graveyard', 2)
    game.seats[1].graveyardCards.push(flashback)
    game.cast(2, flashback, getCardSpellDefinition(flashback), { sourceZone: 'graveyard' })
    expect(game.triggered()).toHaveLength(1)
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 17])
  })
})

describe('Adventure triggers', () => {
  const adventureIndex = (card: any) => card.card_faces.findIndex((face: any) => /\bAdventure\b/.test(face.type_line))
  // Locthwain Scorn (target creature gets -3/-3, you gain 2 life), cast as an Adventure.
  const castScorn = (game: ReturnType<typeof table>) => {
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'target-bears', 2))
    const virtue = game.copy(VIRTUE, 'virtue')
    game.seats[0].handCards.push(virtue)
    const response: any = castSpell(game.seats, game.state, 1, virtue.id,
      getCardAdventureSpellDefinition(virtue, adventureIndex(virtue)), { targetCardId: 'target-bears' },
      getBattlefieldTriggeredAbilities, { sourceZone: 'hand', adventureFaceIndex: adventureIndex(virtue) })
    expect(response.ok, response.error).toBe(true)
  }
  // Lovestruck Beast cast as a creature (the engine doesn't cast an Adventure
  // card's creature face yet): the spell-cast event of that spell.
  const castBeast = (game: ReturnType<typeof table>) => {
    const beast = game.copy(BEAST, 'beast')
    const spell = { id: 'beast-spell', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1, cardSnapshot: beast,
      instructions: [], targets: [] }
    game.state.stack.push(spell)
    const event = { type: 'spell-cast', seatId: 1, cardId: beast.id, sourceZone: 'hand', typeLine: beast.type_line,
      spellType: beast.type_line, stackObjectId: spell.id, stackObjectSnapshot: structuredClone(spell) }
    return queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
  }

  it('draws for an Adventure spell, not for a creature spell (Storyteller Pixie)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Storyteller Pixie', 'pixie'))
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].handCards.push(bears)
    game.cast(1, bears, getCardSpellDefinition(bears))
    expect(game.triggered()).toHaveLength(0)
    game.resolveAll()
    const handBefore = game.seats[0].handCards.length
    castScorn(game)
    expect(game.triggered()).toHaveLength(1)
    game.resolveAll()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it('draws for a creature spell that has an Adventure, not for an Adventure or another creature (Edgewall Innkeeper)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Edgewall Innkeeper', 'innkeeper'))
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].handCards.push(bears)
    game.cast(1, bears, getCardSpellDefinition(bears))
    expect(game.triggered()).toHaveLength(0)
    game.resolveAll()
    castScorn(game)
    expect(game.triggered()).toHaveLength(0)
    game.resolveAll()
    const handBefore = game.seats[0].handCards.length
    expect(castBeast(game)).toBe(1)
    const trigger = game.state.stack.pop()
    game.state.stack.length = 0
    game.state.stack.push(trigger)
    game.resolveAll()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })
})
