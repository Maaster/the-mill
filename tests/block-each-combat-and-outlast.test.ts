import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KE2: "<this creature> blocks each combat if able", "All creatures block each
// combat if able" (509.1c), "Target creature blocks target creature this turn
// if able" and its forms on spells, and Outlast (702.107), from the import.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Razorgrass Screen', 'Grand Melee', 'Relentless Raptor', 'Hunt Down',
    'Feral Contest', 'Monstrous Step', 'Abzan Falconer', 'Grizzly Bears', 'Hill Giant', 'Wind Drake'])
})

// Seat 1 is active; seat 2 its opponent.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    seats[seat - 1].battlefieldCards.push(copy(name, id, seat))
  }
  const advance = () => {
    refreshBattlefieldRuleEffects(seats, state)
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    if (advanced.ok) {
      for (const key of Object.keys(state)) delete state[key]
      Object.assign(state, advanced.turnState)
    }
    return advanced
  }
  const advanceTo = (step: string) => {
    for (let guard = 0; state.step !== step; guard += 1) {
      expect(guard, `reaching ${step} from ${state.step}`).toBeLessThan(12)
      const advanced = advance()
      expect(advanced.ok, advanced.error).toBe(true)
    }
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, id: string, targets: any) => {
    const spell = copy(name, id, 1)
    seats[0].handCards.push(spell)
    refreshBattlefieldRuleEffects(seats, state)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const attack = (cardId: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    const declared: any = declareAttacker(seats, state, 1, cardId, 2)
    expect(declared.ok, declared.error).toBe(true)
  }
  const block = (blockerId: string, attackerId: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    return declareBlocker(seats, state, 2, blockerId, attackerId) as any
  }
  return { seats, state, put, advance, advanceTo, resolveAll, cast, attack, block }
}

describe('blocks each combat if able', () => {
  it('must block some attacker when it can (Razorgrass Screen)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Razorgrass Screen', 'screen')
    game.advanceTo('declareAttackers')
    game.attack('bears')
    game.advanceTo('declareBlockers')
    const unblocked = game.advance()
    expect(unblocked.ok).toBe(false)
    expect(unblocked.error).toMatch(/Razorgrass Screen must block/)
    expect(game.block('screen', 'bears').ok).toBe(true)
    const advanced = game.advance()
    expect(advanced.ok, advanced.error).toBe(true)
  })

  it('asks nothing when it could block no attacker (Razorgrass Screen against a flyer)', () => {
    const game = table()
    game.put(1, 'Wind Drake', 'drake')
    game.put(2, 'Razorgrass Screen', 'screen')
    game.advanceTo('declareAttackers')
    game.attack('drake')
    game.advanceTo('declareBlockers')
    const advanced = game.advance()
    expect(advanced.ok, advanced.error).toBe(true)
  })

  it('makes every creature block (Grand Melee) and a creature that attacks or blocks block (Relentless Raptor)', () => {
    const game = table()
    game.put(1, 'Grand Melee', 'melee')
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Relentless Raptor', 'raptor')
    game.advanceTo('declareAttackers')
    game.attack('giant')
    game.advanceTo('declareBlockers')
    expect(game.block('bears', 'giant').ok).toBe(true)
    const halfBlocked = game.advance()
    expect(halfBlocked.ok).toBe(false)
    expect(halfBlocked.error).toMatch(/Relentless Raptor must block/)
    expect(game.block('raptor', 'giant').ok).toBe(true)
    const advanced = game.advance()
    expect(advanced.ok, advanced.error).toBe(true)
  })
})

describe('target creature blocks target creature this turn if able', () => {
  it('makes the second target block the first (Hunt Down)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Wind Drake', 'drake')
    game.cast('Hunt Down', 'hunt', { targetCardId: 'giant', secondTargetCardId: 'drake' })
    game.advanceTo('declareAttackers')
    game.attack('bears')
    game.attack('giant')
    game.advanceTo('declareBlockers')
    expect(game.block('drake', 'bears').ok).toBe(false)
    const unblocked = game.advance()
    expect(unblocked.ok).toBe(false)
    expect(unblocked.error).toMatch(/Wind Drake must block Hill Giant/)
    expect(game.block('drake', 'giant').ok).toBe(true)
    expect(game.advance().ok).toBe(true)
  })

  it('puts a counter on your creature and makes another block it (Feral Contest)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Wind Drake', 'drake')
    game.cast('Feral Contest', 'contest', { targetCardId: 'bears', secondTargetCardId: 'drake' })
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears').plusOneCounters).toBe(1)
    game.advanceTo('declareAttackers')
    game.attack('bears')
    game.advanceTo('declareBlockers')
    expect(game.advance().ok).toBe(false)
    expect(game.block('drake', 'bears').ok).toBe(true)
    expect(game.advance().ok).toBe(true)
  })

  it('pumps the creature with or without a second target (Monstrous Step)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Wind Drake', 'drake')
    game.cast('Monstrous Step', 'step', { targetCardId: 'bears' })
    game.advanceTo('declareAttackers')
    game.attack('bears')
    game.advanceTo('declareBlockers')
    // No second target: the Drake needn't block.
    expect(game.advance().ok).toBe(true)
  })
})

describe('outlast', () => {
  it('puts a +1/+1 counter on it for {W} and {T}, only as a sorcery (Abzan Falconer)', () => {
    const game = table()
    game.put(1, 'Abzan Falconer', 'falconer')
    game.state.step = 'beginCombat'
    expect((activateLandAbility(game.seats, game.state, 1, 'falconer', 0) as any).ok).toBe(false)
    game.state.step = 'precombatMain'
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'falconer', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    const falconer = game.seats[0].battlefieldCards.find((card: any) => card.id === 'falconer')
    expect(falconer.plusOneCounters).toBe(1)
    expect(falconer.rotation).toBe(90)
    expect(game.seats[0].manaCounters.white).toBe(8)
  })
})
