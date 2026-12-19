import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardActivatedAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RL2: imported "You can't lose the game and your opponents can't win the
// game" (Platinum Angel) and the reverse (Abyssal Persecutor), player statics
// checked by state-based actions (704.5a-c), "loses the game" effects and
// "you win the game" effects.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Platinum Angel', 'Abyssal Persecutor', 'Door to Nothingness', 'Halo Fountain',
    'Grizzly Bears'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 0 } }))
  const state: any = { turnNumber: 3, activeSeatId: 1, step: 'precombatMain', prioritySeatId: 1, passedPrioritySeatIds: [],
    continuousEffects: [], replacementEffects: [], stack: [], rulesEnabled: true }
  const put = (name: string, id: string, seatId: number, extra: Record<string, unknown> = {}) => {
    const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0,
      enteredTurnNumber: 0, ...extra }
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const sba = () => {
    refreshBattlefieldRuleEffects(seats, state)
    return performStateBasedActions(seats, state)
  }
  return { seats, state, put, sba }
}

describe("can't lose / can't win the game", () => {
  it("keeps you in the game at 0 life, with ten poison counters and after drawing from an empty library (Platinum Angel)", () => {
    const game = table()
    game.put('Platinum Angel', 'angel', 1)
    game.seats[0].lifeTotal = 0
    game.seats[0].poisonCounters = 10
    game.seats[0].pendingLossReason = 'draw'
    expect(game.sba().eliminatedSeatIds).toEqual([])
    expect(game.seats[0].isEliminated).not.toBe(true)
    expect(game.seats[0].pendingLossReason).toBeUndefined()
    // Once the Angel leaves, the life total and poison counters are checked again.
    game.seats[0].battlefieldCards = []
    expect(game.sba().eliminatedSeatIds).toEqual([1])
  })

  it('stops "target player loses the game" (Door to Nothingness against Platinum Angel)', () => {
    const game = table()
    game.put('Platinum Angel', 'angel', 2)
    game.put('Door to Nothingness', 'door', 1)
    const activation = activateLandAbility(game.seats, game.state, 1, 'door', 0, undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state)).toMatchObject({ ok: true })
    expect(game.seats[1].isEliminated).not.toBe(true)
    expect(game.state.gameOver).not.toBe(true)
  })

  // Halo Fountain's "Untap fifteen tapped creatures you control" cost can't be
  // paid here (the legacy cost check allows at most ten permanents), so its
  // win ability's own instructions are put on the stack as it would put them.
  it('stops an opponent\'s "you win the game" (Halo Fountain against Platinum Angel), and not without it', () => {
    const run = (angel: boolean) => {
      const game = table()
      if (angel) game.put('Platinum Angel', 'angel', 2)
      const fountain = game.put('Halo Fountain', 'fountain', 1)
      const ability = getCardActivatedAbilities(fountain)[2]
      expect(ability.effect).toEqual([{ type: 'effectProgram', program: [{ op: 'endGame', result: 'win' }] }])
      game.state.stack.push({ id: 'win', kind: 'activatedAbility', controllerSeatId: 1, sourceCardId: 'fountain',
        cardSnapshot: structuredClone(fountain), instructions: structuredClone(ability.effect) })
      expect(resolveTopOfStack(game.seats, game.state)).toMatchObject({ ok: true })
      return game.state
    }
    expect(run(true).gameOver).not.toBe(true)
    expect(run(false)).toMatchObject({ gameOver: true, winnerSeatId: 1 })
  })

  it("keeps opponents in the game at 0 life (Abyssal Persecutor), but not its controller", () => {
    const game = table()
    game.put('Abyssal Persecutor', 'persecutor', 1)
    game.seats[1].lifeTotal = -3
    expect(game.sba().eliminatedSeatIds).toEqual([])
    // Its controller still loses; the opponent, protected as the losses
    // happen together, is left and wins (104.2a).
    game.seats[0].lifeTotal = 0
    const result = game.sba()
    expect(result.eliminatedSeatIds).toEqual([1])
    expect(result).toMatchObject({ gameOver: true, winnerSeatId: 2 })
  })
})
