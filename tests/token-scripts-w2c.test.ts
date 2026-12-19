import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// W2C: tokens whose size is the effect's quantity ("an X/X black Horror creature
// token, where X is ..."): the dead creature's last power (Flesh Carver), the
// creatures destroyed this way (Phyrexian Rebirth), and X paid (Wurmcalling).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Flesh Carver', 'Phyrexian Rebirth', 'Wurmcalling', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const card = copy(name, `spell-${name}`)
    seats[0].handCards.push(card)
    const response: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const tokens = (tokenName: string) => seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === tokenName)
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  return { seats, state, copy, cast, trigger, tokens, characteristics }
}

describe('tokens sized by a quantity (W2C)', () => {
  it("creates an X/X Horror where X is Flesh Carver's power as it last existed, counters included", () => {
    const game = table()
    // A 2/2 with two +1/+1 counters: power 4.
    game.seats[0].battlefieldCards.push({ ...game.copy('Flesh Carver', 'carver'), plusOneCounters: 2 })
    expect(game.characteristics(game.seats[0].battlefieldCards[0]).power).toBe(4)
    const events: any[] = []
    expect(executeRuleInstruction(game.seats, game.state, { id: 'destroy', kind: 'spell', controllerSeatId: 2,
      sourceCardId: 'destroy-source', instructions: [], targets: [] },
    { type: 'effectProgram', program: [{ op: 'destroy', objects: { card: 'carver' } }] }, events)).toBeNull()
    game.trigger(events)
    const [horror] = game.tokens('Horror')
    expect(game.characteristics(horror)).toMatchObject({ power: 4, toughness: 4 })
    expect(horror.colors).toEqual(['B'])
  })

  it('creates a Phyrexian Horror the size of the number of creatures destroyed (Phyrexian Rebirth)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Grizzly Bears', 'bears-2', 2))
    game.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
    game.cast('Phyrexian Rebirth')
    expect(game.seats.flatMap((seat: any) => seat.battlefieldCards).filter((card: any) => !card.isToken)).toHaveLength(0)
    const [horror] = game.tokens('Phyrexian Horror')
    expect(game.characteristics(horror)).toMatchObject({ power: 3, toughness: 3, typeLine: 'Artifact Creature — Phyrexian Horror' })
  })

  it('creates an X/X Wurm for the X paid (Wurmcalling)', () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 5 }
    const card = game.copy('Wurmcalling', 'wurmcalling')
    game.seats[0].handCards.push(card)
    const response: any = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), {},
      getBattlefieldTriggeredAbilities, { xValue: 5 })
    expect(response.ok, response.error).toBe(true)
    while (game.state.stack.length) expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const [wurm] = game.tokens('Wurm')
    expect(game.characteristics(wurm)).toMatchObject({ power: 5, toughness: 5 })
  })
})
