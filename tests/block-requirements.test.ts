import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CW1: "all creatures able to block <creature> do so" (Lure) and "<creature>
// must be blocked [this turn] if able", from an Aura, a creature's own
// ability or a spell: requirements checked when blockers are declared
// (509.1c), never beyond what a blocker is able to do.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lure', 'Prized Unicorn', "Gaea's Protector", 'Irresistible Prey',
    'Taunting Challenge', 'Grizzly Bears', 'Hill Giant', 'Wind Drake'])
})

// Seat 1 attacks seat 2.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seat: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const permanent = { ...copy(name, id, seat), ...extra }
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const cast = (name: string, targetCardId: string) => {
    const spell = copy(name, `${name}-spell`, 1)
    seats[0].handCards.push(spell)
    const result: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId },
      getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const advance = () => {
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    if (advanced.ok) {
      for (const key of Object.keys(state)) delete state[key]
      Object.assign(state, advanced.turnState)
    }
    return advanced
  }
  const attack = (...attackerIds: string[]) => {
    state.step = 'declareAttackers'
    refreshBattlefieldRuleEffects(seats, state)
    for (const id of attackerIds) {
      const declared: any = declareAttacker(seats, state, 1, id, 2)
      expect(declared.ok, declared.error).toBe(true)
    }
    expect(advance().ok).toBe(true)
    expect(state.step).toBe('declareBlockers')
    refreshBattlefieldRuleEffects(seats, state)
  }
  const block = (blockerId: string, attackerId: string) => {
    const declared: any = declareBlocker(seats, state, 2, blockerId, attackerId)
    expect(declared.ok, declared.error).toBe(true)
  }
  // Whether blockers as declared so far may be finished (the step advances).
  const blocksLegal = () => {
    const snapshot = structuredClone(state)
    const result = advance()
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, snapshot)
    return result.ok === true
  }
  const unblock = () => { state.blockers = []; for (const attack of state.attackers) attack.blockerOrder = [] }
  return { seats, state, put, cast, attack, block, blocksLegal, unblock }
}

describe('all creatures able to block it do so', () => {
  it('makes every creature able to block the enchanted creature block it (Lure)', () => {
    const game = table()
    game.put(1, 'Hill Giant', 'giant')
    game.put(1, 'Lure', 'lure', { attachedToCardId: 'giant' })
    game.put(1, 'Grizzly Bears', 'attacker-bears')
    game.put(2, 'Grizzly Bears', 'bears-1')
    game.put(2, 'Grizzly Bears', 'bears-2')
    game.put(2, 'Grizzly Bears', 'tapped-bears', { rotation: 90 })
    game.attack('giant', 'attacker-bears')
    expect(game.blocksLegal()).toBe(false)
    game.block('bears-1', 'giant')
    expect(game.blocksLegal()).toBe(false)
    // Blocking the other attacker instead doesn't obey the requirement.
    game.block('bears-2', 'attacker-bears')
    expect(game.blocksLegal()).toBe(false)
    game.unblock()
    game.block('bears-1', 'giant')
    game.block('bears-2', 'giant')
    // The tapped creature isn't able to block, so it isn't required to.
    expect(game.blocksLegal()).toBe(true)
  })

  it('requires only creatures able to block it (Prized Unicorn and a flying attacker)', () => {
    const game = table()
    game.put(1, 'Prized Unicorn', 'unicorn')
    game.put(1, 'Wind Drake', 'drake')
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Wind Drake', 'blocking-drake')
    game.attack('unicorn', 'drake')
    game.block('bears', 'unicorn')
    expect(game.blocksLegal()).toBe(false)
    game.block('blocking-drake', 'unicorn')
    expect(game.blocksLegal()).toBe(true)
  })

  it('applies this turn to the target of the spell (Taunting Challenge)', () => {
    const game = table()
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    game.cast('Taunting Challenge', 'giant')
    game.attack('giant')
    expect(game.blocksLegal()).toBe(false)
    game.block('bears', 'giant')
    expect(game.blocksLegal()).toBe(true)
  })
})

describe('must be blocked if able', () => {
  it("needs one blocker when one is able (Gaea's Protector)", () => {
    const game = table()
    game.put(1, "Gaea's Protector", 'protector')
    game.put(1, 'Grizzly Bears', 'attacker-bears')
    game.put(2, 'Grizzly Bears', 'bears-1')
    game.put(2, 'Grizzly Bears', 'bears-2')
    game.attack('protector', 'attacker-bears')
    expect(game.blocksLegal()).toBe(false)
    game.block('bears-1', 'protector')
    game.block('bears-2', 'attacker-bears')
    expect(game.blocksLegal()).toBe(true)
  })

  it("doesn't let the only able blocker block an attacker without a requirement instead (509.1c)", () => {
    const game = table()
    game.put(1, "Gaea's Protector", 'protector')
    game.put(1, 'Grizzly Bears', 'attacker-bears')
    game.put(2, 'Grizzly Bears', 'bears')
    game.attack('protector', 'attacker-bears')
    game.block('bears', 'attacker-bears')
    expect(game.blocksLegal()).toBe(false)
  })

  it('needs no blocker when none is able', () => {
    const game = table()
    game.put(1, "Gaea's Protector", 'protector')
    game.put(2, 'Grizzly Bears', 'bears', { rotation: 90 })
    game.attack('protector')
    expect(game.blocksLegal()).toBe(true)
  })

  it('applies this turn to the target of the spell (Irresistible Prey)', () => {
    const game = table()
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'library-card', ownerSeatId: 1 })
    game.cast('Irresistible Prey', 'giant')
    expect(game.seats[0].handCards.map((card: any) => card.id)).toContain('library-card')
    game.attack('giant')
    expect(game.blocksLegal()).toBe(false)
    game.block('bears', 'giant')
    expect(game.blocksLegal()).toBe(true)
  })

  it('lets the only blocker obey either requirement when a Lure creature and a must-be-blocked creature attack', () => {
    const game = table()
    game.put(1, 'Prized Unicorn', 'unicorn')
    game.put(1, "Gaea's Protector", 'protector')
    game.put(2, 'Grizzly Bears', 'bears')
    game.attack('unicorn', 'protector')
    game.block('bears', 'protector')
    expect(game.blocksLegal()).toBe(true)
    game.unblock()
    game.block('bears', 'unicorn')
    expect(game.blocksLegal()).toBe(true)
  })
})
