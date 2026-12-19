import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { activateKeywordAbility } from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { ruleOfActive } from '../server/engine/card-definition.mjs'

describe('Phase 2A: keywordActionCostRules ability-loss regression (formerly b27Rules)', () => {
  const NAMES = [
    'Silver-Fur Master',
    'Ninja of the Deep Hours',
    'Boom Scholar',
    'Elvish Refueler',
    'Sabotage Strategist',
    'Wonder Man, Hollywood Hero',
    'Hulk, Gamma Goliath',
    'Extremis Elite',
    'Witness Protection',
    'Grizzly Bears',
    'Island',
  ]
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const pool = (game: any, mana: Record<string, number>, seatId = 1) => {
    const seat = game.seats[seatId - 1]
    for (const key of Object.keys(seat.manaCounters)) seat.manaCounters[key] = mana[key] ?? 0
  }

  const totalPool = (game: any, seatId = 1) =>
    Object.values(game.seats[seatId - 1].manaCounters).reduce((sum: number, n: any) => sum + n, 0) as number

  const enchantWithWitnessProtection = (game: any, targetId: string, auraId = 'wp') => {
    const aura = game.put(2, 'Witness Protection', auraId)
    aura.attachedToCardId = targetId
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(game.find(targetId)).abilitiesRemoved).toBe(true)
  }

  it('ruleOfActive suppresses keywordActionCostRules when the permanent loses all abilities', () => {
    const game = familyTable(cards) as any
    const fur = game.put(1, 'Silver-Fur Master', 'fur')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(ruleOfActive(game.seats, game.state, 'keywordActionCostRules')(fur)?.keywordActionCostRules).toBeTruthy()

    enchantWithWitnessProtection(game, 'fur')
    expect(ruleOfActive(game.seats, game.state, 'keywordActionCostRules')(fur)).toBeNull()
  })

  it('Ninjutsu cost reduction (Silver-Fur Master) is suppressed when Silver-Fur Master loses all abilities', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Silver-Fur Master', 'fur')
    game.put(1, 'Grizzly Bears', 'bear').rotation = 90
    game.put(1, 'Ninja of the Deep Hours', 'ninja', 'handCards')
    Object.assign(game.state, {
      step: 'declareBlockers',
      activeSeatId: 1,
      prioritySeatId: 1,
      attackersFinalized: true,
      blockersFinalized: true,
      attackers: [{ cardId: 'bear', defenderSeatId: 2 }],
      blockers: [],
    })

    enchantWithWitnessProtection(game, 'fur')
    // Ninja of the Deep Hours has Ninjutsu {1}{U}; without Silver-Fur Master's reduction, {U} is not enough.
    pool(game, { blue: 1 })
    const failed = activateKeywordAbility(game.seats, game.state, 1, 'ninja', 'ninjutsu', 'bear', getBattlefieldTriggeredAbilities) as any
    expect(failed.ok).toBe(false)

    // Paying full {1}{U} succeeds.
    pool(game, { blue: 1, colorless: 1 })
    const paid = activateKeywordAbility(game.seats, game.state, 1, 'ninja', 'ninjutsu', 'bear', getBattlefieldTriggeredAbilities) as any
    expect(paid.ok, paid.error).toBe(true)
  })

  it('Exhaust cost reduction (Boom Scholar) is suppressed when Boom Scholar loses all abilities', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Boom Scholar', 'boom')
    game.put(1, 'Sabotage Strategist', 'strategist')
    enchantWithWitnessProtection(game, 'boom')

    game.mana()
    const before = totalPool(game)
    const result = game.activate('strategist', { seatId: 1 })
    expect(result.ok, result.error).toBe(true)
    const paid = before - totalPool(game)
    // Sabotage Strategist's Exhaust is {5}{U}{U} (7 mana); Boom Scholar's {2} reduction must be suppressed.
    expect(paid).toBe(7)
  })

  it('Reusable Exhaust (Elvish Refueler) is suppressed when Elvish Refueler loses all abilities', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Elvish Refueler', 'refueler')
    game.put(1, 'Sabotage Strategist', 'strategist')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    game.mana()
    const first = game.activate('strategist', { seatId: 1 })
    expect(first.ok, first.error).toBe(true)
    game.trigger(first.events ?? [])
    game.drain()

    // Advance to a later turn so Elvish Refueler would normally allow reusing Exhaust.
    game.state.turnNumber += 1
    game.step('upkeep')
    game.state.step = 'precombatMain'

    enchantWithWitnessProtection(game, 'refueler')
    game.mana()
    const second = game.activate('strategist', { seatId: 1 })
    expect(second.ok).toBe(false)
  })

  it('Power-up additional activation (Wonder Man, Hollywood Hero) and cost reduction (Hulk, Gamma Goliath) are suppressed on ability loss', () => {
    const game = familyTable(cards) as any
    const wonder = game.put(1, 'Wonder Man, Hollywood Hero', 'wonder')
    const hulk = game.put(1, 'Hulk, Gamma Goliath', 'hulk')
    const elite = game.put(1, 'Extremis Elite', 'elite')
    wonder.enteredTurnNumber = -5
    hulk.enteredTurnNumber = -5
    elite.enteredTurnNumber = -5

    enchantWithWitnessProtection(game, 'wonder', 'wp-wonder')
    enchantWithWitnessProtection(game, 'hulk', 'wp-hulk')

    const powerUp = () => {
      game.state.prioritySeatId = 1
      const result = activateKeywordAbility(
        game.seats,
        game.state,
        1,
        'elite',
        'powerUp',
        undefined,
        [],
        [],
        undefined,
        [],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        2,
      ) as any
      if (result.ok) {
        game.trigger(result.events ?? [])
        game.drain()
      }
      return result
    }

    // Extremis Elite Power-up is {4}{R}. With Hulk suppressed, {1}{R} must fail.
    pool(game, { red: 1, colorless: 1 })
    expect(powerUp().ok).toBe(false)

    // Full {4}{R} succeeds once.
    pool(game, { red: 1, colorless: 4 })
    const first = powerUp()
    expect(first.ok, first.error).toBe(true)

    // With Wonder Man suppressed, a second Power-up activation must fail.
    pool(game, { red: 1, colorless: 4 })
    expect(powerUp().ok).toBe(false)
  })
})
