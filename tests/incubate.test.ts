import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KA1: "incubate N" (701.53a): an Incubator token with N +1/+1 counters and
// "{2}: Transform this token", which becomes a 0/0 Phyrexian artifact creature.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Furnace Gremlin', 'Excise the Imperfect', 'Glistening Dawn', 'Eyes of Gitaxias',
    'Sol Ring', 'Forest', 'Plains'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targets: any = {}) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const incubators = (seat: any) => seat.battlefieldCards.filter((card: any) => card.isToken && card.name === 'Incubator')
  return { seats, state, copy, resolve, cast, incubators }
}

describe('incubate', () => {
  it('Eyes of Gitaxias creates an Incubator with three counters, draws, and the token transforms for {2}', () => {
    const game = table()
    game.cast('Eyes of Gitaxias')
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['deck-1-3'])
    const [incubator] = game.incubators(game.seats[0])
    expect(incubator).toMatchObject({ type_line: 'Token Artifact — Incubator', plusOneCounters: 3 })
    const activated: any = activateLandAbility(game.seats, game.state, 1, incubator.id)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(incubator.type_line).toBe('Token Artifact Creature — Phyrexian')
    const characteristics = deriveCardCharacteristics(incubator, game.state.continuousEffects, game.seats, game.state)
    expect([characteristics.power, characteristics.toughness]).toEqual([3, 3])
  })

  it('Furnace Gremlin incubates its power as it last existed when it dies', () => {
    const game = table()
    const gremlin = game.copy('Furnace Gremlin', 'gremlin', 1)
    game.seats[0].battlefieldCards.push(gremlin)
    const pumped: any = activateLandAbility(game.seats, game.state, 1, gremlin.id)
    expect(pumped.ok, pumped.error).toBe(true)
    game.resolve()
    const power = Number(deriveCardCharacteristics(gremlin, game.state.continuousEffects, game.seats, game.state).power)
    expect(power).toBe(Number(cards.get('Furnace Gremlin').power) + 1)
    const left: any = destroyPermanentForRules(game.seats, game.state, gremlin.id)
    queueTriggeredAbilities(game.seats, game.state, [left.event], getBattlefieldTriggeredAbilities)
    game.resolve()
    expect(game.incubators(game.seats[0]).map((card: any) => card.plusOneCounters)).toEqual([power])
  })

  it('Excise the Imperfect: the exiled permanent\'s controller incubates its mana value', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'ring', 2))
    game.cast('Excise the Imperfect', { targetCardId: 'ring' })
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['ring'])
    expect(game.incubators(game.seats[0])).toHaveLength(0)
    expect(game.incubators(game.seats[1]).map((card: any) => card.plusOneCounters)).toEqual([1])
  })

  it('Glistening Dawn incubates X twice, X the lands you control', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Forest', 'land-1', 1), game.copy('Plains', 'land-2', 1),
      game.copy('Forest', 'land-3', 1))
    game.seats[1].battlefieldCards.push(game.copy('Forest', 'land-4', 2))
    game.cast('Glistening Dawn')
    expect(game.incubators(game.seats[0]).map((card: any) => card.plusOneCounters)).toEqual([3, 3])
  })
})
