import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CW3: "Exert this creature" as an activation cost (701.43a: it won't untap
// during your next untap step) and Squad (702.157a: pay the squad cost any
// number of times; when it enters, a token copy for each time).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Steward of Solidarity', 'Oasis Ritualist', 'Galadhrim Brigade', 'Llanowar Elves'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Turns pass until seat 1's next turn begins (its untap step).
  const nextOwnTurn = () => {
    let turn = state
    for (let guard = 0; guard < 2; guard += 1) {
      turn.step = 'cleanup'
      turn = advanceTurnWithCombat(seats, { ...turn, step: 'cleanup' })
    }
    return turn
  }
  return { seats, state, copy, resolveAll, nextOwnTurn }
}

// activateLandAbility's arguments after the ability index, up to the chosen mana color.
const withColor = (color: string): any[] => [...Array(11).fill(undefined), color]

describe('exert as a cost', () => {
  it("creates the token, and the exerted creature doesn't untap during its controller's next untap step (Steward of Solidarity)", () => {
    const game = table()
    const steward = game.copy('Steward of Solidarity', 'steward')
    game.seats[0].battlefieldCards.push(steward)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'steward', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name)).toEqual(['Warrior'])
    expect(steward.rotation).toBe(90)
    expect(steward.doesNotUntapNextTurn).toBe(true)
    const nextTurn = game.nextOwnTurn()
    expect(nextTurn.activeSeatId).toBe(1)
    expect(steward.rotation).toBe(90)
    game.nextOwnTurn()
    expect(steward.rotation).toBe(0)
  })

  it('adds two mana of one color only with the exert ability (Oasis Ritualist)', () => {
    const plain = table()
    const ritualist = plain.copy('Oasis Ritualist', 'ritualist')
    plain.seats[0].battlefieldCards.push(ritualist)
    const once: any = activateLandAbility(plain.seats, plain.state, 1, 'ritualist', 0, ...withColor('green'))
    expect(once.ok, once.error).toBe(true)
    plain.resolveAll()
    expect(plain.seats[0].manaCounters.green).toBe(1)
    expect(ritualist.doesNotUntapNextTurn).toBeUndefined()

    const exerted = table()
    const other = exerted.copy('Oasis Ritualist', 'ritualist')
    exerted.seats[0].battlefieldCards.push(other)
    const twice: any = activateLandAbility(exerted.seats, exerted.state, 1, 'ritualist', 1, ...withColor('green'))
    expect(twice.ok, twice.error).toBe(true)
    exerted.resolveAll()
    expect(exerted.seats[0].manaCounters.green).toBe(2)
    expect(other.rotation).toBe(90)
    expect(other.doesNotUntapNextTurn).toBe(true)
  })
})

describe('squad', () => {
  it('pays the squad cost once and creates a token copy when it enters, through its trigger (Galadhrim Brigade)', () => {
    const game = table()
    const brigade = game.copy('Galadhrim Brigade', 'brigade')
    game.seats[0].handCards.push(brigade)
    game.seats[0].battlefieldCards.push(game.copy('Llanowar Elves', 'elves'))
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 4, colorless: 2 }
    const definition: any = getCardSpellDefinition(brigade)
    expect(definition?.squadCost).toEqual({ generic: 1, green: 1 })
    const cast: any = castSpell(game.seats, game.state, 1, 'brigade', definition, {}, getBattlefieldTriggeredAbilities,
      { squadCount: 1 })
    expect(cast.ok, cast.error).toBe(true)
    // {2}{G}{G} and one squad payment of {1}{G}.
    expect(game.seats[0].manaCounters).toMatchObject({ green: 1, colorless: 0 })
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    // The creature is on the battlefield; its squad trigger waits on the stack.
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Llanowar Elves', 'Galadhrim Brigade'])
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    const tokens = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
    expect(tokens.map((card: any) => card.name)).toEqual(['Galadhrim Brigade'])
    // Each Brigade gives the other Elves +1/+1: Llanowar Elves gets +2/+2.
    const elves = game.seats[0].battlefieldCards.find((card: any) => card.id === 'elves')
    const derived: any = deriveCardCharacteristics(elves, game.state.continuousEffects, game.seats, game.state)
    expect([derived.power, derived.toughness]).toEqual([3, 3])
    // The token copy has no squad trigger of its own.
    expect(game.state.stack).toHaveLength(0)
  })

  it('creates no copy without a squad payment', () => {
    const game = table()
    const brigade = game.copy('Galadhrim Brigade', 'brigade')
    game.seats[0].handCards.push(brigade)
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 2 }
    const cast: any = castSpell(game.seats, game.state, 1, 'brigade', getCardSpellDefinition(brigade) as any, {},
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Galadhrim Brigade'])
  })
})
