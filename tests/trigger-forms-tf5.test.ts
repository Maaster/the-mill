import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TF5: "whenever a player casts a spell, if it's not their turn", "whenever
// this is dealt combat (noncombat) damage, ... that much" once per batch,
// "during your turn" turn-controller conditions, and "whenever a permanent is turned face up".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Glademuse', 'Wall of Essence', 'Smaug the Impenetrable', 'Eyes of the Wisent', 'Aven Farseer',
    'Grizzly Bears', 'Hill Giant', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  for (const seat of seats) seat.mainDeck.push(copy('Forest', `deck-${seat.id}`, seat.id))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Queue the events' triggers; returns how many went on the stack, then resolves them.
  const fire = (events: any[], resolve = true) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    const triggered = state.stack.length
    while (resolve && state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return triggered
  }
  const spellCast = (seatId: number, typeLine = 'Instant', colors: string[] = []) => ({ type: 'spell-cast', seatId,
    cardId: `spell-${seatId}-${typeLine}`, typeLine, spellType: typeLine, spellColors: colors, stackObjectId: 'none' })
  const damage = (sourceCardId: string, targetCardId: string, amount: number, combatDamage: boolean) => ({ type: 'damage-dealt',
    sourceCardId, targetCardId, amount, combatDamage, targetIsCreature: true, targetControllerSeatId: 1 })
  return { seats, state, copy, fire, spellCast, damage }
}

describe('trigger forms (TF5)', () => {
  it("makes a player who casts a spell outside their turn draw (Glademuse)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Glademuse', 'muse', 1))
    expect(game.fire([game.spellCast(1)])).toBe(0)
    expect(game.fire([game.spellCast(2)])).toBe(1)
    expect(game.seats[1].handCards).toHaveLength(1)
    expect(game.seats[0].handCards).toHaveLength(0)
  })

  it('gains all the combat damage dealt to it in one batch, once, and not for noncombat damage (Wall of Essence)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Wall of Essence', 'wall', 1))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'b1', 2), game.copy('Hill Giant', 'g1', 2))
    expect(game.fire([game.damage('b1', 'wall', 2, true), game.damage('g1', 'wall', 3, true)])).toBe(1)
    expect(game.seats[0].lifeTotal).toBe(25)
    expect(game.fire([game.damage('b1', 'wall', 1, false)])).toBe(0)
    expect(game.seats[0].lifeTotal).toBe(25)
  })

  it('creates a Treasure for each noncombat damage dealt to it (Smaug the Impenetrable)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Smaug the Impenetrable', 'smaug', 1))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'b1', 2), game.copy('Hill Giant', 'g1', 2))
    expect(game.fire([game.damage('b1', 'smaug', 1, false), game.damage('g1', 'smaug', 2, false)])).toBe(1)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(3)
    expect(game.fire([game.damage('b1', 'smaug', 2, true)])).toBe(0)
  })

  it("triggers for an opponent's blue spell only during your turn (Eyes of the Wisent)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Eyes of the Wisent', 'eyes', 1))
    game.state.activeSeatId = 2
    expect(game.fire([game.spellCast(2, 'Instant', ['U'])])).toBe(0)
    game.state.activeSeatId = 1
    expect(game.fire([game.spellCast(2, 'Instant', ['R'])])).toBe(0)
    // "You may": the choice waits as it resolves.
    expect(game.fire([game.spellCast(2, 'Instant', ['U'])], false)).toBe(1)
  })

  it('puts a counter on Aven Farseer whenever any permanent is turned face up', () => {
    const game = table()
    const farseer = game.copy('Aven Farseer', 'farseer', 1)
    game.seats[0].battlefieldCards.push(farseer)
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'b1', 2))
    expect(game.fire([{ type: 'permanent-turned-face-up', cardId: 'b1', seatId: 2 }])).toBe(1)
    expect(farseer.plusOneCounters).toBe(1)
  })
})
