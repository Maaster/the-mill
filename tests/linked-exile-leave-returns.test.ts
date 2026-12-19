import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { triggerTargetView } from './support/trigger-targets'

// ZN7: "When <this> leaves the battlefield, return the exiled card to the
// battlefield under its owner's control" (Oblivion Ring, Fiend Hunter,
// Wormfang Turtle): the exiled card is linked to its source (607.2a).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Oblivion Ring', 'Fiend Hunter', 'Wormfang Turtle', 'Disenchant', 'Murder', 'Sol Ring',
    'Grizzly Bears', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const answer = (value: any) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, value)
    expect(answered.ok, answered.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, cast, resolve, answer, ids }
}

describe('linked exile returned when its source leaves', () => {
  it('exiles a nonland permanent and returns it to its owner when Oblivion Ring leaves', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'their-ring', 2))
    game.seats[1].exileCards.push(game.copy('Grizzly Bears', 'other-exiled', 2))
    game.cast('Oblivion Ring', 'o-ring')
    game.resolve()
    expect(triggerTargetView(game.state)).toBeTruthy()
    game.answer({ value: 'their-ring' })
    game.resolve()
    expect(game.ids(game.seats[1].exileCards)).toEqual(['other-exiled', 'their-ring'])

    game.cast('Disenchant', 'disenchant', { targetCardId: 'o-ring' })
    game.resolve()
    game.resolve()
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['their-ring'])
    expect(game.ids(game.seats[1].exileCards)).toEqual(['other-exiled'])
  })

  it('leaves the card exiled when Oblivion Ring left before its exile resolved', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'their-ring', 2))
    game.cast('Oblivion Ring', 'o-ring')
    game.resolve()
    game.answer({ value: 'their-ring' })
    // In response, Oblivion Ring is destroyed: its leave trigger resolves first, with nothing to return.
    game.cast('Disenchant', 'disenchant', { targetCardId: 'o-ring' })
    game.resolve()
    game.resolve()
    game.resolve()
    expect(game.state.stack).toHaveLength(0)
    expect(game.ids(game.seats[1].exileCards)).toEqual(['their-ring'])
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
  })

  it('may exile another creature, which returns when Fiend Hunter dies', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.cast('Fiend Hunter', 'hunter')
    game.resolve()
    game.answer({ value: 'bears' })
    game.resolve()
    game.answer({ value: 'yes' })
    expect(game.ids(game.seats[1].exileCards)).toEqual(['bears'])

    game.cast('Murder', 'murder', { targetCardId: 'hunter' })
    game.resolve()
    game.resolve()
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears'])
    expect(game.seats[1].exileCards).toHaveLength(0)
  })

  it('exiles a land you control as Wormfang Turtle enters and returns it when it leaves', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Forest', 'my-forest'), game.copy('Island', 'my-island'))
    game.seats[1].battlefieldCards.push(game.copy('Forest', 'their-forest', 2))
    game.cast('Wormfang Turtle', 'turtle')
    game.resolve()
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects' })
    game.answer({ cardIds: ['my-island'] })
    expect(game.ids(game.seats[0].exileCards)).toEqual(['my-island'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['their-forest'])

    game.cast('Murder', 'murder', { targetCardId: 'turtle' })
    game.resolve()
    game.resolve()
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['my-forest', 'my-island'])
  })
})
