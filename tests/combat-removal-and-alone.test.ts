import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

// CW2: "remove ... from combat" (506.4: it stops attacking or blocking; an
// attacker stays blocked, 509.1h; a blocker of a removed attacker deals no
// combat damage, 510.1c) and "can't attack / block alone", "can only attack
// alone" (506.5).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gustcloak Runner', 'Reconnaissance', 'Mogg Flunkies', 'Craven Hulk', 'Errantry',
    'Pipsqueak, Rebel Strongarm', 'Hollowhenge Spirit', 'Lost in the Woods', 'Forest', 'Grizzly Bears', 'Hill Giant', 'Colossal Dreadmaw'])
})

// Seat 1 attacks seat 2.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seat: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const permanent = { ...copy(name, id, seat), ...extra }
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const replaceState = (next: any) => {
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, next)
  }
  const advance = () => {
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    if (advanced.ok) replaceState(advanced.turnState)
    return advanced
  }
  // Both players pass priority (blockers are finished, triggers go on the stack).
  const passBoth = () => {
    for (const seatId of [1, 2]) {
      state.prioritySeatId = seatId
      const passed: any = passPriority(seats, state, seatId, getBattlefieldTriggeredAbilities)
      expect(passed.ok, passed.error).toBe(true)
      replaceState(passed.turnState)
      if (state.stack.length > 0) return
    }
  }
  // Whether the step may be finished as declared so far.
  const legal = () => {
    const snapshot = structuredClone(state)
    const result = advance()
    replaceState(snapshot)
    return result.ok === true
  }
  const attack = (...ids: string[]) => {
    refreshBattlefieldRuleEffects(seats, state)
    for (const id of ids) {
      const declared: any = declareAttacker(seats, state, 1, id, 2)
      expect(declared.ok, declared.error).toBe(true)
    }
  }
  const toBlockers = () => {
    expect(advance().ok).toBe(true)
    expect(state.step).toBe('declareBlockers')
    refreshBattlefieldRuleEffects(seats, state)
  }
  const block = (blockerId: string, attackerId: string) => {
    const declared: any = declareBlocker(seats, state, 2, blockerId, attackerId)
    expect(declared.ok, declared.error).toBe(true)
  }
  const resolveStack = (answer?: string) => {
    for (let guard = 0; state.stack.length > 0 || state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(10)
      if (state.pendingKeywordChoice) {
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value: answer })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const damage = () => {
    const result: any = resolveCombatDamage(seats, state, getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    if (result.turnState) replaceState(result.turnState)
  }
  return { seats, state, put, advance, passBoth, legal, attack, toBlockers, block, resolveStack, damage }
}

describe('removing a creature from combat', () => {
  it('untaps a blocked Gustcloak Runner and removes it from combat: neither it nor its blocker deals damage', () => {
    const game = table()
    const runner = game.put(1, 'Gustcloak Runner', 'runner')
    const bears = game.put(2, 'Grizzly Bears', 'bears')
    game.attack('runner')
    game.toBlockers()
    game.block('bears', 'runner')
    game.passBoth()
    expect(game.state.stack).toHaveLength(1)
    game.resolveStack('yes')
    expect(runner.rotation).toBe(0)
    expect(game.state.attackers).toEqual([])
    expect(game.advance().ok).toBe(true)
    expect(game.state.step).toBe('combatDamage')
    game.damage()
    expect(runner.damageMarked ?? 0).toBe(0)
    expect(bears.damageMarked ?? 0).toBe(0)
    expect(game.seats[1].lifeTotal).toBe(20)
  })

  it('keeps it in combat when its controller declines', () => {
    const game = table()
    const runner = game.put(1, 'Gustcloak Runner', 'runner')
    const bears = game.put(2, 'Grizzly Bears', 'bears')
    game.attack('runner')
    game.toBlockers()
    game.block('bears', 'runner')
    game.passBoth()
    expect(game.state.stack).toHaveLength(1)
    game.resolveStack('no')
    expect(game.advance().ok).toBe(true)
    expect(runner.rotation).toBe(90)
    game.damage()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('runner')
    expect(bears.damageMarked ?? 0).toBe(1)
  })

  it('removes an attacking creature you control from combat and untaps it (Reconnaissance)', () => {
    const game = table()
    const giant = game.put(1, 'Hill Giant', 'giant')
    game.put(1, 'Reconnaissance', 'reconnaissance')
    game.attack('giant')
    game.toBlockers()
    expect(game.advance().ok).toBe(true)
    game.state.prioritySeatId = 1
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'reconnaissance', 0, 'giant')
    expect(activated.ok, activated.error).toBe(true)
    game.resolveStack()
    expect(giant.rotation).toBe(0)
    game.damage()
    expect(game.seats[1].lifeTotal).toBe(20)
  })

  it('removes the attacker when the revealed card is a Forest, and puts it on the bottom (Lost in the Woods)', () => {
    for (const [top, removed] of [['Forest', true], ['Grizzly Bears', false]] as const) {
      const game = table()
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Lost in the Woods', 'woods')
      game.seats[1].mainDeck.push({ ...structuredClone(cards.get('Hill Giant')), id: 'second', ownerSeatId: 2 },
        { ...structuredClone(cards.get(top)), id: 'top', ownerSeatId: 2 })
      game.attack('giant')
      game.passBoth()
      expect(game.state.stack).toHaveLength(1)
      game.resolveStack()
      expect(game.state.attackers.map((attack: any) => attack.cardId)).toEqual(removed ? [] : ['giant'])
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).toEqual(['top', 'second'])
    }
  })

  it('leaves an attacker blocked when its only blocker is removed: no damage without trample (Hollowhenge Spirit; 509.1h)', () => {
    const game = table()
    game.put(1, 'Hill Giant', 'giant')
    const bears = game.put(2, 'Grizzly Bears', 'bears')
    game.attack('giant')
    game.toBlockers()
    game.block('bears', 'giant')
    expect(game.advance().ok).toBe(true)
    // Seat 2 flashes in Hollowhenge Spirit; its enters trigger targets the blocker.
    game.put(2, 'Hollowhenge Spirit', 'spirit')
    const event = { type: 'permanent-entered', cardId: 'spirit', seatId: 2 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    // Only the attacking or blocking creatures are offered.
    expect(targetCardIds(game.state)?.sort()).toEqual(['bears', 'giant'])
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'bears' })
    expect(answered.ok, answered.error).toBe(true)
    game.resolveStack()
    expect(game.state.blockers).toEqual([])
    expect(game.state.attackers.map((attack: any) => attack.cardId)).toEqual(['giant'])
    game.damage()
    expect(game.seats[1].lifeTotal).toBe(20)
    expect(bears.damageMarked ?? 0).toBe(0)
  })

  it('assigns all its damage to the player with trample once its blockers are removed (702.19e)', () => {
    const game = table()
    game.put(1, 'Colossal Dreadmaw', 'dreadmaw')
    game.put(2, 'Grizzly Bears', 'bears')
    game.attack('dreadmaw')
    game.toBlockers()
    game.block('bears', 'dreadmaw')
    expect(game.advance().ok).toBe(true)
    game.put(2, 'Hollowhenge Spirit', 'spirit')
    const event = { type: 'permanent-entered', cardId: 'spirit', seatId: 2 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'bears' })
    expect(answered.ok, answered.error).toBe(true)
    game.resolveStack()
    game.damage()
    expect(game.seats[1].lifeTotal).toBe(14)
  })
})

describe("creatures that can't attack or block alone", () => {
  it("can't attack alone, but can with another attacker (Mogg Flunkies)", () => {
    const game = table()
    game.put(1, 'Mogg Flunkies', 'flunkies')
    game.put(1, 'Grizzly Bears', 'bears')
    game.attack('flunkies')
    expect(game.legal()).toBe(false)
    game.attack('bears')
    expect(game.legal()).toBe(true)
  })

  it("can't block alone, but can with another blocker (Craven Hulk)", () => {
    const game = table()
    game.put(1, 'Hill Giant', 'giant')
    game.put(1, 'Grizzly Bears', 'attacking-bears')
    game.put(2, 'Craven Hulk', 'hulk')
    game.put(2, 'Grizzly Bears', 'bears')
    game.attack('giant', 'attacking-bears')
    game.toBlockers()
    game.block('hulk', 'giant')
    expect(game.legal()).toBe(false)
    game.block('bears', 'attacking-bears')
    expect(game.legal()).toBe(true)
  })

  it('can attack only alone while enchanted (Errantry)', () => {
    const game = table()
    game.put(1, 'Hill Giant', 'giant')
    game.put(1, 'Errantry', 'errantry', { attachedToCardId: 'giant' })
    game.put(1, 'Grizzly Bears', 'bears')
    game.attack('giant', 'bears')
    expect(game.legal()).toBe(false)
    game.state.attackers = game.state.attackers.filter((attack: any) => attack.cardId === 'giant')
    expect(game.legal()).toBe(true)
  })

  it("can't attack alone unless it has a +1/+1 counter (Pipsqueak, Rebel Strongarm)", () => {
    const game = table()
    const pipsqueak = game.put(1, 'Pipsqueak, Rebel Strongarm', 'pipsqueak')
    game.attack('pipsqueak')
    expect(game.legal()).toBe(false)
    pipsqueak.plusOneCounters = 1
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.legal()).toBe(true)
  })
})
