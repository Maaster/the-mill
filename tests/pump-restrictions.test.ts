import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ET1: Pump keywords that are this-turn restrictions: "can't attack (or
// block) this turn" (508.1c, 509.1b), "can't block this turn", and "prevent
// all (combat) damage that would be dealt by <it> this turn" (615).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Off Balance', 'Change of Heart', 'Siegebreaker Giant', 'Subdue', 'Soul Parry',
    'Endbringer', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (seatId: number, name: string, targets: Record<string, unknown>) => {
    const spell = { ...structuredClone(cards.get(name)), id: `spell-${name}-${seatId}`, ownerSeatId: seatId, rotation: 0 }
    seats[seatId - 1].handCards.push(spell)
    // Mana empties as steps end.
    seats[seatId - 1].manaCounters = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    resolveAll()
  }
  const activate = (seatId: number, cardId: string, abilityIndex: number, targetCardId?: string) => {
    state.prioritySeatId = seatId
    const activated: any = activateLandAbility(seats, state, seatId, cardId, abilityIndex, targetCardId)
    expect(activated.ok, activated.error).toBe(true)
    resolveAll()
  }
  const attack = (ids: string[]) => {
    for (const id of ids) {
      const declared: any = declareAttacker(seats, state, 1, id, 2)
      expect(declared.ok, declared.error).toBe(true)
    }
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, advanced.turnState)
    expect(state.step).toBe('declareBlockers')
    refreshBattlefieldRuleEffects(seats, state)
  }
  const combatDamage = () => {
    state.step = 'combatDamage'
    const result: any = resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
  }
  return { seats, state, put, cast, activate, attack, combatDamage }
}

describe('pump keywords that restrict a creature this turn', () => {
  it("keeps the target from attacking and from blocking this turn (Off Balance)", () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'defender')
    game.cast(2, 'Off Balance', { targetCardId: 'bears' })
    expect((declareAttacker(game.seats, game.state, 1, 'bears', 2) as any).ok).toBe(false)
    game.attack(['giant'])
    game.cast(1, 'Off Balance', { targetCardId: 'defender' })
    expect((declareBlocker(game.seats, game.state, 2, 'defender', 'giant') as any).ok).toBe(false)
  })

  it("keeps the target from attacking, but it can still block (Change of Heart)", () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'defender')
    game.cast(2, 'Change of Heart', { targetCardId: 'bears' })
    expect((declareAttacker(game.seats, game.state, 1, 'bears', 2) as any).ok).toBe(false)
    game.cast(1, 'Change of Heart', { targetCardId: 'defender' })
    game.attack(['giant'])
    expect((declareBlocker(game.seats, game.state, 2, 'defender', 'giant') as any).ok).toBe(true)
  })

  it("makes the target unable to block this turn (Siegebreaker Giant)", () => {
    const game = table()
    game.put(1, 'Siegebreaker Giant', 'siegebreaker')
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'defender')
    game.put(2, 'Grizzly Bears', 'other')
    game.activate(1, 'siegebreaker', 0, 'defender')
    game.attack(['giant'])
    expect((declareBlocker(game.seats, game.state, 2, 'defender', 'giant') as any).ok).toBe(false)
    expect((declareBlocker(game.seats, game.state, 2, 'other', 'giant') as any).ok).toBe(true)
  })

  it('prevents the combat damage the target would deal and gives it +0/+X (Subdue)', () => {
    const game = table()
    const giant = game.put(1, 'Hill Giant', 'giant')
    game.put(1, 'Grizzly Bears', 'bears')
    game.attack(['giant', 'bears'])
    game.cast(2, 'Subdue', { targetCardId: 'giant' })
    const derived: any = deriveCardCharacteristics(giant, game.state.continuousEffects, game.seats, game.state)
    expect([derived.power, derived.toughness]).toEqual([3, 7])
    game.combatDamage()
    // Only the Bears' 2 damage is dealt.
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('prevents all damage, combat or not, that one or two targets would deal (Soul Parry)', () => {
    const game = table()
    game.put(1, 'Hill Giant', 'giant')
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Endbringer', 'endbringer')
    const target = game.put(2, 'Grizzly Bears', 'defender')
    game.cast(2, 'Soul Parry', { targetCardIds: ['giant', 'endbringer'] })
    game.activate(1, 'endbringer', 0, 'defender')
    expect(target.damageMarked).toBe(0)
    game.attack(['giant', 'bears'])
    game.combatDamage()
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('deals its damage when no prevention applies (Endbringer)', () => {
    const game = table()
    game.put(1, 'Endbringer', 'endbringer')
    const target = game.put(2, 'Grizzly Bears', 'defender')
    game.activate(1, 'endbringer', 0, 'defender')
    expect(target.damageMarked).toBe(1)
  })
})
