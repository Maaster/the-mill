import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SX6: costs that change for spells and equip abilities that target a
// permanent ("spells your opponents cast that target this creature cost {2}
// more", "spells you cast that target this creature cost {2} less", "equip
// abilities you activate that target this creature cost {2} less"), and
// counted reductions ("cost {1} less to cast for each creature token you
// control").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Boreal Elemental', 'Elderwood Scion', 'Dwarven Mauler', 'Magnus the Red',
    'Lightning Bolt', 'Titanic Growth', 'Divination', 'Bonesplitter', 'Grizzly Bears'])
})

const NO_MANA = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: { ...NO_MANA } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain', activeSeatId: 1,
    prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1, extra: any = {}) => {
    const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0,
      x: 0, y: 0, enteredTurnNumber: 0, ...extra }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // Cast `name` from seat `seatId`'s hand with exactly `mana` in its pool.
  const cast = (seatId: number, name: string, id: string, mana: Record<string, number>, targets: any = {}) => {
    refreshBattlefieldRuleEffects(seats, state)
    const seat = seats[seatId - 1]
    seat.manaCounters = { ...NO_MANA, ...mana }
    const spell = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0 }
    seat.handCards.push(spell)
    state.activeSeatId = seatId
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    if (!result.ok) seat.handCards = seat.handCards.filter((card: any) => card.id !== id)
    state.stack = []
    return result
  }
  return { seats, state, put, cast }
}

describe('costs for spells and abilities that target a permanent', () => {
  it("makes opponents' spells that target it cost {2} more (Boreal Elemental)", () => {
    const game = table()
    game.put('Boreal Elemental', 'boreal')
    game.put('Grizzly Bears', 'bears')
    expect(game.cast(2, 'Lightning Bolt', 'bolt-1', { red: 1 }, { targetCardId: 'boreal' }).ok).toBe(false)
    expect(game.cast(2, 'Lightning Bolt', 'bolt-2', { red: 1, colorless: 2 }, { targetCardId: 'boreal' }).ok).toBe(true)
    // Another target, or its controller's own spell, costs as printed.
    expect(game.cast(2, 'Lightning Bolt', 'bolt-3', { red: 1 }, { targetCardId: 'bears' }).ok).toBe(true)
    expect(game.cast(1, 'Lightning Bolt', 'bolt-4', { red: 1 }, { targetCardId: 'boreal' }).ok).toBe(true)
  })

  it('makes its controller\'s spells that target it cost {2} less (Elderwood Scion)', () => {
    const game = table()
    game.put('Elderwood Scion', 'scion')
    game.put('Grizzly Bears', 'bears')
    // Titanic Growth costs {1}{G}: {G} when it targets the Scion.
    expect(game.cast(1, 'Titanic Growth', 'growth-1', { green: 1 }, { targetCardId: 'bears' }).ok).toBe(false)
    expect(game.cast(1, 'Titanic Growth', 'growth-2', { green: 1 }, { targetCardId: 'scion' }).ok).toBe(true)
  })

  it('makes equip abilities that target it cost {2} less (Dwarven Mauler)', () => {
    const game = table()
    game.put('Dwarven Mauler', 'mauler')
    game.put('Grizzly Bears', 'bears')
    game.put('Bonesplitter', 'bonesplitter')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Bonesplitter's equip {1} costs nothing when it targets the Mauler.
    expect((activateKeywordAbility(game.seats, game.state, 1, 'bonesplitter', 'equip', 'bears') as any).ok).toBe(false)
    const equipped: any = activateKeywordAbility(game.seats, game.state, 1, 'bonesplitter', 'equip', 'mauler')
    expect(equipped.ok, equipped.error).toBe(true)
  })

  it('makes instants and sorceries cost {1} less for each creature token you control (Magnus the Red)', () => {
    const game = table()
    game.put('Magnus the Red', 'magnus')
    expect(game.cast(1, 'Divination', 'divination-1', { blue: 1 }).ok).toBe(false)
    game.put('Grizzly Bears', 'token-1', 1, { isToken: true })
    game.put('Grizzly Bears', 'token-2', 1, { isToken: true })
    const cast = game.cast(1, 'Divination', 'divination-2', { blue: 1 })
    expect(cast.ok, cast.error).toBe(true)
  })
})
