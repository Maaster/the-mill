import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { dividedShares } from '../server/rules-targeting.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "N damage (or counters) divided as you choose among ... targets" (601.2d,
// 603.3d): the targets may include players ("any target"), each gets at least
// 1, and a target that became illegal loses its share.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Forked Bolt', 'Arc Lightning', 'Mogg Mob', 'Bogardan Hellkite', 'Elven Rite',
    'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bear', 2), copy('Hill Giant', 'giant', 2))
  const card = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry) => entry.id === id)
  const cast = (name: string, targets: Record<string, unknown>) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets)
  }
  return { seats, state, copy, card, cast }
}

describe('dividing an amount among targets', () => {
  it('checks the shares: at least 1 each, adding up to the amount', () => {
    expect(dividedShares(3, 2, [2, 1])).toEqual([2, 1])
    expect(dividedShares(3, 1, undefined)).toEqual([3])
    expect(dividedShares(3, 0, undefined)).toEqual([])
    expect(dividedShares(3, 2, [3, 0])).toBeNull()
    expect(dividedShares(3, 2, [1, 1])).toBeNull()
    expect(dividedShares(3, 2, undefined)).toBeNull()
  })

  it('divides damage between a creature and a player (Forked Bolt)', () => {
    const game = table()
    const response = game.cast('Forked Bolt', { targetCardIds: ['bear'], targetSeatIds: [2], divisions: [1, 1] })
    expect(response.ok, response.error).toBe(true)
    expect(game.state.stack.at(-1).targets.map((target: any) => target.cardId ?? `seat ${target.seatId}`)).toEqual(['bear', 'seat 2'])
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.card('bear').damageMarked).toBe(1)
    expect(game.seats[1].lifeTotal).toBe(19)
  })

  it('deals the whole amount to a single target (Forked Bolt)', () => {
    const game = table()
    const response = game.cast('Forked Bolt', { targetSeatIds: [2] })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('refuses a division that is not at least 1 each and the full amount (Arc Lightning)', () => {
    const game = table()
    expect(game.cast('Arc Lightning', { targetCardIds: ['bear', 'giant'], divisions: [3, 0] }).ok).toBe(false)
    expect(game.cast('Arc Lightning', { targetCardIds: ['bear', 'giant'], divisions: [1, 1] }).ok).toBe(false)
    expect(game.cast('Arc Lightning', { targetCardIds: ['bear', 'giant'] }).ok).toBe(false)
    expect(game.cast('Arc Lightning', { targetCardIds: ['bear', 'giant'], targetSeatIds: [2], divisions: [1, 1, 1] }).ok).toBe(true)
  })

  it('loses the share of a target that became illegal (Arc Lightning)', () => {
    const game = table()
    const response = game.cast('Arc Lightning', { targetCardIds: ['bear'], targetSeatIds: [2], divisions: [2, 1] })
    expect(response.ok, response.error).toBe(true)
    destroyPermanentForRules(game.seats, game.state, 'bear')
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(19)
  })

  it('divides counters among creatures (Elven Rite)', () => {
    const game = table()
    const response = game.cast('Elven Rite', { targetCardIds: ['bear', 'giant'], divisions: [1, 1] })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(getCounterAmount(game.card('bear'), '+1/+1')).toBe(1)
    expect(getCounterAmount(game.card('giant'), '+1/+1')).toBe(1)
  })

  it('divides an activated ability\'s damage (Mogg Mob)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Mogg Mob', 'mob', 1))
    const activate = (targetCardIds: string[], seatIds: number[] | undefined, divisions: number[] | undefined) =>
      activateLandAbility(game.seats, game.state, 1, 'mob', 0, undefined, ...Array(13).fill(undefined), targetCardIds,
        seatIds, ...Array(6).fill(undefined), divisions)
    expect(activate(['bear'], [2], [3, 1]).ok).toBe(false)
    const response = activate(['bear'], [2], [2, 1])
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.card('bear')).toBeUndefined()
    expect(game.seats[1].lifeTotal).toBe(19)
  })

  it('asks a trigger\'s targets, then their split (Bogardan Hellkite)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Bogardan Hellkite', 'hellkite', 1))
    const event = { type: 'permanent-entered', cardId: 'hellkite', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    const offered = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id ?? option.value)
    expect(offered).toEqual(expect.arrayContaining(['bear', 'giant', 'seat:1', 'seat:2']))
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['giant', 'seat:2'] }).ok).toBe(true)
    const splits = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.label)
    expect(splits).toEqual(['Hill Giant: 1, Seat 2: 4', 'Hill Giant: 2, Seat 2: 3', 'Hill Giant: 3, Seat 2: 2',
      'Hill Giant: 4, Seat 2: 1'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: '3,2' }).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.card('giant')).toBeUndefined()
    expect(game.seats[1].lifeTotal).toBe(18)
  })
})
