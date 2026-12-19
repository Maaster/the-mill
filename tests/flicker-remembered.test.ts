import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Exile target permanent, then return it to the battlefield" (RM2):
// immediate blink of a remembered target permanent.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Acrobatic Maneuver', 'Flicker', 'Cloudshift', 'Grizzly Bears', 'Sol Ring', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (let index = 0; index < 3; index += 1) seats[0].mainDeck.push(copy('Forest', `deck-${index}`, 1))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const definitions = () => getBattlefieldTriggeredAbilities(seats, [], state)
  const cast = (name: string, id: string, targets: Record<string, unknown>) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card), targets, definitions(), {})
    expect(result.ok, result.error).toBe(true)
    while (state.stack.length) expect(resolveTopOfStack(seats, state, definitions()).ok).toBe(true)
  }
  return { seats, state, copy, cast }
}

describe('flicker with remembered targets', () => {
  it('exiles your tapped creature and returns it untapped, then draws (Acrobatic Maneuver)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    bear.rotation = 90
    bear.damageMarked = 1
    game.seats[0].battlefieldCards.push(bear)
    game.cast('Acrobatic Maneuver', 'maneuver', { targetCardId: 'bear' })
    const returned = game.seats[0].battlefieldCards.find((card: any) => card.id === 'bear')
    expect(returned).toBeTruthy()
    expect(returned.rotation).toBe(0)
    expect(returned.damageMarked ?? 0).toBe(0)
    expect(game.seats[0].exileCards).toHaveLength(0)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['deck-2'])
  })

  it("returns a noncreature permanent under its owner's control (Flicker)", () => {
    const game = table()
    const ring = game.copy('Sol Ring', 'ring', 2)
    ring.rotation = 90
    game.seats[1].battlefieldCards.push(ring)
    game.cast('Flicker', 'flicker', { targetCardId: 'ring' })
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['ring'])
    expect(game.seats[1].battlefieldCards[0].rotation).toBe(0)
    expect(game.seats[1].exileCards).toHaveLength(0)
  })

  it("returns a creature you control but don't own under your control (Cloudshift)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'borrowed', 2))
    game.cast('Cloudshift', 'cloudshift', { targetCardId: 'borrowed' })
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['borrowed'])
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
  })
})
