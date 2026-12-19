import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EK2: state triggers (603.8), "When you control no Islands, sacrifice this
// creature": the ability triggers when the game state matches, once, and not
// again while it is on the stack; it doesn't check again as it resolves.
// And "can't attack unless defending player controls an Island" (508.1c).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Sea Serpent', 'Emperor Crocodile', 'Island', 'Stone Rain', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const check = () => queueTriggeredAbilities(seats, state, [{ type: 'priority-check' }], getBattlefieldTriggeredAbilities)
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id)
  return { seats, state, copy, resolveAll, check, ids }
}

describe('state triggers (603.8)', () => {
  it('sacrifices Sea Serpent once its controller controls no Islands', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sea Serpent', 'serpent'), game.copy('Island', 'island'))
    expect(game.check()).toBe(0)
    const rain = game.copy('Stone Rain', 'rain')
    game.seats[0].handCards.push(rain)
    const cast: any = castSpell(game.seats, game.state, 1, rain.id, getCardSpellDefinition(rain), { targetCardId: 'island' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    // Stone Rain resolves; the state trigger goes on the stack, then resolves.
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.state.stack.map((item: any) => item.label)).toEqual(['When you control no Islands, sacrifice Sea Serpent.'])
    game.resolveAll()
    expect(game.ids(game.seats[0], 'graveyardCards').sort()).toEqual(['island', 'rain', 'serpent'])
  })

  it('triggers only once while on the stack, and resolves even if the Island is back (Sea Serpent)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sea Serpent', 'serpent'))
    expect(game.check()).toBe(1)
    expect(game.check()).toBe(0)
    expect(game.state.stack).toHaveLength(1)
    game.seats[0].battlefieldCards.push(game.copy('Island', 'island'))
    game.resolveAll()
    expect(game.ids(game.seats[0])).toEqual(['island'])
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['serpent'])
  })

  it('counts only other creatures (Emperor Crocodile)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Emperor Crocodile', 'crocodile'), game.copy('Grizzly Bears', 'bears'))
    expect(game.check()).toBe(0)
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'bears')
    expect(game.check()).toBe(1)
    game.resolveAll()
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['crocodile'])
  })
})

describe("can't attack unless defending player controls an Island (Sea Serpent)", () => {
  it('attacks only a player who controls an Island', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sea Serpent', 'serpent'), game.copy('Island', 'island'))
    game.state.step = 'declareAttackers'
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const refused: any = declareAttacker(game.seats, game.state, 1, 'serpent', 2)
    expect(refused.ok).toBe(false)
    expect(refused.error).toContain('defending player controls')
    game.seats[1].battlefieldCards.push(game.copy('Island', 'their-island', 2))
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const declared: any = declareAttacker(game.seats, game.state, 1, 'serpent', 2)
    expect(declared.ok, declared.error).toBe(true)
  })
})
