import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TG3: "venture into the dungeon" in imported spells, triggers and activated abilities.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fates\' Reversal', 'Veteran Dungeoneer', 'Radiant Solar', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  // A dungeon the player has put on the table (the engine's command-zone stand-in).
  const dungeon: any = { id: 'dungeon', name: 'Lost Mine of Phandelver', type_line: 'Dungeon', ownerSeatId: 1, rotation: 0,
    oracle_text: 'Cave Entrance — Scry 1.\nGoblin Lair — Create a token.\nDark Pool — Each opponent loses 1 life and you gain 1 life.',
    mana_cost: '', cmc: 0, colors: [], keywords: [], card_faces: [], tokens: [], x: 0, y: 0 }
  seats[0].battlefieldCards.push(dungeon)
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const settle = (events: any[] = []) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length) {
      const result: any = resolveTopOfStack(seats, state)
      expect(result.ok, result.error).toBe(true)
      const next = result.events ?? []
      queueTriggeredAbilities(seats, state, next, getBattlefieldTriggeredAbilities(seats, next, state))
    }
  }
  const cast = (name: string, targets: any = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    settle(response.events ?? [])
  }
  return { seats, state, copy, dungeon, cast, settle }
}

describe('venturing into the dungeon', () => {
  it('returns up to one creature card, then ventures; with no target it still ventures (Fates\' Reversal)', () => {
    const none = table()
    none.cast('Fates\' Reversal', { targetCardIds: [] })
    expect(none.dungeon.dungeonRoom).toBe(0)
    const one = table()
    one.seats[0].graveyardCards.push(one.copy('Grizzly Bears', 'bears'))
    one.dungeon.dungeonRoom = 0
    one.cast('Fates\' Reversal', { targetCardIds: ['bears'] })
    expect(one.seats[0].handCards.map((entry: any) => entry.id)).toEqual(['bears'])
    expect(one.dungeon.dungeonRoom).toBe(1)
  })

  it('ventures when it enters (Veteran Dungeoneer)', () => {
    const { dungeon, cast } = table()
    cast('Veteran Dungeoneer')
    expect(dungeon.dungeonRoom).toBe(0)
  })

  it('discards itself from your hand to venture and gain 3 life (Radiant Solar)', () => {
    const { seats, state, copy, dungeon } = table()
    seats[0].handCards.push(copy('Radiant Solar', 'solar'))
    const activated: any = activateLandAbility(seats, state, 1, 'solar', 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(seats[0].graveyardCards.map((entry: any) => entry.id)).toEqual(['solar'])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(dungeon.dungeonRoom).toBe(0)
    expect(seats[0].lifeTotal).toBe(23)
  })
})
