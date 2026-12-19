import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker, passPriority } from '../server/combat-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TT6: "its (that creature's) controller" for an attacking creature (Hissing
// Miasma, Revenge of Ravens, Riddlekeeper, Parasitic Impetus) and for a
// blocking one (Gloom Sower, Vicious Battlerager, Contaminated Bond, Sinister
// Possession); "whenever a creature an opponent controls becomes tapped, if it
// isn't being declared as an attacker" (Verity Circle).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hissing Miasma', 'Revenge of Ravens', 'Riddlekeeper', 'Parasitic Impetus',
    'Gloom Sower', 'Vicious Battlerager', 'Contaminated Bond', 'Sinister Possession', 'Verity Circle',
    'Grizzly Bears', 'Forest'])
})

// Seat 1 attacks seat 2.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((n) => copy('Forest', `library-${id}-${n}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seat: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const permanent = { ...copy(name, id, seat), ...extra }
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0 || state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(20)
      if (state.pendingKeywordChoice) {
        const choice = state.pendingKeywordChoice
        const answered: any = resolvePendingKeywordChoice(seats, state, (choice.decision ?? choice).chooserSeatId ?? choice.chooserSeatId,
          { value: 'yes' }, getBattlefieldTriggeredAbilities)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // Both players pass priority until the step ends (its triggers put on the
  // stack as the declarations are finalized, and resolved); the new state
  // replaces this one in place.
  const advance = () => {
    const step = state.step
    for (let guard = 0; state.step === step; guard += 1) {
      expect(guard).toBeLessThan(20)
      if (state.stack.length > 0) {
        resolveAll()
        continue
      }
      const passed: any = passPriority(seats, state, state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(passed.ok, passed.error).toBe(true)
      const next = passed.turnState ?? state
      for (const key of Object.keys(state)) if (!(key in next)) delete state[key]
      Object.assign(state, next)
      refreshBattlefieldRuleEffects(seats, state)
    }
  }
  const attack = (...ids: string[]) => {
    for (const id of ids) {
      const declared: any = declareAttacker(seats, state, 1, id, 2)
      expect(declared.ok, declared.error).toBe(true)
    }
    advance()
    expect(state.step).toBe('declareBlockers')
  }
  const block = (blockerId: string, attackerId: string) => {
    const declared: any = declareBlocker(seats, state, 2, blockerId, attackerId)
    expect(declared.ok, declared.error).toBe(true)
    advance()
  }
  const life = () => seats.map((seat) => seat.lifeTotal)
  return { seats, state, put, attack, block, life, resolveAll }
}

describe("an attacking creature's controller", () => {
  it('loses 1 life for each creature attacking you (Hissing Miasma)', () => {
    const game = table()
    game.put(2, 'Hissing Miasma', 'miasma')
    game.put(1, 'Grizzly Bears', 'bear-1')
    game.put(1, 'Grizzly Bears', 'bear-2')
    game.attack('bear-1', 'bear-2')
    expect(game.life()).toEqual([18, 20])
  })

  it('loses 1 life and you gain 1 (Revenge of Ravens); mills two cards (Riddlekeeper)', () => {
    const game = table()
    game.put(2, 'Revenge of Ravens', 'ravens')
    game.put(2, 'Riddlekeeper', 'riddlekeeper')
    game.put(1, 'Grizzly Bears', 'bear')
    game.attack('bear')
    expect(game.life()).toEqual([19, 21])
    expect(game.seats[0].graveyardCards).toHaveLength(2)
    expect(game.seats[1].graveyardCards).toHaveLength(0)
  })

  it("makes enchanted creature's controller lose 2 life and you gain 2 when it attacks (Parasitic Impetus)", () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(2, 'Parasitic Impetus', 'impetus', { attachedToCardId: 'bear' })
    game.attack('bear')
    expect(game.life()).toEqual([18, 22])
  })
})

describe("a blocking creature's controller", () => {
  it('loses 2 life and you gain 2 when it blocks this creature (Gloom Sower); loses 5 (Vicious Battlerager)', () => {
    const game = table()
    game.put(1, 'Gloom Sower', 'sower')
    game.put(2, 'Grizzly Bears', 'blocker')
    game.attack('sower')
    game.block('blocker', 'sower')
    expect(game.life()).toEqual([22, 18])

    const other = table()
    other.put(1, 'Vicious Battlerager', 'battlerager')
    other.put(2, 'Grizzly Bears', 'blocker')
    other.attack('battlerager')
    other.block('blocker', 'battlerager')
    expect(other.life()).toEqual([20, 15])
  })

  it('makes enchanted creature\'s controller lose life when it attacks or blocks (Contaminated Bond, Sinister Possession)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(2, 'Contaminated Bond', 'bond', { attachedToCardId: 'bear' })
    game.attack('bear')
    expect(game.life()).toEqual([17, 20])

    const blocking = table()
    blocking.put(1, 'Grizzly Bears', 'attacker')
    blocking.put(2, 'Grizzly Bears', 'blocker')
    blocking.put(1, 'Sinister Possession', 'possession', { attachedToCardId: 'blocker' })
    blocking.attack('attacker')
    blocking.block('blocker', 'attacker')
    expect(blocking.life()).toEqual([20, 18])
  })
})

describe("a creature an opponent controls becomes tapped, if it isn't being declared as an attacker", () => {
  it('may draw for a tap, not for an attack (Verity Circle)', () => {
    const game = table()
    game.put(2, 'Verity Circle', 'circle')
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(1, 'Grizzly Bears', 'tapped-bear')
    game.attack('bear')
    expect(game.seats[1].handCards).toHaveLength(0)
    const tapped = [{ type: 'permanent-became-tapped', cardId: 'tapped-bear', seatId: 1, name: 'Grizzly Bears',
      typeLine: 'Creature — Bear' }]
    game.seats[0].battlefieldCards.find((card: any) => card.id === 'tapped-bear').rotation = 90
    expect(queueTriggeredAbilities(game.seats, game.state, tapped,
      getBattlefieldTriggeredAbilities(game.seats, tapped, game.state))).toBe(1)
    game.resolveAll()
    expect(game.seats[1].handCards).toHaveLength(1)
  })
})
