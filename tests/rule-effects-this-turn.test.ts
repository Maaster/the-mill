import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { advanceCombatStep, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Rule effects over a set of creatures for this turn (Q8). "Creatures without
// flying can't block this turn" is not a characteristic change, so it applies to
// every creature that matches at the time, including one that enters later
// (611.2c).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Falter', 'Grizzly Bears', 'Wind Drake', 'Culling Mark'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'attacker', 1))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bear', 2), copy('Wind Drake', 'drake', 2))
  const card = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry) => entry.id === id)
  const canBlock = (id: string) => canBlockAttacker(seats, state, card(id), card('attacker'), seats[1])
  return { seats, state, copy, card, canBlock }
}

describe("creatures without flying can't block this turn", () => {
  it('stops every creature without flying, also one that enters later, until end of turn (Falter)', () => {
    const game = table()
    expect(game.canBlock('bear')).toBe(true)
    const spell = game.copy('Falter', 'falter', 1)
    game.seats[0].handCards.push(spell)
    const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.canBlock('bear')).toBe(false)
    expect(game.canBlock('drake')).toBe(true)
    // A creature that enters after the spell resolved is affected too.
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'late', 2))
    expect(game.canBlock('late')).toBe(false)
    expireEndOfTurnEffects(game.state, game.seats)
    game.state.turnNumber = 2
    expect(game.canBlock('bear')).toBe(true)
  })
})

describe('target creature blocks this turn if able', () => {
  const setUp = () => {
    const game = table()
    const spell = game.copy('Culling Mark', 'mark', 1)
    game.seats[0].handCards.push(spell)
    const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bear' })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    Object.assign(game.state, { step: 'declareBlockers', attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
      attackersFinalized: true, blockers: [] })
    game.card('attacker').rotation = 90
    return game
  }

  it('keeps blockers from being finalized while the creature could block (Culling Mark)', () => {
    const game = setUp()
    expect(advanceCombatStep(game.seats, game.state)).toMatchObject({ ok: false,
      error: 'Grizzly Bears must block this turn if able.' })
  })

  it('is met when the creature blocks (Culling Mark)', () => {
    const game = setUp()
    const declared = declareBlocker(game.seats, game.state, 2, 'bear', 'attacker')
    expect(declared.ok, declared.error).toBe(true)
    const advanced: any = advanceCombatStep(game.seats, game.state)
    expect(advanced.ok, advanced.error).toBe(true)
  })

  it('does not apply when the creature cannot block (Culling Mark)', () => {
    const game = setUp()
    game.card('bear').rotation = 90
    const advanced: any = advanceCombatStep(game.seats, game.state)
    expect(advanced.ok, advanced.error).toBe(true)
  })
})
