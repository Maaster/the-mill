import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { loadCommanderCardMap } from './support/game-fixtures'

// TQ4: a triggered ability with two targets, chosen one after the other as it
// is put on the stack (the first, then the second, which may be "up to one").
// Each part checks its own target as it resolves (608.2b); with no legal
// choice for a required target, the ability is removed from the stack (603.3d).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gurmag Rakshasa', 'Rakdos Firewheeler', 'Yoshimaru, Scrappy Stray',
    'Evolutionary Escalation', 'Grizzly Bears', 'Hill Giant', 'Island'])
})

// You (seat 1) control a Grizzly Bears; the opponent (seat 2) a Hill Giant.
function table({ opponentCreature = true } = {}) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: id === 1 ? [copy('Grizzly Bears', 'bears', 1)] : opponentCreature ? [copy('Hill Giant', 'giant', 2)] : [],
    graveyardCards: [], exileCards: [], mainDeck: [1, 2].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const enter = (name: string, id: string) => {
    const source = copy(name, id, 1)
    seats[0].battlefieldCards.push(source)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  }
  const offered = () => state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value)
  const choose = (value: string) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value })
    expect(answered.ok, answered.error).toBe(true)
  }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
  const died = (id: string) => seats.some((seat) => seat.graveyardCards.some((card: any) => card.id === id))
  return { seats, state, copy, enter, offered, choose, resolve, permanent, died }
}

describe('a triggered ability with two targets (TQ4)', () => {
  it('asks for each target in turn, each from its own requirements (Gurmag Rakshasa)', () => {
    const game = table()
    game.enter('Gurmag Rakshasa', 'rakshasa')
    expect(triggerTargetView(game.state)).toMatchObject({ targetKind: 'pairedTargets', pairedSlot: 0 })
    // First: a creature an opponent controls.
    expect(game.offered()).toEqual(['giant'])
    game.choose('giant')
    // Second: a creature you control.
    expect(triggerTargetView(game.state)).toMatchObject({ pairedSlot: 1 })
    expect(game.offered()?.sort()).toEqual(['bears', 'rakshasa'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'giant' }).ok).toBe(false)
    game.choose('bears')
    expect(game.state.stack.at(-1).targets).toMatchObject([{ cardId: 'giant' }, { cardId: 'bears' }])
    game.resolve()
    const giant = game.permanent('giant')
    const bears = game.permanent('bears')
    expect(JSON.stringify(game.state.continuousEffects)).toContain('giant')
    expect(JSON.stringify(game.state.continuousEffects)).toContain('bears')
    expect(giant).toBeDefined()
    expect(bears).toBeDefined()
  })

  it('still pumps the second target when the first is gone (608.2b)', () => {
    const game = table()
    game.enter('Gurmag Rakshasa', 'rakshasa')
    game.choose('giant')
    game.choose('bears')
    game.seats[1].graveyardCards.push(game.seats[1].battlefieldCards.pop())
    game.resolve()
    const effects = JSON.stringify(game.state.continuousEffects)
    expect(effects).toContain('bears')
    expect(effects).not.toContain('"giant"')
  })

  it('is removed from the stack when a required target has no legal choice (603.3d)', () => {
    const game = table({ opponentCreature: false })
    game.enter('Gurmag Rakshasa', 'rakshasa')
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    expect(game.state.stack).toHaveLength(0)
  })

  it('takes a player first and may decline an "up to one" second target (Rakdos Firewheeler)', () => {
    const game = table()
    game.enter('Rakdos Firewheeler', 'firewheeler')
    expect(game.offered()).toEqual(['2'])
    game.choose('2')
    expect(game.offered()).toContain('decline')
    game.choose('decline')
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.permanent('giant').damageMarked).toBe(0)
    const both = table()
    both.enter('Rakdos Firewheeler', 'firewheeler')
    both.choose('2')
    both.choose('giant')
    both.resolve()
    expect(both.seats[1].lifeTotal).toBe(18)
    expect(both.permanent('giant').damageMarked).toBe(2)
  })

  it('fights only when the optional second target is chosen (Yoshimaru, Scrappy Stray)', () => {
    const game = table()
    game.enter('Yoshimaru, Scrappy Stray', 'yoshimaru')
    // "Another target creature you control": not Yoshimaru itself.
    expect(game.offered()).toEqual(['bears'])
    game.choose('bears')
    game.choose('giant')
    game.resolve()
    expect(game.died('bears')).toBe(true)
    expect(game.permanent('giant').damageMarked).toBe(2)
  })
})
