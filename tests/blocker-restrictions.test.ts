import { beforeAll, describe, expect, it } from 'vitest'
import { getCardActivatedAbilityDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Can't be blocked by <creatures>" (ZB1): blocker filters on the attacker,
// printed on a permanent or given until end of turn.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Vine Mare', 'Treetop Rangers', 'Dread Charge', 'Joven\'s Tools', 'Grizzly Bears',
    'Hypnotic Specter', 'Serra Angel', 'Wall of Stone', 'Dread Warlock', 'Ghirapur Guide', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [] }
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  // Seat 1 attacks seat 2 with the attacker; whether seat 2's blocker may block it.
  const canBlock = (attackerId: string, blockerId: string) => {
    state.step = 'declareBlockers'
    state.activeSeatId = 2
    state.prioritySeatId = 2
    state.attackers = [{ cardId: attackerId, defenderSeatId: 2 }]
    state.blockers = []
    const result = declareBlocker(seats, state, 2, blockerId, attackerId)
    state.step = 'precombatMain'
    state.activeSeatId = 1
    state.prioritySeatId = 1
    return result.ok
  }
  return { seats, state, put, canBlock }
}

describe('printed blocker restrictions', () => {
  it('cannot be blocked by black creatures (Vine Mare)', () => {
    const game = table()
    game.put(0, 'Vine Mare', 'mare')
    game.put(1, 'Hypnotic Specter', 'specter')
    game.put(1, 'Grizzly Bears', 'bear')
    expect(game.canBlock('mare', 'specter')).toBe(false)
    expect(game.canBlock('mare', 'bear')).toBe(true)
  })

  it('can be blocked only by creatures with flying (Treetop Rangers)', () => {
    const game = table()
    game.put(0, 'Treetop Rangers', 'rangers')
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(1, 'Serra Angel', 'angel')
    expect(game.canBlock('rangers', 'bear')).toBe(false)
    expect(game.canBlock('rangers', 'angel')).toBe(true)
  })
})

describe('blocker restrictions until end of turn', () => {
  it('gives your black creatures "can\'t be blocked except by black creatures" this turn (Dread Charge)', () => {
    const game = table()
    game.put(0, 'Dread Warlock', 'warlock')
    game.put(0, 'Hypnotic Specter', 'own-specter')
    game.put(0, 'Grizzly Bears', 'own-bear')
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(1, 'Hypnotic Specter', 'specter')
    const charge = { ...structuredClone(cards.get('Dread Charge')), id: 'charge', ownerSeatId: 1 }
    game.seats[0].handCards.push(charge)
    const cast = castSpell(game.seats, game.state, 1, 'charge', getCardSpellDefinition(charge), {}, [], {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.canBlock('own-specter', 'bear')).toBe(false)
    expect(game.canBlock('own-specter', 'specter')).toBe(true)
    expect(game.canBlock('own-bear', 'bear')).toBe(true)
  })

  it('stops creatures with power 2 or less from blocking the target this turn (Ghirapur Guide)', () => {
    const game = table()
    game.put(0, 'Ghirapur Guide', 'guide')
    game.put(0, 'Grizzly Bears', 'own-bear')
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(1, 'Hill Giant', 'giant')
    const activated = activateLandAbility(game.seats, game.state, 1, 'guide', 0, 'own-bear')
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.canBlock('own-bear', 'bear')).toBe(false)
    expect(game.canBlock('own-bear', 'giant')).toBe(true)
  })

  // Joven's Tools is full through its legacy definition; its restriction is now
  // also checked when a blocker is declared.
  it('makes the target creature unblockable except by Walls this turn (Joven\'s Tools)', () => {
    const game = table()
    game.put(0, "Joven's Tools", 'tools')
    game.put(0, 'Grizzly Bears', 'own-bear')
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(1, 'Wall of Stone', 'wall')
    const index = (getCardActivatedAbilityDefinition(game.seats[0].battlefieldCards[0])?.activatedAbilities ?? [])
      .findIndex((ability: any) => ability.tapCost === true)
    const activated = activateLandAbility(game.seats, game.state, 1, 'tools', index, 'own-bear')
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.canBlock('own-bear', 'bear')).toBe(false)
    expect(game.canBlock('own-bear', 'wall')).toBe(true)
  })
})
