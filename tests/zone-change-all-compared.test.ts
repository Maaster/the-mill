import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC12: moving every object whose power, toughness or mana value compares
// with X (Displacement Wave, Scourge of Fleets, Nightmare Unmaking, Immortal
// Servitude), and the permanents a target player controls or owns (River's
// Rebuke, Hurkyl's Recall).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Displacement Wave', 'Scourge of Fleets', 'Nightmare Unmaking', 'Immortal Servitude',
    "River's Rebuke", "Hurkyl's Recall", 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Serra Angel', 'Sol Ring', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}, choices: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, cast, resolve, ids }
}

describe('moving all objects compared with X', () => {
  it('returns the nonland permanents with mana value X or less (Displacement Wave)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'my-bears'), game.copy('Hill Giant', 'my-giant'),
      game.copy('Island', 'my-island'))
    game.seats[1].battlefieldCards.push(game.copy('Llanowar Elves', 'their-elves', 2), game.copy('Sol Ring', 'their-ring', 2),
      game.copy('Serra Angel', 'their-angel', 2))
    game.cast('Displacement Wave', 'wave', {}, { xValue: 2 })
    game.resolve()
    expect(game.ids(game.seats[0].handCards)).toEqual(['my-bears'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-elves', 'their-ring'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['my-giant', 'my-island'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['their-angel'])
  })

  it('returns the opponents\' creatures with toughness at most your Islands (Scourge of Fleets)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Scourge of Fleets', 'scourge'), game.copy('Island', 'island-1'),
      game.copy('Island', 'island-2'), game.copy('Grizzly Bears', 'my-bears'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bears', 2), game.copy('Hill Giant', 'their-giant', 2))
    const event = { type: 'permanent-entered', cardId: 'scourge', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    game.resolve()
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-bears'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['their-giant'])
    expect(game.ids(game.seats[0].battlefieldCards)).toContain('my-bears')
  })

  it('exiles each creature with power greater than the cards in your hand (Nightmare Unmaking)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Island', 'hand-1'), game.copy('Island', 'hand-2'))
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'my-bears'), game.copy('Hill Giant', 'my-giant'))
    game.seats[1].battlefieldCards.push(game.copy('Serra Angel', 'their-angel', 2))
    game.cast('Nightmare Unmaking', 'unmaking', {}, { modeIndexes: [0] })
    game.resolve()
    expect(game.ids(game.seats[0].exileCards)).toEqual(['my-giant'])
    expect(game.ids(game.seats[1].exileCards)).toEqual(['their-angel'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['my-bears'])
  })

  it('returns each creature card with mana value exactly X (Immortal Servitude)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Llanowar Elves', 'elves'),
      game.copy('Hill Giant', 'giant'))
    game.cast('Immortal Servitude', 'servitude', {}, { xValue: 2, hybridManaPayments: ['white', 'white', 'black'] })
    game.resolve()
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bears'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['elves', 'giant', 'servitude'])
  })
})

describe('moving the permanents of a target player', () => {
  it('returns the nonland permanents the target player controls (River\'s Rebuke)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'my-bears'))
    // A creature of seat 1's that seat 2 controls goes to its owner's hand.
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'their-giant', 2), game.copy('Island', 'their-island', 2),
      game.copy('Llanowar Elves', 'borrowed-elves', 1))
    game.cast("River's Rebuke", 'rebuke', { targetSeatId: 2 })
    game.resolve()
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-giant'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['borrowed-elves'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['their-island'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['my-bears'])
  })

  it('returns the artifacts the target player owns, wherever they are (Hurkyl\'s Recall)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sol Ring', 'my-ring'), game.copy('Sol Ring', 'their-ring-here', 2))
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'their-ring', 2), game.copy('Hill Giant', 'their-giant', 2))
    game.cast("Hurkyl's Recall", 'recall', { targetSeatId: 2 })
    game.resolve()
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-ring', 'their-ring-here'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['my-ring'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['their-giant'])
  })
})
