import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "That creature doesn't untap during its controller's untap step for as long
// as you control this creature" (UT1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dungeon Geists', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const geists = copy('Dungeon Geists', 'geists', 1)
  const bear = copy('Grizzly Bears', 'bear', 2)
  seats[0].battlefieldCards.push(geists)
  seats[1].battlefieldCards.push(bear)
  const events = [{ type: 'permanent-entered', cardId: 'geists', seatId: 1 }]
  queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  if (state.pendingKeywordChoice) expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'bear' }).ok).toBe(true)
  while (state.stack.length) {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  // To the bear's controller's untap step.
  const toOpponentsTurn = () => advanceTurnWithCombat(seats, state)
  return { seats, state, geists, bear, toOpponentsTurn }
}

describe('untap locks while you control the source', () => {
  it('taps the creature, which stays tapped while you control Dungeon Geists', () => {
    const game = table()
    expect(game.bear.rotation).toBe(90)
    game.toOpponentsTurn()
    expect(game.bear.rotation).toBe(90)
  })

  it('untaps once Dungeon Geists has left the battlefield', () => {
    const game = table()
    game.seats[0].battlefieldCards = []
    game.toOpponentsTurn()
    expect(game.bear.rotation).toBe(0)
  })

  it('untaps once you no longer control Dungeon Geists', () => {
    const game = table()
    // Its owner's opponent gains control of the Geists.
    game.seats[0].battlefieldCards = []
    game.seats[1].battlefieldCards.push(game.geists)
    game.toOpponentsTurn()
    expect(game.bear.rotation).toBe(0)
  })

  it("doesn't untap for as long as the source remains tapped (preventUntap whileSourceTapped)", () => {
    const game = table()
    // A tapped source's ability locks a second creature.
    const source = { ...game.geists, id: 'source', rotation: 90 }
    const other = { ...game.bear, id: 'other', rotation: 90 }
    delete other.doesNotUntapWhileSourceControlled
    game.seats[0].battlefieldCards.push(source)
    game.seats[1].battlefieldCards.push(other)
    game.state.stack = [{ id: 'lock', kind: 'activatedAbility', controllerSeatId: 1, sourceCardId: 'source',
      instructions: [{ type: 'effectProgram', program: [{ op: 'preventUntap', objects: { card: 'other' }, whileSourceTapped: true }] }] }]
    const resolved: any = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    game.toOpponentsTurn()
    expect(other.rotation).toBe(90)
    // Once the source untaps, so does the creature.
    source.rotation = 0
    game.state.activeSeatId = 1
    game.toOpponentsTurn()
    expect(other.rotation).toBe(0)
  })
})
