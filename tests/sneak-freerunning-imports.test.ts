import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

// ED6: Sneak (702.190) and Freerunning (702.173), imported.
// Sneak: cast during your declare blockers step (instant timing, sorceries and
// creatures too), returning an unblocked attacker you control to hand; a
// creature cast this way enters tapped and attacking what the returned creature
// was attacking (702.190b). Freerunning: only after an Assassin or a commander
// you controlled dealt combat damage to a player this turn.
let cards: Map<string, any>
let profiles: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Grizzly Bears', 'Hill Giant'])
  profiles = new Map((await loadCommanderCardProfiles(["Donatello's Technique", 'Splinter, Hamato Yoshi', 'Eagle Vision']))
    .map((card: any) => [card.name, card]))
})

function combatTable() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].battlefieldCards.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'bears', ownerSeatId: 1, rotation: 90 })
  seats[0].mainDeck.push(...['x', 'y', 'z'].map((id) => ({ ...structuredClone(cards.get('Hill Giant')), id, ownerSeatId: 1 })))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareBlockers',
    attackersFinalized: true, blockersFinalized: true, activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [],
    continuousEffects: [], attackers: [{ cardId: 'bears', defenderSeatId: 2 }], blockers: [] }
  const cast = (name: string, choices: Record<string, unknown>) => {
    const spell = { ...structuredClone(profiles.get(name)), id: `spell-${name}`, ownerSeatId: 1 }
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, choices) as any
  }
  return { seats, state, cast }
}

describe('Sneak and Freerunning on imported cards (ED6)', () => {
  it("casts Donatello's Technique (a sorcery) for {U} in the declare blockers step, returning the unblocked attacker", () => {
    const game = combatTable()
    game.seats[0].manaCounters.blue = 1
    const cast = game.cast("Donatello's Technique", { sneak: true, sneakReturnCardId: 'bears' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(3)
  })

  it('puts Splinter onto the battlefield tapped and attacking the player the returned creature attacked', () => {
    const game = combatTable()
    game.seats[0].manaCounters.black = 1
    const cast = game.cast('Splinter, Hamato Yoshi', { sneak: true, sneakReturnCardId: 'bears' })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const splinter = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Splinter, Hamato Yoshi')
    expect(splinter.rotation).toBe(90)
    expect(game.state.attackers).toEqual([{ cardId: splinter.id, defenderSeatId: 2 }])
  })

  it('refuses Sneak outside the declare blockers step', () => {
    const game = combatTable()
    game.state.step = 'combatDamage'
    game.seats[0].manaCounters.blue = 1
    expect(game.cast("Donatello's Technique", { sneak: true, sneakReturnCardId: 'bears' })).toMatchObject({ ok: false })
  })

  it('allows Eagle Vision for its freerunning cost only after an Assassin or commander dealt combat damage', () => {
    const game = combatTable()
    game.state.step = 'postcombatMain'
    game.state.attackers = []
    game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 }
    // A Bear's combat damage isn't enough.
    game.state.combatDamageSeatIdsThisTurn = [1]
    game.state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['bear'], changeling: false }]
    expect(game.cast('Eagle Vision', { freerunning: true })).toMatchObject({ ok: false })
    // A commander's is.
    game.state.prowlDamageThisTurn.push({ seatId: 1, subtypes: ['human', 'warrior'], changeling: false, commander: true })
    const cast = game.cast('Eagle Vision', { freerunning: true })
    expect(cast.ok, cast.error).toBe(true)
  })
})
