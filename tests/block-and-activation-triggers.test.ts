import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CW5: "whenever this creature blocks or becomes blocked by a creature" (one
// trigger for each creature it blocks or that blocks it) and "deals N damage
// to that creature" on block and attack triggers.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ashmouth Hound', 'Talruum Champion', 'Caltrops', 'Grizzly Bears', 'Hill Giant',
    'Elvish Archers', 'Forest'])
})

// Seat 1 attacks seat 2.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const replaceState = (next: any) => {
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, next)
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Both players pass: attackers (or blockers) are finished and their triggers go on the stack.
  const passBoth = () => {
    for (const seatId of [1, 2]) {
      state.prioritySeatId = seatId
      const passed: any = passPriority(seats, state, seatId, getBattlefieldTriggeredAbilities)
      expect(passed.ok, passed.error).toBe(true)
      replaceState(passed.turnState)
      if (state.stack.length > 0) return
    }
  }
  const attack = (...ids: string[]) => {
    refreshBattlefieldRuleEffects(seats, state)
    for (const id of ids) expect((declareAttacker(seats, state, 1, id, 2) as any).ok).toBe(true)
  }
  const toBlockers = () => {
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    replaceState(advanced.turnState)
    expect(state.step).toBe('declareBlockers')
  }
  const block = (blockerId: string, attackerId: string) =>
    expect((declareBlocker(seats, state, 2, blockerId, attackerId) as any).ok).toBe(true)
  const stats = (card: any) => {
    const derived: any = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return derived
  }
  return { seats, state, put, resolveAll, passBoth, attack, toBlockers, block, stats }
}

describe('blocks or becomes blocked by a creature', () => {
  it('deals 1 damage to each creature blocking it (Ashmouth Hound)', () => {
    const game = table()
    game.put(1, 'Ashmouth Hound', 'hound')
    const first = game.put(2, 'Grizzly Bears', 'bears-1')
    const second = game.put(2, 'Grizzly Bears', 'bears-2')
    game.attack('hound')
    game.toBlockers()
    game.block('bears-1', 'hound')
    game.block('bears-2', 'hound')
    game.passBoth()
    expect(game.state.stack).toHaveLength(2)
    game.resolveAll()
    expect([first.damageMarked, second.damageMarked]).toEqual([1, 1])
  })

  it('deals 1 damage to the creature it blocks (Ashmouth Hound)', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Ashmouth Hound', 'hound')
    game.attack('bears')
    game.toBlockers()
    game.block('hound', 'bears')
    game.passBoth()
    game.resolveAll()
    expect(bears.damageMarked).toBe(1)
  })

  it('makes the creature it blocks lose first strike until end of turn (Talruum Champion)', () => {
    const game = table()
    const archers = game.put(1, 'Elvish Archers', 'archers')
    game.put(2, 'Talruum Champion', 'champion')
    game.attack('archers')
    game.toBlockers()
    const firstStrike = () => game.stats(archers).keywords.some((keyword: string) => keyword.toLowerCase() === 'first strike')
    expect(firstStrike()).toBe(true)
    game.block('champion', 'archers')
    game.passBoth()
    game.resolveAll()
    expect(firstStrike()).toBe(false)
  })
})

describe('damage to an attacking creature', () => {
  it('deals 1 damage to each creature that attacks (Caltrops)', () => {
    const game = table()
    game.put(2, 'Caltrops', 'caltrops')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const giant = game.put(1, 'Hill Giant', 'giant')
    game.attack('bears', 'giant')
    game.passBoth()
    expect(game.state.stack).toHaveLength(2)
    game.resolveAll()
    expect([bears.damageMarked, giant.damageMarked]).toEqual([1, 1])
  })
})
