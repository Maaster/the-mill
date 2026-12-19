import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TQ2: "Untap up to N lands" (you choose up to N lands as the step happens;
// not targeted), and an "up to one" target with untargeted steps before it
// (Impractical Joke) or "its controller" steps after it (Cavalier of Dawn,
// Faller's Faithful).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Snap', 'Peregrine Drake', 'Impractical Joke', 'Cavalier of Dawn', "Faller's Faithful",
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest'])
})

// You (seat 1) control two tapped Islands (rotation 90) and a Grizzly Bears; the opponent
// (seat 2) controls a tapped Forest and a Hill Giant.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) => ({
    ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: id === 1
      ? [copy('Island', 'island-1', 1, { rotation: 90 }), copy('Island', 'island-2', 1, { rotation: 90 }), copy('Grizzly Bears', 'bears', 1)]
      : [copy('Forest', 'forest', 2, { rotation: 90 }), copy('Hill Giant', 'giant', 2)],
    graveyardCards: [], exileCards: [], mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const answer = (cardIds: string[]) => {
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects' })
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { cardIds })
    expect(answered.ok, answered.error).toBe(true)
  }
  const cast = (name: string, targets: Record<string, unknown>) => {
    const card = copy(name, `${name}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const enter = (name: string, id: string) => {
    const source = copy(name, id, 1)
    seats[0].battlefieldCards.push(source)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  }
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id)
  return { seats, state, copy, resolve, answer, cast, enter, permanent, ids }
}

describe('untapping up to N lands (TQ2)', () => {
  it('returns the creature, then untaps the lands you choose (Snap)', () => {
    const game = table()
    const cast = game.cast('Snap', { targetCardId: 'giant' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    // Only tapped lands are offered: any player's.
    expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id).sort())
      .toEqual(['forest', 'island-1', 'island-2'])
    game.answer(['island-1', 'forest'])
    game.resolve()
    expect(game.ids(game.seats[1], 'handCards')).toEqual(['giant'])
    expect(game.permanent('island-1').rotation).toBe(0)
    expect(game.permanent('forest').rotation).toBe(0)
    expect(game.permanent('island-2').rotation).toBe(90)
  })

  it('untaps none when you choose none (Peregrine Drake)', () => {
    const game = table()
    game.enter('Peregrine Drake', 'drake')
    game.resolve()
    game.answer([])
    game.resolve()
    expect(game.permanent('island-1').rotation).toBe(90)
    expect(game.permanent('island-2').rotation).toBe(90)
  })
})

describe('an "up to one" target with steps before or after it (TQ2)', () => {
  it('deals the damage to a chosen target, and with none still makes damage unpreventable (Impractical Joke)', () => {
    const game = table()
    expect(game.cast('Impractical Joke', { targetCardIds: ['giant'] }).ok).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1], 'graveyardCards')).toEqual(['giant'])
    const none = table()
    const cast = none.cast('Impractical Joke', { targetCardIds: [] })
    expect(cast.ok, cast.error).toBe(true)
    none.resolve()
    expect(none.ids(none.seats[1])).toContain('giant')
    expect(JSON.stringify(none.state)).toMatch(/damageCantBePrevented|DamageCantBePrevented|cantPrevent/i)
  })

  it('destroys the target and gives its controller the Golem (Cavalier of Dawn)', () => {
    const game = table()
    game.enter('Cavalier of Dawn', 'cavalier')
    game.answer(['giant'])
    game.resolve()
    expect(game.ids(game.seats[1], 'graveyardCards')).toEqual(['giant'])
    expect(game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Golem')).toHaveLength(1)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Golem')).toHaveLength(0)
  })

  it('creates no Golem with no target chosen (Cavalier of Dawn)', () => {
    const game = table()
    game.enter('Cavalier of Dawn', 'cavalier')
    game.answer([])
    game.resolve()
    expect(game.seats.flatMap((seat) => seat.battlefieldCards).filter((card: any) => card.name === 'Golem')).toHaveLength(0)
  })

  it('has the controller draw only if the creature was not dealt damage this turn (Faller\'s Faithful)', () => {
    const undamaged = table()
    undamaged.enter("Faller's Faithful", 'faithful')
    undamaged.answer(['giant'])
    undamaged.resolve()
    expect(undamaged.ids(undamaged.seats[1], 'graveyardCards')).toEqual(['giant'])
    expect(undamaged.seats[1].handCards).toHaveLength(2)
    const damaged = table()
    damaged.permanent('giant').damageMarked = 1
    damaged.permanent('giant').damagedTurnNumber = damaged.state.turnNumber
    damaged.enter("Faller's Faithful", 'faithful')
    damaged.answer(['giant'])
    damaged.resolve()
    expect(damaged.ids(damaged.seats[1], 'graveyardCards')).toEqual(['giant'])
    expect(damaged.seats[1].handCards).toHaveLength(0)
  })
})
