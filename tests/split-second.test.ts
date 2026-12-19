import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, activateManaAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KW3: Split second (702.61) on imported spells and permanent spells: while
// the spell is on the stack, players can't cast spells or activate abilities
// that aren't mana abilities (702.61b: mana abilities still work).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Sudden Shock', 'Krosan Grip', 'Sulfur Elemental', 'Lightning Bolt',
    'Prodigal Sorcerer', 'Forest', 'Grizzly Bears', 'Sol Ring', 'Island'])
})

const emptyPool = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { ...emptyPool, red: 3, green: 3, colorless: 3 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (seatId: number, name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities) as any
  }
  return { seats, state, copy, cast }
}

describe('split second', () => {
  it('stops spells and non-mana abilities while the spell is on the stack, but not mana abilities (Sudden Shock)', () => {
    const game = table()
    const forest: any = game.copy('Forest', 'forest', 2)
    forest.landRulesDefinition = getCardLandRulesDefinition(forest)
    game.seats[1].battlefieldCards.push(game.copy('Prodigal Sorcerer', 'sorcerer', 2), forest)
    const shock = game.cast(1, 'Sudden Shock', 'shock', { targetCardId: 'sorcerer' })
    expect(shock.ok, shock.error).toBe(true)

    // The opponent can't respond with a spell ...
    const bolt = game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
    expect(bolt.ok).toBe(false)
    expect(bolt.error).toMatch(/split second/)
    // ... or with Prodigal Sorcerer's ability ...
    const ping: any = activateLandAbility(game.seats, game.state, 2, 'sorcerer', 0, undefined, undefined, 1)
    expect(ping.ok).toBe(false)
    expect(ping.error).toMatch(/split second/)
    // ... but can still tap a Forest for mana.
    const mana: any = activateManaAbility(game.seats, game.state, 2, 'forest', 'green')
    expect(mana.ok, mana.error).toBe(true)
    expect(game.seats[1].manaCounters.green).toBe(4)
    expect(game.state.stack).toHaveLength(1)

    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].graveyardCards.map((entry: any) => entry.id)).toContain('sorcerer')
    // Once it has left the stack, spells can be cast again.
    const after = game.cast(2, 'Lightning Bolt', 'bolt-2', { targetSeatId: 1 })
    expect(after.ok, after.error).toBe(true)
  })

  it('allows a permanent\'s mana ability activated as an ability (702.61b; Sol Ring under Sudden Shock)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Prodigal Sorcerer', 'sorcerer', 2), game.copy('Sol Ring', 'ring', 2))
    expect(game.cast(1, 'Sudden Shock', 'shock', { targetCardId: 'sorcerer' }).ok).toBe(true)
    game.state.prioritySeatId = 2
    const ring: any = activateLandAbility(game.seats, game.state, 2, 'ring', 0)
    expect(ring.ok, ring.error).toBe(true)
    // A non-mana ability is still refused.
    const ping: any = activateLandAbility(game.seats, game.state, 2, 'sorcerer', 0, undefined, undefined, 1)
    expect(ping.ok).toBe(false)
    expect(ping.error).toMatch(/split second/)
  })

  it('stops the caster too (Krosan Grip)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'ring', 2))
    expect(game.cast(1, 'Krosan Grip', 'grip', { targetCardId: 'ring' }).ok).toBe(true)
    expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(false)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].graveyardCards.map((entry: any) => entry.id)).toContain('ring')
  })

  it('applies to a permanent spell only while it is on the stack (Sulfur Elemental)', () => {
    const game = table()
    const elemental = game.cast(1, 'Sulfur Elemental', 'elemental')
    expect(elemental.ok, elemental.error).toBe(true)
    expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(false)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((entry: any) => entry.id)).toContain('elemental')
    const bolt = game.cast(2, 'Lightning Bolt', 'bolt-2', { targetCardId: 'elemental' })
    expect(bolt.ok, bolt.error).toBe(true)
  })
})
