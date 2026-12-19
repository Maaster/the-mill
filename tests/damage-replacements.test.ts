import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { applyReplacementEffects } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Damage replacement and prevention abilities of permanents (RE1)
// represented as native replacement abilities.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Furnace of Rath', 'Fiery Emancipation', 'Twinflame Tyrant', "Pyromancer's Swath",
    'Inner Sanctum', 'Callous Giant', 'Goldnight Castigator', 'Indentured Oaf', 'Lightning Bolt', 'Grizzly Bears',
    'Hill Giant', 'Raging Goblin', 'Divine Presence', 'Ghosts of the Innocent', "Urza's Armor", 'Dolmen Gate',
    'Lashknife Barrier', 'Protection of the Hekma', 'Statecraft'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  // Seat `seatIndex + 1` casts Lightning Bolt at the target and it resolves.
  const bolt = (seatIndex: number, targets: Record<string, unknown>) => {
    const card = copy('Lightning Bolt', `bolt-${state.stack.length}-${seatIndex}`, seatIndex + 1)
    seats[seatIndex].handCards.push(card)
    seats[seatIndex].manaCounters.red += 1
    state.activeSeatId = seatIndex + 1
    state.prioritySeatId = seatIndex + 1
    const cast = castSpell(seats, state, seatIndex + 1, card.id, getCardSpellDefinition(card), targets, [], {})
    expect(cast.ok, cast.error).toBe(true)
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const damage = (sourceCardId: string, target: { targetCardId?: string; targetSeatId?: number }, amount: number, extra = {}) =>
    applyReplacementEffects(seats, state, { type: 'damage', sourceCardId, amount, ...target, ...extra })
  return { seats, state, put, bolt, damage }
}

describe('damage multipliers', () => {
  it('doubles damage from any source (Furnace of Rath)', () => {
    const game = table()
    game.put(1, 'Furnace of Rath', 'furnace')
    game.bolt(0, { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(14)
  })

  it('triples damage only from sources you control (Fiery Emancipation)', () => {
    const game = table()
    game.put(0, 'Fiery Emancipation', 'emancipation')
    game.bolt(0, { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(11)
    game.bolt(1, { targetSeatId: 1 })
    expect(game.seats[0].lifeTotal).toBe(17)
  })

  it('doubles damage to an opponent or their permanents, not to you (Twinflame Tyrant)', () => {
    const game = table()
    game.put(0, 'Twinflame Tyrant', 'tyrant')
    game.put(1, 'Hill Giant', 'giant')
    game.bolt(0, { targetSeatId: 1 })
    expect(game.seats[0].lifeTotal).toBe(17)
    expect(game.damage('tyrant', { targetCardId: 'giant' }, 3).event.amount).toBe(6)
  })

  it('asks the order when a multiplier and an addition both apply (616.1), and applies the chosen one', () => {
    const game = table()
    game.put(0, 'Furnace of Rath', 'furnace')
    game.put(0, "Pyromancer's Swath", 'swath')
    game.state.stack.push({ id: 'spell', kind: 'spell', controllerSeatId: 1, sourceCardId: 'bolt-x',
      cardSnapshot: { ...structuredClone(cards.get('Lightning Bolt')), id: 'bolt-x' } })
    const event = { type: 'damage', sourceCardId: 'bolt-x', sourceControllerSeatId: 1, targetSeatId: 2, amount: 3 }
    const asked = applyReplacementEffects(game.seats, game.state, event, { allowDecision: true })
    expect(asked.pendingReplacementOrder?.chooserSeatId).toBe(2)
    const ids = asked.pendingReplacementOrder.options.map((option: any) => option.id)
    const furnace = ids.find((id: string) => id.includes('furnace'))
    const swath = ids.find((id: string) => id.includes('swath'))
    expect(applyReplacementEffects(game.seats, game.state, event, { replacementOrder: [furnace, swath] }).event.amount).toBe(8)
    expect(applyReplacementEffects(game.seats, game.state, event, { replacementOrder: [swath, furnace] }).event.amount).toBe(10)
  })
})

describe('damage prevention and recipients', () => {
  it('prevents damage to creatures you control (Inner Sanctum)', () => {
    const game = table()
    game.put(0, 'Inner Sanctum', 'sanctum')
    game.put(0, 'Grizzly Bears', 'bear')
    game.bolt(1, { targetCardId: 'bear' })
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('bear')
    game.bolt(1, { targetSeatId: 1 })
    expect(game.seats[0].lifeTotal).toBe(17)
  })

  it('prevents 3 or less damage to itself, not 4 (Callous Giant)', () => {
    const game = table()
    game.put(0, 'Callous Giant', 'giant')
    expect(game.damage('x', { targetCardId: 'giant' }, 3).event.amount).toBe(0)
    expect(game.damage('x', { targetCardId: 'giant' }, 4).event.amount).toBe(4)
  })

  it('doubles damage to you and to itself only (Goldnight Castigator)', () => {
    const game = table()
    game.put(0, 'Goldnight Castigator', 'castigator')
    game.put(0, 'Grizzly Bears', 'bear')
    expect(game.damage('x', { targetSeatId: 1 }, 2).event.amount).toBe(4)
    expect(game.damage('x', { targetCardId: 'castigator' }, 2).event.amount).toBe(4)
    expect(game.damage('x', { targetCardId: 'bear' }, 2).event.amount).toBe(2)
    expect(game.damage('x', { targetSeatId: 2 }, 2).event.amount).toBe(2)
  })

  it("caps, halves, reduces and prevents per the line (Divine Presence, Ghosts of the Innocent, Urza's Armor, Lashknife Barrier, Dolmen Gate)", () => {
    const presence = table()
    presence.put(0, 'Divine Presence', 'presence')
    expect(presence.damage('x', { targetSeatId: 2 }, 5).event.amount).toBe(3)
    expect(presence.damage('x', { targetSeatId: 2 }, 3).event.amount).toBe(3)
    const ghosts = table()
    ghosts.put(0, 'Ghosts of the Innocent', 'ghosts')
    expect(ghosts.damage('x', { targetSeatId: 2 }, 5).event.amount).toBe(2)
    const armor = table()
    armor.put(0, "Urza's Armor", 'armor')
    expect(armor.damage('x', { targetSeatId: 1 }, 3).event.amount).toBe(2)
    expect(armor.damage('x', { targetSeatId: 2 }, 3).event.amount).toBe(3)
    const barrier = table()
    barrier.put(0, 'Lashknife Barrier', 'barrier')
    barrier.put(0, 'Grizzly Bears', 'bear')
    barrier.put(1, 'Hill Giant', 'giant')
    expect(barrier.damage('x', { targetCardId: 'bear' }, 3).event.amount).toBe(2)
    expect(barrier.damage('x', { targetCardId: 'giant' }, 3).event.amount).toBe(3)
    const gate = table()
    gate.put(0, 'Dolmen Gate', 'gate')
    const bear = gate.put(0, 'Grizzly Bears', 'bear')
    bear.isAttacking = true
    gate.state.attackers = [{ cardId: 'bear', seatId: 1, defenderSeatId: 2 }]
    expect(gate.damage('x', { targetCardId: 'bear' }, 2, { combatDamage: true }).event.amount).toBe(0)
    expect(gate.damage('x', { targetCardId: 'bear' }, 2).event.amount).toBe(2)
  })

  it('prevents 1 damage from sources an opponent controls to you (Protection of the Hekma)', () => {
    const game = table()
    game.put(0, 'Protection of the Hekma', 'hekma')
    game.put(1, 'Hill Giant', 'their-giant')
    game.put(0, 'Grizzly Bears', 'bear')
    expect(game.damage('their-giant', { targetSeatId: 1 }, 3).event.amount).toBe(2)
    expect(game.damage('bear', { targetSeatId: 1 }, 3).event.amount).toBe(3)
    expect(game.damage('their-giant', { targetCardId: 'bear' }, 3).event.amount).toBe(3)
  })

  it('prevents combat damage dealt to and by creatures you control, not other damage (Statecraft)', () => {
    const game = table()
    game.put(0, 'Statecraft', 'statecraft')
    game.put(0, 'Grizzly Bears', 'bear')
    game.put(1, 'Hill Giant', 'their-giant')
    expect(game.damage('their-giant', { targetCardId: 'bear' }, 3, { combatDamage: true }).event.amount).toBe(0)
    expect(game.damage('bear', { targetSeatId: 2 }, 2, { combatDamage: true }).event.amount).toBe(0)
    expect(game.damage('their-giant', { targetCardId: 'bear' }, 3).event.amount).toBe(3)
    expect(game.damage('their-giant', { targetSeatId: 1 }, 3, { combatDamage: true }).event.amount).toBe(3)
  })

  it('prevents the damage it would deal to red creatures (Indentured Oaf)', () => {
    const game = table()
    game.put(0, 'Indentured Oaf', 'oaf')
    game.put(1, 'Raging Goblin', 'goblin')
    game.put(1, 'Grizzly Bears', 'bear')
    expect(game.damage('oaf', { targetCardId: 'goblin' }, 4, { combatDamage: true }).event.amount).toBe(0)
    expect(game.damage('oaf', { targetCardId: 'bear' }, 4).event.amount).toBe(4)
    expect(game.damage('bear', { targetCardId: 'goblin' }, 2).event.amount).toBe(2)
  })
})
