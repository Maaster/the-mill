import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareBlocker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SN6: "Damage that would be dealt by this creature can't be prevented"
// (Excruciator), "Combat damage can't be prevented" (Frenzied Baloth) and
// "can't be blocked as long as defending player controls an artifact" (Neurok Spy),
// and "enchanted artifact ... its activated abilities can't be activated" (Stasis Cocoon).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Excruciator', 'Frenzied Baloth', 'Neurok Spy', 'Paladin en-Vec', 'Raging Goblin', 'Fog',
    'Shock', 'Grizzly Bears', 'Mind Stone', 'Stasis Cocoon', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const cast = (name: string, seatId: number, choices: object = {}) => {
    const card = copy(name, `spell-${name}`, seatId)
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), choices, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  }
  return { seats, state, put, cast }
}

describe('static abilities on damage prevention and blocking', () => {
  it("deals Excruciator's damage through protection, but not another red source's", () => {
    const game = table()
    game.put(1, 'Excruciator', 'excruciator')
    game.put(1, 'Raging Goblin', 'goblin')
    const paladin = game.put(2, 'Paladin en-Vec', 'paladin')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const hit = (sourceCardId: string) => dealDamageForRules(game.seats, game.state, { sourceCardId, controllerSeatId: 1 },
      { sourceCardId, targetCardId: 'paladin' }, [], () => 1)
    hit('goblin')
    expect(paladin.damageMarked ?? 0).toBe(0)
    hit('excruciator')
    expect(paladin.damageMarked).toBe(1)
  })

  it('deals combat damage through Fog (Frenzied Baloth)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Frenzied Baloth', 'baloth')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.step = 'declareBlockers'
    game.state.attackers = [{ cardId: 'bears', defenderSeatId: 2 }]
    game.cast('Fog', 2)
    game.state.step = 'combatDamage'
    const dealt: any = resolveCombatDamage(game.seats, game.state)
    expect(dealt.ok, dealt.error).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it("can't be blocked while the defending player controls an artifact (Neurok Spy)", () => {
    const game = table()
    game.put(1, 'Neurok Spy', 'spy')
    game.put(2, 'Grizzly Bears', 'bears')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.step = 'declareBlockers'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 2
    game.state.attackers = [{ cardId: 'spy', defenderSeatId: 2 }]
    const stone = game.put(2, 'Mind Stone', 'stone')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const refused: any = declareBlocker(game.seats, game.state, 2, 'bears', 'spy')
    expect(refused.ok).toBe(false)
    game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((card: any) => card !== stone)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const blocked: any = declareBlocker(game.seats, game.state, 2, 'bears', 'spy')
    expect(blocked.ok, blocked.error).toBe(true)
  })

  it("stops the enchanted artifact's activated abilities, not another artifact's (Stasis Cocoon)", () => {
    const game = table()
    game.put(2, 'Sol Ring', 'ring')
    game.put(2, 'Sol Ring', 'free-ring')
    game.seats[0].battlefieldCards.push({ ...structuredClone(cards.get('Stasis Cocoon')), id: 'cocoon', ownerSeatId: 1, rotation: 0,
      attachedToCardId: 'ring' })
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.prioritySeatId = 2
    expect((activateLandAbility(game.seats, game.state, 2, 'ring', 0) as any).ok).toBe(false)
    expect((activateLandAbility(game.seats, game.state, 2, 'free-ring', 0) as any).ok).toBe(true)
  })
})
