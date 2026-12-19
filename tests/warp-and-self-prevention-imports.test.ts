import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KT4: imported Warp {cost} (702.185) and "Prevent all [combat] damage that
// would be dealt to [and dealt by] this creature".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Red Tiger Mechan', 'Guard Gomazoa', 'Cho-Manno, Revolutionary', 'Fog Bank',
    'Craw Wurm', 'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    attackers: [], blockers: [], attackersFinalized: false, blockersFinalized: false }
  return { seats, state, copy }
}

// A Craw Wurm (6/4) of seat 2 attacks seat 1; `blockerId` of seat 1 blocks it.
function combat(game: ReturnType<typeof table>, blockerId: string) {
  const wurm = game.copy('Craw Wurm', 'wurm', 2)
  wurm.rotation = 90
  game.seats[1].battlefieldCards.push(wurm)
  refreshBattlefieldRuleEffects(game.seats, game.state)
  Object.assign(game.state, { activeSeatId: 2, step: 'combatDamage', attackersFinalized: true, blockersFinalized: true,
    attackers: [{ cardId: 'wurm', defenderSeatId: 1 }], blockers: [{ cardId: blockerId, attackerId: 'wurm' }] })
  expect(resolveCombatDamage(game.seats, game.state).ok).toBe(true)
  return wurm
}

describe('imported Warp', () => {
  it('casts for its warp cost, exiles it at the next end step and casts it from exile later (Red Tiger Mechan)', () => {
    const game = table()
    const mechan = game.copy('Red Tiger Mechan', 'mechan')
    game.seats[0].handCards.push(mechan)
    const definition: any = getCardSpellDefinition(mechan)
    expect(definition?.warpCost).toEqual({ generic: 1, red: 1 })
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
    const cast: any = castSpell(game.seats, game.state, 1, 'mechan', definition, {}, getBattlefieldTriggeredAbilities, { warp: true })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'mechan')?.warpExileTurnNumber).toBe(2)
    const endStep: any = advanceCombatStep(game.seats, { ...game.state, step: 'postcombatMain' }, getBattlefieldTriggeredAbilities)
    expect(endStep.turnState.step).toBe('endStep')
    expect(resolveTopOfStack(game.seats, endStep.turnState).ok).toBe(true)
    expect(game.seats[0].exileCards[0]).toMatchObject({ id: 'mechan', warpReadyTurnNumber: 3 })
    const later = { ...table().state, turnNumber: 3 }
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 3 }
    const recast: any = castSpell(game.seats, later, 1, 'mechan', getCardSpellDefinition(game.seats[0].exileCards[0]), {},
      getBattlefieldTriggeredAbilities, { sourceZone: 'warp' })
    expect(recast.ok, recast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, later).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('mechan')
  })
})

describe('imported self damage prevention', () => {
  it('prevents combat damage dealt to it, not the damage it deals (Guard Gomazoa)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Guard Gomazoa', 'gomazoa'))
    const wurm = combat(game, 'gomazoa')
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'gomazoa').damageMarked).toBe(0)
    expect(wurm.damageMarked).toBe(1)
  })

  it('prevents combat damage dealt to and by it (Fog Bank)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Fog Bank', 'fog-bank'))
    const wurm = combat(game, 'fog-bank')
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'fog-bank').damageMarked).toBe(0)
    expect(wurm.damageMarked).toBe(0)
  })

  it('prevents all damage dealt to it, combat or not (Cho-Manno, Revolutionary)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Cho-Manno, Revolutionary', 'cho'))
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const bolt = game.copy('Lightning Bolt', 'bolt', 2)
    game.seats[1].handCards.push(bolt)
    game.seats[1].manaCounters.red = 1
    Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
    const cast: any = castSpell(game.seats, game.state, 2, 'bolt', getCardSpellDefinition(bolt), { targetCardId: 'cho' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'cho').damageMarked).toBe(0)
    combat(game, 'cho')
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'cho').damageMarked).toBe(0)
  })
})
